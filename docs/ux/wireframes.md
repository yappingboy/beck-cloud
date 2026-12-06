# Portal Redesign Wireframes (S1–S18)

> Status: **Draft for review** — Workboard card `02c9f439` (board `ui-ux-redesign`).
> Input: `docs/ux/account-lifecycle-flows.md` (card `fab5d32b`, approved flow map).
> Scope: low-fidelity wireframes for all 18 screens in flow-doc section 8.
> Out of scope: high-fidelity visual design (brand prototypes live in
> `docs/brand/website/`), backend contracts, CSS implementation.

## 0. How to read these wireframes

- These are **lo-fi wireframes**: layout, hierarchy, components, and states.
  Visual styling comes from the brand system (section 1.4 + `docs/brand/BRAND-GUIDE.md`).
- Each screen block lists: **Purpose → Wireframe → Components → States → Interactions → Traceability**.
- S-numbers match flow-doc section 8 exactly. Traceability lines reference
  target flows (T1–T9), gaps fixed (G-1…G-13), and decisions (D-1…D-6).
- `♾` = status dot, `▣/▢` = checkbox, `( )` = radio, `[ ... ]` = button,
  `{ ... }` = input field, `« ... »` = link, `⚑` = badge.

## 1. Frames, navigation, shared components

### 1.1 Public frame (S1, S2, S3, S17)

```
┌──────────────────────────────────────────────────────────────────────┐
│ ⬢ BeckCloud        Services   Portal   Docs        [ Log in ]        │  header
│                                      [ Request an account ]          │  (64px, Deep
├──────────────────────────────────────────────────────────────────────┤   Space, 1px
│                                                                      │   Gunmetal
│                        page content (max 1120px)                     │   border)
│                                                                      │
├──────────────────────────────────────────────────────────────────────┤
│ Built by one. Running for all.      ·  Status  ·  Docs  ·  Contact   │  footer
└──────────────────────────────────────────────────────────────────────┘
```

- Logo left, always links home. CTA **Request an account** = Ember Gold
  primary button; **Log in** = ghost button. Logged-in members see
  **Open portal** instead of the two auth actions.
- Mobile (<768px): header collapses to logo + hamburger; nav items stack.

### 1.2 App frame (S6–S16: portal, profile, admin)

Sidebar + main pattern from the brand admin prototype. One app frame for
member and admin surfaces; admin items appear only for `/admins`.

```
┌────────────────┬─────────────────────────────────────────────────────┐
│ ⬢ BeckCloud    │  Breadcrumb / page title              ⚑admin  ◐me ▾ │
│                ├─────────────────────────────────────────────────────┤
│ Dashboard      │                                                     │
│ My services    │                                                     │
│ Status         │              main content (max 1280px)              │
│ My access      │                                                     │
│ API keys       │                                                     │
│ Tickets        │                                                     │
│ ──────────     │                                                     │
│ Profile        │                                                     │
│ Security       │                                                     │
│ ──────────     │                                                     │
│ ADMIN ▸        │                                                     │
│  Approvals  (3)│                                                     │
│  Users         │                                                     │
│  Ticket queue  │                                                     │
│  Invite tool ↗ │                                                     │
│ ──────────     │                                                     │
│ ⏻ Sign out     │                                                     │
└────────────────┴─────────────────────────────────────────────────────┘
   240px fixed                      fluid
```

- Sidebar: Gunmetal `#1E293B`, active item = Ember Gold left bar + Frost
  text; hover = 8% white wash. Admin section separated by label + rule.
- Top bar: page H2 (JetBrains Mono), notification bell (Coral badge dot),
  avatar menu (Profile, Security, Sign out).
- Mobile: sidebar → bottom tab bar (Dashboard, Services, Tickets, Profile, More).

### 1.3 Shared components

| Component | Spec |
|-----------|------|
| Primary button | Ember Gold bg, Deep Space text, 44px h, radius 8px. States: hover 90% bright, focus gold ring 2px + 2px offset, disabled 40% opacity, pending spinner + label "Saving…". |
| Secondary button | transparent, 1px Violet Haze border, Frost text; hover violet 15% fill. |
| Danger button | transparent 1px Coral Pulse border → filled Coral on confirm step. Destructive actions always use the two-step pattern in 1.3. |
| Tier badges | `⚑public` Greenlight outline · `⚑member` Violet Haze · `⚑admin` Coral Pulse · `⚑paid` Ember Gold. Always badge **text**, never color alone (a11y). |
| Status dot | ♾ Greenlight operational · ♠ Amber degraded · ♺ Red Alert down · ⑂ Violet maintenance. Dot + text label + `title` tooltip; list always shows text. |
| Data table | Header row Gunmetal, row hover 5% white, row height 48px, zebra optional. Sort carets right-aligned; empty table uses shared empty state. |
| Modal / drawer | Modal max 560px centered; drawer 480px right. Esc + backdrop close; focus trap; returning focus to trigger. Destructive modals need typed confirmation only for Delete. |
| Toast | bottom-right, 6s; success green left-bar, error red + persistent until dismissed; action link inside toast. |
| Empty state | 96px line icon, one-line cause, one primary action, one secondary link. Never blank panels. |
| Loading | skeleton rows/tiles (not spinners) for lists and grids; button spinners for submits. |
| Destructive two-step | Explain consequences → confirm button labeled with the verb ("Disable", "Revoke"), never "OK". Offboarding is 3-step (S15). |

