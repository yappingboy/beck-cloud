# Networking & Ingress Deep Dive

**Last audited:** 2026-12-08 (full content rewrite, workboard card `c3bfc533`; every count and middleware reference below was regenerated from the live cluster the same day)
**Previous audit:** 2026-07-20 (structure only)
**Scope:** Traefik routing, edge middleware tiers, SSO chains, TLS, network policies

> Ground truth commands — rerun these instead of trusting this page during an incident:
>
> ```bash
> kubectl get ingressroute -A -o json | jq -r '.items[] | .metadata.namespace + "/" + .metadata.name + " :: " + ([.spec.routes[]?.match] | join(" || "))'
> kubectl get ingress -A                                   # the plain Ingress objects, do not skip these
> kubectl get middleware.traefik.io -A
> kubectl get certificates -A
> ```

---

## Network Architecture

```
Internet → becklab.cloud DNS → 162.231.160.227:443 (public)
                                      │
                          ┌───────────┴───────────┐
                          │   Router DNAT          │
                          │  → k3s node :30443     │
                          └───────────┬───────────┘
                                      │
                          ┌───────────┴───────────┐
                          │   Traefik NodePort     │
                          │  web      :30080→:8000 │
                          │  websecure:30443→:8443 │
                          │  ETP: Local, 2 replicas│
                          └───────────┬───────────┘
                                      │
              entrypoint default: secure-chain@file
              (crowdsec-bouncer + edge-headers, both entrypoints)
                                      │
                        ┌─────────────┼──────────────┐
                        │             │              │
              IngressRoute (CRD)  plain Ingress   traefik (8080)
              71 routes / 98 rules  5 objects      + metrics (9100)
```

### Traefik Configuration (verified live 2026-12-08)

- **Version:** v3.4.3 (Helm chart 36.3.0, release `traefik.v39`)
- **Entry points:** `web` (:8000), `websecure` (:8443, `tls=true`), `traefik` (:8080), `metrics` (:9100)
- **NodePort mapping:** :80→:30080, :443→:30443 on host nodes; `externalTrafficPolicy: Local`, 2 replicas
- **Providers:** `kubernetescrd` with `allowCrossNamespace=true`, plus a `file` provider (`/etc/traefik/dynamic`, watch mode) feeding the entrypoint default chain

### Client IP Preservation and the real-client-IP gap

All DNS for `*.becklab.cloud` (LAN included) resolves to the public address `162.231.160.227`; the router DNATs :443 to a node's NodePort :30443. To stop kube-proxy/cilium SNAT collapsing every client into one address:

- The `traefik` NodePort Service runs `spec.externalTrafficPolicy: Local` — no source-IP masquerade.
- Traefik runs **2 replicas with required podAntiAffinity** (one per node). **NodePort traffic to a node without a local Traefik pod is dropped** — when a node is added, scale replicas or re-evaluate placement.
- With real source IPs, Traefik v3.4 rate limits group per remote address — verified live 2026-12-07: one client drained its bucket into 429s while a second client saw 5/5 200s one second later.

**The gap (Phase 5 card `155d11be`, still open):** hairpinned LAN traffic NATs through the router, so every LAN client arrives as `172.16.0.1`. Consequences:

- Per-client rate limiting does not distinguish LAN clients — they share one bucket per route.
- `micro-ip-whitelist` (auth.tools admin route) effectively whitelists the whole LAN, and 403s everything else. Correct behavior for the whitelist, coarse for anything else.
- Logs cannot attribute LAN requests to individual hosts. WAN traffic is unaffected.

### Edge middleware tiers (2026-11/12 restructure)

The December work replaced per-route "apply security-headers everywhere" with a two-tier model. Source of truth: `flux/infrastructure/traefik/traefik-app/helmrelease.yaml` and `bouncer-file-provider.yaml`.

**Tier 1 — entrypoint default, `secure-chain@file`** (file provider ConfigMap `bouncer-file-provider`), applied to **both** `web` and `websecure` via args:

```
--entrypoints.web.http.middlewares=secure-chain@file
--entrypoints.websecure.http.middlewares=secure-chain@file
```

