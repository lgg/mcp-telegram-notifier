#!/usr/bin/env bash
# Manual, isolated source integration only. Not a release or CI proof.
set -euo pipefail
expected="${1:-}"
[[ "$expected" =~ ^[a-f0-9]{40}$ ]] || { echo "Usage: $0 <exact candidate commit SHA>" >&2; exit 2; }
root="$(git rev-parse --show-toplevel)"
actual="$(git -C "$root" rev-parse --verify "$expected^{commit}")"
[[ "$actual" == "$expected" ]] || { echo "Candidate commit mismatch." >&2; exit 2; }
git -C "$root" cat-file -e "$expected:scripts/smoke-companions.mjs"
git -C "$root" cat-file -e "$expected:scripts/release/verify-legacy-tools.mjs"
command -v docker >/dev/null || { echo "Docker Engine is required." >&2; exit 2; }
docker info >/dev/null
node_image=node:22.16.0-bookworm
redis_image=redis:7-alpine
for image in "$node_image" "$redis_image"; do
  docker image inspect "$image" >/dev/null 2>&1 || docker pull "$image"
done
# Random names, no production service, no host ports, no host mounts or ENV.
name="notifier-audit-$(date +%s)-$$-$RANDOM"
net="$name-net"
volume="$name-work"
prep="$name-prepare"
redis="$name-redis"
testbox="$name-test"
network_created=0
volume_created=0
cleanup() {
  local status=$?
  trap - EXIT INT TERM
  docker rm -f "$testbox" "$prep" "$redis" >/dev/null 2>&1 || true
  if [[ "$network_created" == 1 ]]; then docker network rm "$net" >/dev/null || { echo "Cleanup required: $net" >&2; status=1; }; fi
  if [[ "$volume_created" == 1 ]]; then docker volume rm "$volume" >/dev/null || { echo "Cleanup required: $volume" >&2; status=1; }; fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
docker volume create "$volume" >/dev/null
volume_created=1
docker network create --internal "$net" >/dev/null
network_created=1
echo "AUDIT_SOURCE $expected $(git -C "$root" rev-parse "$expected^{tree}")"
for image in "$node_image" "$redis_image"; do
  docker image inspect --format 'AUDIT_IMAGE {{.Id}}' "$image"
done
# Only registry preparation uses the default network. Archive includes the
# exact tracked commit, never .git, local .env, untracked data or credentials.
git -C "$root" archive "$expected" | docker run --rm -i --name "$prep" \
  --mount "type=volume,source=$volume,target=/work" --workdir /work \
  "$node_image" bash -euo pipefail -c '
    tar -xf -
    test "$(node --version)" = v22.16.0
    node scripts/release/validate-lockfile.mjs
    npm ci --no-audit --no-fund
    '
docker run --rm -d --name "$redis" --network "$net" --network-alias redis \
  "$redis_image" redis-server --save "" --appendonly no >/dev/null
ready=0
for ((attempt=0;attempt<30;attempt++)); do
  if [[ "$(docker exec "$redis" redis-cli ping 2>/dev/null || true)" == PONG ]]; then ready=1; break; fi
  sleep 1
done
[[ "$ready" == 1 ]] || { echo "Isolated Redis did not become ready." >&2; exit 1; }
# Both existing suites use fixture OAuth, an ephemeral Redis namespace and
# local mock Bot API. Internal Docker network blocks external provider traffic.
# No GitHub Actions dispatch, app build, release, deploy, or native rebuild.
docker run --rm --name "$testbox" --network "$net" \
  --mount "type=volume,source=$volume,target=/work" --workdir /work \
  --env REDIS_URL=redis://redis:6379/0 --env REPLY_ASR_ENABLED=false \
  "$node_image" timeout --signal=TERM --kill-after=15s 20m bash -euo pipefail -c '
    node scripts/smoke-companions.mjs
    node scripts/release/verify-legacy-tools.mjs
    '
echo "AUDIT_SOURCE_INTEGRATION_PASS $expected (not a sealed release proof)"
