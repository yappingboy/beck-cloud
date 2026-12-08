# Documentation Guide

This file explains how the BeckCloud documentation is organized, formatted, and maintained. Read this before making changes to any docs.

> **Writing standard:** every doc in this repo follows [Writing-Standard.md](./Writing-Standard.md). Read it before writing or editing any doc. STE (ASD-STE100 Issue 9) applies to all technical content in this repo. The SOUL.md persona does not.

---

## Repository Structure

Top level, current since the 2026-12-03 `apps-source` consolidation (full filing rules, naming conventions, and templates: [FILING-SYSTEM.md](FILING-SYSTEM.md); Flux manifest layout: [reference/flux-structure.md](reference/flux-structure.md)):

```
beck-cloud/
├── README.md                    # Repo entry point — high-level overview
├── ansible/                     # Bare-metal provisioning (playbooks 00-prereqs → 99-uninstall)
├── apps-source/                 # Application source trees (apps/, tools/, cadam-src/, …)
├── docs/                        # All documentation ← YOU ARE HERE
│   ├── index.md                 # Documentation index (start here)
│   ├── CHANGELOG.md             # Structural doc-change history
│   ├── DOCS-GUIDE.md            # This guide
│   ├── DOCS-LIFECYCLE-POLICY.md # Lifecycle management policy
│   ├── FILING-SYSTEM.md         # Repo layout + naming conventions (source of truth)
│   ├── Writing-Standard.md      # ASD-STE100 writing rules for all docs
│   ├── ansible/                 # Ansible-layer docs (SOPS rotation)
│   ├── archive/                 # Completed plans, removed code, superseded audits
│   ├── brand/                   # Brand identity + website source
│   ├── launch/                  # Phase 5 launch drafts + checklist (unpublished)
│   ├── maintenance/             # Recurring SOPs
│   ├── namespaces/              # One page per live namespace
│   ├── openapi/                 # Public API specs
│   ├── reference/               # Auto-generated cluster reference (by Nova)
│   ├── research/                # Dated research + decision records
│   ├── runbooks/                # Operational procedures
│   ├── scripts/                 # Doc tooling (ste-check.py)
│   ├── services/                # One page per catalogued service
│   └── ux/                      # Account flows + wireframes
├── flux/                        # Flux CD GitOps manifests (flux-system/, infrastructure/, apps/)
├── sandbox/                     # Tier S1 user-sandbox prototype assets
├── secrets/                     # SOPS/age key material — never commit values
└── .sops.yaml                   # SOPS encryption config
```

Docs are also indexed by category in [index.md](index.md); this guide defines the categories and formats, the index lists the pages.

---

## Documentation Categories

### 1. Reference Docs (`docs/reference/`)

**Author:** Nova (AI sysadmin), auto-generated from live cluster data.  
**Audience:** Anyone who needs to understand the current state of the lab.  
**Update cadence:** Reviewed and updated periodically by Nova, or when significant changes occur.

These are **single-source-of-truth** documents. Each covers a specific domain:

| Document | Covers | Key Sections |
|----------|--------|-------------|
| `system-overview.md` | Infrastructure from top to bottom | Hypervisor → K3s → namespaces, service exposure map, SSO architecture, HelmReleases, Ansible playbooks, known issues |
| `services-catalog.md` | Every running service in detail | Per-namespace tables with images, ports, PVCs, status, access patterns |
| `namespace-descriptions.md` | What each namespace contains | Purpose statement + service inventory per namespace |
| `networking-ingress.md` | Traefik, SSO chains, TLS, DNS | Architecture diagrams, middleware flow, IngressRoute inventory, Cilium policies |
| `storage-backups.md` | PVs, PVCs, Velero, MinIO | Storage classes, volume inventory, backup schedules, capacity summary |
| `gitops-automation.md` | Flux pipeline, Ansible, SOPS | Kustomization hierarchy, HelmReleases, playbook order, secret files |
| `security-suite.md` | Security stack plan and status | Wazuh, Trivy Operator, Suricata, Falco, deployment phases |

### 2. Runbooks (`docs/runbooks/`)

**Author:** Stephen + Nova  
**Audience:** Operators performing deployments or troubleshooting.  
**Purpose:** Step-by-step procedures for operational tasks.

| Document | Purpose |
|----------|---------|
| `deployment-runbook.md` | Full bare-metal-to-running deployment guide |
| `new-service-runbook.md` | Add a `micro`-namespace service end to end (doc-first workflow) |
| `deploy-preview.md` | Validate build + deploy changes before they reach the cluster |
| `image-digest-bump.md` | GHCR → Flux digest-bump pipeline |
| `procedures-runbook.md` | Common ops tasks, troubleshooting, post-deploy checklist |
| `user-sandbox-onboarding.md` | Create, verify, and destroy a per-user sandbox namespace |
| `memory-search-recovery.md` | Restore agent memory search on the strata inference host |

