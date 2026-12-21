#!/bin/sh
# Write to a new file only. pg_dump takes a consistent database snapshot.
set -eu
umask 077
target=${1:?Usage: sh scripts/backup.sh NEW_FILE.dump}
temp=$(mktemp "$target.partial.XXXXXX")
trap 'rm -f "$temp"' EXIT
docker compose exec -T postgres pg_dump -U monitor -d monitoring -Fc > "$temp"
docker compose exec -T postgres pg_restore --list < "$temp" > /dev/null
ln "$temp" "$target"
printf 'Backup stored at %s\n' "$target"
