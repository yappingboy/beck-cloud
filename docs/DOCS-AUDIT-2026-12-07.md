# Docs Staleness Audit — 2026-12-07

Workboard card `226657c7` (child of `2e55701e` "docs review"). Per-page verdicts for `README.md` + all 127 `docs/**/*.md` pages, against the **live cluster** (kubectl, 2026-12-07) and the **repo** (git, flux manifests). Fixes are the child card's job (`359df783`); this is the audit only.

## Method

1. Full inventory + per-file `git log -1` last-modified date (128 pages).
2. Live ground truth: `kubectl get ns` (31 namespaces), `deploy/sts/ds/cronjob -A` (~120 workloads), `ingressroute,ingress -A` route-match host extraction (67 edge hosts).
3. Per service doc: extracted `*.becklab.cloud` host claims → checked against live route matches; service slug → checked against live workloads.
4. Cross-check against `docs/research/service-removal-inventory.md` (2026-12-07, the fresh dead/alive truth: A1 spotweb, A2 trivy-operator, A3 bazarr, A4 orcaslicer, A5 beckflow frontend, A6 landing-page, B1–B7 dead manifests).
5. Broken relative-link scan across all pages.
6. Dead-signal grep (`llama`, `rho`, `open-webui`, `ollama`, `nextcloud`, dead service names) across prose pages.

## Verdict key

- **current** — facts verified against live cluster/repo, or updated after the last relevant change.
- **current\*** — no contradicting evidence found, but content not exhaustively verified (only existence/date/structural checks).
- **stale** — missing a known change; needs refresh, not rewrite.
- **wrong** — contains at least one specific, verified-false claim.
- **dated** — decision record/audit snapshot by design; keep as history, no staleness duty.
- **archive** — explicitly retired; exempt.

Cluster reality used as reference: 31 namespaces, ~60 user-facing apps, 12 HelmReleases, 55 cert-manager Certificates, 4 Velero BackupSchedules (`velero-0..3`), 13 ansible playbooks (`00…11`, `99-uninstall`), 2 K3s nodes v1.32.

## 1. Root

| Page | Verdict | Evidence / fix |
|---|---|---|
| `README.md` | **wrong** | "K3s … across 15 namespaces" → live: 31 ns. "~40 services" → ~60 user-facing. "HelmReleases 11" → live 12. "TLS Certificates 44" → live 55. "Backup Schedules 5" → 4 Velero `schedules.velero.io`. Playbook sequence stops at `09-backup-media-nfs.yml`; repo has `10-sops-rotate.yml`, `11-opennebula-ldap.yml`, `99-uninstall.yml` (13 files). |

## 2. Top-level docs

| Page | Verdict | Evidence / fix |
|---|---|---|
| `docs/DOCS-GUIDE.md` | **stale** | Broken relative link → `storage-backups.md` (lives in `docs/reference/`). Post-restructure path drift. |
| `docs/DOCS-LIFECYCLE-POLICY.md` | **stale** | Broken link `../reference/system-overview.md` (one `..` too many from `docs/`). |
| `docs/FILING-SYSTEM.md` | current | 2026-12-03 consolidation; matches live tree (`apps-source/apps`, `apps-source/tools`, flux dirs verified). |
| `docs/SSO-AUDIT.md` | dated | 2026-08-21 audit; predates Dec micro-edge + CSP-middleware changes. Historical snapshot — cite with date. |
| `docs/Writing-Standard.md` | **stale** | Broken link `../reference/networking-ingress.md`. |
| `docs/ansible/SOPS-ROTATION.md` | current\* | `10-sops-rotate.yml` exists in playbooks; procedure steps not re-executed for verification. |
| `docs/index.md` | current | 2026-12-06. |
| `docs/keycloak-setup.md` | current\* | Keycloak live in `identity`; no contradicting evidence. |
| `docs/launch-blog-post.md` | **stale** | 2026-07-26 draft; Phase 5 launch work (card `9b7a688e`) is producing the real launch copy. Superseded. |
| `docs/maintenance/MAINTENANCE-SOP.md` | **stale** | 2026-08-21; predates Dec restructure + service-removal decisions; SOP paths unverified against current repo. |
| `docs/rbac-system.md` | current | role-enforcer + oauth2-proxy live in `identity`; middleware-enforcement architecture matches routes. |

## 3. `docs/archive/` (exempt)

`archive/README.md`, `2026-05-29-jellyfin-jellyseerr-true-ssso.md`, `2026-05-30-jellyfin-oauth2proxy-plugin.md`, `DOCS-AUDIT-2026-07-20.md`, `raid6-storage-plan.md`, `repo-restructure-plan.md` — all **archive**, correctly listed in `archive/README.md`. No action.

