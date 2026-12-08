# landing-page

**Purpose:** External-facing entry point for the BeckCloud public website.

**What it does:** The `landing-page` deployment runs `ghcr.io/yappingboy/becklab-landing:latest` (Django plus Apache) on container port 8080. It serves site content from the shared `silex-hosting` PVC mounted at `/hosting`. A companion `landing-page-gateway` deployment (same image, Node/Express on 8080) adds API and session endpoints. **Only the gateway is exposed.** Every public route — `becklab.cloud`, `www.becklab.cloud`, `/admin`, `/profile`, `/api/*`, `/portal` — targets Service `landing-page-gateway:80`; the Django `landing-page` deployment has no route and is reached (if at all) as an internal upstream. Verified 2026-12-08 with `kubectl get ingressroute -n webapps -o jsonpath` — both IngressRoutes (`landing-page` and `landing-page-gateway`) list `svc=landing-page-gateway:80`.

**Resources:**
| Type | Details |
|------|---------|
| CPU | 200m limit (no request set), landing-page |
| RAM | 128Mi limit (no request set), landing-page |
| PVCs | `silex-hosting` for site content (shared with Silex), `landing-page-tickets` (1 GiB, local-path), `landing-page-audit-log`, `silex-root` (4 GiB, local-path) |

**Ports:**
- `8080` — container port for both deployments.
- `80` — Service port for `landing-page-gateway` (targetPort `8080`). Correct.
- `80` — Service port for `landing-page` (targetPort **`80`**) ⚠ **mismatch**: the container listens on `8080`, so `landing-page:80` has no working backend. Anything inside the cluster that assumes `http://landing-page/` works is talking to a dead socket. Fix the Service targetPort to `8080` before relying on in-cluster access.

**Middleware / Ingress (live, 2026-12-08):**
- `webapps/landing-page`: `Host(\`becklab.cloud\`)` → `landing-page-gateway:80`, middleware `security-headers` only.
- `webapps/landing-page-gateway`: `Host(\`becklab.cloud\`) || Host(\`www.becklab.cloud\`)` → `landing-page-gateway:80`, plus narrower rules for `/admin`, `/profile`, `PathRegexp(^/api/$)`, `/portal`. All of them carry `security-headers` and nothing else.
- **No SSO middleware on these routes.** The old text claimed `sso-admin-chain` on the host rule; the live route objects show only `security-headers`. The gateway does its own session handling (`/api/auth/*`), which is why the edge chain is empty.
- TLS: `landing-page-tls` (cert-manager, letsencrypt-prod), issued with SANs for both `becklab.cloud` and `www.becklab.cloud` — external SNI on `www.` serves the Let's Encrypt cert (fixed 2026-12-08, cert reissued after the SAN was added).

**Environment variables:** `PYTHONDONTWRITEBYTECODE` and `PYTHONUNBUFFERED` (`1`), `HOSTING_DIR` (`/hosting`), `REDIS_URL` in the landing-page container.

**Self-service profile API (gateway, card 3a00ff0b):**
- `GET/PUT /api/profile` — reads/updates the user's LLDAP record (source of truth); writes then trigger a Keycloak LDAP storage sync (`POST /admin/realms/homelab/user-storage/{provider}/sync?action=triggerFullSync`) so changes reflect in Keycloak immediately (scheduled sync is disabled, `fullSyncPeriod=-1`).
- `POST /api/profile/password` — verifies the current password with the portal's ROPC grant (`beckcloud-web`), then applies the new one via the Keycloak Admin API `reset-password`; the WRITABLE LDAP federation propagates it to LLDAP. The legacy Keycloak **Account REST API was removed in Keycloak 26**; this Admin-REST flow is the supported server-side equivalent.
- `POST/DELETE /api/profile/avatar`, `GET /avatars/:username` — avatars persist under `AVATAR_DIR` (default `/var/lib/beckcloud/avatars` on the tickets PVC), served behind `requireAuth`; 2 MB cap.
- Static page: `docs/brand/website/profile/profile.html` (served from the `silex-hosting` PVC — edit the repo copy **and** `kubectl cp` the file into the silex pod until a sync job exists).
- Dev/test: `REDIS_URL=memory` forces the memory session store; `KEYCLOAK_LDAP_PROVIDER_ID` pins the storage provider id (otherwise auto-discovered).

