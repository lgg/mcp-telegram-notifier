#!/usr/bin/env bash
set -euo pipefail
umask 077
volume="${1:?Pass the exact Redis volume name from the storage inventory}"
[[ "$volume" =~ ^[A-Za-z0-9_-]+$ ]]
root=/var/backups/mcp-telegram-notifier
install -d -m 700 "$root"
mapfile -t ids < <(docker ps --filter "volume=$volume" --format '{{.ID}}')
[[ ${#ids[@]} -eq 1 ]] || { echo "Expected exactly one running Redis volume owner" >&2; exit 1; }
cid="${ids[0]}"
[[ "$(docker inspect --format '{{range .Mounts}}{{if eq .Name "'"$volume"'"}}{{.Destination}}{{end}}{{end}}' "$cid")" == /data ]]
[[ "$(docker exec "$cid" redis-cli --raw PING)" == PONG ]]
image="$(docker inspect --format '{{.Image}}' "$cid")"
[[ "$image" =~ ^sha256:[a-f0-9]{64}$ ]]
dir="$(mktemp -d "$root/recovery-XXXXXXXX")"
temp="$(docker exec "$cid" mktemp /tmp/notifier-recovery-XXXXXXXX)"
clone=""
cleanup(){
  if [[ -n "$clone" ]]; then docker rm -f "$clone" >/dev/null 2>&1 || true; fi
  docker exec "$cid" rm -f -- "$temp" >/dev/null 2>&1 || true
}
trap cleanup EXIT
[[ "$temp" =~ ^/tmp/notifier-recovery-[A-Za-z0-9]+$ ]]
docker exec "$cid" sh -c 'umask 077; redis-cli --rdb "$1"' sh "$temp" >/dev/null
docker cp "$cid:$temp" "$dir/dump.rdb" >/dev/null
chmod 600 "$dir/dump.rdb"
[[ -s "$dir/dump.rdb" ]]
docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --user 0:0 --mount "type=bind,src=$dir,dst=/snapshot,readonly" --entrypoint redis-check-rdb "$image" /snapshot/dump.rdb >/dev/null
clone="$(docker run -d --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --user 0:0 --tmpfs /tmp:rw,noexec,nosuid,size=32m --mount "type=bind,src=$dir,dst=/snapshot,readonly" --entrypoint redis-server "$image" --port 0 --unixsocket /tmp/recovery.sock --dir /snapshot --dbfilename dump.rdb --appendonly no --save '' --protected-mode yes)"
[[ "$clone" =~ ^[a-f0-9]{64}$ ]]
ready=false
for ((i=0;i<60;i++)); do
  if [[ "$(docker exec "$clone" redis-cli -s /tmp/recovery.sock --raw PING 2>/dev/null || true)" == PONG ]]; then ready=true; break; fi
  sleep 1
done
[[ "$ready" == true ]]
keys="$(docker exec "$clone" redis-cli -s /tmp/recovery.sock --raw DBSIZE)"
[[ "$keys" =~ ^[0-9]+$ && "$keys" -gt 0 ]]
[[ "$(docker exec "$clone" redis-cli -s /tmp/recovery.sock --raw INFO persistence | tr -d '\r' | grep -Fx 'loading:0')" == loading:0 ]]
sha="$(sha256sum "$dir/dump.rdb" | cut -d' ' -f1)"
printf 'verified_at=%s\nvolume=%s\nsnapshot_sha256=%s\nrdb_check=passed\nisolated_restore=passed\nrestored_keys=%s\nprivate_backup_directory=%s\n' "$(date -u +%FT%TZ)" "$volume" "$sha" "$keys" "$dir" | tee "$dir/evidence.txt"
