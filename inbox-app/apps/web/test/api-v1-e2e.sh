#!/usr/bin/env bash
# An end-to-end walk through the developer API with curl, against a running
# development server and worker. It is also a worked example of the API.
#
#   Terminal 1:  cd apps/web && DATABASE_URL=... pnpm next dev --port 3000
#   Terminal 2:  DATABASE_URL=... MAIL_PROVIDER=sandbox pnpm dev:worker
#   Terminal 3:  BASE_URL=http://localhost:3000 apps/web/test/api-v1-e2e.sh
#
# Needs curl and jq, and a sandbox account (pnpm seed). It signs in with the
# development sign-in, as SEED_EMAIL or the seed's default address. The key is made through
# the signed-in route of the developers screen; everything after that uses
# only the key. It cleans up after itself: the rule is deleted and the key
# revoked. Exits non-zero at the first step that does not behave as documented.
set -euo pipefail

BASE_URL="${BASE_URL:-http://localhost:3000}"
API="$BASE_URL/api/v1"
RUN="e2e$(date +%s)"
BODY="$(mktemp)"; JAR="$(mktemp)"
trap 'rm -f "$BODY" "$JAR"' EXIT
# For the routes a signed-in person uses: the session cookie, and the site the request comes from.
SESSION=(-b "$JAR" -H "Origin: $BASE_URL")

step() { printf '\n== %s\n' "$*"; }
fail() { printf 'FAILED: %s\n' "$*" >&2; printf 'last answer: %s\n' "$(cat "$BODY")" >&2; exit 1; }
# req <expected status> <curl arguments...>: runs curl, keeps the body in $BODY, checks the status.
req() {
  local want="$1"; shift
  local got
  got="$(curl -sS -o "$BODY" -w '%{http_code}' "$@")"
  [ "$got" = "$want" ] || fail "expected HTTP $want, got $got for: $*"
}
expect() { [ "$(jq -r "$1" "$BODY")" = "$2" ] || fail "expected $1 to be '$2', got '$(jq -r "$1" "$BODY")'"; }

step "Sign in"
req 200 -c "$JAR" -H "Origin: $BASE_URL" -H 'Content-Type: application/json' -d "{\"email\":\"${SEED_EMAIL:-you@yourcompany.test}\"}" "$BASE_URL/api/auth/dev"

step "Make a key (signed-in route, as the developers screen does)"
req 200 -X POST "$BASE_URL/api/developers/keys" "${SESSION[@]}" -H 'Content-Type: application/json' \
  -d "{\"name\":\"E2E $RUN\",\"scopes\":[\"read\",\"rules:write\",\"review:write\"]}"
KEY="$(jq -r .token "$BODY")"; KEY_ID="$(jq -r .key.id "$BODY")"
AUTH=(-H "Authorization: Bearer $KEY")
echo "key $KEY_ID made (starts with ${KEY:0:14})"

step "No key, and a wrong key, are refused"
req 401 "$API/account"; expect .error.code missing_credentials
req 401 "$API/account" -H "Authorization: Bearer ${KEY%?}x"; expect .error.code invalid_key

step "Who am I"
req 200 "$API/account" "${AUTH[@]}"
jq -c '{email: .data.email, provider: .data.provider, scopes: .data.key.scopes}' "$BODY"

step "Create a rule that only suggests, twice with one Idempotency-Key"
RULE="{\"name\":\"Quote requests $RUN\",\"conditions\":{\"subject\":\"quote $RUN\"},\"trustLevel\":\"suggest\",\"actions\":[{\"type\":\"reply\",\"params\":{\"body\":\"Thanks, we will send a quote today.\"}}]}"
req 201 -X POST "$API/rules" "${AUTH[@]}" -H "Idempotency-Key: $RUN-create" -H 'Content-Type: application/json' -d "$RULE"
RULE_ID="$(jq -r .data.id "$BODY")"
req 201 -D "$BODY.headers" -X POST "$API/rules" "${AUTH[@]}" -H "Idempotency-Key: $RUN-create" -H 'Content-Type: application/json' -d "$RULE"
expect .data.id "$RULE_ID"
grep -qi '^idempotency-replayed: true' "$BODY.headers" || fail "the retry was not marked as replayed"; rm -f "$BODY.headers"
req 422 -X POST "$API/rules" "${AUTH[@]}" -H "Idempotency-Key: $RUN-create" -H 'Content-Type: application/json' -d '{"name":"Something else"}'
expect .error.code idempotency_key_reused
echo "rule $RULE_ID made once"

step "The web app's rule checks apply: an unknown trust level is refused"
req 400 -X POST "$API/rules" "${AUTH[@]}" -H 'Content-Type: application/json' -d "$(echo "$RULE" | jq -c '.name = "Bad" | .trustLevel = "always"')"
expect .error.code validation_failed; expect '.error.issues[0].path' trustLevel

