#!/usr/bin/env bash
# Source inside the isolated Android release job. Caller owns cleanup.
set -euo pipefail
umask 077
: "${1:?Dedicated temporary signing directory required}"
[[ -d "$1" && ! -L "$1" && ! -e "$1/notifier.p12" ]] || { echo "Signing directory is invalid or already used" >&2; return 1; }
export ANDROID_KEYSTORE_PATH="$1/notifier.p12"
export ANDROID_KEY_ALIAS=notifier
ANDROID_KEYSTORE_PASSWORD="$(openssl rand -hex 32)" || return 1
export ANDROID_KEYSTORE_PASSWORD
export ANDROID_KEY_PASSWORD="$ANDROID_KEYSTORE_PASSWORD"
if [[ "${GITHUB_ACTIONS:-}" == true ]]; then printf '::add-mask::%s\n' "$ANDROID_KEYSTORE_PASSWORD"; fi
keytool -genkeypair -storetype PKCS12 -keystore "$ANDROID_KEYSTORE_PATH" -alias "$ANDROID_KEY_ALIAS" -keyalg RSA -keysize 3072 -sigalg SHA256withRSA -validity 12000 -dname 'CN=MCP Notifier Sideload' -storepass:env ANDROID_KEYSTORE_PASSWORD -keypass:env ANDROID_KEY_PASSWORD -noprompt >/dev/null 2>&1 || return 1
ANDROID_CERT_SHA256="$(keytool -exportcert -storetype PKCS12 -keystore "$ANDROID_KEYSTORE_PATH" -storepass:env ANDROID_KEYSTORE_PASSWORD -alias "$ANDROID_KEY_ALIAS" | openssl dgst -sha256 -r | cut -d' ' -f1)" || return 1
export ANDROID_CERT_SHA256
[[ "$ANDROID_CERT_SHA256" =~ ^[a-f0-9]{64}$ ]]
