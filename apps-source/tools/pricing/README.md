# pricing — EmberToolbox pricing page + founding member discount

Static marketing page (brand tokens from `docs/brand/brand-tokens.css`,
inlined; no external fonts/CDN) plus the server-side mechanism that makes
the **founding member offer** real: the first 10 customers get 50% off,
locked in for the life of the subscription.

Live at <https://pricing.tools.becklab.cloud>.

## Plans

| plan | monthly | founding (50%) |
|---------|---------|----------------|
| starter | $3.00 | $1.50 |
| builder | $7.00 | $3.50 |
| pro | $12.00 | $6.00 |

Prices live in integer cents in `server.js` — halves of whole dollars are
exact, no float rounding.

## API

- `GET /` → pricing page
- `GET /healthz`, `GET /api/health` → probe (includes founding slot status)
- `GET /api/pricing` → plans + founding status
- `GET /api/founding` → `{total, claimed, remaining, discountPct, open}` (no PII)
- `POST /api/founding/claim` `{email, plan}` → claims the next slot:
  `201` new claim (with `FOUNDER-<slot>-<XXXX>` code), `200 already:true`
  (idempotent per normalized email), `400` bad email/plan, `409` slots full.
  Only the caller's own lookup endpoint ever returns an email back.
- `POST /api/founding/lookup` `{email}` → the caller's own claim

## State & persistence

Claims append to `DATA_DIR/state.json` (atomic tmp+rename), mounted from the
shared `micro-storage` PVC at `subPath: pricing` — slots survive pod deletes
and redeploys. `FOUNDING_SLOTS` env overrides the 10 (default);
`DATA_DIR`, `PORT` standard.

## Deploy

Standard micro pattern (one-line `build.yml` entry, knit-studio PVC block,
probes `/healthz`); `tools-tls` SAN includes the hostname. First deploy
served `:latest`, then digest-pinned per `_template/README.md` §4.
