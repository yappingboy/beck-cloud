#!/usr/bin/env bash
# API-Key / JWT Auth Enforcement Test — Phase 5 (card 1f3696e6)
#
# End-to-end proof for the auth-micro v2 contract on a live paid-tier route:
#   valid API keys pass · invalid rejected · expired rejected ·
#   JWTs (stored in Redis) pass per-request · revocation kills both forms.
#
# Redis-outage behavior (503 storage_unavailable, fail closed) is covered by
# unit/integration tests (`go test ./...` in apps-source/tools/auth-service)
# and a standalone-pod chaos check — see docs in the service README. We do
# NOT kill shared identity Redis here.
#
# Usage: ADMIN_TOKEN=*** ./apikey-auth-test.sh [admin-host] [paid-host] [paid-path]
#   admin-host default auth.tools.becklab.cloud (IP-allowlisted)
#   paid-host  default dns.tools.becklab.cloud  (behind auth-micro-paid)
#   paid-path  default /healthz
#
# For port-forward runs: ADMIN_TOKEN=*** ./apikey-auth-test.sh \
#   http://localhost:8080 http://localhost:8081 /healthz   (svc/auth-micro x2)
set -u

ADMIN_HOST="${1:-https://auth.tools.becklab.cloud}"
PAID_HOST="${2:-https://dns.tools.becklab.cloud}"
PAID_PATH="${3:-/healthz}"
ADMIN="${ADMIN_TOKEN:-}"
TOKFILE="$HOME/.openclaw/workspace/beck-cloud/secrets/auth-micro-admin-token.txt"
[ -z "$ADMIN" ] && [ -f "$TOKFILE" ] && ADMIN="$(cat "$TOKFILE")"
: "${ADMIN:?set ADMIN_TOKEN or provide secrets/auth-micro-admin-token.txt}"
[ -f "$HOME/.openclaw/workspace/beck-cloud/secrets/auth-micro-admin-token.txt" ] && ADMIN="${ADMIN:-$(cat "$HOME/.openclaw/workspace/beck-cloud/secrets/auth-micro-admin-token.txt")}"

PASS=0; FAIL=0
check() { # <desc> <want> <got>
  if [ "$2" = "$3" ]; then PASS=$((PASS+1)); echo "PASS  $1 ($3)";
  else FAIL=$((FAIL+1)); echo "FAIL  $1 (want $2, got $3)"; fi
}
code()  { curl -sk -o /dev/null --max-time 15 -w '%{http_code}' "$@"; }
hdr()   { local NAME="$1"; shift; local h; h=$(curl -sk --max-time 15 -D - -o /dev/null "$@" 2>/dev/null | tr -d '\r' | awk -v H="$NAME:" 'tolower($1)==tolower(H){print $2; exit}'); echo "${h:-none}"; }

echo "== API-key auth test — admin=$ADMIN_HOST paid=$PAID_HOST$PAID_PATH"
echo

# 0. baseline: no credentials -> 401 missing_credentials (per-request validation)
check "paid route w/o credentials -> 401" 401 "$(code "$PAID_HOST$PAID_PATH")"
check "  X-Auth-Error" missing_credentials "$(hdr X-Auth-Error -H 'X-API-Key;' "$PAID_HOST$PAID_PATH" -o /dev/null)"

# 1. invalid key -> 401 invalid_key
check "invalid key -> 401" 401 "$(code -H 'X-API-Key: bkl_0123456789abcdef0123456789abcdef01234567' "$PAID_HOST$PAID_PATH")"

# 2. admin API requires the admin token
check "create key w/o admin token -> 401" 401 "$(code -X POST "$ADMIN_HOST/api/v1/keys" -d '{"userId":"probe"}')"

# 3. create a valid key
CREATED=$(curl -sk --max-time 15 -X POST "$ADMIN_HOST/api/v1/keys" \
  -H "Authorization: Bearer $ADMIN" -H 'Content-Type: application/json' \
  -d '{"userId":"e2e-probe","tier":"pro","note":"apikey-auth-test"}')