### 1.4 Token quick reference (from `docs/brand/`)

| Token | Value | Use |
|-------|-------|-----|
| `--bg` | Deep Space `#0F1729` | page background |
| `--surface` | Gunmetal `#1E293B` | cards, sidebar, tables |
| `--text` / `--text-dim` | Frost `#E2E8F0` / Frost 65% | body / secondary |
| `--primary` | Ember Gold `#E8A838` | CTAs, active nav, headings accents |
| `--secondary` | Violet Haze `#7C5CFC` | links, secondary actions, badges |
| `--accent` | Coral Pulse `#FF6B4A` | alerts, destructive, badges count |
| `--ok / --warn / --err` | `#4ADE80 / #FBBF24 / #EF4444` | status |
| Headings | JetBrains Mono 600/700 | H1–H4 |
| Body | Inter 400/500 | everything else |
| Spacing | 4/8/12/16/24/32/48 | 8px baseline |
| Radius | 8 cards/buttons, 4 chips | — |

### 1.5 Navigation map (IA)

```
public: S1 ─▶ S2 ─▶ S3          S17 signed-out
             │                  ▲
             ▼                  │
auth:   S5 unified login ══▶ S6 portal dashboard ──▶ S7 my services ──▶ service (auto-login)
        (Keycloak, also from       │        │
         service 401 handoff)      │        ├─▶ S8 status
        S4 activation ──▶ S5 ──────┘        ├─▶ S11 my access ──▶ (request) ─▶ S14 admin queue
                                   ├─▶ S9 profile ─▶ S10 security   S18 denied ─▶ S11
                                   ├─▶ S12 API keys                 │
                                   ├─▶ S13 tickets ─▶ S16 admin queue│
                                   └─▶ admin: S14 approvals · S15 users    └─▶ S5 re-login
```

### 1.6 First-login checklist card (used on S6)

Checklist card shown until all items done or dismissed; anchors T3 step 4.

```
┌─ Get set up ──────────────────────────── 1/3 ─┐
│ ▣ Confirm your email address      [ Confirm ] │
│ ▢ Enable MFA                      [ Set up ]  │
│ ▢ Browse your services            [ Browse ]  │
└───────────────────────────────── [ Hide ] ────┘
```

---

## 2. Public screens

### S1 — Public services catalog (T1)

Purpose: prospect (and logged-out member) sees every service and its tier.
Entry: public site nav "Services". Fixes G-1 (dead-end) by CTA rail.

```
┌──────────────────────────────────────────────────────────────────────┐
│  Services that actually run                                          │
│  26 services · live status · four access tiers                       │
│                                                                      │
│  [ Request an account ]   [ Log in ]                                 │
├──────────────────────────────────────────────────────────────────────┤
│  { search services…          }  ⚑All ⚑Public ⚑Member ⚑Admin ⚑Paid   │
│  Sort: [ Most popular ▾ ]                                            │
├──────────────────────────────────────────────────────────────────────┤
│  ┌────────────────┐ ┌────────────────┐ ┌────────────────┐            │
│  │ ⬡ Jellyfin     │ │ ⬡ Sonarr       │ │ ⬡ CADAM        │            │
│  │ Media server   │ │ TV automation  │ │ 3D parametric  │            │
│  │ ⚑member ⚑⚑paid │ │ ⚑admin         │ │ ⚑paid          │            │
│  │ ♾ operational  │ │ ♾ operational  │ │ ⚠ sign-up req. │            │
│  │ [ Open ]       │ │ [ Request ▸ ]  │ │ [ Get key ▸ ]  │            │
│  └────────────────┘ └────────────────┘ └────────────────┘            │
│  … grid, 3 cols desktop / 2 tablet / 1 mobile …                      │
├──────────────────────────────────────────────────────────────────────┤
│  Can't see what you need?  «Request an account» · «Status page»      │
└──────────────────────────────────────────────────────────────────────┘
```

Components: search input (client-side filter), tier chip filters
(multi-select), service card (logo 32px, name H4, one-line desc, tier
badges, live status dot from public status feed), per-card CTA.
Card CTA by tier: public → `[ Open ]`; member/admin → `[ Request ▸ ]` →
S2 with desired access preselected; paid → `[ Get key ▸ ]` → S2 paid note.

