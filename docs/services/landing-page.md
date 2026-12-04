# landing-page

**Purpose:** External-facing entry point for the BeckCloud public website.

**What it does:** The `landing-page` deployment runs `ghcr.io/yappingboy/becklab-landing:latest` (Django plus Apache) on container port 8080. It serves site content from the shared `silex-hosting` PVC mounted at `/hosting`. A companion `landing-page-gateway` deployment (same image, Node/Express on 8080) adds API and session endpoints. Both are exposed via Traefik IngressRoutes at `becklab.cloud` and `www.becklab.cloud` with TLS.

**Resources:**
| Type | Details |
|------|---------|
| CPU | 200m limit (no request set), landing-page |
| RAM | 128Mi limit (no request set), landing-page |
| PVCs | `silex-hosting` for site content (shared with Silex), `landing-page-tickets` (1 GiB, local-path), `landing-page-audit-log`, `silex-root` (4 GiB, local-path) |

**Ports:**
- `8080` — container port for both deployments.
- `80` — Service port for `landing-page` and `landing-page-gateway` (targetPort 8080).

**Middleware / Ingress:**
- Route: `becklab.cloud` and `www.becklab.cloud` → Service `landing-page-gateway` (port 80).
- The host-level rule uses `sso-admin-chain` (identity namespace).
- Rules for `/admin`, `/profile`, `/api/` (regexp), and `/portal` carry no middleware.
- A second IngressRoute maps `becklab.cloud` → `landing-page-gateway:80` with no middleware.
- TLS secret: `landing-page-tls` (cert-manager, letsencrypt-prod).

**Environment variables:** `PYTHONDONTWRITEBYTECODE` and `PYTHONUNBUFFERED` (`1`), `HOSTING_DIR` (`/hosting`), `REDIS_URL` in the landing-page container.

**Self-service profile API (gateway, card 3a00ff0b):**
- `GET/PUT /api/profile` — reads/updates the user's LLDAP record (source of truth); writes then trigger a Keycloak LDAP storage sync (`POST /admin/realms/homelab/user-storage/{provider}/sync?action=triggerFullSync`) so changes reflect in Keycloak immediately (scheduled sync is disabled, `fullSyncPeriod=-1`).
- `POST /api/profile/password` — verifies the current password with the portal's ROPC grant (`beckcloud-web`), then applies the new one via the Keycloak Admin API `reset-password`; the WRITABLE LDAP federation propagates it to LLDAP. The legacy Keycloak **Account REST API was removed in Keycloak 26**; this Admin-REST flow is the supported server-side equivalent.
- `POST/DELETE /api/profile/avatar`, `GET /avatars/:username` — avatars persist under `AVATAR_DIR` (default `/var/lib/beckcloud/avatars` on the tickets PVC), served behind `requireAuth`; 2 MB cap.
- Static page: `docs/brand/website/profile/profile.html` (served from the `silex-hosting` PVC — edit the repo copy **and** `kubectl cp` the file into the silex pod until a sync job exists).
- Dev/test: `REDIS_URL=memory` forces the memory session store; `KEYCLOAK_LDAP_PROVIDER_ID` pins the storage provider id (otherwise auto-discovered).

**Notes:** The landing page serves the public website. The catch-all SSO rule and the unauthenticated path rules coexist in the same IngressRoute, so behavior depends on Traefik rule priority. `lldap.becklab.cloud` sits behind oauth2-proxy; only in-cluster traffic can call LLDAP's API directly. The deployed LLDAP GraphQL is the fork schema (`updateUser` returns `Success`, no `users(filter:)`, `Group` has no `description`).
