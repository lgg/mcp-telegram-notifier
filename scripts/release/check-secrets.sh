#!/usr/bin/env bash
set -euo pipefail
pattern='-----BEGIN (RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----|gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,}|[0-9]{8,12}:[A-Za-z0-9_-]{35}'
commits="$(git rev-list --all HEAD)"
[[ -n "$commits" ]]
while IFS= read -r commit; do
  if git grep -I -q -E -e "$pattern" "$commit" -- . ':!scripts/release/check-secrets.sh'; then
    echo "Potential secret in commit $commit; review privately." >&2; exit 1
  else
    status=$?
    if [[ "$status" != 1 ]]; then
      echo "Secret scan failed in commit $commit (git grep exit $status)." >&2; exit 1
    fi
  fi
done <<< "$commits"
