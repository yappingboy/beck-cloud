# Account Lifecycle and Portal UX Flows

> Status: **Draft for approval** — Workboard card `fab5d32b` (board `ui-ux-redesign`).
> Approve this document before the wireframe card `02c9f439` starts.
> Scope: account request → approval → login → service access → self-service.
> Offboarding and paid-tier API keys are included because the portal must show them.

## 1. Purpose

This document maps the end-to-end user flows for the BeckCloud portal
redesign. Section 5 documents the current behavior. Section 7 proposes the
target flows. Section 8 lists every screen the wireframe card must draw.
Section 9 lists the decisions an approver must confirm.

**Audience:** the portal designer, the landing-page developer, and the
administrator who approves access changes.

**Out of scope:** visual design (wireframe card `02c9f439`), billing
integration, and the internal GitOps deployment path.

## 2. Terminology

| Term | Meaning |
|------|---------|
| Portal | The member area at `becklab.cloud/portal` plus `becklab.cloud/profile`. |
| Public site | The marketing site at `becklab.cloud`. |
| Admin panel | The administrator area at `becklab.cloud/admin` and `admin.becklab.cloud` (invite tool). |
| SSO | The service login path: Keycloak → oauth2-proxy → Traefik forwardAuth. |
| Group | An LLDAP group such as `/admins` or `/media`. oauth2-proxy checks groups. |
| Role | A Keycloak client role such as `media-view`. role-enforcer checks roles. |
| Tier | A service access class: public, member (SSO), admin, or paid (API key). |
| Account request | A prospect's ask for an account. Today: none exists. Section 7 adds it. |
| Approval | An admin decision that grants a request. Today: none exists. |
| Invitation | The admin-created account plus its welcome email. This exists today. |

## 3. System Map (Current)

Three separate authentication surfaces exist today. This is the root fact
that shapes every flow.

```
                     ┌──────────────────────────────────────────────┐
 Prospect / Member   │                  becklab.cloud               │
        │            │  /  portal  profile  admin  api/*            │
        ▼            │  (landing-page-gateway: Express session,     │
   Browser ──────────│   Keycloak password grant, Directus tickets) │
        │            └──────────────────────────────────────────────┘
        │            ┌──────────────────────────────────────────────┐
        ├───────────►│  *.becklab.cloud services                    │
        │            │  (Traefik: sso-*-chain → oauth2-proxy cookie │
        │            │   → role-enforcer → service)                 │
        │            └──────────────────────────────────────────────┘
        │            ┌──────────────────────────────────────────────┐
        └───────────►│  paid micro (cron/dns.tools.becklab.cloud)   │
                     │  (auth-micro: X-API-Key or Bearer JWT,       │
                     │   Redis-backed, fail closed)                 │
                     └──────────────────────────────────────────────┘
```

| Surface | Identity store | Session | Evidence |
|---------|---------------|---------|----------|
| Portal (`/portal`, `/profile`) | Keycloak `homelab` realm (password grant, client `beckcloud-web`) | Express cookie session | `apps-source/apps/landing-page/server.js` |
| Services (`*.becklab.cloud`) | Keycloak (Authorization Code, client `oauth2-proxy`), LLDAP groups upstream | oauth2-proxy cookie `_oauth2_admin` or `_oauth2_media` in Redis | `docs/research/sso-coverage.md` |
| Paid micro | auth-micro API keys in Redis | JWT per key (default 720 h) | `apps-source/tools/auth-service/README.md` |

**Key consequence:** a portal login does not create the service SSO session,
and a service login does not create the portal session. A member logs in
separately per surface. Section 7 fixes this.

## 4. Personas

| Persona | Who | Needs |
|---------|-----|-------|
| Prospect | Visitor without an account | Learn what BeckCloud offers; request an account; know what happens next. |
| Member | User in `/media` or a member group | One login; see and open my services; manage my profile; get help. |
| Admin | User in `/admins` | Everything Members need, plus the invite tool, user and role management, the ticket queue, and audit. |
| Paid customer | Micro-tier subscriber | Create and revoke my own API keys; watch my quota. |
| Service account | Machine identity (`beckcloud.service` role) | Stable API credentials. No UI. Out of flow scope. |

## 5. Current-State Flows (As-Built)

Each flow lists trigger, steps, and the evidence path. "Gap G-n" markers
point to section 6.

### F0. Account Creation — Admin Invitation (only path today)

**Trigger:** an admin decides a person needs an account. There is no
self-service request and no approval step. **Gap G-1.**