### 3. Maintenance SOPs (`docs/maintenance/`)

**Author:** Stephen + Nova  
**Audience:** Operators performing recurring maintenance.  
**Purpose:** Standard procedures for ongoing system health.

| Document | Purpose |
|----------|---------|
| `MAINTENANCE-SOP.md` | Daily/weekly/monthly/quarterly/annual maintenance tasks and incident response |

### 4. Setup Guides (`docs/`)

**Author:** Nova + Stephen  
**Audience:** Anyone setting up or re-provisioning services.  
**Purpose:** Step-by-step procedural guides for manual configuration.

| Document | Purpose |
|----------|---------|
| `keycloak-setup.md` | Complete walkthrough of LLDAP → Keycloak federation, oauth2-proxy client setup, group scopes |

### 5. Ansible Docs (`docs/ansible/`)

**Author:** Nova + Stephen  
**Purpose:** Documentation specific to the Ansible provisioning layer.

| Document | Purpose |
|----------|---------|
| `SOPS-ROTATION.md` | How to rotate SOPS age keys (critical security procedure) |

### 6. Brand Docs (`docs/brand/`)

**Author:** Stephen  
**Purpose:** Brand identity, visual design, and website source.

| Document | Purpose |
|----------|---------|
| `BRAND-GUIDE.md` | Name, taglines, voice, usage rules |
| `COLORS.md` | Palette, hex values, contrast compliance |
| `LOGO.md` | Mark geometry, variations, usage |
| `website/` | Static site source (HTML, CSS, JS) |

### 7. Archive (`docs/archive/`)

**Purpose:** Completed plans, removed code, and historical artifacts. Not referenced by active docs. See [Archive README](archive/README.md) for index.

### 8. Service Pages (`docs/services/`)

**Author:** Nova (design doc first, per "New Service: Documentation First" below)
**Purpose:** One page per catalogued service — intended behavior, ports, PVCs, routes, SSO chain, live status. Dead-but-unapproved services keep their page with a `Status:` banner; deletion waits for kill-list sign-off (`docs/research/service-removal-approval-checklist.md`).

### 9. Namespace Pages (`docs/namespaces/`)

**Purpose:** One page per live namespace (except sandbox prototypes, covered by `reference/user-sandbox-pattern.md`). Index: `reference/namespace-descriptions.md`.

### 10. Research & Decision Records (`docs/research/`)

**Purpose:** Dated records — audits, proposals, decision memos. They age honestly: cite with their date, never quietly rewrite. Superseding a record links to the successor; the loser stays in place or moves to `archive/`.

### 11. Launch & API Assets (`docs/launch/`, `docs/openapi/`)

