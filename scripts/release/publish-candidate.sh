#!/usr/bin/env bash
set -euo pipefail
umask 077
repo=lgg/mcp-telegram-notifier
run="$1"
sha="$2"
tag="$3"
[[ "$run" =~ ^[0-9]+$ && "$sha" =~ ^[a-f0-9]{40}$ && "$tag" =~ ^((server|android|windows)-)?v[0-9]+\.[0-9]+\.[0-9]+$ ]]
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
policy="$(cd "$(dirname "$0")" && pwd)/publication-policy.mjs"
planner="$(cd "$(dirname "$0")/.." && pwd)/component-digests.mjs"
gh run view "$run" --repo "$repo" --json conclusion,status,headSha,event,workflowName --jq 'select(.conclusion=="success" and .status=="completed" and (.event=="workflow_dispatch" or .event=="push") and .workflowName=="Final candidate") | .headSha' | grep -Fxq "$sha"
event="$(gh run view "$run" --repo "$repo" --json event --jq .event)"
if [[ "$event" == push ]]; then
  request="$(gh api "repos/$repo/commits/$sha")"
  [[ "$(jq -r '.commit.message' <<< "$request")" == 'Request final release candidate verification' ]]
  [[ "$(jq -r '.files[].filename' <<< "$request")" == .github/final-candidate-request.json ]]
fi
gh run download "$run" --repo "$repo" --name "verified-release-$sha" --dir "$dir"
cd "$dir"
# Prior is the actual latest stable channel, not an arbitrary caller-selected old release.
if latest="$(gh api "repos/$repo/releases/latest" --jq .tag_name 2>/dev/null)"; then
  if [[ ! "$latest" =~ ^v0\. ]]; then gh release download "$latest" --repo "$repo" --pattern component-manifest.json --dir "$dir/previous"; fi
else
  # Treat API ambiguity as a failure, not as evidence of a first release.
  gh api "repos/$repo/releases" --paginate --jq '.[] | select(.draft==false and .prerelease==false) | .tag_name' > "$dir/stable-tags"
  # Existing legacy pre-v1 releases do not have a component manifest.
  if grep -Eq '^((server|android|windows)-)?v([1-9][0-9]*)\.' "$dir/stable-tags"; then echo "Stable channel unavailable." >&2; exit 1; fi
fi
# Legacy pre-v1 latest may have no manifest. Require explicit proof of its legacy version.
if [[ -n "${latest:-}" && "$latest" =~ ^v0\. ]]; then
  rm -rf "$dir/previous"
fi
node --input-type=module - "$sha" "$run" "$tag" "$policy" <<'NODE'
import {readFileSync,createReadStream,existsSync,writeFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
const [sha,run,tag,policy]=process.argv.slice(2);
const {publicationPolicy}=await import(pathToFileURL(policy));
const m=JSON.parse(readFileSync("component-manifest.json","utf8"));
if(m.source_sha!==sha||String(m.run_id)!==run||!/^[a-f0-9]{40}$/.test(m.source_tree??""))throw Error("Release provenance mismatch.");
const prior=existsSync("previous/component-manifest.json")?JSON.parse(readFileSync("previous/component-manifest.json","utf8")):null;
if((prior?.source_sha??null)!==m.previous_source_sha)throw Error("Stable channel advanced; do not publish stale candidate.");
const result=publicationPolicy(m,prior,tag);
for(const name of ["android","windows"]){
  const c=m.components[name],h=createHash("sha256");
  for await(const chunk of createReadStream(c.asset))h.update(chunk);
  const declared=readFileSync(c.asset+".sha256","utf8").trim().split(/\s+/)[0];
  if(h.digest("hex")!==c.sha256||declared!==c.sha256)throw Error("Asset checksum mismatch.");
}
writeFileSync("publication.json",JSON.stringify(result));
NODE
server_changed="$(node -p 'require("./publication.json").serverChanged')"
candidate_tree="$(node -p 'require("./component-manifest.json").source_tree')"
actual_tree="$(gh api "repos/$repo/git/commits/$sha" --jq .tree.sha)"
[[ "$candidate_tree" == "$actual_tree" ]] || { echo "Candidate tree mismatch." >&2; exit 1; }
if [[ "$server_changed" == true ]]; then
  master="$(gh api "repos/$repo/git/ref/heads/master" --jq .object.sha)"
  # Deployment compatibility is based on actual server inputs, not the
  # master commit or entire tree. Documentation and native-only changes are irrelevant.
  git clone --quiet --no-tags --single-branch --branch master "https://github.com/$repo.git" "$dir/master"
  [[ "$(git -C "$dir/master" rev-parse HEAD)" == "$master" ]] || { echo "Master advanced during publication; recheck inputs, not tests." >&2; exit 1; }
  actual_digest="$(cd "$dir/master" && env -u CANDIDATE_SHA -u PREVIOUS_MANIFEST -u PLAN_FILE -u GITHUB_OUTPUT node "$planner" | node -p 'JSON.parse(require("fs").readFileSync(0,"utf8")).digests.server')"
  expected_digest="$(node -p 'require("./component-manifest.json").components.server.digest')"
  [[ "$actual_digest" == "$expected_digest" ]] || { echo "Server build inputs differ from verified artifact." >&2; exit 1; }
else
  # Require explicit evidence from the deployed server release manifest, not merely an unverified branch.
  : "${DEPLOYED_SERVER_DIGEST:?Provide the verified deployed server component digest from the active release manifest}"
  expected="$(node -p 'require("./component-manifest.json").components.server.digest')"
  [[ "$DEPLOYED_SERVER_DIGEST" == "$expected" ]] || { echo "Deployed server compatibility not confirmed." >&2; exit 1; }
fi
if gh release view "$tag" --repo "$repo" >/dev/null 2>&1; then echo "Release already exists; refuse overwrite." >&2; exit 1; fi
if gh api "repos/$repo/git/ref/tags/$tag" --silent 2>/dev/null; then echo "Tag already exists; refuse overwrite." >&2; exit 1; fi
# Every stable channel release carries the same verified assets, including unchanged ones.
gh release create "$tag" --repo "$repo" --target "$sha" --title "MCP Notifier $tag" --draft --notes "Verified candidate $sha; CI run $run. See component-manifest.json for independent component versions." \
  MCP-Notifier-Android.apk MCP-Notifier-Android.apk.sha256 MCP-Notifier-Windows-x64-Portable.zip MCP-Notifier-Windows-x64-Portable.zip.sha256 component-manifest.json
gh release edit "$tag" --repo "$repo" --draft=false --latest
