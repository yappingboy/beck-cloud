# auth-micro — API key + JWT auth for micro paid tiers

Lightweight Go service (ForwardAuth backend) that validates credentials on
**every request** to paid-tier micro services
(`cron.tools.becklab.cloud`, `dns.tools.becklab.cloud`) via the
`auth-micro-paid` Traefik middleware. Identity resolution is backed by the
identity-namespace Redis; issued **JWTs are stored in Redis** so revocation
and rotation take effect immediately.

## Endpoints

| Endpoint | Auth | Purpose |
|---|---|---|
| `ANY /auth` | credential | Traefik ForwardAuth per-request validation |
| `POST /api/v1/keys` | admin | create API key (tier, optional expiry, optional quota override) |
| `GET /api/v1/keys?userId=` | admin | list a user's keys (hashes only, raw keys never stored) |
| `POST /api/v1/keys/{keyId}/revoke` | admin | deactivate key + drop its JWT atomically |
| `POST /api/v1/validate` | API key | exchange API key → JWT (rotates: newest JWT wins) |
| `ANY /api/v1/token` | JWT | JSON twin of `/auth` for in-cluster callers |
| `GET /healthz` | — | liveness (Redis-independent — never restart-loop on Redis outage) |
| `GET /readyz` | — | readiness (503 while Redis unreachable) |
| `GET /metrics` | — | Prometheus (`micro_auth_service_*`) |

Credentials for `/auth` (either form):

```
X-API-Key: bkl_…                     # raw API key
Authorization: Bearer <jwt>          # JWT from /api/v1/validate
```

Response contract (matches `docs/reference/security-audit-micro.md`):

* `200` + `X-User-Id`, `X-User-Tier`, `X-Key-Id`, `X-Quota-Remaining` (`-1` = unlimited)
* `401` + `X-Auth-Error: missing_credentials|invalid_key|expired|revoked|invalid_token|quota_exceeded`
* `503` + `X-Auth-Error: storage_unavailable` + `Retry-After: 5`

Header visibility follows Traefik ForwardAuth semantics (verified live
2026-12-03): on **2xx** the identity headers are attached to the request
forwarded to the **backend service** (standard ForwardAuth consumer model —
backends read `X-User-Id`/`X-User-Tier`/`X-Quota-Remaining`); on **4xx/503**
the rejection (including `X-Auth-Error`) is returned to the **client**.

## Redis layout

```
micro:apikeys:{sha256(rawKey)}   APIKey record JSON (raw key never stored)
micro:apikeys:id:{keyId}         keyHash reverse index (revoke)
micro:users:{userId}:keys        set of keyHashes
micro:jwts:{keyId}               currently-valid JWT (TTL = token expiry)
micro:quota:{keyId}:{YYYYMM}     monthly usage counter (TTL 40d)
```

JWT validation per request = HS256 signature + expiry (local), then Redis:
presented token must equal the stored JWT, and the underlying key record must
exist, be active, and be unexpired. Revocation staleness is bounded by the
3 s positive identity cache (`AUTH_CACHE_TTL_SECONDS`).

## Redis outage behavior — defined: FAIL CLOSED

* `/auth` replies **503 `storage_unavailable`** for *both* API keys and JWTs.
  Revocation state lives only in Redis; serving signed-but-unverifiable JWTs
  during an outage could honor revoked/unsubscribed keys, so paid routes
  prefer an honest `503 + Retry-After: 5` over un-verifiable access.
* `/healthz` stays 200 (liveness): pods are not restart-looped by a Redis
  outage.
* `/readyz` returns 503 → pod leaves the Traefik endpoint set → paid routes
  fail fast at the edge (502) instead of queueing.
* Recovery is automatic (go-redis reconnect, readiness flips back). Watch
  `micro_auth_service_redis_up` and `micro_auth_service_auth_checks_total{result="storage_unavailable"}`.

## Admin operations

Admin endpoints require `Authorization: Bearer <admin-token>` (Secret key
`admin-token`; operator copy at `beck-cloud/secrets/auth-micro-admin-token.txt`,
git-ignored). With no token configured the endpoints return
`503 admin_disabled` — safe default, since `auth.tools.becklab.cloud`
exposes them (IP-allowlisted via `micro-ip-whitelist`).

```bash
ADMIN=$(cat secrets/auth-micro-admin-token.txt)
B=https://auth.tools.becklab.cloud   # or: kubectl -n micro port-forward svc/auth-micro 8080

# create (tier: free|starter|builder|pro; expiry optional RFC3339)
curl -s -X POST $B/api/v1/keys -H "Authorization: Bearer $ADMIN" \
  -d '{"userId":"alice","tier":"pro","expiry":"2027-01-01T00:00:00Z"}'

# list / revoke
curl -s "$B/api/v1/keys?userId=alice" -H "Authorization: Bearer $ADMIN"
curl -s -X POST $B/api/v1/keys/<keyId>/revoke -H "Authorization: Bearer $ADMIN"
```

Customers then call their tool with `X-API-Key: bkl_…` (or exchange it via
`POST /api/v1/validate` for a JWT).

## Configuration (env / ConfigMap `auth-micro-config`)

`REDIS_HOST`, `REDIS_PORT`, `REDIS_DB`, `REDIS_PASSWORD_FILE|REDIS_PASSWORD`,
`JWT_SECRET_FILE|JWT_SECRET` (required), `ADMIN_TOKEN_FILE|ADMIN_TOKEN`,
`API_KEY_PREFIX`, `JWT_PREFIX`, `QUOTA_PREFIX`, `USER_PREFIX`,
`JWT_TTL_HOURS` (default 720), `AUTH_CACHE_TTL_SECONDS` (default 3), `PORT`.

## Tests

```bash
go test ./...   # covers valid/invalid/expired keys, JWT issue+Redis storage,
                # rotation, revocation, forged/alg=none JWTs, quota,
                # admin auth, and the fail-closed Redis-outage contract
```

Live end-to-end verification: `apps-source/tools/load-testing/apikey-auth-test.sh`.