1. Admin opens `admin.becklab.cloud` (sso-admin-chain, `/admins` group).
2. Admin enters username, email, display name, and selects groups.
   The tool fetches groups live from LLDAP.
3. On submit, user-invite creates the user in LLDAP with a random
   password and adds the groups.
4. user-invite sends an invitation email through the Postfix relay.
   The email contains the credentials and a link to the Keycloak account
   page where the invitee sets a personal password.
5. Keycloak picks the user up through LDAP federation. Sync is READ_ONLY
   and runs on a 1-hour interval; an admin can trigger "Sync all users".
   **Gap G-2:** a member created moments ago cannot log in until sync
   completes, with no status shown.

Evidence: `apps-source/apps/user-invite/README.md`,
`docs/services/user-invite.md`, `docs/keycloak-setup.md`.

> **Documentation conflict:** `docs/services/user-invite.md` describes a
> "public signup form" at `invite.becklab.cloud`. The deployed tool is
> admin-only at `admin.becklab.cloud`. Treat the service doc as stale.

### F1. First Login and Password (current)

1. Invitee opens the Keycloak account link from the email.
2. Invitee enters the random password and sets a new password.
   **Gap G-3:** Keycloak's LDAP federation is READ_ONLY. Verify whether the
   password write succeeds or Keycloak silently stores a local credential.
   The flow behaves differently in each case. Do not ship a self-service
   password feature before this verification.
3. Invitee logs in at the portal login overlay
   (`POST /api/auth/login`, password grant) or at any protected service.
4. There is no forced first-login password change. **Gap G-4.**

### F2. Steady-State Service Login (SSO path)

**Trigger:** a browser opens a protected service, for example
`sonarr.becklab.cloud`.

1. Traefik finds no cookie. It answers with the sso-redirect handoff page
   ("Signing in, please wait…"). curl sees a bare 401. That is expected.
2. The page redirects to the correct oauth2-proxy
   (`oauth2.becklab.cloud` for admin tier, `oauth2-media` for media tier),
   with the original URL as the return target.
3. oauth2-proxy redirects to Keycloak (realm `homelab`, branded theme).
4. The member authenticates. Keycloak returns an ID token that carries the
   `groups` claim from LLDAP.
5. oauth2-proxy checks `allowed_groups`, stores a Redis session, sets the
   `_oauth2_admin` or `_oauth2_media` cookie, and returns to the original
   URL.
6. role-enforcer re-checks JWT roles against the per-service policy.
   Access passes; the service receives `X-Auth-Request-User`,
   `-Email`, `-Groups`, and `-Access-Token` headers. Grafana uses the
   email header to auto-create the user.
7. A wrong-tier user gets a rejection at the oauth2-proxy gate. There is no
   page that explains the denial or offers an access request. **Gap G-5.**

Evidence: `docs/research/sso-coverage.md`, `docs/rbac-system.md`.

### F3. Steady-State Portal Login (separate path)

1. Member opens `becklab.cloud/portal`. The route carries no SSO
   middleware; the page shows its own login overlay.
2. The member enters credentials. `POST /api/auth/login` runs a Keycloak
   password grant with client `beckcloud-web`, then resolves realm roles
   through the Keycloak admin API.
3. Express sets its own session cookie. The service SSO cookie is not
   created. **Gap G-6:** two parallel login systems, two password boxes,
   and no shared session. The password grant also exposes the raw
   password to the gateway; the target flow replaces it with the
   Authorization Code flow.
4. Portal dashboard shows: greeting, service cards, service status,
   account section, ticket link, admin link (visible for admins).

### F4. Service Access Consumption (member view)

1. The member navigates by memory or from `home.becklab.cloud`
   (Homepage dashboard; media-tier cookie).
2. The portal "All services" grid lists services with search and filters.
   The list is not personalized: a member sees services they cannot open.
   **Gap G-7.**
3. Clicking a permitted service repeats F2 silently when the SSO cookie is
   valid. The `X-Auth-Request-Access-Token` header makes auto-login to
   native-OIDC services possible (Jellyfin, CADAM). No flow uses it yet.

### F5. Self-Service (current)

