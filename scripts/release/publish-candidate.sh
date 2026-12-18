#!/usr/bin/env bash
set -euo pipefail
umask 077
repo=lgg/mcp-telegram-notifier
run="$1"
sha="$2"
tag="$3"
if [[ "$tag" == server-v2.0.0 || "$tag" == v2.0.0 ]]; then echo "Server 2.0.0 requires the verified Docker-only publication operation." >&2; exit 1; fi
[[ "$run" =~ ^[0-9]+$ && "$sha" =~ ^[a-f0-9]{40}$ && "$tag" =~ ^((server|android|windows)-)?v[0-9]+\.[0-9]+\.[0-9]+$ ]]
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
policy="$(cd "$(dirname "$0")" && pwd)/publication-policy.mjs"
planner="$(cd "$(dirname "$0")/.." && pwd)/component-digests.mjs"
gh run view "$run" --repo "$repo" --json conclusion,status,headSha,event,workflowName --jq 'select(.conclusion=="success" and .status=="completed" and (.event=="workflow_dispatch" or .event=="push") and .workflowName=="Final candidate") | .headSha' | grep -Fxq "$sha"
workflow_id="$(gh api "repos/$repo/actions/workflows/smoke.yml" --jq .id)"
run_metadata="$(gh api "repos/$repo/actions/runs/$run")"
jq -e --arg repo "$repo" --arg sha "$sha" --argjson workflow "$workflow_id" '
  .workflow_id==$workflow and .path==".github/workflows/smoke.yml" and .head_repository.full_name==$repo
  and .head_sha==$sha and .actor.login==($repo|split("/")[0])
  and ((.triggering_actor.login // .actor.login)==($repo|split("/")[0]))
  and (.head_branch|startswith("release/")) and .status=="completed" and .conclusion=="success"
' <<< "$run_metadata" >/dev/null
event="$(jq -r .event <<< "$run_metadata")"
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
# All integrated component inputs must match; merge and documentation SHA may differ.
git clone --quiet --no-tags --single-branch --branch master "https://github.com/$repo.git" "$dir/master"
integrated_sha="$(git -C "$dir/master" rev-parse HEAD)"
(cd "$dir/master" && env -u CANDIDATE_SHA -u PREVIOUS_MANIFEST -u PLAN_FILE -u GITHUB_OUTPUT node "$planner") > "$dir/integrated-inputs.json"
node --input-type=module - "$policy" <<'NODE'
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
const {checkIntegratedInputs,checkDeploymentPointer}=await import(pathToFileURL(process.argv[2]));
const manifest=JSON.parse(readFileSync("component-manifest.json","utf8"));
const {component}=JSON.parse(readFileSync("publication.json","utf8"));
checkIntegratedInputs(manifest,JSON.parse(readFileSync("integrated-inputs.json","utf8")).digests,"coordinated");
checkDeploymentPointer(manifest,readFileSync("master/docker-compose.coolify.yml","utf8"));
NODE
bash "$(dirname "$policy")/check-public-image.sh" "$(node -p 'require("./component-manifest.json").components.server.image')"
bash "$(dirname "$policy")/verify-legacy-proof.sh" "$repo" "$dir/component-manifest.json"
if [[ "$server_changed" != true ]]; then
  : "${DEPLOYED_SERVER_DIGEST:?Provide the verified deployed server component digest from the active release manifest}"
  expected="$(node -p 'require("./component-manifest.json").components.server.digest')"
  [[ "$DEPLOYED_SERVER_DIGEST" == "$expected" ]] || { echo "Deployed server compatibility not confirmed." >&2; exit 1; }
fi
if gh release view "$tag" --repo "$repo" >/dev/null 2>&1; then echo "Release already exists; refuse overwrite." >&2; exit 1; fi
if gh api "repos/$repo/git/ref/tags/$tag" --silent 2>/dev/null; then echo "Tag already exists; refuse overwrite." >&2; exit 1; fi
# Every stable channel release carries the same verified assets, including unchanged ones.
component="$(node -p 'require("./publication.json").component')"
target="$integrated_sha"
notes="Verified candidate $sha; integrated source $integrated_sha; CI run $run. See component-manifest.json for independent component versions."
if [[ "$(node -p 'require("./component-manifest.json").components.android.signing_policy')" == disposable-sideload ]]; then
  notes="$notes Android sideload signing is generated per changed APK. If the certificate differs from your installed APK, export presets/settings first, uninstall, install the new APK from this repository and pair again. Unchanged APKs are republished byte-for-byte. Never install an unverified replacement."
fi
gh release create "$tag" --repo "$repo" --target "$target" --title "MCP Notifier $tag" --draft --notes "$notes" \
  MCP-Notifier-Android.apk MCP-Notifier-Android.apk.sha256 MCP-Notifier-Windows-x64-Portable.zip MCP-Notifier-Windows-x64-Portable.zip.sha256 component-manifest.json
gh release edit "$tag" --repo "$repo" --draft=false --latest
