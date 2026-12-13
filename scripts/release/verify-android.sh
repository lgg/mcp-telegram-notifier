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
# Verify artifact identity and version as well as cryptographic signing.
aapt="$ANDROID_HOME/build-tools/36.0.0/aapt"
[[ -x "$aapt" ]]
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
gradle="$root/android/app/build.gradle.kts"
version="$(sed -nE 's/^[[:space:]]*versionName[[:space:]]*=[[:space:]]*"([0-9]+\.[0-9]+\.[0-9]+)"[[:space:]]*$/\1/p' "$gradle")"
code="$(sed -nE 's/^[[:space:]]*versionCode[[:space:]]*=[[:space:]]*([0-9]+)[[:space:]]*$/\1/p' "$gradle")"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "$code" =~ ^[0-9]+$ ]]
badging="$("$aapt" dump badging "$apk")"
grep -Fq "package: name='space.mcpnotifier' versionCode='$code' versionName='$version'" <<< "$badging" || { echo "APK package or version mismatch" >&2; exit 1; }