`secure-chain` is a chain of:

| Middleware (file provider) | Type | Purpose |
|---|---|---|
| `crowdsec-bouncer` | plugin `github.com/maxlerebourg/crowdsec-bouncer-traefik-plugin` | CrowdSec WAF, stream mode, LAPI at `crowdsec-service.crowdsec.svc.cluster.local:8080`, key from `/etc/traefik/crowdsec/BOUNCER_KEY_traefik`, `forwardedHeadersTrustedIps` = RFC1918 ranges |
| `edge-headers` | headers | HSTS preload, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, Referrer-Policy, Permissions-Policy — **deliberately no CSP** |

Why no CSP in tier 1: entrypoint-default middleware wraps router middleware in Traefik v3, so a CSP set there could not be overridden per-service. CSP is applied at route level instead.

**Tier 2 — route-level CSP carriers.** Two kinds, referenced from IngressRoutes:

- `security-headers` (traefik ns) — the original bundle; still referenced by most routes (dedup against `edge-headers` is not done; harmless today because the global chain sets no CSP, but headers are currently double-applied where both match).
- The **CSP override bulk** (traefik ns, added late November 2026 after CSP breakage on three apps):

| Middleware | Applied to | Why it exists |
|---|---|---|
| `kc-csp-override` | keycloak route | Keycloak admin UI needs `script-src 'unsafe-inline'` |
| `jellyseerr-csp-override` | requests (jellyseerr) route | Turbopack inline bootstrap; referenced **first (outermost)** so its CSP wins over `security-headers` on the way out |
| `vw-csp-override` | bw (Bitwarden vault) route | `wasm-unsafe-eval` for the WASM crypto + Duo frame allowance |

Legacy leftovers, live but unreferenced: `redirect-to-https` (traefik ns — no route or entrypoint arg references it anymore), `traefik-crowdsec-bouncer` (kubernetescrd-era bouncer, superseded by the file-provider one), and a `crowdsec-bouncer` middleware sitting in `default`. `ws-redirect` and `security-headers` remain in active use.

**Traffic order:** CrowdSec bouncer (entrypoint) → route match → route middleware chain (CSP carrier, rate limit, SSO chain) → backend. Banned IPs get blocked before the SSO layer.

---

## SSO Middleware Architecture (identity namespace, 18 middlewares)

### Admin tier — `sso-admin-chain`

```
Request → sso-admin-chain
           ├── 1. oauth2-redirect-admin      (Errors: on 401 → sso-redirect login page)
           ├── 2. keycloak-forwardauth-admin (ForwardAuth → http://oauth2-proxy.identity.svc.cluster.local/oauth2/auth)
           │        returns X-Auth-Request-User/-Email/-Access-Token/-Groups, Authorization
           └── 3. admin-role-check           (headers: X-BeckCloud-Role-Required: beckcloud.admin —
                                              role-enforcer marker, see docs/rbac-system.md)
```

`sso-admin-chain-no-auth-header` is identical but drops the `Authorization` passthrough — used by `home-assistant` and `openclaw`, which mishandle forwarded auth headers.

### Role-scoped chains

`sso-3dp-chain`, `sso-auditors-chain`, `sso-cms-chain`, `sso-dev-chain`, `sso-download-chain`, `sso-gaming-chain`, `sso-infrastructure-chain`, `sso-monitor-chain`, `sso-security-chain` — same redirect+forwardauth pattern against the admin oauth2-proxy; they exist to pin a required LLDAP group per app family (group enforcement lives in oauth2-proxy/role-enforcer config). In use today: `alice-sbx` runs `sso-dev-chain`.

### Media tier — `sso-media-chain`

`oauth2-redirect-media` + `keycloak-forwardauth-media` (ForwardAuth against `oauth2-proxy-media.identity.svc.cluster.local`). Used by jellyfin, requests, audio (audiobookshelf), books (calibre-web-automated), swiparr, tdarr.

### Authentication flow

```
User → IngressRoute with sso-*-chain
  → forwardauth 401? → sso-redirect nginx → Keycloak login
      Keycloak ⇄ LLDAP (LDAP federation) → token → oauth2-proxy session in Redis
  → redirect back, now with X-Auth-Request-* headers → backend
```