States: loading skeleton grid · no results ("No services match «filters»
— [Clear]") · status feed down → dots render `⚪ unknown`, never fake
green (flow-doc T5 error rule).
Interactions: URL reflects filters (`?tier=member&q=nav`); card click =
detail drawer (about, requirements, screenshot, same CTA).
Traceability: T1; G-1.

### S2 — Account request form (T1, D-2b)

Purpose: capture prospect request. Public, no auth. Entry: CTAs on S1/S3/
landing; deep-link `?service=jellyfin` preselects access.

```
┌──────────────────────────────────────────────┐
│  Request an account                          │
│  We review requests within 1 business day.   │
├──────────────────────────────────────────────┤
│  Full name                                   │
│  { Ada Lovelace                    }         │
│  Work/personal email                         │
│  { ada@example.com                 }         │
│  ⚠ "We already have a request for this       │
│    email — no duplicate created." (inline)   │
│                                              │
│  Desired access (pick all that apply)        │
│  ▣ Media (Jellyfin, *arr)   ▣ 3D / CADAM     │
│  ▣ Tools (url, qr, dns…)    ▣ Infra/admin ⚠  │
│  ▣ Paid tier (API key)      ▣ Not sure — ask │
│                                              │
│  Why do you want access?  (required, ≥20 ch) │
│  { family media library + TV automation… }   │
│  20 / 500                                    │
│  Promo code (required at launch, D-2b)       │
│  { ········ }  «Don't have one? Ask us»      │
│                                              │
│  [ Submit request ]      draft autosaved ✓   │
└──────────────────────────────────────────────┘
```

Components: labelled fields, inline validation on blur, checkbox group,
textarea with counter, promo field (hidden if D-2 flips to open — spec
switch documented in component note), autosave to localStorage.
States: disabled submit until required valid · server error toast with
retry (no silent loss, T1 error) · duplicate email → inline notice + same
S3 path as success (T1 alternate) · spam: honeypot field, no CAPTCHA wall.
Interactions: submit → optimistic S3; email confirmation is not required
to submit (admin verifies at S14).
Traceability: T1; G-1; D-2b.

### S3 — Request received (T1)

Purpose: set expectations, reduce "where is my account?" tickets.

```
┌──────────────────────────────────────────────┐
│                     ✓ (green circle)         │
│  Request received                            │
│  We emailed a copy to ada@example.com.       │
│                                              │
│  What happens next                           │
│  1. An admin reviews within 1 business day   │
│  2. Approved? You get an activation email —  │
│     the link sets your password (S4)         │
│  3. Declined? The email says why             │
│                                              │
│  Reference: AR-2411  (save it for follow-up) │
│  [ Back to services ]   «Ask a question»     │
└──────────────────────────────────────────────┘
```

Single-column, centered, 560px. Reference ID from Directus
`account_requests`. No login needed to see it. Duplicate-email visits
render the identical page (T1 alternate: never reveal request content to
a non-owner — the ID is unguessable and shown only on the submit path).
Traceability: T1; G-1.

---

## 3. Auth screens

### S5 — Unified login (T4, D-1b)

Purpose: the **only** password prompt in the system. Keycloak branded
theme; replaces the portal overlay (G-6) and handles every surface.
Entry: any protected URL via sso-redirect handoff or portal callback.

```
            ⬢ BeckCloud

     Signing in to: sonarr.becklab.cloud     ← return-to context line
    ┌────────────────────────────────┐
    │  Email or username             │
    │  { ·························· }│
    │  Password                      │
    │  { ·························· } │ [👁]
    │                                │
    │  «Forgot password?»            │
    │  [ Sign in ]                   │
    │                                │
    │  Don't have an account?        │
    │  «Request one» → S2            │
    └────────────────────────────────┘
     Secured by Keycloak · «Logout everywhere»

    step 2 (MFA enrolled):
    ┌────────────────────────────────┐
    │  Two-factor code               │
    │  { ······ }  (6 digits)        │
    │  [ Verify ]  «Use a recovery   │
    │               code»            │
    └────────────────────────────────┘
```

Rules: 400px centered card on Deep Space; context line names the exact
service (from `redirect_uri` state) so members know where they're going
(T4); Enter submits; caps-lock warning inline; rate-limit → cooldown
message, never "invalid" vs "no such user" distinction leaks (Keycloak
default generic error text kept). Return target preserved through the
whole chain; expired session mid-work returns to **original URL**, not
home (T4 alternate). Password grant removed: this page is the only path
(D-1b — portal completes Authorization Code callback after it).
States: pending (button spinner) · wrong credentials (single generic
inline error) · locked (retry-after seconds) · MFA wrong (same generic).
Traceability: T4; G-6, G-12 (shared session now possible); D-1b.

### S4 — Invitation email + activation / set password (T3)

Email (plaintext + HTML, from Postfix relay via user-invite):

```
Subject: Your BeckCloud account is ready — activate it

  Hi Ada,
  An admin approved your access request (AR-2411).
  [ Activate account & set password ]
  https://becklab.cloud/activate?t=<single-use-token>
  Link works once and expires in 72 h.
  Didn't request this? Reply to this email.
```

Activation page (Keycloak `REQUIRED_PASSWORD_CHANGE` context):

```
┌────────────────────────────────┐
│  Set your password             │
│  Account: ada@example.com      │
│  New password    { ········· } │
│  ▓▓▓░ strength: strong         │
│  Confirm         { ········· } │
│  [ ] Require sign-in change on │
│      first login (default ✓,   │
│      G-4)                      │
│  [ Activate account ]          │
└────────────────────────────────┘
```

States: token valid → form · expired/used → error card with **[ Send a
new link ]** (notifies admins, T3 alternate) · unknown account → generic
"link no longer valid" (no account enumeration).
Note: password write path depends on G-3 verification / decision D-3;
the wireframe is valid for all D-3 options — only the backend target of
the submit changes. On success → S6 dashboard, both sessions established
(T4), checklist card (1.6) shown.
Traceability: T3; G-2, G-3 (flag), G-4; D-3.

### S17 — Signed out (T4, D-5b)

Purpose: honest logout confirmation. Replaces bare logout-page (rebrand).

```
┌──────────────────────────────────────────────┐
│  ✓ You're signed out                          │
│  Portal, services, and Keycloak sessions      │
│  were closed on this device.                  │
│                                              │
│  Redirecting to becklab.cloud in 9 … [now]   │
│  [ Sign in again ]   «Services»               │
└──────────────────────────────────────────────┘
```

Logout destroys: Express session + oauth2-proxy cookies/Redis + Keycloak
browser session (D-5b). Countdown 10s → public site (T4). If any
logout leg failed, show amber partial-notice "Your apps may still be
signed in — [retry sign-out]" (honest state, never silent).
Traceability: T4; G-12; D-5b.

---

## 4. Member self-service screens

All of §4 renders inside the app frame (1.2).

### S6 — Portal dashboard (T3–T5)

Purpose: home base; answers "what can I use, is it up, what's next".
Exists today; wireframe adds personalization.

```
┌─ frame ──────────────────────────────────────────────────────────────┐
│  Good evening, Ada                                   ⚑media ⚑tools  │
│                                                                      │
│  ┌─ Get set up (1.6 checklist, dismissible) ────────────── 2/3 ──┐   │
│  ┌─ My services ─────────────────┐ ┌─ System status ────────────┐│   │
│  │  9 of 26 available to you     │ │  ♾ 24 operational          ││   │
│  │  ⬡⬡⬡⬡⬡⬡⬡⬡⬡  (recent 8 logos)│ │  ⚠ 1 degraded: dns-micro   ││   │
│  │                               │ │  last checked 18:02        ││   │
│  │  [ My services → ]            │ │  [ All status → ]          ││   │
│  └───────────────────────────────┘ └────────────────────────────┘│   │
│  ┌─ Access requests ─────────────┐ ┌─ Tickets ──────────────────┐│   │
│  │  1 pending: Sonarr access     │ │  0 open · [ New ticket ]   ││   │
│  │  submitted 2d ago → [View]    │ │  last: "plex transcode" ✓  ││   │
│  └───────────────────────────────┘ └────────────────────────────┘│   │
│  ⚑admin: [ Approvals (3) ] [ Users ] [ Ticket queue ] [ Invite ↗ ]│   │
└──────────────────────────────────────────────────────────────────────┘
```

Components: greeting + role badges; first-login checklist (1.6, only
until complete/dismissed); my-services card (count from groups/roles —
same filter as S7); status summary (aggregate only, degraded first);
pending-access-request summary (from S11 data); tickets summary; admin
quick row (admins only, links S14/S15/S16 + external invite tool).
States: new member with 0 services → services card shows empty state with
`[ Browse what's available → ]` → S11. Status feed error → amber strip
"status unavailable since 18:02" (never green).
Traceability: T3 (checklist), T5 (personalization); G-7 partial; D-1b.

### S7 — My services (T5)

Purpose: the tiles a member can actually open (fixes G-7). Deep-link with
auto-login where the service supports `X-Auth-Request-Access-Token`.

```
┌──────────────────────────────────────────────────────────────────────┐
│  My services                              { search… } [▾] [grid|list]│
│  9 services from your groups                     ⚑media ⚑tools ⚑3d   │
├──────────────────────────────────────────────────────────────────────┤
│  ┌───────────────────┐  ┌───────────────────┐  ┌───────────────────┐ │
│  │ ⬡ Jellyfin        │  │ ⬡ Navidrome       │  │ ⬡ Homepage        │ │
│  │ ⚑media ⚑auto-login│  │ ⚑media            │  │ ⚑member           │ │
│  │ ⚙ personal prefs  │  │ ♾ operational     │  │ ♾ operational     │ │
│  │ [ Open ↗ ]        │  │ [ Open ↗ ]        │  │ [ Open ↗ ]        │ │
│  └───────────────────┘  └───────────────────┘  └───────────────────┘ │
│  list view: row = icon · name · tier badges · status · [Open↗]       │
├──────────────────────────────────────────────────────────────────────┤
│  Want more? 4 services you don't have access to yet → «Request access»│
└──────────────────────────────────────────────────────────────────────┘
```

Components: search, view toggle (grid default / dense list), sort
(recently used default / A–Z / status), tile badges incl. `auto-login`
support marker, per-service personal prefs link (e.g. Jellyfin parent
lock) where exists. Footer strip counts locked services → S11.
States: empty (new member) → "No services yet" + CTA to S11 · filter
mismatch → clear filters · status feed error per tile (`⚪ unknown`).
Interactions: Open = new tab; SSO cookie silently authenticates (T2/F2);
auto-login marker services get the access-token deep link (F4 note).
Recently-used order is localStorage (no account coupling needed yet).
Traceability: T5; G-7.

### S8 — Service status (T5)

Purpose: health for **member-scoped** services only, incident history.

```
┌──────────────────────────────────────────────────────────────────────┐
│  Status            Showing 9 services you have access to  ⓘ           │
│  ⚠ dns-micro degraded — elevated API latency (since 17:42)            │
├──────────────────────────────────────────────────────────────────────┤
│  Service          Status           Uptime 30d   Latency   Checked    │
│  ⬡ Jellyfin       ♾ operational     99.9%      42 ms     18:02:11   │
│  ⬡ Sonarr         ♾ operational     100%       28 ms     18:02:11   │
│  ⬡ dns-micro      ⚠ degraded        99.1%      310 ms    18:02:11   │
│  …                                                                    │
├──────────────────────────────────────────────────────────────────────┤
│  Incident history (last 30 days)                                      │
│  Dec 4 17:42 – 18:10  dns-micro  degraded  Resolved «details»         │
└──────────────────────────────────────────────────────────────────────┘
```

Table sort by status severity first. `ⓘ` tooltip: "You see the services
you can open; admins see all 26." Auto-refresh 60s + "last checked" stamp.
States: feed unreachable → full-width amber banner "status unavailable
since HH:MM — retrying" + stale rows dimmed with `⚪`; **never renders
optimistic green** (T5 error rule). No incidents → single green strip.
Traceability: T5; G-7 (scoping).

### S9 — Profile (T6)

Purpose: identity + groups truth (extends existing `/profile`).

```
┌──────────────────────────────────────────────────────────────────────┐
│  Profile                                   [ avatar ▸ change ]        │
│  ┌──────────────────────────────┐ ┌────────────────────────────────┐ │
│  │ Identity                     │ │ My access                      │ │
│  │ Name   { Ada        }        │ │ ⚑media ⚑tools                  │ │
│  │ Email  { ada@…      } ⚠unver.│ │ LLDAP groups: /media /tools    │ │
│  │ [ Save ] (only when dirty)   │ │ [ Manage access → ]  (→ S11)   │ │
│  ├──────────────────────────────┤ ├────────────────────────────────┤ │
│  │ Notifications                │ │ Danger zone (→ S10)            │ │
│  │ ▣ Ticket updates (email)     │ │ Password, MFA, sessions →      │ │
│  │ ▣ Status incidents           │ │ [ Security settings → ]        │ │
│  └──────────────────────────────┘ └────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────┘
```

Avatar: upload → 256px crop dialog, instant preview. Email edit warns if
it diverges from LLDAP (`⚠ identity change pending admin` if LLDAP is
source of truth — mirrors D-3 option b). Right rail is read-only mirror
of groups + roles (badges) with `GET /api/profile/groups`.
States: save spinner + toast on success; conflict → inline error, keep
edits.
Traceability: T6.

### S10 — Security (T6)

Purpose: real password change (G-8), MFA, sessions (fixes "view only"),
forgot-password entry. New screen.

```
┌──────────────────────────────────────────────────────────────────────┐
│  Security                                                            │
│  ┌─ Password ──────────────────┐ ┌─ Two-factor ────────────────────┐ │
│  │ Current      { ·········· } │ │ Status: ⚠ not enabled           │ │
│  │ New          { ·········· } │ │ 1 scan QR in authenticator app  │ │
│  │   ▓▓▓░ strength meter       │ │ 2 enter 6-digit code { ······ } │ │
│  │ Confirm      { ·········· } │ │ [ Enable MFA ] recovery codes   │ │
│  │ [ Update password ]         │ │   ⇩ download / print            │ │
│  │ (D-3 note: write path to    │ └─────────────────────────────────┘ │
│  │  LLDAP vs Keycloak-local)   │ ┌─ Sessions ──────────────────────┐ │
│  └─────────────────────────────┘ │ Device · IP · Location · Last act│ │
│ ┌─ Recovery codes ─────────────┐ │ Chrome · 24.2.2.2 · now   [⨯]   │ │
│ │ ▣ download (10 codes, shown  │ │ Firefox · 98.1.1.1 · 2d ago [⨯] │ │
│ │ once after MFA enable)       │ │ [ Sign out other sessions ]     │ │
│ └─────────────────────────────┘ └─────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────┘
```

Password change posts to the fixed `PUT /api/profile` path (no-op today,
G-8); success toast "Password updated — other sessions unaffected" (or
"re-enter password elsewhere" if D-5a chosen). Sessions list from Keycloak
+ oauth2-proxy sessions; revoke = destroy Redis session (T8 glue reused).
Forgot password (S10 variant, reached from S5 «Forgot password?»):

```
│  Reset password   Step 1 of 2   ────────○────────
│  { ada@example.com }        [ Email reset code ]
│  → step 2: 6-digit code + new password (same rules as S4)
```

States: weak new password → submit disabled + rule list (length, common,
not-username) · wrong current → generic inline error + rate-limit note ·
MFA pending (wrong code → resend QR with expiry countdown) · reset email
rate-limited → cooldown timer. After password change or offboarding
notice: "sign back in" path is S5 (T4).
Traceability: T6; G-8, G-9; D-3, D-5.

### S11 — My access + request access (T5, G-10)

Purpose: member-truth of access + the request path for everything else.

```
┌──────────────────────────────────────────────────────────────────────┐
│  My access                                                           │
│  Current  ·  Requests (1)  ·  Catalog                                │
├──────────────────────────────────────────────────────────────────────┤
│  CURRENT ACCESS                                                      │
│  /media   Media services   granted Dec 1   ⚑member                   │
│  /tools   Tools            granted Dec 1   ⚑member                   │
├──────────────────────────────────────────────────────────────────────┤
│  REQUESTS                                                            │
│  Sonarr (admin)      ⚑pending   submitted Dec 4   [ Cancel ]         │
│    "Needed for the family TV library…"                                │
│  Radarr (admin)      ✓ approved Dec 3 — now on My services           │
│  Grafana             ✕ declined Dec 2 — reason: "reach us in chat    │
│    first"                                  [ Request again ]          │
├──────────────────────────────────────────────────────────────────────┤
│  REQUEST NEW                                    { search catalog… }  │
│  ┌──────────────┐ ┌──────────────┐ ┌──────────────┐                  │
│  │ ⬡ Sonarr     │ │ ⬡ Grafana    │ │ ⬡ Admin panel│                  │
│  │ ⚑admin       │ │ ⚑admin       │ │ ⚑admin  ⚠    │                  │
│  │ [ Request ▾ ]│ │ [ Request ▾ ]│ │ [ Request ▾ ]│                  │
│  └──────────────┘ └──────────────┘ └──────────────┘                  │
│  request popover: reason { …………… } [ Submit ]  (goes to S14 queue)   │
└──────────────────────────────────────────────────────────────────────┘
```

Tabs (anchors work) over one page (URL `?tab=`). Pending row links to
audit trail (approved/denied timestamps). Admin requests get extra ⚠ copy
("admins hold production keys"). Repeated denial of same service surfaces
a "talk to us" hint (anti-spam for queue).
States: no requests → tab shows empty state, badge hidden · request
already pending → button disabled `Requested 2d ago` · duplicate submit →
same pending row (idempotent server-side).
Traceability: T5 (steps 4, 6); G-5 entry from S18; G-10.

### S12 — My API keys + quota (T7, paid tier, D-4)

Purpose: self-service keys against scoped `/api/v1/keys/mine` (D-4).

```
┌──────────────────────────────────────────────────────────────────────┐
│  API keys                          ⚑paid tier · $0 self-hosted ⛁     │
│  This month: ▓▓▓▓▓▓░░░░ 6,240 / 20,000 req  (resets Jan 1)           │
│  ┌──────────────────────────────────────────────────────────────────┐│
│  │ ⚠ New key shown once. Store it now — it can't be retrieved.      ││
│  │ ck_live_9f2a…c71   [ Copy ] [ Done — hide forever ]              ││
│  └──────────────────────────────────────────────────────────────────┘│
│  Name        Tier   Created   Last used        Expires   Status      │
│  scripts     cron   Nov 2     2 min ago        —         ⚙ active ⨯  │
│  laptop-cli  dns    Nov 14    3 days ago       Dec 31    ⚙ active ⨯  │
│  old-thing   dns    Oct 02    41 days ago      —         ✕ revoked   │
│  [ + Create key ]                                                    │
└──────────────────────────────────────────────────────────────────────┘

create modal:  name { … }   tier ( ) cron ( ) dns ( ) all
              expiry ( ) none ( ) 30d ( ) 90d ( ) custom▾
              [ Create ] → key value panel (once)
revoke confirm: revoke "scripts"? requests using it stop within 60s.
              [ Revoke key ] (danger)
```

Quota bar from auth-micro counters; per-key filter toggle on quota bar.
Not paid / no keys yet → screen still reachable from nav, shows the value
copy + disabled CTA with `⚑paid` explainer ("ask for a paid tier via a
ticket") — keeps path for T7 step 1 discoverable.
States: list skeleton · auth-micro down → table-level error "key service
unreachable (fail-closed) — retrying", no fake list · quota 100% → bar
Coral + inline "over quota; requests 429'd" + ticket CTA.
Traceability: T7; G-11; D-4.

### S13 — My tickets + ticket detail (T9)

Purpose: member view of the existing Directus ticket engine.

```
┌──────────────────────────────────────────────────────────────────────┐
│  Tickets                    [ + New ticket ]  filter: ⚑All ⚑Open …    │
│  #212 Plex transcode stuck      ⚑open      dns-micro    2h ago       │
│  #208 Reset MFA                 ✓ resolved — reopen?    Dec 1        │
├──────────────────────────────────────────────────────────────────────┤
│  #212 Plex transcode stuck          status ⚑open  ▾ (you: reopen ✓)  │
│  category: Media · service: Jellyfin                                  │
│  ┌─ thread ────────────────────────────────────────────────────────┐ │
│  │ Ada · Dec 6 17:40   description text + attachment 📎 log.txt ⇩  │ │
│  │ Nova · Dec 6 18:02  "Restarted the pod, watching…" (admin)      │ │
│  │ { reply… }  📎  [ Send ]                                        │ │
│  └─────────────────────────────────────────────────────────────────┘ │
│  [ Close ticket ] (member may close own resolved)                     │
└──────────────────────────────────────────────────────────────────────┘

new ticket modal: category ▾ · service ▾ (only when category=service) ·
   subject · description · 📎 (≤10 MB) · [ Create ]
```

Status model fixed set: open → in_progress → resolved → closed, reopen
allowed (engine today). Member sees transitions, can reply and attach;
status control: members may close/reopen own tickets only.
States: empty → "No tickets. Something broken? Start one." · ticket 404 →
generic not-found (no enumeration). Status changes mirrored in toast;
email both ways (engine does it — copy in thread banner).
Traceability: T9.

---

## 5. Admin screens

### S14 — Admin approval queue (T2, G-1/G-10)

Purpose: one queue for account requests **and** access requests. New
screen (replaces "email + chat" triage).

```
┌──────────────────────────────────────────────────────────────────────┐
│  Approvals (3)         ⚑Account requests (2) │ Access requests (1)   │
│  submitted ▾   ⚑pending ⚑approved ⚑declined   { search… }            │
├──────────────────────────────────────────────────────────────────────┤
│ ▸ AR-2411 Ada Lovelace · ada@example.com            submitted 1d ago │
│    wants: media, tools · reason: "family media library + TV…"        │
│    promo ✓ verified            [ Approve… ]  [ Decline… ]            │
│ ▸ AR-2412 bob@corp.io · ⚠ duplicate of AR-2403      submitted 4h ago │
│    wants: admin ⚠ · reason: "migrating grafana dashboards"           │
│    promo ✗ missing             [ Approve… ]  [ Decline… ]            │
│ ▸ AX-091 Ada L. → Sonarr (admin)                    submitted 2d ago │
│    "needed for TV library"     [ Approve group ▾ ]  [ Decline… ]     │
└──────────────────────────────────────────────────────────────────────┘

approve modal (account):                       decline modal:
┌──────────────────────────────┐   ┌─────────────────────────────────┐
│ Approve AR-2411 Ada Lovelace │   │ Decline AR-2412                 │
│ Groups (editable before      │   │ Reason (sent to requester,      │
│ approval):                   │   │  shown on their S11 if logged): │
│ ▣ /media  ▣ /tools  ▣ /admin │   │ { ··························· } │
│  (edits apply at approve)    │   │ [ Send decline ] (danger)       │
│ ☑ send activation email (S4) │   └─────────────────────────────────┘
│ [ Approve & create ]         │
└──────────────────────────────┘
approve does: create LLDAP user → assign groups → trigger Keycloak sync
immediately (G-2) → activation token → audit event (T2 1–5, atomic per
T2 note; failures surface in toast + remain pending)
```

Row expansion (`▸`) shows full request JSON-ish detail + history.
Badge/tab counts. Duplicate detection = email match against users +
open requests (⚠ inline). Access-request approve = group add + sync +
audit (same engine).
States: empty queue → "Inbox zero ✓ since Dec 4" · queue fetch error →
retry banner, never empty-state-as-zero · approve partial failure →
"User created, sync failed — [ retry sync ]" with the step shown
(partial-success honesty; links S15).
Traceability: T2; G-1, G-2, G-10.

### S15 — Admin users + roles + offboard (T8)

Purpose: user table, group editing, and the honest offboarding sequence.
Extends existing admin panel page.

```
┌──────────────────────────────────────────────────────────────────────┐
│  Users (31)   { search… }   ⚑all ⚑active ⚑disabled   [ Invite user ↗ ]│
│  User            Status    Groups          Last login    Actions     │
│  Ada Lovelace    ⚙ active  /media /tools   2 min ago     ⋯ ▾         │
│  Bob Corp        ⚙ active  /media          3 w ago       ⋯ ▾         │
│  Zoe Ex          ⊘ disabled —              12 w ago      ⋯ ▾         │
│  row ⋯ ▾: Edit groups… · Disable · Enable · Delete… · Reset password │
├──────────────────────────────────────────────────────────────────────┤
│  ▾ expanded Ada: groups chips (add/remove, sync note ⓘ) · sessions → │
└──────────────────────────────────────────────────────────────────────┘

Disable confirm (drawer, 3-step checklist reflects T8 build state):
┌──────────────────────────────────────────┐
│ Disable Bob Corp?                        │
│ Bob loses access everywhere on next      │
│ request; his data and keys remain.       │
│ ☑ disable in LLDAP (source of truth)     │
│ ☑ disable Keycloak federation entry      │
│ ☐ purge active SSO sessions   ⚠ phase 2  │
│ ☐ revoke auth-micro API keys  ⚠ phase 2  │
│ [ Disable ]    ← unchecked boxes show    │
│   "not yet automated — do manually:      │
│    redis-cli … / key revoke" helper      │
└──────────────────────────────────────────┘
Delete… requires typed username (danger modal) + same checklist.
```

`ⓘ sync note`: "Group edits reach SSO ≤1h (Keycloak sync) or now via
[ Sync now ] (admin action, audit-logged)" — documents G-13 residual.
Phase-2 items match flow-doc T8 current-build note (D-6: Redis purge
deferred; wireframe shows the future boxes grayed with helper text).
States: disable partial failure → per-checklist-item error + retry per
step · audit note required for disable/delete (one-line "why", stored).
Traceability: T8; G-13; D-6.

### S16 — Admin ticket queue (T9)

Purpose: triage view over the same ticket engine (S13's data).

```
┌──────────────────────────────────────────────────────────────────────┐
│  Ticket queue (4 open, 1 in progress)                                │
│  ⚑Open ⚑In progress ⚑Resolved ⚑Closed   service ▾  assignee ▾        │
│  ID   Subject                  Status      Service     Age  Assignee │
│  212  Plex transcode stuck     ⚑open       Jellyfin    2h   — [mine]  │
│  209  MFA recovery lost        ◐in_prog    Keycloak    1d   Nova      │
│  row click → S13 detail + admin controls:                             │
│    status ▾ (open→in_progress→resolved→closed) · assign ▾ (self/admin)│
│    reply as admin · resolve w/ note                                   │
└──────────────────────────────────────────────────────────────────────┘
```

Admin-only extras over S13: queue filters, assignment, transition
controls, attachment download (member can too, but admin sees raw file
names). SLA column optional (age only for launch).
States: no open → "Queue clear" state · comment post error → toast +
content preserved in composer.
Traceability: T9.

---

## 6. System pages

### S18 — Access denied (T5, G-5)

Purpose: replaces bare 401 / redirect loop at the SSO gate. Shown by
sso-redirect gate (or oauth2-proxy custom 403 page) with context.

```
┌──────────────────────────────────────────────┐
│  ₫ You don't have access to Sonarr           │
│  This service requires the ⚑admin tier.      │
│  Your groups: /media /tools                  │
│                                              │
│  [ Request access to Sonarr ]  → S11 preset  │
│  «What is this service?» (catalog)           │
│  «Get help / open a ticket»                  │
│  [ Back ]   signed in as ada@… · [ switch    │
│  account ] (clears to S5 with return target) │
└──────────────────────────────────────────────┘
```

Context passed through: service, required group/role, member's current
groups (why they failed — transparency, G-5). Request button deep-links
S11 with service preselected and reason empty. `switch account` fixes the
"logged in as the wrong person" dead-end: S5 with same return target.
States: unknown service name → generic service string · not logged in →
this page appears only post-login (pre-login 401 keeps its existing
redirect to S5 — never show S18 before authentication, avoids leaking
service existence to anonymous users? No — S1 is public; but avoid
leaking *membership graph*).
Traceability: T5; G-5.

### S17 — see §3 (auth frame)

## 7. Cross-cutting specs

**Loading / empty / error rules (all screens):** lists and grids render
skeletons (not spinners); every table/grid/filter needs the three states;
"unavailable" states never imply health/permission the backend didn't
confirm (no fake green, no empty-as-zero); all destructive actions are
two-step with consequence copy and verb-labelled confirms.

**Responsive:** ≥1200px two/three-col; 768–1199px sidebar persists, grids
2-col; <768px bottom tabs, single column, tables → stacked rows
(primary line + secondary line), modals → full-screen sheets. Touch
targets ≥44px (buttons 44, table rows 48 desktop / 56 mobile).

**Accessibility:** WCAG 2.1 AA (brand doc confirms AAA on brand colors);
status/badges always carry text, never color-only; keyboard: tab order
= visual order, skip-to-content on app frame, Esc closes modals/drawers,
focus returns to trigger, focus ring Ember Gold 2px + 2px offset; forms:
`label for`, inline errors with `aria-describedby`, `aria-live="polite"`
toasts; countdown (S17) pausable (reduced-motion / `aria-live` announce).

**Copy voice (from brand guide):** plain, warm, technical. Buttons are
verbs. Errors say what happened + what to do, never blame.

**Dark-mode-first:** all wireframes assume Deep Space bg; light mode is
out of scope for this redesign (brand decision).

## 8. Traceability matrix (screen → flow → gap/decision)

| Screen | Flows | Fixes | Decisions |
|--------|-------|-------|-----------|
| S1 | T1 | G-1 | D-2b |
| S2 | T1 | G-1 | D-2b |
| S3 | T1 | G-1 | — |
| S4 | T3, T6 | G-2, G-4 | D-3 (write path) |
| S5 | T4 | G-6 | D-1b |
| S6 | T3–T5 | G-7 (partial) | D-1b |
| S7 | T5 | G-7 | — |
| S8 | T5 | — | — |
| S9 | T6 | — | D-3 (email/identity) |
| S10 | T6 | G-8, G-9 | D-3, D-5 |
| S11 | T5 | G-5 entry, G-10 | — |
| S12 | T7 | G-11 | D-4 |
| S13 | T9 | — | — |
| S14 | T2, T5 | G-1, G-2, G-10 | — |
| S15 | T8, T5 | G-13 | D-6 |
| S16 | T9 | — | — |
| S17 | T4 | G-12 | D-5b |
| S18 | T5 | G-5 | — |

All 18 screens from the flow map are drawn. Every G-1…G-13 gap and
D-1…D-6 decision from the flow doc appears in at least one screen's
traceability row except G-3 (verification task, not a screen; flagged in
S4/S10) and D-6 (phase-2 checkbox state, S15).

## 9. Notes for builders

1. S5/S4/S17/S18 live in Keycloak theme + sso-redirect/logout pages —
   the branded theme already exists (`apps-source/keycloak-theme`);
   delta is the context line, forgot-password entries, and S18 template.
2. S6–S13 are landing-page-gateway routes (`apps-source/apps/landing-page`)
   + a frontend refresh; S14–S16 extend the admin panel app
   (`apps-source/apps/admin-panel`) or fold into portal admin section —
   recommend folding in (one app frame, sidebar ADMIN ▸ already assumed).
3. S11/S14 share one "access request" record type (Directus collection);
   design once, render two ways.
4. S12 requires the scoped auth-micro endpoint (D-4) — wireframe assumes
   `/api/v1/keys/mine` per flow doc recommendation.
5. Pending decisions from flow-doc §9 are drawn per the recommended
   option; if an approval overrides one, the affected screens are tagged
   inline (D-2b field, D-3 write-path notes, D-5b logout copy, D-6
   checkboxes).

---

*Change control: wireframes are the design input for implementation
cards; visual polish continues in `docs/brand/website/` prototypes.
Record approval in workboard card `02c9f439` comments.*