## 4. `docs/namespaces/` (21 pages)

| Page | Verdict | Evidence / fix |
|---|---|---|
| `cert-manager.md`, `cilium-secrets.md`, `crowdsec.md`, `flux-system.md`, `gaming.md`, `gridspace.md`, `identity.md`, `kube-node-lease.md`, `kube-public.md`, `kube-system.md`, `monitoring.md`, `opennebula.md`, `traefik.md`, `velero.md`, `webapps.md` | current\* | Namespaces live with matching workloads (verified vs `kubectl get deploy,sts,ds -A`). Per-page deep content not line-verified. |
| `default.md` | **stale** | `default/auth-micro` leftover Service with zero endpoints exists (removal-inventory B5) — page silent; namespace nearly empty in reality. |
| `cms.md` | **stale** | `cms` ns has **0 resources** (B6); `cms.becklab.cloud` is actually served by `webapps/directus`. Page describes an occupied namespace. |
| `media.md` | **stale** | References `media.becklab.cloud` — no such route live (checked route-match list). Also presents spotweb as part of media (dead, A1). |
| `nvidia.md` | **wrong** | `nvidia` ns has **0 resources** (B6); the device plugin DaemonSet (`nvidia-device-plugin-daemonset`) runs in `kube-system` (verified in live workload listing). |
| `security.md` | **wrong** | Claims it "Hosts **Vaultwarden BSM** (`bw.becklab.cloud`)" — `bitwarden-secrets-manager` deployment lives in `webapps` (verified). security ns = falco, suricata, wazuh stack. |
| `toolbox.md` | **stale** | B1: `flux/apps/toolbox/build-dashboard/` manifests were never deployed (kustomization only lists namespace + secret); toolbox ns is empty. Dir touched 2026-12-07 — intent pending. |