### SSO components (images verified live 2026-12-08)

| Service | Kind | Image | Purpose |
|---|---|---|---|
| keycloak | Deploy | `quay.io/keycloak/keycloak:26.0` | IdP, federation broker |
| keycloak-postgresql | STS | (STS) | Keycloak DB |
| lldap | Deploy | `lldap/lldap:stable` | LDAP users + groups |
| oauth2-proxy | Deploy | `quay.io/oauth2-proxy/oauth2-proxy:v7.6.0` | Admin tier auth |
| oauth2-proxy-media | Deploy | `quay.io/oauth2-proxy/oauth2-proxy:v7.6.0` | Media tier auth |
| redis | STS | (STS) | oauth2-proxy sessions |
| sso-redirect | Deploy | `nginx:1.27-alpine` | 401 → login redirect page |
| logout-page | Deploy | nginx | Logout landing |
| role-enforcer | (see `docs/rbac-system.md`) | — | Group→route enforcement, source in `apps-source/role-enforcer/` |

---

## Route Inventory (regenerated 2026-12-08)

**Totals: 71 IngressRoutes / 98 route rules / 5 plain Ingress objects / 74 unique hostnames.** `oauth2.becklab.cloud` is the one host served by both an IngressRoute (`identity/oauth2-admin`, adds security-headers) and a plain Ingress (`identity/oauth2-proxy`, the actual proxy) — intentional, the proxy is exposed via Ingress while the CRD route decorates it.

### IngressRoutes by namespace

| Namespace | Routes | Hosts |
|---|---|---|
| 3dprinting | 5 | bump, fdm, manyfold, slicer, spoolman `.becklab.cloud` |
| cadam | 1 | cadam |
| files | 1 | files (Nextcloud) |
| gaming | 1 | crafty |
| gridspace | 3 | kiri, mesh, void (+ `gridspace-*-root-redirect` middlewares) |
| identity | 5 | keycloak, lldap, logout, oauth2-admin, user-invite |
| media | 14 | audio, bazarr, books, homebox, jellyfin, nzbget, prowlarr, qbittorrent, radarr, requests, sonarr, spotweb, swiparr, tdarr |
| micro | 19 | see micro section |
| monitoring | 2 | grafana, hubble |
| opennebula | 1 | one (+ `/fireedge/` route) |
| shop | 1 | shop |
| supabase | 1 | supabase |
| traefik | 1 | traefik (dashboard) |
| user-alice | 1 | alice-sbx (`sso-dev-chain`) |
| webapps | 16 | admin, affine, bw, home (dashy), cms, emdr, ha, becklab.cloud + www (landing-page + landing-page-gateway), meals, nova, searx, services, silex, tooljet |

SSO/middleware per route changes often; regenerate rather than copy:

```bash
kubectl get ingressroute -A -o json | jq -r '.items[] |
  .metadata.namespace + "/" + .metadata.name + " :: " +
  ([.spec.routes[]?.middlewares[]?.name] | unique | join(","))'
```

### Plain `Ingress` objects (the ones an IngressRoute-only grep misses)

Five live objects (all class `traefik`):

| Namespace/Name | Host | Purpose |
|---|---|---|
| `identity/oauth2-proxy` | `oauth2.becklab.cloud` | Admin-tier oauth2-proxy login endpoints |
| `identity/oauth2-proxy-media` | `oauth2-media.becklab.cloud` | Media-tier oauth2-proxy |
| `monitoring/kps-prometheus` | `prometheus.becklab.cloud` | Prometheus UI |
| `monitoring/kps-alertmanager` | `alertmanager.becklab.cloud` | Alertmanager UI |
| `security/wazuh-dashboard` | `wazuh.becklab.cloud` | Wazuh dashboard |

Note: `user-alice/alice-sbx` was converted from a plain Ingress to an IngressRoute on 2026-12-08 (sandbox HTTP-01 fix, card `d505bdfc`), so the count moved from 6 to 5 — older docs and audit notes still saying "6 plain Ingress objects" predate that change.

### micro edge tier (the tools platform)

