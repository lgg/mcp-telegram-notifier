#!/usr/bin/env bash
set -euo pipefail
: "${ANDROID_CERT_SHA256:?Missing pinned signing certificate fingerprint}"
apk="$1"
tool="$(find "$ANDROID_HOME/build-tools" -type f -name apksigner | sort -V | tail -n 1)"
[[ -n "$tool" ]]
actual="$("$tool" verify --verbose --print-certs "$apk" | awk -F': ' '/Signer #1 certificate SHA-256 digest/{print $2}')"
[[ "$actual" == "$ANDROID_CERT_SHA256" ]] || { echo "APK certificate mismatch" >&2; exit 1; }