**MFA — self-service TOTP / WebAuthn (gateway, card 99ba8835):**
- Factors live in Keycloak (realm `homelab`, OTP policy `totp`/HmacSHA1/6 digits/30 s, `otpPolicyCodeReusable:false`). The gateway stores no secrets and never sees a TOTP seed.
- `GET /api/profile/mfa` — lists the caller's factors (`id`, `type`, `label`, `createdAt`) from Keycloak Admin REST `GET /admin/realms/homelab/users/{id}/credentials`, filtered to `otp`, `webauthn`, `webauthn-passwordless`.
- `DELETE /api/profile/mfa/:credentialId` — removes one factor. The handler re-reads the user's credential list first, so an id that is not the caller's own MFA credential gets 404 (no cross-user deletes).
- `POST /api/profile/mfa/enroll` `{kind: totp|webauthn}` — returns a Keycloak authorization URL with `kc_action=CONFIGURE_TOTP` or `kc_action=webauthn-register`. The browser completes the real ceremony on `keycloak.becklab.cloud` (QR + verified code, or the WebAuthn prompt); the redirect returns an auth code to `/profile`, which the URL-cleaning JS strips. Enrolling needs an existing session; the KC required-action screen re-authenticates (`login-required` semantics).
- **Login step-up:** portal login is the ROPC grant, which Keycloak rejects once a user has an OTP factor. `/api/auth/login` therefore checks the factor list; if any factor exists it returns `401 {error:"mfa_required", mfa:true, loginUrl}` and parks `{state, redirect_uri}` in `req.session.mfaOidc`. `docs/brand/website/js/portal.js` follows `loginUrl` (browser flow → conditional OTP → callback). `GET /api/auth/callback` exchanges the code and verifies the `id_token` itself (RS256 against realm JWKS, `iss` = realm path, `aud` = `beckcloud-web`) because the public client's userinfo endpoint answers `401`; it then mints `req.session.user` and redirects `/portal?mfa=1`.
- `GET /api/profile/security` derives `twoFactorEnabled` from the same credential list, so the profile badge cannot drift from Keycloak truth.
- Env: `KEYCLOAK_PUBLIC_URL` (default `https://keycloak.becklab.cloud`) for redirects, `WEB_PUBLIC_ORIGIN` (default `https://www.becklab.cloud`) as the callback origin when no `Origin` header is present. Client `beckcloud-web` must list `https://www.becklab.cloud/api/auth/callback` (and in-cluster dev origins) as a valid redirect URI; it is a public client with the standard flow enabled.
- Proof (2026-12-07, local gateway against live Keycloak): enroll via `kc_action` → `GET /api/profile/mfa` shows the `otp` factor → password login returns `401 mfa_required` → browser flow with credentials + computed TOTP lands on `/api/auth/callback` and redirects `/portal?mfa=1` → `DELETE` removes it → plain login works again. A wrong code is rejected at the OTP form.

**Known faults (live, 2026-12-08):**
- `kubectl logs -n webapps deploy/landing-page --tail=200` is **200/200 lines** of Redis `WRONGPASS` — the Django container cannot authenticate to Redis and is in a retry/log loop. Harmless while nothing routes to it, but it will start producing 500s the moment `landing-page` gets traffic. Either set the correct `REDIS_URL` password or scale the deployment to 0 until the gateway is the only entry point.
- Because both IngressRoutes point at the gateway, the Django deployment is currently dead weight: 133 d old, 200m/128Mi, running a broken Redis loop.

**Notes:** The landing page serves the public website. The catch-all SSO rule and the unauthenticated path rules coexist in the same IngressRoute, so behavior depends on Traefik rule priority. `lldap.becklab.cloud` sits behind oauth2-proxy; only in-cluster traffic can call LLDAP's API directly. The deployed LLDAP GraphQL is the fork schema (`updateUser` returns `Success`, no `users(filter:)`, `Group` has no `description`).
