# BeckCloud Micro — Project Plans (historical, status: shipped)

> "10 micro-services, one server, zero new hardware."

**Created:** 2026-07-23 · **Status page rewritten:** 2026-12-08 (workboard card `c3bfc533`)
**Owner:** Stephen
**Status:** **Shipped** — the platform launched; this page is now a status/history record. The full original spec (per-service design docs, API contract, pricing tiers, Kaniko build sketches) lives in git history before commit range 2026-12; superseded details are called out below. Live technical truth: [`networking-ingress.md`](networking-ingress.md) (edge tier) and [`services-catalog.md`](services-catalog.md).

---

## Where the plan stands vs. the cluster (regenerated 2026-12-08)

All 11 planned services **plus** several post-plan additions are deployed in the `micro` namespace and publicly reachable. Verified live: 19 IngressRoutes in `micro`, 26 Traefik middlewares, one TLS secret (`tools-tls` from Certificate `tools-certificate`, 18 SANs, Ready), namespace `ResourceQuota` `micro-quota` = 16 CPU / 16 Gi (requests and limits).

### Planned services — all shipped

| Planned (name → planned endpoint) | Shipped as | Source (`apps-source/tools/`) |
|---|---|---|
| Hash → `hash.becklab.cloud` | `hash.tools.becklab.cloud` | `hash/` |
| URL Shortener → `short.becklab.cloud` | `short.tools.becklab.cloud` | `url-shortener/` |
| Base64/Convert → `convert.becklab.cloud` | `base64.tools.becklab.cloud` | `base64/` |
| Markdown → `render.becklab.cloud` | `markdown.tools.becklab.cloud` | (see `flux/infrastructure/micro/`) |
| Image Resize → `img.becklab.cloud` | `resize.tools.becklab.cloud` | (image-resize services in tools tree) |
| Cron Jobs → `cron.becklab.cloud` | `cron.tools.becklab.cloud` (paid tier) | `cron-jobs/` |
| DNS Monitor → `dns.becklab.cloud` | `dns.tools.becklab.cloud` (paid tier) | `dns-monitor/` |
| Webhook Relay → `webhook.becklab.cloud` | `webhook.tools.becklab.cloud` | `webhook-relay/` |
| YAML/JSON → `fmt.becklab.cloud` | `fmt.tools.becklab.cloud` | `yaml-json-tool/` |
| QR Generator → `qr.becklab.cloud` | `qr.tools.becklab.cloud` | `qr-generator/` |
| Image Editor → `editor.becklab.cloud` | `editor.tools.becklab.cloud` | `image-editor/` |
| BeckFlow → `tools.becklab.cloud` | `beckflow.tools.becklab.cloud` | `beckflow/` |

**Endpoint change across the board:** the plan assumed bare `*.becklab.cloud` subdomains; production uses a `*.tools.becklab.cloud` wildcard under its own certificate. Old hostnames in this document never existed.

### Added after the plan (not in any phase)

`tools.becklab.cloud` (tools-hub landing), `tools.becklab.cloud/status` (status-page), `auth.tools.becklab.cloud` (auth-service admin, IP-whitelisted), `pricing.tools.becklab.cloud` (pricing page), `echo.tools.becklab.cloud`, `knit.tools.becklab.cloud` + `knit-studio.tools.becklab.cloud` (knitting tooling), plus internal `build-dashboard`/`load-testing` sources.

## What changed since planning (supersessions)

- **Build pipeline:** the Kaniko-in-`toolbox` design is dead — the `toolbox` namespace has no build workloads. Images build in **GitHub Actions** ("Build and Push") and publish to `ghcr.io/yappingboy/...`; Flux applies manifests from `flux/infrastructure/micro/`. Recovery playbook if a pipeline breaks: skill `ghcr-image-build-recovery`.
- **Resource budget:** plan said 4 CPU / 2 Gi / 10 Gi PVC. Live quota: **16 CPU / 16 Gi** both requests and limits. No per-service sub-quota exists.
- **Rate limiting:** the plan's per-day free tiers are implemented as per-minute token buckets; the authoritative numbers are `flux/infrastructure/micro/middlewares.yaml` (regenerate: `kubectl get middleware.traefik.io -n micro -o yaml | grep -A4 'rateLimit'`).
- **Paid tier:** `auth-micro-paid` ForwardAuth currently gates **cron** and **dns** only; everything else is free/IP-limited. API-key management flows are tracked board-side, not in this page.
- **Edge middleware:** per-service middlewares are one tier of the two-tier model (`secure-chain@file` entrypoint defaults + route-level CSP/rate limits) — see [`networking-ingress.md`](networking-ingress.md).
- **Micro namespace is now the "edge tools tier"** referenced by the December docs; the micro manifests stayed under `flux/infrastructure/micro/`, sources consolidated to `apps-source/tools/` on 2026-12-03 ([`flux-structure.md`](flux-structure.md)).

## Related projects decided since (originally open items here)

- **Admin panel** — shipped outside BeckFlow: `admin.becklab.cloud` in `webapps` (`sso-admin-chain`), see [`services-catalog.md`](services-catalog.md).
- **Per-user sandbox** — the memo became a pattern doc + live sandboxes (`user-alice` et al.): [`user-sandbox-pattern.md`](user-sandbox-pattern.md), [`runbooks/user-sandbox-onboarding.md`](../runbooks/user-sandbox-onboarding.md).
- **Service removals** — running inventory in [`../research/service-removal-inventory.md`](../research/service-removal-inventory.md); several "planned" services in old catalogs were removed under it.
- **Nextcloud vs OwnCloud** — decided and executed: Nextcloud live at `files.becklab.cloud` (card `686aa3f2`), OwnCloud was never deployed, so the migrate/retire card (`c1133dfa`) closed as a verified no-op; see [`../research/nextcloud-vs-owncloud-decision.md`](../research/nextcloud-vs-owncloud-decision.md).

## Launch checklist — as verified by the Phase 5 pass

From [`docs/launch/phase5-launch-checklist.md`](../launch/phase5-launch-checklist.md) (card `d092c980`, 2026-12-08):

- [x] Deployments healthy (`kubectl rollout status` at pass time)
- [x] TLS: `tools-certificate` Ready, 18 SANs (SAN-based, not a literal wildcard)
- [x] Rate limiting active — per-client token buckets verified live after the client-IP fix (one client's 429s vs another's 200s; see [`networking-ingress.md`](networking-ingress.md) gap note: LAN clients share `172.16.0.1`)
- [x] API-key auth gating paid endpoints (`auth-micro-paid` on cron/dns)
- [x] BeckFlow + tools-hub + status page serving
- [x] Resource quota enforced (`micro-quota` 16 CPU / 16 Gi)
- [x] Launch copy produced under Phase 5 (the July draft `docs/launch-blog-post.md` was superseded)
- [ ] Grafana dashboards for `micro` — never closed out; not verified this pass
- [ ] 24 h ephemeral-storage expiry — not verified
- [ ] Load test per original strategy — not run

## Open threads worth keeping alive

1. Close the LAN real-client-IP gap (router-side) so free-tier limits are honest per-LAN-client.
2. Add daily backup coverage for `webapps`/`micro`/`supabase` — they ride the weekly `velero-4` only (see [`MAINTENANCE-SOP.md`](../maintenance/MAINTENANCE-SOP.md)).
3. Either build the `micro` Grafana dashboards or delete the claim from the plan record.

---

*End of project plans. This page should now only be updated when its status statements go false.*
