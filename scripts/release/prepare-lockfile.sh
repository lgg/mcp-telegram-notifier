#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd -P)"
cd "$root"
node -e 'const [major,minor,patch]=process.versions.node.split(".").map(Number);if(major!==22||minor<16)throw Error("Node 22.16+ required")'
if [[ -f package-lock.json ]]; then
  node scripts/release/validate-lockfile.mjs
  exit 0
fi
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
cp package.json "$tmp/package.json"
# Resolve authentic npm metadata in isolation; a failed network resolution
# cannot leave an incomplete lockfile in the repository.
(
  cd "$tmp"
  npm install --package-lock-only --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org --lockfile-version=3
)
node scripts/release/validate-lockfile.mjs package.json "$tmp/package-lock.json"
[[ ! -e package-lock.json ]]
cp "$tmp/package-lock.json" package-lock.json
echo "Authentic registry lockfile prepared; inspect, audit and commit before dispatch."