KEY=$(echo "$CREATED" | sed -n 's/.*"apiKey":"\([^"]*\)".*/\1/p')
KEYID=$(echo "$CREATED" | sed -n 's/.*"keyId":"\([^"]*\)".*/\1/p')
if [ -n "$KEY" ] && [ -n "$KEYID" ]; then check "create API key via admin API" yes yes
else echo "FAIL  create API key: $CREATED"; exit 1; fi

check "valid API key -> 200" 200 "$(code -H "X-API-Key: $KEY" "$PAID_HOST$PAID_PATH")"
# Identity headers: Traefik ForwardAuth semantics = on 2xx the auth response
# headers (X-User-Id/X-User-Tier/X-Key-Id/X-Quota-Remaining) are attached to
# the REQUEST forwarded to the backend service (standard ForwardAuth
# consumer model), while on 4xx/503 X-Auth-Error is returned to the CLIENT.
# Client-visible rejection header verified via the edge above; identity
# headers verified on the auth service's own /auth response:
check "auth svc /auth X-User-Id"        e2e-probe "$(hdr X-User-Id -H "X-API-Key: $KEY" "$ADMIN_HOST/auth")"
check "auth svc /auth X-User-Tier"      pro       "$(hdr X-User-Tier -H "X-API-Key: $KEY" "$ADMIN_HOST/auth")"
check "auth svc /auth X-Quota-Remaining present" yes   "$(hdr X-Quota-Remaining -H "X-API-Key: $KEY" "$ADMIN_HOST/auth" | sed 's/^[0-9-]\+$/yes/;s/^none$/no/')"

# 4. JWT flow: exchange key for JWT (stored in Redis), then use Bearer
JWT=$(curl -sk --max-time 15 -X POST "$ADMIN_HOST/api/v1/validate" \
  -H 'Content-Type: application/json' -d "{\"apiKey\":\"$KEY\"}" | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')
if [ -n "$JWT" ]; then check "issue JWT via /api/v1/validate" yes yes; else echo "FAIL  JWT issuance"; exit 1; fi
check "valid JWT -> 200" 200 "$(code -H "Authorization: Bearer $JWT" "$PAID_HOST$PAID_PATH")"
check "forged JWT -> 401" 401 "$(code -H "Authorization: Bearer ${JWT}x" "$PAID_HOST$PAID_PATH")"

# 5. expired key -> 401 expired
PAST=$(date -u -d '-1 hour' +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -v-1H +%Y-%m-%dT%H:%M:%SZ)
EXP_CREATED=$(curl -sk --max-time 15 -X POST "$ADMIN_HOST/api/v1/keys" \
  -H "Authorization: Bearer $ADMIN" -H 'Content-Type: application/json' \
  -d "{\"userId\":\"e2e-probe\",\"tier\":\"pro\",\"expiry\":\"$PAST\"}")
EXPKEY=$(echo "$EXP_CREATED" | sed -n 's/.*"apiKey":"\([^"]*\)".*/\1/p')
[ -n "$EXPKEY" ] && check "expired key -> 401" 401 "$(code -H "X-API-Key: $EXPKEY" "$PAID_HOST$PAID_PATH")" \
  || { echo "FAIL  expired key creation: $EXP_CREATED"; FAIL=$((FAIL+1)); }

# 6. revoke -> both credential forms rejected (identity cache <= 3s)
curl -sk --max-time 15 -o /dev/null -X POST "$ADMIN_HOST/api/v1/keys/$KEYID/revoke" -H "Authorization: Bearer $ADMIN"
sleep 5
check "revoked API key -> 401" 401 "$(code -H "X-API-Key: $KEY" "$PAID_HOST$PAID_PATH")"
check "revoked JWT -> 401" 401 "$(code -H "Authorization: Bearer $JWT" "$PAID_HOST$PAID_PATH")"

echo
echo "== RESULT: $PASS passed, $FAIL failed"
exit $((FAIL > 0))
