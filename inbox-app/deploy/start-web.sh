#!/bin/sh
# Brings the database up to date, then starts the web app. With LOAD_SAMPLE_DATA=1 an empty database is filled with the sample mailbox first.
set -e
cd "$(dirname "$0")/.."
until psql "$DATABASE_URL" -qAtc "select 1" >/dev/null 2>&1; do echo "Waiting for the database"; sleep 2; done
if [ "$LOAD_SAMPLE_DATA" = 1 ] && [ "$(psql "$DATABASE_URL" -qAtc "select count(*) from pg_tables where schemaname = 'public'")" = 0 ]; then
  echo "Loading the sample mailbox"
  gunzip -c deploy/sample-data.sql.gz | psql "$DATABASE_URL" -q -1 -v ON_ERROR_STOP=1 >/dev/null
fi
pnpm -s migrate
cd apps/web
exec node_modules/.bin/next start --port "${PORT:-3000}"
