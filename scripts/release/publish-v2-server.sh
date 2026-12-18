#!/usr/bin/env bash
set -euo pipefail
umask 077
repo=lgg/mcp-telegram-notifier
run="$1"
sha="$2"
tag="$3"
out="$4"
[[ "$run" =~ ^[0-9]+$ && "$sha" =~ ^[a-f0-9]{40}$ && "$tag" =~ ^server-v2\.0\.(0|[1-9][0-9]*)$ && -n "$out" ]]
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
policy="$(cd "$(dirname "$0")" && pwd)/publication-policy.mjs"
planner="$(cd "$(dirname "$0")/.." && pwd)/component-digests.mjs"
gh run view "$run" --repo "$repo" --json conclusion,status,headSha,event,workflowName --jq 'select(.conclusion=="success" and .status=="completed" and (.event=="workflow_dispatch" or .event=="push") and .workflowName=="Final candidate") | .headSha' | grep -Fxq "$sha"
workflow_id="$(gh api "repos/$repo/actions/workflows/smoke.yml" --jq .id)"
run_metadata="$(gh api "repos/$repo/actions/runs/$run")"
jq -e --arg repo "$repo" --arg sha "$sha" --arg branch "release/$tag" --argjson workflow "$workflow_id" '
  .workflow_id==$workflow and .path==".github/workflows/smoke.yml" and .head_repository.full_name==$repo
  and .head_sha==$sha and .actor.login==($repo|split("/")[0])
  and ((.triggering_actor.login // .actor.login)==($repo|split("/")[0]))
  and .head_branch==$branch and .status=="completed" and .conclusion=="success"
' <<< "$run_metadata" >/dev/null
event="$(jq -r .event <<< "$run_metadata")"
if [[ "$event" == push ]]; then
  request="$(gh api "repos/$repo/commits/$sha")"
  [[ "$(jq -r '.commit.message' <<< "$request")" == 'Request final release candidate verification' ]]
  [[ "$(jq -r '.files[].filename' <<< "$request")" == .github/final-candidate-request.json ]]
fi
# The exact successful server-only final run is the sole evidence source.
# Native builds, native artifacts and GitHub Releases are intentionally independent.
gh run download "$run" --repo "$repo" --name "verified-server-$sha" --dir "$dir/v2-proof"
cd "$dir/v2-proof"
candidate_tree="$(jq -er .source_tree server-candidate.json)"
[[ "$(jq -er .version server-candidate.json)" == "${tag#server-v}" ]] || { echo "Candidate version differs from requested tag." >&2; exit 1; }
actual_tree="$(gh api "repos/$repo/git/commits/$sha" --jq .tree.sha)"
[[ "$candidate_tree" == "$actual_tree" ]] || { echo "Candidate tree mismatch." >&2; exit 1; }
image="$(jq -er .image server-candidate.json)"
digest="$(jq -er .server_digest server-candidate.json)"
[[ "$image" =~ ^ghcr\.io/lgg/mcp-telegram-notifier@sha256:[a-f0-9]{64}$ && "$digest" =~ ^[a-f0-9]{64}$ ]]
# All integrated server inputs must equal the verified candidate. The owner
# maintenance workflow additionally requires the tested commit to be an ancestor.
git clone --quiet --no-tags --single-branch --branch master "https://github.com/$repo.git" "$dir/master"
git -C "$dir/master" merge-base --is-ancestor "$sha" HEAD
[[ "$(cd "$dir/master" && node -p 'require("./package.json").version')" == "${tag#server-v}" ]] || { echo "Integrated version differs from requested tag." >&2; exit 1; }
(cd "$dir/master" && env -u CANDIDATE_SHA -u PREVIOUS_MANIFEST -u PLAN_FILE -u GITHUB_OUTPUT node "$planner") > "$dir/integrated-inputs.json"
[[ "$(jq -er .digests.server "$dir/integrated-inputs.json")" == "$digest" ]] || { echo "Integrated server inputs differ." >&2; exit 1; }
node "$dir/master/scripts/release/verify-v2-proof.mjs" "$dir/v2-proof" "$dir/master" "$sha" "$candidate_tree" "$run" "$digest" verify
bash "$(dirname "$policy")/check-public-image.sh" "$image"

# Promote only the existing verified registry manifest; no Docker rebuild or GitHub Release.
: "${GH_TOKEN:?GitHub registry token required}"
printf '%s' "$GH_TOKEN" | docker login ghcr.io -u "$GITHUB_ACTOR" --password-stdin
trap 'docker logout ghcr.io >/dev/null 2>&1 || true; rm -rf "$dir"' EXIT
registry="ghcr.io/lgg/mcp-telegram-notifier"
stable="$registry:$tag"
expected="${image##*@}"
inspect_digest(){ docker buildx imagetools inspect "$1" | awk '/^Digest:/ {print $2;exit}'; }
[[ "$(inspect_digest "$image")" == "$expected" ]]
if existing="$(docker buildx imagetools inspect "$stable" 2>"$dir/inspect.err")"; then
  [[ "$(awk '/^Digest:/ {print $2;exit}' <<< "$existing")" == "$expected" ]] || { echo "Stable tag already points to a different digest; refuse overwrite." >&2; exit 1; }
else
  grep -E "manifest unknown|$stable: not found$" "$dir/inspect.err" >/dev/null || { cat "$dir/inspect.err" >&2; exit 1; }
  docker buildx imagetools create --prefer-index=false --tag "$stable" "$image"
fi
[[ "$(inspect_digest "$stable")" == "$expected" ]] || { echo "Stable image digest differs from exact candidate." >&2; exit 1; }
mkdir -p "$out"
cp "$dir/v2-proof/"*.json "$dir/v2-proof/"*.yml "$out/"
jq -n --arg image "$image" --arg tag "$stable" --arg sha "$sha" --arg run "$run" '{image:$image,stable_tag:$tag,source_sha:$sha,verified_run_id:$run,production_deployed:false,github_release_created:false}' > "$out/publication.json"
echo "Verified Docker image published: $image ($stable). No deployment or GitHub Release."