**Purpose:** Unpublished launch copy (never publish without Stephen's go-ahead) and public OpenAPI specs.

---

## Formatting Conventions

### Headers

Use ATX-style headers with clear hierarchy:

```markdown
# Title (H1 — one per document, matches filename concept)

## Major Section (H2)
### Subsection (H3)
#### Detail Level (H4 — use sparingly)
```

- H1 is the document title only.
- H2 for major sections (Namespace Inventory, Port Matrix.).
- H3 for subsections within a section.
- Avoid going deeper than H4.

### Metadata Block

Every reference doc starts with:

```markdown
# Document Title

**Last audited:** YYYY-MM-DD  
**Scope:** Brief description of what this document covers
```

Setup guides, runbooks, and SOPs use:

```markdown
# Guide Title

**Last updated:** YYYY-MM-DD

Brief description paragraph.
```

### Tables

Use tables for structured data (namespaces, services, PVCs.):

- Include a brief description before the table explaining what it shows.
- Column headers should be concise but clear.
- Sort alphabetically or by logical grouping (for example, system namespaces first, then user namespaces).

### Status Indicators

Use emoji for quick status scanning:

| Symbol | Meaning |
|--------|---------|
| ✅ | Healthy / active / deployed |
| ⚠️ | Degraded / known issues / partial functionality |
| ❌ | Down / broken / CrashLoopBackOff |
| 🔴 | High severity issue |
| 🟡 | Medium severity issue |
| 🟢 | Low severity / informational |
| 🔲 | Planned but not deployed |

### Code Blocks

- Always specify language for syntax highlighting: `bash`, `yaml`, `json`.
- Include comments explaining non-obvious commands.
- Show the full command, not abbreviated versions.

### Diagrams

Use ASCII art for architecture diagrams (no Mermaid/PlantUML — keep it universally readable).

### Links

- Cross-reference other docs with relative paths: `[Storage & Backups](storage-backups.md)`
  *(Example assumes the referencing page also sits in `docs/reference/` — link targets resolve relative to the file being written, not to `docs/`. Verified by link check 2026-12-08.)*
- External links should include the full URL in parentheses for reference.

---

## Update Procedures

### When to Update

Update documentation when any of the following happen:

1. **New service deployed** — Add to namespace descriptions, services catalog, exposure map.
2. **Service removed/disabled** — Document removal, update inventories.
3. **Version upgrade** — Update HelmRelease versions, image tags, chart versions.
4. **Configuration change** — SSO chains modified, middleware updated, DNS changed.
5. **Infrastructure change** — New namespace, storage class, PV/PVC added or resized.
6. **Incident resolved** — Update runbooks with lessons learned.
7. **Structural docs change** — page added, archived, renamed, or re-indexed → one line in [CHANGELOG.md](CHANGELOG.md) in the same commit. Content refreshes do not need a changelog line.

See [Documentation Lifecycle Policy](DOCS-LIFECYCLE-POLICY.md) for full lifecycle rules.

### New Service: Documentation First (Mandatory)

**When you request a new service, Nova MUST write the `docs/services/<name>.md` file BEFORE creating any Flux manifests.** The doc is the design document. It states the intended behavior, the ports, the PVCs, the IngressRoute, the SSO chain, and the resources. The config must then match the doc. This prevents doc drift.

The workflow:

1. **Request** (you): name, purpose, SSO chain, port, PVC needs, image.
2. **Doc** (Nova): writes `docs/services/<name>.md` per [Writing-Standard.md](./Writing-Standard.md). States image, ports, PVCs, IngressRoute, SSO chain, resources. Runs `ste-check.py` until 0 FAIL.
3. **Config** (Nova): writes the Flux manifests. Every fact in the doc must be reflected in the YAML.
4. **Verify** (Nova): runs `ste-check.py` on the new doc. Verifies the config matches the doc (image, ports, PVCs, SSO, host).
5. **Commit** (Nova): doc + config in the same commit. Commit message references the service name.

If the request is ambiguous, Nova asks ONE clarifying question before writing the doc. If the doc and config diverge, the doc wins (it is the design).

### How to Update Reference Docs

These are auto-generated by Nova from `kubectl` output and cluster inspection:

1. Tell Nova to audit the docs ("update the reference docs" or "refresh system-overview").
2. Nova runs kubectl commands, compares against existing docs, and writes updates.
3. Review the changes — Nova may not catch nuanced operational context that only a human knows.

### How to Update Runbooks & SOPs

1. Edit directly in the appropriate `docs/runbooks/` or `docs/maintenance/` directory.
2. Test the procedure before committing (or have Nova verify it against live state).
3. Update the "Last updated" date at the top.

### Documentation Commit Convention

```
docs: update system-overview with new affine namespace and trivy-system
docs: add post-deploy checklist to procedures-runbook
docs: fix Traefik version (v3.4.3, not v36.3.0)
docs: restructure reference/runbooks/maintenance directories
```

---

## What NOT to Do

- **Don't** create new top-level `.md` files in `beck-cloud/` root for documentation — put everything under `docs/`.
- **Don't** keep service credentials or plaintext secrets in any doc file — reference encrypted secrets instead.
- **Don't** mix Helm chart versions with container image versions (for example, Traefik v3.4.3 is the image, 36.3.0 is the Helm chart).
- **Don't** assume IngressRoutes exist just because TLS certificates do — verify with `kubectl get ingressroute -A`.
- **Don't** leave "TODO" or "FIXME" comments in docs without a corresponding GitHub issue or tracking item.

---

## Quick Reference: Key Commands for Auditing

```bash
# Namespace inventory
kubectl get namespaces

# All pods with status
kubectl get pods -A

# IngressRoutes (external exposure)
kubectl get ingressroute -A

# HelmReleases
kubectl get helmrelease -A

# Kustomizations
kubectl get kustomization -n flux-system

# TLS certificates
kubectl get certificates -A

# Persistent Volumes + Claims
kubectl get pv
kubectl get pvc -A

# Backup schedules
kubectl get schedules -n velero

# Flux sync status
kubectl get gitrepository,sourcecontrol -n flux-system
```

---

*This guide is itself a document that should be updated as the repo evolves.*