| Action | Where | Path | Status |
|--------|-------|------|--------|
| View profile | `/profile` | `GET /api/profile` | Works |
| Edit name, email | `/profile` | `PUT /api/profile` (Keycloak admin API) | Works |
| Change password | `PUT /api/profile` accepts a `password` field but ignores it | — | **Broken/no-op. Gap G-8.** Only path: Keycloak account console link. |
| Forgot password | nowhere | — | **Missing. Gap G-9.** |
| View my groups | `/profile` | `GET /api/profile/groups` (LLDAP) | Works |
| Avatar | `/profile` | `POST /api/profile/avatar` | Works |
| Sessions, security view | `/profile` | `GET /api/profile/sessions`, `/security` | View only |
| Open support ticket | `/profile` | `POST /api/profile/ticket` (Directus) | Works: open → in_progress → resolved → closed, comments, attachments |
| Manage access (request, upgrade) | nowhere | — | **Missing. Gap G-10.** |
| Manage my API keys (paid) | nowhere | — | Admin-only auth-micro endpoints exist; no member self-service. **Gap G-11.** |
| Log out — portal | portal | `POST /api/auth/logout` destroys the Express session only | Partial |
| Log out — services | oauth2-proxy | clears cookie + Redis session → logout-page → home | Partial |
| Log out — everywhere | nowhere | Keycloak browser session survives both | **Gap G-12: no single sign-out.** |

### F6. Access Change and Offboarding (current)

1. Admin edits LLDAP group membership at `lldap.becklab.cloud` or through
   `PUT /api/users/:username`.
2. Keycloak re-syncs groups within 1 hour. Tokens keep old groups until
   they expire. Expect up to hours of stale access. **Gap G-13.**
3. Offboarding: delete or disable the LLDAP user. Nothing revokes active
   oauth2-proxy sessions or issued auth-micro keys. **Gap G-13 covers this.**

### F7. Paid Micro Access (API key path)

1. Admin creates a key: `POST /api/v1/keys` with userId and tier.
2. Customer calls `POST /api/v1/validate` to exchange the key for a JWT
   (newest JWT wins; revocation drops both).
3. Every request to `cron.tools.becklab.cloud` or
   `dns.tools.becklab.cloud` validates the key or JWT against Redis and
   increments the monthly quota. Redis outage fails closed with
   `503 storage_unavailable`.
4. Today the customer cannot list, create, or revoke keys themselves
   (Gap G-11) and has no quota view.

Evidence: `apps-source/tools/auth-service/README.md`,
`docs/reference/security-audit-micro.md`.

## 6. Current-State Gaps

| # | Gap | Impact | Fixes in |
|---|-----|--------|----------|
| G-1 | No account request or approval flow; admin-initiated only | Prospect dead-ends at a contact email | T1, T2 |
| G-2 | 1-hour LLDAP→Keycloak sync lag, no status | "Account does not exist yet" at first login | T2, T3 |
| G-3 | READ_ONLY LDAP vs password writes unresolved | First-login password step may silently fail | Decision D-3 |
| G-4 | No forced first-login password change | Shared random password persists | T3 |
| G-5 | Access denial has no explanation or request action | Member gives up; admin gets email | T5 |
| G-6 | Portal and services use separate login systems | Double logins; password grant exposes credentials | T4 |
| G-7 | Portal service list is not filtered by access | Member clicks dead tiles | T5 |
| G-8 | Password change in profile is a no-op | Users believe it works | T6 |
| G-9 | No forgot-password flow | Admin becomes the only reset path | T6 |
| G-10 | No self-service access management | All role changes go through admin chat | T5 |
| G-11 | No member self-service for API keys/quota | Admin does data entry for every key | T7 |
| G-12 | No single sign-out | Session survives logout | T4 |
| G-13 | Stale access after group edits and offboarding | Security risk; no session revocation | T8 |

## 7. Target-State Flows (Proposed)

Approve these before wireframing. Each flow names its screens (S-numbers in
section 8).

### T1. Discover and Request an Account

**Actor:** Prospect. **Trigger:** visitor wants access. **Screens:** S1, S2, S3.

1. Prospect browses the public site and the public services catalog (S1).
   The catalog marks each service public, member, admin, or paid.
2. Prospect selects **Request an account** and completes the request form
   (S2): name, email, desired access, and reason. A promo-code field gates
   open signups if approval volume requires it.
3. The gateway stores the request in a Directus `account_requests`
   collection and shows the "request received" page (S3) with the expected
   review time.
4. Admins receive an email and an admin-panel badge.

**Alternate:** duplicate email → same confirmation page; the request is not
duplicated. **Error:** storage failure → retry message; no silent loss.

### T2. Approve or Decline (Admin)

