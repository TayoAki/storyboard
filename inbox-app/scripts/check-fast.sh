#!/usr/bin/env bash
# The same checks as `pnpm check`, run side by side. Test files share a database
# within a group, so each group gets its own: inbox_test_s1 to inbox_test_s6,
# made with `createdb`. For speed, run once in each:
#   alter database <name> set synchronous_commit = off
set -u
cd "$(dirname "$0")/.."
out=$(mktemp -d); trap 'rm -rf "$out"' EXIT
base=${TEST_DATABASE_BASE:-postgres://inbox:inbox@localhost:5432/inbox_test_s}
pids=()
run() { local name=$1; shift; ("$@" >"$out/$name" 2>&1; echo $? >"$out/$name.code") & pids+=($!); }
run boundaries pnpm -s check:boundaries
run typecheck npx tsc -p tsconfig.json --noEmit
run typecheck-web npx tsc -p apps/web --noEmit
run tests-packages env TEST_DATABASE_URL="${base}1" pnpm -s vitest run packages
run tests-worker-1 env TEST_DATABASE_URL="${base}2" pnpm -s vitest run apps/worker --shard=1/2
run tests-worker-2 env TEST_DATABASE_URL="${base}5" pnpm -s vitest run apps/worker --shard=2/2
run tests-web-1 env TEST_DATABASE_URL="${base}3" pnpm -s vitest run apps/web --exclude "**/api-v1-*" --shard=1/2
run tests-web-2 env TEST_DATABASE_URL="${base}6" pnpm -s vitest run apps/web --exclude "**/api-v1-*" --shard=2/2
run tests-api env TEST_DATABASE_URL="${base}4" pnpm -s vitest run apps/web/test/api-v1-
wait "${pids[@]}"
status=0
for name in boundaries typecheck typecheck-web tests-packages tests-worker-1 tests-worker-2 tests-web-1 tests-web-2 tests-api; do
  code=$(cat "$out/$name.code")
  if [ "$code" = 0 ]; then echo "ok   $name $(grep -E '^ +Tests ' "$out/$name" | xargs)"; else status=1; echo "FAIL $name"; grep -vE '^\s*$|✓' "$out/$name" | tail -60; fi
done
exit $status