step "Deliver two emails to the sandbox mailbox (development only) and wait for the worker"
req 200 -X POST "$BASE_URL/api/ingest/sandbox" "${SESSION[@]}" -H 'Content-Type: application/json' -d "{\"from\":\"dana@acme.test\",\"subject\":\"Quote $RUN please\",\"body\":\"Could you send a quote?\"}"
req 200 -X POST "$BASE_URL/api/ingest/sandbox" "${SESSION[@]}" -H 'Content-Type: application/json' -d "{\"from\":\"billing@shop.test\",\"subject\":\"Your receipt $RUN\",\"body\":\"Thanks for your order.\"}"
ACTION=""
for _ in $(seq 1 30); do
  req 200 "$API/review?limit=100" "${AUTH[@]}"
  ACTION="$(jq -r --arg rule "$RULE_ID" '[.data[] | select(.ruleId == $rule)][0].id // empty' "$BODY")"
  [ -n "$ACTION" ] && break
  sleep 1
done
[ -n "$ACTION" ] || fail "no action reached the review queue within 30 seconds (is the worker running?)"
jq -c --arg id "$ACTION" '.data[] | select(.id == $id) | {id, type, fromEmail, askReason}' "$BODY"

step "The recipient cannot be changed; the text can"
req 400 -X POST "$API/review/$ACTION/approve" "${AUTH[@]}" -H 'Content-Type: application/json' -d '{"edited":{"to":"someone@else.test"}}'
expect .error.code recipient_not_editable
req 200 -X POST "$API/review/$ACTION/approve" "${AUTH[@]}" -H "Idempotency-Key: $RUN-approve" -H 'Content-Type: application/json' -d '{"edited":{"body":"Thanks, a quote is on its way."}}'
expect .data.outcome approved
req 200 -X POST "$API/review/$ACTION/approve" "${AUTH[@]}"
expect .data.outcome already_approved

step "The decision shows that the approval came through this key"
req 200 "$API/activity?q=Quote%20$RUN" "${AUTH[@]}"
DECISION="$(jq -r '.data[0].id' "$BODY")"
for _ in $(seq 1 20); do
  req 200 "$API/activity/$DECISION" "${AUTH[@]}"
  [ "$(jq -r '.data.actions[0].status' "$BODY")" = applied ] && break
  sleep 1
done
expect '.data.events[0].apiKeyId' "$KEY_ID"
# A reply goes to the sender of the email; the approval changed only its text.
expect '.data.fromEmail' dana@acme.test
expect '.data.actions[0].params.to // "not set"' 'not set'
expect '.data.actions[0].params.body' 'Thanks, a quote is on its way.'
jq -c '{status: .data.actions[0].status, replyTo: .data.fromEmail, body: .data.actions[0].params.body, by: .data.events[0].actor}' "$BODY"

step "Undo a reversible action; a sent email cannot be undone"
req 409 -X POST "$API/actions/$ACTION/undo" "${AUTH[@]}"; expect .error.code not_undoable
UNDOABLE=""
for _ in $(seq 1 30); do
  req 200 "$API/activity?undoable=true&q=receipt%20$RUN" "${AUTH[@]}"
  UNDOABLE="$(jq -r '[.data[].actions[] | select(.undoable)][0].id // empty' "$BODY")"
  [ -n "$UNDOABLE" ] && break
  sleep 1
done
[ -n "$UNDOABLE" ] || fail "the receipt was not handled within 30 seconds"
req 202 -X POST "$API/actions/$UNDOABLE/undo" "${AUTH[@]}" -H "Idempotency-Key: $RUN-undo"
expect .data.outcome undo_requested

step "Page through activity two at a time"
CURSOR=""; SEEN=0
for _ in 1 2 3; do
  req 200 "$API/activity?limit=2${CURSOR:+&cursor=$CURSOR}" "${AUTH[@]}"
  SEEN=$((SEEN + $(jq '.data | length' "$BODY")))
  CURSOR="$(jq -r '.nextCursor // empty' "$BODY")"
  [ -n "$CURSOR" ] || break
done
echo "read $SEEN decisions"

step "Senders and insights"
req 200 "$API/senders?limit=5" "${AUTH[@]}"; jq -c '[.data[] | {email, total}]' "$BODY"
req 200 "$API/insights?days=7" "${AUTH[@]}"; jq -c '{period: .data.period, emails: ([.data.days[].total] | add)}' "$BODY"

step "Rate-limit headers are on every answer"
curl -sS -o /dev/null -D - "$API/account" "${AUTH[@]}" | grep -i '^ratelimit-' || fail "no rate-limit headers"

step "Clean up: delete the rule, revoke the key, and see the key refused"
req 200 -X DELETE "$API/rules/$RULE_ID" "${AUTH[@]}" -H "Idempotency-Key: $RUN-delete"
req 200 "$BASE_URL/api/developers/keys/$KEY_ID/requests" "${SESSION[@]}"
echo "the key made $(jq '.requests | length' "$BODY") logged requests"
req 200 -X DELETE "$BASE_URL/api/developers/keys/$KEY_ID" "${SESSION[@]}"
req 401 "$API/account" "${AUTH[@]}"; expect .error.code key_revoked

printf '\nAll steps passed.\n'