**Actor:** Admin. **Trigger:** a request exists. **Screens:** S14.

1. Admin opens the approval queue (S14) and reads request, desired access,
   and reason.
2. Admin approves: the tool creates the LLDAP user, assigns the approved
   groups, triggers the Keycloak sync immediately, and generates a
   single-use activation token. (This resolves G-2.)
3. Admin declines with a reason. The requester receives the decline email.
4. Every decision writes an audit event (existing audit-sync path).
5. Admin may edit the approved groups before the request is approved.

### T3. Activate Account and First Login

**Actor:** New member. **Trigger:** invitation email. **Screens:** S4, S5, S6.

1. Invitee opens the invitation email (S4) and selects the activation
   link. The link is time-limited and single-use.
2. Keycloak forces a new password on first login
   (`REQUIRED_PASSWORD_CHANGE`). See Decision D-3 before building.
3. Keycloak lands the invitee on the portal dashboard (S6) with both the
   Keycloak session and the portal session established (T4).
4. A checklist card on the dashboard offers: confirm email, enable MFA,
   browse your services.

**Alternate:** expired activation link → activation page offers "send a new
link", which notifies admins.

### T4. Unified Login and Logout

**Actor:** Member. **Screens:** S5, S17.

1. Any protected surface (portal, profile, admin, service) sends an
   unauthenticated browser to the single branded Keycloak login (S5) with
   a return target.
2. The portal adopts the same Authorization Code flow the SSO chain uses.
   The gateway keeps its session cookie through a callback; the password
   grant is removed.
3. One login therefore opens portal, profile, admin panel, and every SSO
   service the member's groups allow.
4. **Log out** anywhere returns to the signed-out page (S17). Logout
   destroys: the Express session, the oauth2-proxy cookie and Redis
   session, and the Keycloak session (logout endpoint). The return target
   is the public site.

**Alternate:** session expiry mid-work → silent re-auth redirect back to
the original URL, not to a home page.

### T5. Browse, Use, and Request Service Access

**Actor:** Member. **Screens:** S6, S7, S8, S11, S18.

1. The portal dashboard (S6) shows: greeting, my-services count, service
   status, and quick access.
2. **My services** (S7) lists only services the member's groups and roles
   allow (fixes G-7). Tiles deep-link with auto-login via the existing
   access-token header where the service supports it.
3. **Status** (S8) shows per-service health for services the member can
   use, with last checked time.
4. The remainder lives under **Request access** (S11): each locked
   service with what it is and a request button.
5. A member who reaches a denied service gets the access-denied page
   (S18), not a bare 401 or redirect loop. S18 offers: what role is
   required, request-access button, help link.
6. Access requests land in the same admin approval queue (S14) as account
   requests. Approve adds the group and triggers the sync (fixes G-10).

**Error:** status feed unreachable → page shows "status unavailable",
never fake green.

### T6. Manage My Profile and Security

**Actor:** Member. **Screens:** S9, S10.

1. Profile (S9): name, email, avatar, my groups, my role badges
   (existing APIs).
2. Security (S10): change password (real write, fixes G-8), enable MFA
   (Keycloak credential path), view sessions with device and time,
   revoke a session.
3. Forgot password (S10 variant): email code → set new password. The
   mechanism follows Decision D-3.
4. Notification preferences for ticket updates.

### T7. Manage My API Keys (Paid Tier)

**Actor:** Paid customer. **Screens:** S12.

1. Member opens **API keys** (S12) from the profile.
2. Member creates a key (name + optional expiry), copies it once
   (shown one time only), or revokes a key.
3. The panel lists keys with created date, last used, tier, and monthly
   quota usage from auth-micro.
4. The gateway calls the auth-micro admin API with a delegated,
   per-user-scoped token. (Today admin endpoints are global; see
   Decision D-4.)

### T8. Offboard a Member (Admin)

**Actor:** Admin. **Screens:** S15.

1. Admin selects the user in the users page (S15) and chooses **Disable**
   or **Delete**.
2. The tool disables the LLDAP user, disables the Keycloak federation
   entry, revokes auth-micro keys for the user, and removes active
   oauth2-proxy Redis sessions.
3. An audit event records who did it and when.
4. Disabled users cannot log in anywhere: LLDAP is the upstream truth and
   Redis session deletion kills live SSO sessions (fixes G-13).

**Current-build note:** step 2 requires new glue (session purge + key
revoke). Until built, this flow stays aspirational; wireframes may draw it.

### T9. Get Help (Tickets, both directions)

