# shop

**Purpose:** Dopamine Shop — the personal storefront experiment.

**Live (2026-12-08):** one workload, Deployment `dopamine-shop`, exposed at `shop.becklab.cloud` via IngressRoute `shop/dopamine-shop` → Service `dopamine-shop`.

**Why this page exists:** the namespace was created after the previous docs pass and had no page — one of the seven gaps in `docs/DOCS-AUDIT-2026-12-07.md`. Card `359df783`, 2026-12-08.

**Not yet documented (verify before writing):** database and payment/webhook configuration, whether orders persist on a PVC, and the SSO/edge middleware chain on `shop.becklab.cloud`. `kubectl describe deploy dopamine-shop -n shop` and reading the source repo are the ground truth; do not copy numbers from another page.
