#!/usr/bin/env bash
set -euo pipefail
umask 077
repo=lgg/mcp-telegram-notifier
run="$1"
sha="$2"
tag="$3"
[[ "$run" =~ ^[0-9]+$ && "$sha" =~ ^[a-f0-9]{40}$ && "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
# No build/test here; only reuse the sealed artifact from the exact successful dispatch.
gh run view "$run" --repo "$repo" --json conclusion,status,headSha,event,workflowName --jq 'select(.conclusion=="success" and .status=="completed" and .event=="workflow_dispatch" and .workflowName=="Final candidate") | .headSha' | grep -Fxq "$sha"
gh run download "$run" --repo "$repo" --name "verified-release-$sha" --dir "$dir"
cd "$dir"
node --input-type=module - "$sha" "$run" "$tag" <<'NODE'
import {readFileSync,createReadStream} from "node:fs";
import {createHash} from "node:crypto";
const [sha,run,tag]=process.argv.slice(2);
const m=JSON.parse(readFileSync("component-manifest.json","utf8"));
if(m.schema!==1||m.source_sha!==sha||String(m.run_id)!==run)throw Error("Release provenance mismatch.");
for(const name of ["server","android","windows"]){
  const c=m.components[name];
  if(!c.verified||c.version!==tag.slice(1)||!/^[a-f0-9]{64}$/.test(c.digest))throw Error("Unverified or mismatched component "+name);
  if(name==="server")continue;
  const expected=name==="android"?"MCP-Notifier-Android.apk":"MCP-Notifier-Windows-x64-Portable.zip";
  if(c.asset!==expected)throw Error("Unexpected asset name.");
  const h=createHash("sha256");for await(const chunk of createReadStream(expected))h.update(chunk);
  if(h.digest("hex")!==c.sha256)throw Error("Asset checksum mismatch.");
}
NODE
# Never replace a stable tag or existing release.
if gh release view "$tag" --repo "$repo" >/dev/null 2>&1; then echo "Release already exists; refuse overwrite." >&2; exit 1; fi
if gh api "repos/$repo/git/ref/tags/$tag" --silent 2>/dev/null; then echo "Tag already exists; refuse overwrite." >&2; exit 1; fi
gh release create "$tag" --repo "$repo" --target "$sha" --title "MCP Notifier $tag" --draft --notes "Verified candidate $sha; CI run $run." \
  MCP-Notifier-Android.apk MCP-Notifier-Android.apk.sha256 MCP-Notifier-Windows-x64-Portable.zip MCP-Notifier-Windows-x64-Portable.zip.sha256 component-manifest.json
gh release edit "$tag" --repo "$repo" --draft=false --latest
