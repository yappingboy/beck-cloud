# BeckCloud Documentation

All documentation for the BeckCloud homelab infrastructure. Index refreshed 2026-12-08 (card `dbd9d1db`); doc-side change history lives in [CHANGELOG.md](CHANGELOG.md).

## Quick Links

### Getting Started
- **[Docs Guide](DOCS-GUIDE.md)** — How this documentation is organized, formatted, and maintained
- **[Writing Standard](Writing-Standard.md)** — ASD-STE100 rules every doc here follows
- **[Filing System](FILING-SYSTEM.md)** — Repo layout, naming conventions, templates (source of truth for where things go)
- **[Lifecycle Policy](DOCS-LIFECYCLE-POLICY.md)** — Documentation management policy
- **[Docs Changelog](CHANGELOG.md)** — What changed in the docs, and when
- **[System Overview](reference/system-overview.md)** — Executive summary of the entire stack (start here)

### Reference Docs (auto-generated from live cluster data)
- [Services Catalog](reference/services-catalog.md) — Every service with ports, images, PVCs, status; dead services labelled with the command that proves it
- [Namespace Descriptions](reference/namespace-descriptions.md) — Purpose and services per namespace (32-namespace live index)
- **Namespace pages** — [`namespaces/`](namespaces/), one per live namespace except the three prototype sandbox namespaces (`sbx-probe`, `user-alice`, `user-bob`), which the sandbox pattern docs cover. Newest page: [files](namespaces/files.md) (Nextcloud, 2026-12-08)
- [Networking & Ingress](reference/networking-ingress.md) — Traefik routing, SSO middleware chains, TLS
- [Storage & Backups](reference/storage-backups.md) — PVs, PVCs, Velero schedules, MinIO
- [GitOps & Automation](reference/gitops-automation.md) — Flux CD pipeline, Ansible playbooks, SOPS
- [Flux Structure Guide](reference/flux-structure.md) — How Flux manifests are organized
- [Repo Inventory](reference/repo-inventory.md) — What lives where in this repo
- [Security Suite](reference/security-suite.md) — Wazuh, Trivy, Suricata, Falco
- [Micro Security Audit](reference/security-audit-micro.md) — `*.tools.becklab.cloud` edge audit (2026-12-03)
- [Per-User Sandbox Pattern](reference/user-sandbox-pattern.md) — Tier S1 tenant design: quotas, network policy, RBAC, SSO edge (covers `user-alice`, `user-bob`, `sbx-probe`)
- [Business Plan](reference/business-plan.md) — Historical business record; several sections stale, see page banner
- [VPS Offerings](reference/vps-offerings.md) — Tier specs, pricing, host capacity for the VPS revenue stream
- [VPS Network Isolation](reference/vps-network-isolation.md) — Tenant networking options and the sold-port design
- [VPS Metering & Invoicing](reference/vps-metering.md) — Showback hours → $3/7/15/25 tier invoices; payment-rails options (decision pending)
- [Project Plans](reference/project-plans.md) — Micro-platform plan tracker, now a shipped/history record

### Runbooks & Procedures
- [Deployment Runbook](runbooks/deployment-runbook.md) — Bare-metal to running system
- [New Service Runbook](runbooks/new-service-runbook.md) — Add a micro-namespace service end to end
- [Deploy Preview & Dry-Run](runbooks/deploy-preview.md) — Validate build+deploy changes before they hit the cluster
- [Image Digest Bump Pipeline](runbooks/image-digest-bump.md) — GHCR → Flux digest flow
- [Procedures & Runbook](runbooks/procedures-runbook.md) — Common ops tasks, troubleshooting, post-deploy checklist
- [User Sandbox Onboarding](runbooks/user-sandbox-onboarding.md) — Create, verify, and destroy a per-user sandbox namespace
- [Memory Search Recovery](runbooks/memory-search-recovery.md) — Restore agent memory search when it drops off the strata inference host
- [VPS Customer Onboarding](runbooks/vps-customer-onboarding.md) — LLDAP → Sunstone → first VM; two blockers marked 2026-12-12
- [VPS Customer Self-Service](runbooks/vps-customer-selfservice.md) — Power ops + console handout, plus the verified operator CLI

### Service Pages
- [`services/`](services/) — One page per catalogued service (~58 pages; newest first). The [Services Catalog](reference/services-catalog.md) is the index that orders them; single-purpose `micro` tools have no individual pages yet (known gap, tracked in the catalog footer).

