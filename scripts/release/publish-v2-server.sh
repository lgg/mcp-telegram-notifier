#!/usr/bin/env bash
set -euo pipefail
umask 077
repo=lgg/mcp-telegram-notifier
run="$1"
sha="$2"
tag="$3"
out="$4"
[[ "$run" =~ ^[0-9]+$ && "$sha" =~ ^[a-f0-9]{40}$ && "$tag" == server-v2.0.0 && -n "$out" ]]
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
const {checkIntegratedInputs}=await import(pathToFileURL(process.argv[2]));
const manifest=JSON.parse(readFileSync("component-manifest.json","utf8"));
const {component}=JSON.parse(readFileSync("publication.json","utf8"));
checkIntegratedInputs(manifest,JSON.parse(readFileSync("integrated-inputs.json","utf8")).digests,"coordinated");
NODE
# Only the server component may change; native artifacts were verified/reused by the seal.
[[ "$(node -p 'require("./publication.json").component')" == server ]]
[[ "$(node -p 'require("./publication.json").serverChanged')" == true ]]
image="$(jq -er .components.server.image component-manifest.json)"
digest="$(jq -er .components.server.digest component-manifest.json)"
[[ "$image" =~ ^ghcr\.io/lgg/mcp-telegram-notifier@sha256:[a-f0-9]{64}$ && "$digest" =~ ^[a-f0-9]{64}$ ]]
jq -e --arg sha "$sha" --arg run "$run" '.components.server.version=="2.0.0" and .components.server.verified==true and .components.server.source_sha==$sha and .components.server.verified_run_id==$run' component-manifest.json >/dev/null

# Retrieve proof from the same verified run only, rather than searching for another run.
contract="$(sha256sum < "$dir/master/scripts/verify-v2-server.mjs" | cut -d' ' -f1)"
mkdir -p "$dir/v2-proof"
gh run download "$run" --repo "$repo" --name "v2-contract-$digest-$contract" --dir "$dir/v2-proof"
proof="$dir/v2-proof/v2-contract-proof.json"
jq -e --arg digest "$digest" --arg image "$image" --arg contract "$contract" --arg run "$run" --arg sha "$sha" '
  .schema==2 and .verified==true and .server_digest==$digest and .image==$image and .contract_digest==$contract
  and .verified_run_id==$run and .sealed_run_id==$run and .verified_source_sha==$sha and .verification_mode=="final_candidate"
' "$proof" >/dev/null
for pair in "evidence_sha256:v2-contract.json" "compose_sha256:docker-compose.v2.yml" "local_overlay_sha256:docker-compose.v2.local.yml"; do
  field="${pair%%:*}"; file="${pair#*:}"
  [[ "$(jq -er --arg field "$field" '.[$field]' "$proof")" == "$(sha256sum < "$dir/v2-proof/$file" | cut -d' ' -f1)" ]]
done
jq -e '.contract=="notifier-v2" and .version=="2.0.0" and .clean_start==true and .connection_isolation==true and .concurrent_sends==12 and .idempotent_replay==true' "$dir/v2-proof/v2-contract.json" >/dev/null
(cd "$dir/master" && node scripts/release/render-v2-compose.mjs "$image" "$dir/expected-compose.yml")
cmp "$dir/expected-compose.yml" "$dir/v2-proof/docker-compose.v2.yml"
cmp "$dir/master/docker-compose.v2.local.yml" "$dir/v2-proof/docker-compose.v2.local.yml"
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
cp component-manifest.json "$out/"
jq -n --arg image "$image" --arg tag "$stable" --arg sha "$sha" --arg run "$run" '{image:$image,stable_tag:$tag,source_sha:$sha,verified_run_id:$run,production_deployed:false,github_release_created:false}' > "$out/publication.json"
echo "Verified Docker image published: $image ($stable). No deployment or GitHub Release."
