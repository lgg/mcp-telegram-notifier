#!/usr/bin/env bash
set -euo pipefail
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/usr/local/lib/android/sdk}}"
[[ -d "$sdk" ]] || { echo "Android SDK is unavailable at the expected hosted runner path." >&2; exit 1; }
# GitHub Ubuntu 24.04 includes the SDK; sdkmanager is not necessarily on PATH.
if [[ ! -f "$sdk/platforms/android-36/android.jar" || ! -x "$sdk/build-tools/36.0.0/apksigner" || ! -x "$sdk/build-tools/36.0.0/aapt" ]]; then
  manager="$sdk/cmdline-tools/latest/bin/sdkmanager"
  if [[ ! -x "$manager" ]]; then
    manager="$(find "$sdk/cmdline-tools" -type f -path '*/bin/sdkmanager' -print | sort -V | tail -n 1)"
  fi
  [[ -n "$manager" && -x "$manager" ]]
  "$manager" --sdk_root="$sdk" "platforms;android-36" "build-tools;36.0.0"
fi
[[ -f "$sdk/platforms/android-36/android.jar" && -x "$sdk/build-tools/36.0.0/apksigner" && -x "$sdk/build-tools/36.0.0/aapt" ]]
if [[ -n "${GITHUB_ENV:-}" ]]; then printf 'ANDROID_HOME=%s\nANDROID_SDK_ROOT=%s\n' "$sdk" "$sdk" >> "$GITHUB_ENV"; fi