### Setup & Access Guides
- [Keycloak + LLDAP Setup](keycloak-setup.md) — Full IdP federation configuration
- [RBAC System](rbac-system.md) — role-enforcer + oauth2-proxy middleware enforcement

### Research & Decision Records
Dated records — cite with their date, don't expect live accuracy:
- [Service Removal Inventory](research/service-removal-inventory.md) — **The kill list (2026-12-07): freshest dead/alive truth**
- [Service Removal Approval Checklist](research/service-removal-approval-checklist.md) — What Stephen must approve before kill-list items die
- [SSO Coverage](research/sso-coverage.md) — Per-host SSO/auth state (2026-12-01; supersedes the archived 2026-08 SSO audit)
- [Permission Matrix](research/permission-matrix.md) — User/group permission matrix (2026-07-24)
- [RBAC Design](research/rbac-design.md) — Design record (2026-08-21); shipped admin-panel RBAC diverged
- [Provisioning Standardization](research/provisioning-standardization.md) — Proposal (2026-07-31)
- [Theming Audit](research/theming-audit.md) — Brand palette rollout audit (2026-11-28)
- [User Sandbox Isolation](research/user-sandbox-isolation.md) — Tier S1 isolation design (2026-12-07)
- [User Sandbox Prototype Report](research/user-sandbox-prototype-report.md) — What the `sbx-probe`/`user-*` prototype proved
- [Strata Inference Hardening](research/strata-inference-hardening.md) — Nova's own inference host runbook (2026-11-10)
- [Nextcloud vs ownCloud Decision](research/nextcloud-vs-owncloud-decision.md) — Why greenfield Nextcloud (2026-12-08)
- [LLDAP vs OpenLDAP Decision](research/lldap-vs-openldap-decision.md) — Keep LLDAP; reopen triggers + contingency plan (2026-12-11)
- [VPS Self-Service Audit](research/vps-selfservice-audit-2026-12-12.md) — Three blockers to customer self-service, incl. a cross-tenant VM read defect (2026-12-12)

### Launch (Phase 5 — drafts pending Stephen's go-ahead, NOT published)
- [Launch Blog Post hub](launch-blog-post.md) — Venue drafts index + shared pre-publish blockers
- [r/selfhosted draft](launch/launch-reddit-selfhosted.md) · [r/homelab draft](launch/launch-reddit-homelab.md) · [Hacker News draft](launch/launch-hacker-news.md)
- [Phase 5 Launch Checklist](launch/phase5-launch-checklist.md) — Verification report (2026-12-08)
- [OpenAPI Specs](openapi/README.md) — Public API specs for `tools.becklab.cloud` services (not yet hosted)

### UX
- [Account Lifecycle & Portal Flows](ux/account-lifecycle-flows.md) — Request → approval → login → service access → self-service (current + target flows)
- [Portal Redesign Wireframes](ux/wireframes.md) — Lo-fi wireframes for screens S1–S18 implied by the approved flows

### Maintenance
- [Maintenance SOPs](maintenance/MAINTENANCE-SOP.md) — Recurring tasks, rotation schedules, incident response

### Ansible
- [SOPS Key Rotation](ansible/SOPS-ROTATION.md) — How to rotate SOPS age keys

### Brand
- [Brand Guide](brand/BRAND-GUIDE.md) — Name, taglines, voice
- [Color Reference](brand/COLORS.md) — Palette, usage, contrast
- [Logo Specification](brand/LOGO.md) — Mark, geometry, variations
- [Website Source](brand/website/) — Static site source files

### Audit Reports
- [Docs Staleness Audit 2026-12-07](DOCS-AUDIT-2026-12-07.md) — per-page verdicts + the 2026-12-08 erratum; drove the December fix pass

### Archive
- [Archive](archive/) — Completed plans, removed code, superseded audits (incl. the 2026-07-20 docs audit and the 2026-08-21 SSO audit)

---

> **Note:** Reference docs under `docs/reference/` are auto-generated by Nova (AI sysadmin) from live cluster data. They're authoritative for current state but should be cross-checked before making operational decisions. Setup guides and runbooks are manually maintained procedural documents. Dead services are never deleted from the docs until the kill-list approval lands (`research/service-removal-approval-checklist.md`) — they carry `Status:` banners instead.
