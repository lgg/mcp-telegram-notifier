#!/usr/bin/env bash
set -euo pipefail
repo="$1"
manifest="$2"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
digest="$(jq -r .components.server.digest "$manifest")"
image="$(jq -r .components.server.image "$manifest")"
[[ "$digest" =~ ^[a-f0-9]{64}$ && "$image" =~ ^ghcr\.io/lgg/mcp-telegram-notifier@sha256:[a-f0-9]{64}$ ]]
contract="$( (sha256sum < "$root/scripts/release/verify-legacy-tools.mjs"; sha256sum < "$root/.github/workflows/verify-legacy-tools.yml") | sha256sum | cut -d' ' -f1)"
name="legacy-contract-$digest-$contract"
workflow="$(gh api "repos/$repo/actions/workflows/verify-legacy-tools.yml" --jq .id)"
final_workflow="$(gh api "repos/$repo/actions/workflows/smoke.yml" --jq .id)"
ids="$(gh api "repos/$repo/actions/artifacts?name=$name&per_page=100" --paginate --jq '.artifacts[] | select(.expired==false) | .workflow_run.id')"
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
while IFS= read -r run; do
  [[ "$run" =~ ^[0-9]+$ ]] || continue
  metadata="$(gh api "repos/$repo/actions/runs/$run")"
  if ! jq -e --arg repo "$repo" --arg owner "${repo%%/*}" --argjson workflow "$workflow" --argjson final "$final_workflow" '.status=="completed" and .conclusion=="success" and ((.workflow_id==$workflow and .path==".github/workflows/verify-legacy-tools.yml") or (.workflow_id==$final and .path==".github/workflows/smoke.yml")) and .head_repository.full_name==$repo and .actor.login==$owner and ((.triggering_actor.login // .actor.login)==$owner) and (.head_branch|startswith("release/"))' <<< "$metadata" >/dev/null; then continue; fi
  rm -f "$dir/legacy-contract-proof.json"
  gh run download "$run" --repo "$repo" --name "$name" --dir "$dir"
  jq -e --arg digest "$digest" --arg image "$image" --arg contract "$contract" --arg run "$run" '.schema==1 and .verified==true and .server_digest==$digest and .image==$image and .contract_digest==$contract and .verified_run_id==$run' "$dir/legacy-contract-proof.json" >/dev/null
  if [[ "$(jq -r .workflow_id <<< "$metadata")" == "$final_workflow" ]]; then
    source_sha="$(jq -r .head_sha <<< "$metadata")"
    [[ "$source_sha" =~ ^[a-f0-9]{40}$ ]]
    jq -e --arg run "$run" --arg source "$source_sha" '.verification_mode=="final_candidate" and .sealed_run_id==$run and .verified_source_sha==$source' "$dir/legacy-contract-proof.json" >/dev/null
  fi
  echo "Reuse legacy contract proof from run $run; exact image and contract inputs match."
  exit 0
done <<< "$ids"
echo "Missing verified legacy contract proof for this exact server image and fixture." >&2
exit 1
