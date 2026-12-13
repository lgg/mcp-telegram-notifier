#!/usr/bin/env bash
set -euo pipefail
: "${ANDROID_CERT_SHA256:?Missing pinned signing certificate fingerprint}"
[[ "$ANDROID_CERT_SHA256" =~ ^[a-f0-9]{64}$ ]]
apk="$1"
tool="${ANDROID_HOME:?Missing Android SDK}/build-tools/36.0.0/apksigner"
[[ -x "$tool" && -f "$apk" ]]
report="$("$tool" verify --verbose --print-certs "$apk")"
actual="$(awk -F': ' '/^Signer #[0-9]+ certificate SHA-256 digest:/{print $2}' <<< "$report")"
[[ "$actual" == "$ANDROID_CERT_SHA256" ]] || { echo "APK certificate mismatch or unexpected signer count" >&2; exit 1; }
