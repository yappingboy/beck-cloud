# Docs Changelog

Change history for `docs/` — structural changes, audits, page additions/archives. Newest first. Curated by Nova; commit history under `git log -- docs/` has the full diff-level record.

## 2026-12-16 — VPS metering/invoicing (card `c07d1e82`)

- New page `reference/vps-metering.md` — OpenNebula showback (daily timer, proven live incl. terminated-VM hours) → `vps-invoice` CLI mapping RHOURS to the $3/7/15/25 flat tiers by source `TEMPLATE_ID`, prorated; non-tier VMs flagged UNBILLED. Four collection options proposed for Stephen; recommendation: manual ledger for pilots, Stripe Billing at ~3 customers.
- GitOps: `ansible/playbooks/15-one-vps-billing.yml` + `files/vps-invoice.py` install the CLI and fail fast if the showback timer is disabled.
- `reference/vps-offerings.md` — billing follow-up marked metering-done, payment rail pending; History dated.

## 2026-12-12 — VPS self-service audit + docs (card `89442087`)

- New page `runbooks/vps-customer-selfservice.md` — the customer power-ops/console handout plus the verified interim operator CLI (`onevm shutdown/reboot/poweroff/hold/resume/reset`). Marked **do not publish yet**: the sign-in path does not work for customer accounts.
- New page `research/vps-selfservice-audit-2026-12-12.md` — three verified blockers (edge SSO admin chain on `one.becklab.cloud`, cross-tenant VM reads inside ONE group `users`, no customer API path), plus a 6-row fact-check table against the onboarding runbook.
- `runbooks/vps-customer-onboarding.md` — step 2 marked BLOCKED with the middleware proof; the "powered-off VM eats the quota so the first boot dies" claim corrected (instantiate + boot succeeded at `16G / 16G` usage); facts 6 and 7 added for the SSO chain and the isolation gap; section heading re-dated per fact.
- `index.md` — the VPS pages (`vps-offerings`, `vps-network-isolation`, `vps-customer-onboarding`) were unreachable from the index; all three plus the two new pages are now linked.

## 2026-12-08 — sandbox-portal ships (card `0f305290`)

- New page `services/sandbox-portal.md` — self-service per-user sandbox UI/API at `sandbox.tools.becklab.cloud` (the only SSO-gated `*.tools` host).
- `reference/user-sandbox-pattern.md`: portal is now the primary Create path; "Productize tenant creation" removed from Open work (replaced by kubeconfig hand-out); runbook + namespaces/micro + catalog counts updated (micro 21→22 Deployments, 20 IngressRoutes).

## 2026-12-08 — index rebuild + changelog (card `dbd9d1db`)

- `index.md` rebuilt: new sections for research records, service pages, launch assets, audit reports; the previously unlinked runbook `memory-search-recovery.md`, `rbac-system.md`, `FILING-SYSTEM.md`, `Writing-Standard.md`, and four reference pages (`repo-inventory`, `security-audit-micro`, `business-plan`, `project-plans`) are now reachable from the index.
- New page `namespaces/files.md` — the Nextcloud namespace deployed today (card `686aa3f2`), until now documented nowhere.
- Cluster counts regenerated from live kubectl (17:00 UTC) across `README.md`, `reference/system-overview.md`, `reference/services-catalog.md`, `reference/namespace-descriptions.md`: **32 namespaces, 11 app namespaces, 110 Deployments, 90 app workloads, 19 IngressRoute objects in `micro`** (`image-editor-frontend-deployment` restored today, card `2804759`/`df000c5` lineage); Nextcloud section added to the services catalog; Velero schedule count corrected to 5 (`velero-0`…`velero-4`).
- Archived `docs/SSO-AUDIT.md` → `archive/SSO-AUDIT-2026-08-21.md` (superseded by `research/sso-coverage.md`, 2026-12-01; zero inbound links at move time).
- This `CHANGELOG.md` created; `DOCS-GUIDE.md` structure tree aligned to the post-2026-12-03 repo layout.

## 2026-12-08 — audit fix pass (card `359df783`)

- Fixed all 11 audit-"wrong" pages (commits `5a5101c`, `7ed29ca`): dead services re-labelled with live proof commands (sabnzbd, recyclarr, trivy-operator, homepage/Dashy, landing-page), `services-catalog` + `system-overview` + `flux-structure` + `namespaces/security` + `namespaces/nvidia` rewritten from live kubectl; README counts regenerated.
- Stale reference/runbook pages fixed + audit erratum appended to `DOCS-AUDIT-2026-12-07.md` (`7ed29ca`): three "broken links" were false positives (inline-code examples); methodology note added for future audits.
- `launch-blog-post.md` rewritten as venue-drafts hub; business-plan/launch counts corrected (`d0fa02e`).

## 2026-12-08 — feature docs batch

- `reference/user-sandbox-pattern.md` + `runbooks/user-sandbox-onboarding.md` — Tier S1 sandbox pattern documented (card `5dae6b02`, commit `79d6fba`).
- `launch/phase5-launch-checklist.md` — launch verification report (card `d092c980`, commit `6cfeb5e`).
- `research/service-removal-approval-checklist.md` — kill-list sign-off sheet (card `21807ae9`, commit `62022c9`).
- `research/nextcloud-vs-owncloud-decision.md` — decision memo (cards `6efe74fb`, `c1133dfa`; ownCloud retire closed as verified no-op in `9b3a277`).
- `launch/` — three venue-tailored launch drafts + hub (card `9b7a688e`, commit `ced099c`). **Not published.**

## 2026-12-07 — full docs staleness audit (card `226657c7`)

- `DOCS-AUDIT-2026-12-07.md`: 128 pages checked against live cluster; verdicts 11 wrong / 21 stale / rest current-or-dated. Drove the whole December fix pass.
- `runbooks/new-service-runbook.md` (card `a9e8d1c2`); client-IP preservation documented in networking notes.

## Earlier structural changes (condensed)

- **2026-12-04** — `openapi/` specs README; `runbooks/deploy-preview.md`; `runbooks/image-digest-bump.md`; `ux/account-lifecycle-flows.md`.
- **2026-12-03** — repo consolidation to `apps-source/`: `FILING-SYSTEM.md` (filing source of truth), `reference/repo-inventory.md`, `reference/security-audit-micro.md`.
- **2026-11-23** — `brand/` docs (guide, colors, logo).
- **2026-08-23** — docs review intake (card `2e55701e`): inventory → update pass → index/changelog split that this changelog closes out.
- **2026-07-21** — major restructure: `docs/plans/` retired, archive layout set (see `archive/README.md`).

---

*Housekeeping rule: any doc added, archived, renamed, or structurally re-indexed gets a line here in the same commit. Page-content updates (count refreshes, factual fixes) do not — `git log -- docs/` covers those.*