**Actor:** Member and Admin. **Screens:** S13, S16.

1. Member opens a ticket from the portal sidebar or the access-denied
   page: category, service, description, attachment.
2. Status model: open → in_progress → resolved → closed. Reopen allowed.
   Member comments; admin comments; both see the thread (S13).
3. Admin works the queue (S16): filters by status and service, assignment,
   status transitions, attachment download.
4. Ticket events email both parties. The existing engine supports this;
   the redesign supplies member and admin views.

## 8. Screen Inventory (Input to Wireframe Card `02c9f439`)

| # | Screen | Flow | Notes |
|---|--------|------|-------|
| S1 | Public services catalog | T1 | Public/member/admin/paid badges |
| S2 | Account request form | T1 | Public |
| S3 | Request received | T1 | Public |
| S4 | Invitation / activation email + set-password page | T3, T6 | Time-limited link |
| S5 | Unified login (Keycloak branded theme) | T4 | One login everywhere; replace portal overlay |
| S6 | Portal dashboard | T3–T5 | Exists; add checklist, role badges |
| S7 | My services (filtered) | T5 | Filter/search/exists; add personalization |
| S8 | Service status | T5 | Exists; scope to member services |
| S9 | Profile | T6 | Exists at `/profile` |
| S10 | Security: password, MFA, sessions, forgot password | T6 | New; S10 variant = forgot-password |
| S11 | My access + request access | T5 | New |
| S12 | My API keys + quota | T7 | New (paid) |
| S13 | My tickets + ticket detail | T9 | New member view |
| S14 | Admin: approval queue (accounts + access) | T2, T5 | New |
| S15 | Admin: users + roles + offboard | T8, T5 | Exists in admin panel; add disable |
| S16 | Admin: ticket queue | T9 | New admin view |
| S17 | Signed-out page | T4 | Exists (`logout-page`); rebrand |
| S18 | Access denied with request path | T5 | New |

Design constraints from the brand system: dark-mode-first, Ember Gold
`#E8A838`, Violet Haze `#7C5CFC`, Coral Pulse `#FF6B4A`, Deep Space
`#0F1729`, JetBrains Mono headings, Inter body. See
`docs/brand/BRAND-GUIDE.md` and `docs/brand/website/admin/README.md`.

## 9. Decisions Needed at Approval

| # | Decision | Options | Recommendation |
|---|----------|---------|----------------|
| D-1 | Portal authentication target | a) portal behind the oauth2-proxy chain; b) portal owns an Authorization Code flow (same Keycloak) | b; keeps gateway sessions and Directus integration, removes the password grant (G-6) |
| D-2 | Account request openness | a) open form; b) promo-code form; c) admin invites only | b for launch; revisit |
| D-3 | Password lifecycle with READ_ONLY LLDAP | a) make LLDAP writeable from Keycloak; b) portal writes passwords to LLDAP via admin API; c) Keycloak-local credentials | Verify G-3 first, then choose; b keeps one source of truth |
| D-4 | auth-micro per-user key management | build a scoped member endpoint vs expose admin API through the gateway | scoped `/api/v1/keys/mine` endpoint |
| D-5 | Single sign-out depth | a) portal + oauth2-proxy only; b) plus Keycloak session | b; otherwise logout feels broken |
| D-6 | Session revocation on offboarding | build Redis session purge now vs phase 2 | phase 2, documented in T8 note |

## 10. Sources

| Document | Use |
|----------|-----|
| `docs/research/sso-coverage.md` | Live SSO architecture audit (2026-12-01) |
| `docs/rbac-system.md` | Roles, role-enforcer, audit pipeline |
| `apps-source/apps/landing-page/server.js` | Portal routes: login, profile, tickets, admin |
| `apps-source/apps/user-invite/README.md` | Invitation flow truth |
| `apps-source/tools/auth-service/README.md` | auth-micro v2 verified contract |
| `docs/keycloak-setup.md` | Realm, federation, groups claim setup |
| `docs/archive/SSO-AUDIT-2026-08-21.md` | Earlier audit, archived 2026-12-08; per-service middleware inventory. Fresh truth: `docs/research/sso-coverage.md` |
| `docs/services/homepage.md`, `sso-redirect.md`, `logout-page.md` | Login handoff and logout pages |
| `docs/brand/website/portal.html`, `profile/` | Current portal prototype |

---

*Change control: this document is the approval gate for card `02c9f439`
(wireframes). Record approval in the workboard card comments.*
