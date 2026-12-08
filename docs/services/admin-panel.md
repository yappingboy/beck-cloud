# Admin Panel

BeckCloud management console at `https://admin.becklab.cloud`. Go API
(`apps-source/apps/admin-panel/main.go`) + static SPA (nginx serving the
ConfigMap built from `flux/infrastructure/webapps/admin-panel/static/`).

## Auth model (changed 2026-12-07, card 8201fe97)

Both the SPA route and the `/api/` route sit behind the `sso-admin-chain`
middleware (oauth2-proxy → Keycloak forward-auth → `admin-role-check`). The
original 2026-08 IngressRoute sent `/api/` straight to the backend ("bypass
SSO"), which left every mutation endpoint — LLDAP user create/delete, Velero
`backup/run`, Redis flush, Keycloak admin reads — unauthenticated on the
public internet (`GET /api/health/pods` → 200 with no cookie). If a future
change re-adds a bypassed rule, it re-exposes all of that. The SPA itself is
admin-only, so same-origin XHR always carries the session cookie; if an
session expires mid-use, calls return the login redirect and the panel needs
a page reload.

## API (all `/api/`, SSO-gated)

- `GET /api/users/keycloak` — raw Keycloak user list (homelab realm)
- `GET /api/users/search?q=` — user search incl. group matches (client-side
  filter fallback; KC's own search breaks on LLDAP federation)
- `GET /api/users/detail?id=|email=|username=` — detail, groups, last login,
  group-derived services; **Account Actions** live in this modal's UI
- `POST /api/users/keycloak/<id>/password` `{password, temporary}` — admin
  sets a direct password (KC `PUT users/{id}/reset-password`).
  `temporary:true` forces a browser password change on next login and blocks
  ROPC/API logins ("Account is not fully set up"). Passwords are never
  logged or audited — audit entry is `kc-user/password-set/<id>`.
- `POST /api/users/keycloak/<id>/reset-email` `{redirect?}` — sends the
  Keycloak `UPDATE_PASSWORD` email with an action-token link. Needs an email
  on the user.
- `PATCH /api/users/keycloak/<id>/enabled` `{enabled}` — activate/deactivate
  (fetch-modify-write PUT; disabled users get `invalid_grant: Account
  disabled` on login — acceptance-proven 2026-12-07).
- `POST /api/users/bulk` `{action: "reset-email"|"set-password", ids[],
  password?, temporary?, redirect?}` — bulk counterpart of the two password
  ops (card ecfdfc5b). Each id may be a KC UUID, username, or email; they
  resolve against one full-user-list fetch (KC search params are flaky on
  LLDAP federation). Mutations run sequentially; partial failure is HTTP 200
  with per-id `results`. Cap 100/request. Audit: `kc-user` /
  `bulk-<action>` (ids and counts only, never passwords).
- `POST /api/groups/lldap/bulk-add` `{groupId, userIds[]}` — add one LLDAP
  group to many users in one call (card ecfdfc5b); same per-id results, cap,
  and audit style (`lldap-group` / `bulk_add`). LLDAP membership only —
  KC-only users fail per-id, as expected.

UI: the users table has checkbox multi-select (LLDAP rows and KC search
rows) with a bulk bar — Send Reset Emails / Set Temp Password / Add to
Group — wired to the two endpoints above.

## Keycloak 26.0.8 admin-API quirks (verified live)

- `execute-actions-email` is **PUT**, not POST (docs show POST; resteasy-
  reactive returns 404 — not 405 — for method mismatches on
  `/admin/realms/{realm}/users/{id}/*` subresources, which makes wrong verbs
  look like missing routes).
- User resource: PUT only (PATCH 405s); PUT replaces the representation.
- `reset-password` PUT `{type,value,temporary}` → 204.
- All homelab users are LLDAP-federated; admin `POST /users` writes through
  to LLDAP, and LLDAP SQLite duplicate-email orphans surface as
  `Could not create user` 400.

## Realm email (SMTP)

Homelab realm SMTP → `smtp-relay.identity.svc.cluster.local:25` →
`deploy/postfix-relay` in `identity` (the **service** is named `smtp-relay`;
`kubectl logs deploy/smtp-relay` silently returns nothing — work the
deployment `postfix-relay`) → Mailgun (`status=sent (250)`).
The realm used to point at `smtp-relay.email.svc.cluster.local` — a namespace
that never existed — so all Keycloak mail (reset links, verify-email) had
been dying in DNS until fixed 2026-12-07. Realm SMTP lives only in the KC
DB (not GitOps): re-check via
`GET /admin/realms/homelab` → `.smtpServer.host`.

## Deploy

- API: push to `main`; `build.yml` matrix builds the `admin-panel` image,
  digest bump redeploys via Flux.
- UI: ConfigMap `admin-panel-frontend` (nginx reads files per request, so a
  Flux ConfigMap update is live within ~a minute; no rollout needed).

## Test account

`ticketuser` (homelab realm) is the synthetic guinea pig for auth experiments.
Its password is periodically rotated to random values by these tests — treat
any credentials you remember for it as dead.
