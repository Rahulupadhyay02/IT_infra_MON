#!/bin/sh
# Restore only into a newly created throwaway database, never the active database.
set -eu
archive=${1:?Usage: sh scripts/verify-restore.sh FILE.dump}
test -s "$archive"
db="restore_check_$(date +%s)_$$"
pg() { docker compose exec -T postgres "$@"; }
pg createdb -U postgres "$db"
trap 'pg dropdb -U postgres "$db"' EXIT
pg pg_restore -U postgres -d "$db" --no-owner --exit-on-error --single-transaction < "$archive"
pg psql -X -v ON_ERROR_STOP=1 -U postgres -d "$db" <<'SQL'
SELECT count(*) AS samples, max(captured) AS last_capture FROM samples;
SELECT count(*) AS servers FROM monitor_state;
SELECT delivery, count(*) FROM notifications GROUP BY delivery;
DO $$
BEGIN
  IF EXISTS (
      SELECT 1 FROM (SELECT host, max(captured) AS last_time FROM samples GROUP BY host) s
      FULL JOIN monitor_state m ON m.host=s.host
      WHERE m.captured IS DISTINCT FROM s.last_time
  ) THEN
    RAISE EXCEPTION 'Sample and host state mismatch';
  END IF;
END $$;
SQL
