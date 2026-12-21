#!/bin/sh
# Runs once on a fresh PostgreSQL volume. The API never receives the admin password.
set -eu
psql -X -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv app_password MONITOR_DB_PASSWORD
CREATE ROLE monitor LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'app_password';
GRANT CONNECT ON DATABASE monitoring TO monitor;
GRANT USAGE, CREATE ON SCHEMA public TO monitor;
SQL
