#!/usr/bin/env bash
set -euo pipefail
image="${1:?immutable GHCR image required}"
[[ "$image" =~ ^ghcr\.io/lgg/mcp-telegram-notifier@sha256:[a-f0-9]{64}$ ]]
[[ "${image##*:}" != "$(printf '%064d' 0)" ]]
config="$(mktemp -d)"
trap 'rm -rf "$config"' EXIT
docker --config "$config" manifest inspect "$image" >/dev/null