**Set gap:** no pages exist for 7 live namespaces: `3dprinting`, `cadam`, `llama-cpp` (remnants), `micro`, `shop`, `supabase`, `trivy-system` (empty). Child card should add pages (or document consciously as undoc'd).

## 5. `docs/reference/` (12 pages)

| Page | Verdict | Evidence / fix |
|---|---|---|
| `business-plan.md` | **stale** | Still references retired LLM stack (rho/ollama-era signals, L433-440-class mentions). |
| `flux-structure.md` | **wrong** | Documents the pre-2026-12-03 repo layout; zero `apps-source` mentions; conflicts with `FILING-SYSTEM.md` (source of truth). |
| `gitops-automation.md` | current | 2026-12-03. |
| `namespace-descriptions.md` | **stale** | Missing the 7 new namespaces above. |
| `networking-ingress.md` | **stale** | 2026-07-23; predates micro-edge namespace + CSP middleware bulk + known real-client-IP gap (Phase 5 card `155d11be`). |
| `project-plans.md` | **stale** | 2026-08-21 plan tracker; several listed items shipped/superseded since (admin panel, sandbox memo, removal inventory). |
| `repo-inventory.md` | current | 2026-12-03; 24 `apps-source` references; matches consolidation. |
| `security-audit-micro.md` | current | 2026-12-03. |
| `security-suite.md` | **stale** | "Trivy Operator blocked by ResourceQuota, 0/1 pods" narrative is obsolete: A2 verified **no trivy pod at all**, `trivy-system` empty, dangling selectorless Service. Quota story rewritten by reality. |
| `services-catalog.md` | **wrong** | Documents "llama.cpp ExternalName Service" pointing to Ollama/llama.cpp and `rho` at `flux/infrastructure/llm/rho.yaml` — that directory was removed (archived LLM stack); llama-cpp ns holds only PVC remnants (B7). "~45 services" also undercounts (~60). |
| `storage-backups.md` | **stale** | PVC table still lists `spotweb-config`, `sabnzbd-config`, `data-mariadb-0` "for SpotWeb" as active concerns (A1/B2: services dead); backup-schedule inventory predates the 4-schedule reality. |
| `system-overview.md` | **wrong** | "~45 services" → ~60. "11 HelmReleases (… Trivy Operator, Homepage …)" → 12 live, and the named Trivy/Homepage releases don't match reality (no trivy pod; `home.becklab.cloud` served by Dashy). "5 Velero backup schedules" → 4 (`velero-0..3`). |

## 6. `docs/research/` (8 pages — dated records by design)

| Page | Verdict | Note |
|---|---|---|
| `permission-matrix.md` | dated | 2026-07-24. |
| `provisioning-standardization.md` | dated | 2026-07-31 proposal. |
| `rbac-design.md` | dated | 2026-08-21 design; shipped admin-panel RBAC diverged — keep as design record, note supersession. |
| `service-removal-inventory.md` | current | 2026-12-07 — freshest dead/alive truth; used as reference here. |
| `sso-coverage.md` | current | 2026-12-01. |
| `strata-inference-hardening.md` | current | 2026-11-10; matches `.21` inference-host arrangement. |
| `theming-audit.md` | current | 2026-11-28. |
| `user-sandbox-isolation.md` | current | 2026-12-07. |

## 7. `docs/runbooks/` (5 pages)

| Page | Verdict | Evidence / fix |
|---|---|---|
| `deploy-preview.md` | current | 2026-12-04. |
| `deployment-runbook.md` | **stale** | Playbook sequence ends at 09; reality: 13 playbooks incl. `10-sops-rotate`, `11-opennebula-ldap`, `99-uninstall`. |
| `image-digest-bump.md` | current | 2026-12-04; matches CI digest-bump commit pattern seen in git log. |
| `memory-search-recovery.md` | **stale** | References the retired in-cluster LLM path (ollama/llama-era endpoints); inference moved to strata on `172.16.0.21` (2026-11-10 hardening). |
| `procedures-runbook.md` | current\* | 2026-09-11; steps not re-executed; no contradicting evidence. |

## 8. `docs/services/` (56 pages)

All pages below are **current\*** unless noted: the service has a live workload matching the doc's namespace/name, its route (if claimed) exists in the live route-match list, and no dead-list contradiction.

| Page | Verdict | Evidence / fix |
|---|---|---|
| `affine.md`, `alertmanager.md`, `bitwarden-secrets-manager.md`, `bumpmesh.md`, `crafty.md`, `directus.md`, `fdmmonster.md`, `grafana.md`, `gridspace.md`, `home-assistant.md`, `homebox.md`, `jellyfin.md`, `jellyseerr.md`, `keycloak-postgresql.md`, `keycloak.md`, `lldap.md`, `logout-page.md`, `manyfold-db.md`, `manyfold-redis.md`, `manyfold.md`, `minio.md`, `nzbget.md`, `oauth2-proxy-media.md`, `oauth2-proxy.md`, `prometheus.md`, `prowlarr.md`, `qbit-gluetun.md`, `radarr.md`, `redis.md`, `searxng.md`, `silex.md`, `sonarr.md`, `spoolman-app.md`, `sso-redirect.md`, `sudoku-meals.md`, `suricata.md`, `swiparr.md`, `tdarr.md`, `tooljet.md`, `traefik.md`, `user-invite.md`, `wazuh-agent.md`, `wazuh-dashboard.md`, `wazuh-indexer.md`, `wazuh-manager-master.md`, `wazuh-manager-worker.md` | current\* | Workload + route existence verified. |
| `bazarr.md` | **stale** | A3: app dead-inside since 2026-11-29 (`flask_migrate … Can't locate revision '537e9b4d10e3'`); doc presents healthy service. Fix-or-remove pending. |
| `homepage.md` | **wrong** | No Homepage workload exists; `home.becklab.cloud` routes to `webapps/dashy` (image `lissy93/dashy`). Doc describes Homepage app + `HOMEPAGE_ALLOWED_HOSTS` env. Either rewrite for Dashy or mark replaced. |
| `landing-page.md` | **wrong** | (2026-12-04) says both `landing-page` and `landing-page-gateway` are exposed via IngressRoutes; A6: **no route references landing-page**, its Service port mismatches the container port, and its log loop is Redis `WRONGPASS`. Gateway superseded it — same image digest. |
| `mariadb.md` | **stale** | Explicitly "database for Spotweb" — parent dead (A1); DB now an orphan awaiting kill-list decision. |
| `orcaslicer.md` | **stale** | A4: broken since securityContext hardening (`s6-applyuidgid: fatal: unable to set supplementary group list`); doc silent. |
| `recyclarr.md` | **wrong** | "Runs as a CronJob in `media` … every 6 hours": no CronJob anywhere in cluster (`kubectl get cronjob -A` → none in media) and `# - recyclarr` is commented out in `flux/infrastructure/media/kustomization.yaml`. |
| `sabnzbd.md` | **wrong** | Describes live IngressRoute `sabnzbd.becklab.cloud` — host absent from all route matches; `# - sabnzbd` commented out (B2); no workload. |
| `smtp-relay.md` | current (note) | Workload is named `postfix-relay` in `identity` — doc title drifts from deploy name. Align naming. |
| `spotweb.md` | **stale** | Honestly notes missing backend, but still catalogs it as a routed service; A1 kill-list removal candidate (route + orphaned mariadb). |
| `trivy-operator.md` | **wrong** | "Installed via Helm chart … managed by Flux HelmRelease in `security`": A2 — no pod, `trivy-system` empty, dangling selectorless Service with zero endpoints; flux dir dead since 2026-07-31. |

**Set gap:** ~30 live workloads have no doc page — all `micro` ns apps (19: tools-hub, knit-studio, knitting-slicer, beckflow, short/qr/hash/base64/echo/fmt/editor/dns/cron/auth/webhook/markdown/resize/price services, status-page, pricing), `supabase` stack, `cadam`, `dopamine-shop` (shop), `dashy`, `services-page`, `admin-panel-api/frontend`, `emdr`, `role-enforcer`, `audiobookshelf`, `calibre-web-automated`, `searxng-valkey`, `landing-page-gateway`. FILING-SYSTEM "Initiation" says every service should get a doc at creation; it isn't happening.

## 9. `docs/brand/` (5), `docs/openapi/` (1), `docs/ux/` (2)

| Page | Verdict | Note |
|---|---|---|
| `brand/BRAND-GUIDE.md`, `brand/assets/README.md` | current | 2026-11-23. |
| `brand/COLORS.md` | current\* | Cross-check palette against `theming-audit.md` (11-28) during fix pass. |
| `brand/LOGO.md` | current\* | Static asset doc. |
| `brand/website/admin/README.md` | current\* | 07-31; verify against shipped admin-panel work. |
| `openapi/README.md` | current | 2026-12-04. |
| `ux/account-lifecycle-flows.md` | current | 2026-12-04. |
| `ux/wireframes.md` | current | 2026-12-06. |

## Erratum (found while fixing, card `359df783`, 2026-12-08)

Three audit findings did not survive verification, and one new defect appeared during the fix pass:

| Audit claim | Verified reality |
|---|---|
| `docs/DOCS-GUIDE.md` broken relative link → `storage-backups.md` | **False positive.** The path is an example inside inline backticks in a writing-convention bullet, resolved relative to a page already in `docs/reference/`. Rendered links are fine. |
| `docs/DOCS-LIFECYCLE-POLICY.md` broken link `../reference/system-overview.md` | **False positive.** Also an inline-code example, and `../` is correct for a page in `docs/maintenance/`. |
| `docs/Writing-Standard.md` broken link `../reference/networking-ingress.md` | **False positive.** Inline-code example. |
| — | **New:** `docs/launch-blog-post.md` had the only genuinely broken relative link in the tree (`[docs/openapi/](../openapi/)`, one `..` too deep). Fixed 2026-12-08. A full link scan of all 144 markdown files / 75 relative links now reports zero broken. |
| `runbooks/deployment-runbook.md` "playbook sequence ends at 09" | **Stale finding** — it already listed `10-sops-rotate` and `11-opennebula-ldap`. What was actually missing was `99-uninstall.yml` and the obsolete `infrastructure-sources → controllers → configs → apps` Flux chain; both fixed 2026-12-08. |
| `README.md` counts, `services/sabnzbd` PVC | Mostly right. Two corrections: `sabnzbd-config` PVC **does exist** (Bound, orphaned) while the Deployment and route do not; and cluster counts moved since the audit — 56 Certificates (was 55), 73 hostnames / 97 IngressRoute rules + 6 plain Ingress objects. |

Method note for future audits: run the broken-link scan with fenced and inline code stripped, otherwise style-guide examples come back as "broken links".

## Summary

- 128 pages: **11 wrong**, **21 stale**, 14 dated/archive-exempt, rest current (≈70 of which are current\* structural-only checks).
- Fix priorities for child card `359df783`:
  1. **Wrong pages** that describe dead things as alive — `services/sabnzbd`, `services/recyclarr`, `services/trivy-operator`, `services/homepage`, `services/landing-page`, `reference/services-catalog`, `reference/system-overview`, `reference/flux-structure`, `namespaces/security`, `namespaces/nvidia`, README counts. These actively mislead runbooks/onboarding.
  2. Broken links (3): `DOCS-GUIDE`, `DOCS-LIFECYCLE-POLICY`, `Writing-Standard` relative-path drift from the restructure.
  3. README + system-overview headline numbers are ~2 releases behind; regenerate from live cluster, not memory.
  4. Add the 7 missing namespace pages + decide a docs-coverage policy for `micro` ns single-purpose tools (or explicitly exempt them in FILING-SYSTEM).
  5. Don't duplicate the kill list: when editing spotweb/sabnzbd/mariadb/trivy/landing-page/bazarr/orcaslicer pages, sync against `research/service-removal-inventory.md` so audit and removal don't diverge.
