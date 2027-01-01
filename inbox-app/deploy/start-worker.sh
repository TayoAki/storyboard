#!/bin/sh
# The worker starts once the web app has prepared the database.
set -e
cd "$(dirname "$0")/.."
until [ "$(psql "$DATABASE_URL" -qAtc "select count(*) from schema_migrations" 2>/dev/null || echo 0)" -ge "$(ls packages/db/migrations/*.sql | wc -l)" ]; do echo "Waiting for the database"; sleep 2; done
exec node --import tsx apps/worker/src/index.ts
