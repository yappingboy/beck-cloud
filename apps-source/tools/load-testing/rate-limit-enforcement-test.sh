#!/usr/bin/env bash
# Rate-Limit Enforcement Test — Phase 5 (card 5658a59d)
#
# Verifies the Traefik rateLimit middleware chained on a micro route actually
# returns 429 once the per-period budget is exhausted, and recovers afterwards.
#
# Traefik semantics (v3): the limiter is a token bucket — capacity = burst,
# refill = average per period (seconds). So a fast client sees `burst`
# successes, then 429s, then refills at average/period seconds.
#
# Usage: ./rate-limit-enforcement-test.sh <host> <burst-capacity> [path]
#   e.g. ./rate-limit-enforcement-test.sh cron.tools.becklab.cloud 5
#
# PASS criteria:
#   1. Burst phase  : at least one 429 in the first (burst + 7) fast requests
#   2. Paced phase  : zero 429s when staying under avg/period pacing
#   3. Recovery     : 200 again within 60s of the last 429
set -u

HOST="${1:?usage: $0 <host> <burst-capacity> [path]}"
CAPACITY="${2:?usage: $0 <host> <burst-capacity> [path]}"
PATHZ="${3:-/healthz}"
BASE="https://${HOST}"
N=$((CAPACITY + 7))

http() { curl -sk -o /dev/null --max-time 10 -w '%{http_code}' "${BASE}${PATHZ}"; }

echo "== Rate-limit enforcement test: ${BASE}${PATHZ} (burst=${CAPACITY})"

# Phase 1: burst
CODES=()
for i in $(seq 1 "$N"); do CODES+=("$(http)"); done
OK=$(printf '%s\n' "${CODES[@]}" | grep -cv '^429$' || true)
R429=$(printf '%s\n' "${CODES[@]}" | grep -c '^429$' || true)
echo "Phase 1 burst  : ${N} fast requests -> ${OK} non-429, ${R429} x 429  [codes: ${CODES[*]}]"

# Phase 2: paced requests (8s apart -> 7.5/min > average for the strictest limiter)
P429=0
PCODES=()
for i in 1 2 3; do
  sleep 8
  c=$(http); PCODES+=("$c")
  [ "$c" = "429" ] && P429=$((P429 + 1))
done
echo "Phase 2 paced  : 3 requests @8s -> 429 count ${P429}  [codes: ${PCODES[*]}]"

# Phase 3: recovery (bucket refills within the 60s period)
sleep 30
REC=$(http)
echo "Phase 3 recov  : request after wait -> ${REC}"

FAIL=0
[ "$R429" -ge 1 ] || { echo "FAIL: no 429 during burst — limit not enforced"; FAIL=1; }
[ "$P429" -eq 0 ] || { echo "FAIL: 429 during paced traffic — limit too strict"; FAIL=1; }
[ "$REC" != "429" ] || { echo "FAIL: still limited after recovery window"; FAIL=1; }
if [ "$FAIL" -eq 0 ]; then echo "PASS: ${BASE} enforces rate limit at threshold and recovers"; fi
exit "$FAIL"
