#!/usr/bin/env bash
# Starts a throwaway local Postgres 16 for the database and end-to-end tests
# (port 54329, user postgres, no password). Safe to run again: does nothing
# if it is already running. Not for production: trust auth, local only.
set -euo pipefail
PG_BIN="${PG_BIN:-/usr/lib/postgresql/16/bin}"
BASE="${PG_BASE:-/var/lib/postgresql/beer-test}"
PORT="${PG_PORT:-54329}"

if "$PG_BIN/pg_isready" -q -h 127.0.0.1 -p "$PORT"; then
  echo "Postgres is already running on 127.0.0.1:$PORT"
  exit 0
fi
if [ ! -x "$PG_BIN/initdb" ]; then
  echo "Postgres 16 isn't installed (looked in $PG_BIN). On Debian/Ubuntu: apt-get install -y postgresql-16" >&2
  exit 1
fi

as_pg() { if [ "$(id -u)" = 0 ]; then runuser -u postgres -- "$@"; else "$@"; fi; }

mkdir -p "$BASE"
[ "$(id -u)" = 0 ] && chown postgres:postgres "$BASE"
if [ ! -f "$BASE/data/PG_VERSION" ]; then
  as_pg "$PG_BIN/initdb" -D "$BASE/data" -U postgres --auth=trust --encoding=UTF8 --locale=C.UTF-8 >/dev/null
fi
as_pg "$PG_BIN/pg_ctl" -D "$BASE/data" -l "$BASE/log.txt" -w \
  -o "-p $PORT -k $BASE -c listen_addresses=127.0.0.1 -c fsync=off -c max_connections=200" start >/dev/null
echo "Postgres is running on 127.0.0.1:$PORT (log: $BASE/log.txt)"
