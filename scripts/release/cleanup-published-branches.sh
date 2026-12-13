#!/usr/bin/env bash
set -euo pipefail
repo="$GITHUB_REPOSITORY"
[[ "$GITHUB_REF" == refs/heads/master && "$GITHUB_ACTOR" == "$GITHUB_REPOSITORY_OWNER" ]]
[[ "$(git rev-parse HEAD)" == "$GITHUB_SHA" ]]
[[ "$(git diff-tree --no-commit-id --name-only -r HEAD)" == .github/branch-cleanup-request.json ]]
request=.github/branch-cleanup-request.json
jq -e --arg parent "$(git rev-parse HEAD^)" '
  .schema==1 and .operation=="cleanup-published-branches" and .sourceSha==$parent
  and (.branches|type=="array" and length>0 and length<=10)
  and all(.branches[]; (.branch|test("^release/v[0-9]+\\.[0-9]+\\.[0-9]+$")) and (.head|test("^[a-f0-9]{40}$")) and (.publicationRun|test("^[0-9]+$")))
  and ([.branches[].branch]|length==(unique|length))
' "$request" >/dev/null
# Validate every requested ref before mutating any of them. A lease also prevents
# deleting a branch that advances between validation and the push.
while IFS=$'\t' read -r branch head run; do
  ref="refs/heads/$branch"
  live="$(git ls-remote --heads origin "$ref" | cut -f1)"
  [[ "$live" == "$head" ]] || { echo "Ref missing or changed: $branch" >&2; exit 1; }
  git fetch --no-tags origin "$ref"
  [[ "$(git rev-parse FETCH_HEAD)" == "$head" ]]
  [[ "$(git diff-tree --no-commit-id --name-only -r "$head")" == .github/publication-request.json ]]
  [[ "$(git show -s --format=%s "$head")" == 'Request verified release publication' ]]
  parent="$(git rev-parse "$head^")"
  git merge-base --is-ancestor "$parent" HEAD
  tag="${branch#release/}"
  git show "$head:.github/publication-request.json" | jq -e --arg parent "$parent" --arg tag "$tag" '.schema==1 and .operation=="publish" and .sourceSha==$parent and .tag==$tag' >/dev/null
  gh api "repos/$repo/releases/tags/$tag" | jq -e --arg tag "$tag" '.tag_name==$tag and .draft==false and .prerelease==false and any(.assets[]; .name=="component-manifest.json")' >/dev/null
  gh api "repos/$repo/actions/runs/$run" | jq -e --arg head "$head" --arg branch "$branch" --arg repo "$repo" --arg owner "$GITHUB_REPOSITORY_OWNER" '.head_sha==$head and .head_branch==$branch and .head_repository.full_name==$repo and .actor.login==$owner and .path==".github/workflows/smoke.yml" and .status=="completed" and .conclusion=="success"' >/dev/null
  gh api "repos/$repo/actions/runs/$run/jobs" --paginate --jq '.jobs[] | select(.name=="Publish previously verified artifacts (no build)" and .conclusion=="success") | .id' | grep -Eq '^[0-9]+$'
  [[ "$(gh api --method GET "repos/$repo/pulls" -f state=open -f "head=$GITHUB_REPOSITORY_OWNER:$branch" --jq length)" == 0 ]]
  echo "Verified published and merged: $branch"
done < <(jq -r '.branches[]|[.branch,.head,.publicationRun]|@tsv' "$request")
while IFS=$'\t' read -r branch head; do
  ref="refs/heads/$branch"
  git push --force-with-lease="$ref:$head" origin ":$ref"
  [[ -z "$(git ls-remote --heads origin "$ref")" ]]
  echo "Deleted: $branch"
done < <(jq -r '.branches[]|[.branch,.head]|@tsv' "$request")