19 IngressRoutes in `micro`, all TLS via a single `tools-tls` secret (Certificate `tools-certificate`, `*.tools.becklab.cloud` + apex, Ready with 18 SANs since the Phase 5 pass). Route → middleware chains verified 2026-12-08; `security-headers` present on all, `micro-maxbody-default`/`-image` buffering on all but tools-hub:

| Route (host under `tools.becklab.cloud`) | Notable middlewares beyond security-headers + rate limit |
|---|---|
| `tools.becklab.cloud` (tools-hub) | — |
| `/status` on apex (status-page) | shares apex host |
| cron, dns | `auth-micro-paid` (paid-tier ForwardAuth) |
| auth-admin (`auth.tools.…`) | `micro-ip-whitelist`, `rate-limit-auth` |
| beckflow | `cors-beckflow` |
| editor | `cors-editor`, `micro-maxbody-image` |
| resize | `micro-maxbody-image` |
| echo, knit, knit-studio, markdown, pricing, qr, hash, short, base64, fmt, webhook | rate limit + buffering only |

Middleware inventory in `micro` (26 objects): `auth-micro-paid`, `cors-beckflow`, `cors-editor`, `micro-health`, `micro-ip-whitelist`, `micro-maxbody-default`, `micro-maxbody-image`, and `rate-limit-*` for auth/base64/beckflow/cron/dns/echo/editor/fmt/hash/knit/knit-studio/markdown/pricing/qr/resize/short/status-page/tools-hub/webhook. Exact numbers live in `flux/infrastructure/micro/middlewares.yaml`. Namespace `ResourceQuota` `micro-quota`: 16 CPU / 16 Gi both requests and limits (grown from the original 4 CPU / 2 Gi plan).

---

## TLS Certificates

- **57 Certificates** live across namespaces (regenerate: `kubectl get certificates -A`).
- Single ClusterIssuer: **`letsencrypt-prod`** (older docs referencing `letsencrypt-production` are wrong).
- Cert-to-route audit 2026-12-08: every certificate's DNS names are served by a route **except** `identity/mail-becklab` (`mail.becklab.cloud`, provisioned, no route).
- HTTP-01 issuance notes (December fixes, cards `d505bdfc`, `83b5397`, `4109bc6`): the pod→VIP hairpin was a phantom — pods reach the VIP fine; solver Ingresses must live in the certificate's own namespace (matters for `user-*` sandbox namespaces), and Nextcloud readiness probes use Host headers. When issuance fails, check the solver Ingress namespace and the ingressclass before blaming DNS.

## Network Policies & CNI

- **Cilium v1.17.0** (verified image tag live). Hubble relay + Hubble UI run in **monitoring** (not kube-system — old note corrected).
- **19 standard `NetworkPolicy` objects** across 7 namespaces: 3dprinting (2), files (2), flux-system (4), identity (2), media (1), security (4), webapps (4).
- **6 `CiliumNetworkPolicy` objects** for sandbox isolation: `user-alice` (2), `user-bob` (2), `sbx-probe` (2) — traffic matrix documented in `docs/reference/user-sandbox-pattern.md`.
- The old claim "no custom network policies exist" is obsolete.

## DNS Resolution

- **Cluster:** CoreDNS handles `cluster.local` (image tag moves with k3s — check live).
- **External:** `*.becklab.cloud` managed externally, pointing at the bare-metal public IP; LAN clients hairpin through it (see client-IP gap).
- **Custom CoreDNS config:** `flux/infrastructure/configs/coredns-custom.yaml` (path verified in repo).

## Known Issues

1. **LAN clients are all `172.16.0.1`** — see real-client-IP gap above. Not fixed; needs router-side split DNS/NAT loopback bypass to become per-client.
2. **Duplicate header application** where routes still reference `security-headers` while `secure-chain@file` also sets non-CSP headers globally. Dedup pass pending.
3. **`mail.becklab.cloud` cert with no route** — either expose it or reclaim the cert.
4. **NodePort + ETP Local is node-count-sensitive** — adding a node without a Traefik pod silently blackholes edge traffic on that node.

---

*End of networking deep dive.*
