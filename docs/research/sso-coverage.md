# BeckCloud SSO Coverage

> Live audit of authentication for every routed BeckCloud service.
> Last verified: **2026-12-01** against `flux/` at HEAD plus live cluster state
> (Traefik routers, middlewares, oauth2-proxy configs, Keycloak realm, HTTP probes).
> Related: [rbac-design.md](rbac-design.md) · [permission-matrix.md](permission-matrix.md)

## Architecture

```
Browser → Traefik (websecure)
            └─ chain: <host>-redirect (errors→login handoff)
                      → forwardAuth → oauth2-proxy (admin | media)
                                        └─ Keycloak realm "homelab" (OIDC)
                                            userbase: Keycloak (+LLDAP groups)
                      → role/group check
            └─ upstream service (receives X-Auth-Request-* identity headers)
```

- **Keycloak** (`keycloak.becklab.cloud`, realm `homelab`, BeckCloud-branded login theme)
  is the single identity provider. Clients: `oauth2-proxy`, plus native-OIDC
  clients `cadam-sso`, `jellyfin`, `nova-monitoring`, `beckcloud-services`.
- **Two oauth2-proxy instances** (Redis-backed sessions):
  - **admin** — cookie `_oauth2_admin`, callback `oauth2.becklab.cloud`,
    allowed groups: `/admins /auditors /service /dev /download /cms /monitor /security /gaming /3dp /infrastructure`
  - **media** — cookie `_oauth2_media`, callback `oauth2-media.becklab.cloud`,
    allowed groups: `/admins /media /download /cms /monitor /gaming /3dp`
- **Traefik chains** (namespace `identity`, source:
  `flux/infrastructure/identity/sso-middlewares/sso-middlewares.yaml`):
  - `sso-admin-chain` — 401 handoff page + forwardAuth(admin) + admin-role-check
  - `sso-admin-chain-no-auth-header` — same, but `Authorization` is **not** forwarded
    upstream (Home Assistant, OpenClaw reject foreign Bearer tokens)
  - `sso-media-chain` — 401 handoff + forwardAuth(media)
  - `sso-{auditors,dev,download,cms,monitor,security,gaming,3dp,infrastructure}-chain`
    exist but currently front the same admin forwardAuth; the effective group gate
    is oauth2-proxy's `allowed_groups` (per-route group pinning is the remaining
    RBAC-design TODO, not a coverage gap).
- **Login handoff UX**: unauthenticated browsers get HTTP 401 served by
  `sso-redirect` (nginx) containing a "Signing in…" page that JS-redirects to
  `oauth2[-media].becklab.cloud/oauth2/start` → Keycloak. curl sees a bare 401 —
  that is expected, not an outage.
- **Identity headers passed upstream**: `X-Auth-Request-User`, `-Email`,
  `-Groups`, and `X-Auth-Request-Access-Token` (the bearer/access token for
  auto-login; carried as a forwardAuth response header, which supersedes the
  original `X-Forwarded-Access-Token` plan), plus `Authorization` where the
  chain includes it.

## SSO-covered — admin chain (32)

| # | Service | Host | Note |
|---|---------|------|------|
| 1 | Grafana | grafana.becklab.cloud | |
| 2 | Prometheus | prometheus.becklab.cloud | via Helm ingress annotation |
| 3 | Alertmanager | alertmanager.becklab.cloud | via Helm ingress annotation |
| 4 | Wazuh | wazuh.becklab.cloud | via Helm ingress annotation |
| 5 | Hubble | hubble.becklab.cloud | |
| 6 | Traefik dashboard | traefik.becklab.cloud | |
| 7 | OpenNebula | one.becklab.cloud | incl. /fireedge route |
| 8 | CADAM | cadam.becklab.cloud | native `cadam-sso` client also registered |
| 9 | LLDAP | lldap.becklab.cloud | UI gated; LDAP port unaffected |
| 10 | User Invite | user-invite.becklab.cloud | |
| 11 | Bazarr | bazarr.becklab.cloud | |
| 12 | Homebox | homebox.becklab.cloud | |
| 13 | NZBGet | nzbget.becklab.cloud | |
| 14 | Prowlarr | prowlarr.becklab.cloud | |
| 15 | qBittorrent | qbittorrent.becklab.cloud | |
| 16 | Radarr | radarr.becklab.cloud | |
| 17 | Sonarr | sonarr.becklab.cloud | |
| 18 | Admin Panel | admin.becklab.cloud | UI route; `/api/` intentionally open (app auth) |
| 19 | Affine | affine.becklab.cloud | |
| 20 | Directus CMS | cms.becklab.cloud | + CORS preflight route |
| 21 | Homepage (Dashy) | home.becklab.cloud | |
| 22 | Nova / OpenClaw | nova.becklab.cloud | `sso-admin-chain-no-auth-header` |
| 23 | Home Assistant | ha.becklab.cloud | `sso-admin-chain-no-auth-header`; `/api/websocket` & `/mqtt` bypass (HA auth) |
| 24 | SearXNG | searx.becklab.cloud | |
| 25 | Silex | silex.becklab.cloud | |
| 26 | ToolJet | tooljet.becklab.cloud | |
| 27 | EMDR | emdr.becklab.cloud | |
| 28 | FDM Monster | fdm.becklab.cloud | `/api` open for printer agents |
| 29 | Manyfold | manyfold.becklab.cloud | public model pages/API paths exempt |
| 30 | Orcaslicer | slicer.becklab.cloud | |
| 31 | Spoolman | spoolman.becklab.cloud | |
| 32 | Crafty | crafty.becklab.cloud | **fixed 2026-12-01**: ingress manifest was orphaned from Flux (500); route was never applied |

