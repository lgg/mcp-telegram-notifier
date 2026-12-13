#!/usr/bin/env bash
set -euo pipefail
umask 077
repo=lgg/mcp-telegram-notifier
environment=android-release
: "${NOTIFIER_SIGNING_RECOVERY:?Set NOTIFIER_SIGNING_RECOVERY to a private, backed-up directory outside the repository}"
command -v gh >/dev/null
command -v keytool >/dev/null
command -v openssl >/dev/null
mkdir -p "$NOTIFIER_SIGNING_RECOVERY"
chmod 700 "$NOTIFIER_SIGNING_RECOVERY"
cd "$NOTIFIER_SIGNING_RECOVERY"
if ! mkdir .bootstrap-lock 2>/dev/null; then echo "Signing bootstrap already running or locked; inspect recovery state." >&2; exit 1; fi
trap 'rmdir .bootstrap-lock' EXIT
gh auth status >/dev/null 2>&1
gh api "repos/$repo/environments/$environment" --silent
gh api "repos/$repo/environments/$environment/secrets/public-key" --silent
existing="$(gh secret list --repo "$repo" --env "$environment" --json name --jq '.[].name')"
required=(ANDROID_KEYSTORE_B64 ANDROID_KEYSTORE_PASSWORD ANDROID_KEY_ALIAS ANDROID_KEY_PASSWORD ANDROID_CERT_SHA256)
count=0
for name in "${required[@]}"; do if grep -Fxq "$name" <<< "$existing"; then count=$((count+1)); fi; done
if [[ "$count" == 5 ]]; then echo "Existing protected signing identity retained; verify its certificate in the release preflight."; exit 0; fi
if [[ "$count" != 0 && ! -s notifier.p12 ]]; then echo "Partial secret set without recovery key; refuse to replace identity." >&2; exit 1; fi
probe="ANDROID_SIGNING_BOOTSTRAP_PROBE_$(openssl rand -hex 8 | tr a-z A-Z)"
openssl rand -hex 16 | gh secret set "$probe" --repo "$repo" --env "$environment"
gh secret delete "$probe" --repo "$repo" --env "$environment"
if [[ ! -s notifier.p12 ]]; then
  [[ "$count" == 0 ]] || exit 1
  [[ ! -e password ]] || { echo "Incomplete recovery directory; refuse to overwrite." >&2; exit 1; }
  openssl rand -hex 32 > password
  export NOTIFIER_KS_PASSWORD="$(cat password)"
  keytool -genkeypair -keystore notifier.p12 -storetype PKCS12 -storepass:env NOTIFIER_KS_PASSWORD -keypass:env NOTIFIER_KS_PASSWORD -alias notifier -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=MCP Notifier" >/dev/null 2>&1
  unset NOTIFIER_KS_PASSWORD
fi
[[ -s password ]] || { echo "Missing recovery password." >&2; exit 1; }
export NOTIFIER_KS_PASSWORD="$(cat password)"
fingerprint="$(keytool -exportcert -keystore notifier.p12 -storepass:env NOTIFIER_KS_PASSWORD -alias notifier | openssl dgst -sha256 -r | cut -d' ' -f1)"
unset NOTIFIER_KS_PASSWORD
[[ "$fingerprint" =~ ^[a-f0-9]{64}$ ]] || exit 1
if [[ -f certificate.sha256 && "$(cat certificate.sha256)" != "$fingerprint" ]]; then echo "Recovery fingerprint mismatch." >&2; exit 1; fi
printf '%s\n' "$fingerprint" > certificate.sha256
base64 -w0 notifier.p12 | gh secret set ANDROID_KEYSTORE_B64 --repo "$repo" --env "$environment"
gh secret set ANDROID_KEYSTORE_PASSWORD --repo "$repo" --env "$environment" < password
printf notifier | gh secret set ANDROID_KEY_ALIAS --repo "$repo" --env "$environment"
gh secret set ANDROID_KEY_PASSWORD --repo "$repo" --env "$environment" < password
gh secret set ANDROID_CERT_SHA256 --repo "$repo" --env "$environment" < certificate.sha256
echo "Signing identity provisioned. Preserve the private recovery directory."