## SSO-covered — media chain (5)

| # | Service | Host |
|---|---------|------|
| 33 | Audiobookshelf | audio.becklab.cloud | (API/hls/socket.io/share paths exempt for clients) |
| 34 | Calibre-Web-Automated | books.becklab.cloud | (opds/read/serve paths exempt for readers) |
| 35 | Jellyseerr | requests.becklab.cloud | |
| 36 | Swiparr | swiparr.becklab.cloud | |
| 37 | Tdarr | tdarr.becklab.cloud | |

**Total SSO-covered: 37** (up from the 26 claimed in the original card notes —
coverage grew during the 2026-08-08 RBAC buildout).

## Public — no authentication (17)

| Service | Host | Note |
|---------|------|------|
| Landing page | becklab.cloud, www.becklab.cloud | **fixed 2026-12-01**: gateway catch-all carried `sso-admin-chain`, so `www.` returned the login handoff while apex worked |
| Services directory | services.becklab.cloud | |
| BumpMesh | bump.becklab.cloud | |
| Kiri:Moto | kiri.becklab.cloud | |
| Mesh:Tool | mesh.becklab.cloud | |
| Void:Form | void.becklab.cloud | |
| Logout page | logout.becklab.cloud | **fixed 2026-12-01**: route pointed at service port 8080 (svc serves 80) → router was dropped by Traefik |
| Tools hub | tools.becklab.cloud | |
| Free micro tools | base64/fmt/hash/knit/knit-studio/markdown/qr/resize/short/webhook `.tools.becklab.cloud` | rate-limited, no auth by design |
| OAuth2 proxies | oauth2 / oauth2-media `.becklab.cloud` | SSO infrastructure endpoints |
| Keycloak | keycloak.becklab.cloud | the IdP itself |

## Self-auth — own login, with hint (6)

Convention: these services present their own login UI, and the public
[services directory](https://services.becklab.cloud/) now states the sign-in
model in its header plus an explicit "own login, not Keycloak SSO" note on the
Vaultwarden card (added 2026-12-01).

| Service | Host | Auth mechanism |
|---------|------|----------------|
| Keycloak admin console | keycloak.becklab.cloud/admin | master realm admin |
| Vaultwarden / Bitwarden | bw.becklab.cloud | vault master password (hint added on directory card) |
| Supabase | supabase.becklab.cloud | own GoTrue/API keys |
| Dopamine Shop | shop.becklab.cloud | storefront account |
| Jellyfin | jellyfin.becklab.cloud | own login UI; `jellyfin` OIDC client provisioned in Keycloak for plugin-based SSO when adopted |
| Paid micro tools | beckflow / cron / dns / editor / auth `.tools.becklab.cloud` | `auth-micro-paid` middleware (API-key/paid tier) |

## Declared but not deployed (no live router)

| Service | State | Action |
|---------|-------|--------|
| Spotweb | IngressRoute live, `svc/spotweb` missing → Traefik drops router ("kubernetes service not found") | redeploy app or remove manifest |
| SABnzbd | `media` kustomization entry commented out; no pod; DNS resolves to Traefik 404 | re-enable kustomization when service returns |
| Build dashboard | `flux/apps/toolbox/build-dashboard/ingress.yaml` not referenced by any kustomization | include or delete |

## Verification (2026-12-01)

- Unauthenticated HTTPS probes: every SSO host above returns the 401 login
  handoff (302→Keycloak after the JS redirect) — no SSO host is openly readable.
- `oauth2.becklab.cloud` / `oauth2-media.becklab.cloud` start real Keycloak
  `authorize` flows against realm `homelab` with the `oauth2-proxy` client.
- Keycloak provisioning confirmed via admin API: realm `homelab`; groups
  `/admins /media /auditors /cms /dev /download /gaming /infrastructure /monitor
  /oneadmin /security /service` (+ LLDAP groups); users `admin, aimeeyeghies,
  cokedrinker5, dbeck, meganh, yappingboy`.
- Public hosts returned 2xx/3xx without cookies before the fixes; www + logout
  regressed to SSO/404 and are fixed by this change.
- Cookie scope `.becklab.cloud` + Redis sessions ⇒ one Keycloak login covers all
  admin-chain hosts; media chain adds a second transparent session
  (`_oauth2_media`) with the same Keycloak login.

## Remaining TODO

1. Per-route group enforcement: point group chains at distinct oauth2-proxy
   instances/`-allowed-groups` (today all admin chains accept the union).
2. Adopt native OIDC where available (Jellyfin plugin, Grafana sync) to retire
   double-auth on top of SSO.
3. Spotweb/SABnznd rebuild or manifest removal.
