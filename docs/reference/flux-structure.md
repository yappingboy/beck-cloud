# Flux CD Structure Guide

**Last updated:** 2026-12-08 (workboard card `359df783`) — rewritten to match the 2026-12-03 repo consolidation  
**Scope:** How Flux manifests are organized in this repository  
**Source of truth for filing rules:** [`docs/FILING-SYSTEM.md`](../FILING-SYSTEM.md). This page describes the GitOps plumbing; FILING-SYSTEM decides where a new thing belongs. The previous version of this page predated the `apps-source/` consolidation and contradicted FILING-SYSTEM, so it was regenerated from the tree rather than patched line by line.

---

## Directory Layout (verified 2026-12-08 with `find flux -maxdepth 2 -type d`)

```
flux/
├── kustomization.yaml              # Root Kustomization: resources = [flux-system, infrastructure/flux-system]
├── flux-system/                    # Flux bootstrap (self-managing)
│   ├── gotk-components.yaml        # Flux controller manifests
│   ├── gotk-sync.yaml              # GitRepository "beck-cloud" + Kustomization path: ./flux
│   └── kustomization.yaml
├── infrastructure/                 # Platform + app manifests, fast sync
│   ├── kustomization.yaml          # The list of everything applied (see below)
│   ├── flux-system/                # Flux Kustomization objects: gitrepo.yaml, infrastructure.yaml,
│   │                               #   apps.yaml, cert-manager*.yaml, configmap.yaml, limits.yaml
│   ├── sources/                    # HelmRepository/HelmRelease sources layer
│   ├── controllers/                # Controller installs (cert-manager, traefik, cilium, …)
│   ├── configs/                    # Cluster-wide config objects
│   ├── rbac/                       # Roles/bindings, role-enforcer wiring
│   ├── registry-creds/             # Cross-namespace ghcr pull credentials
│   ├── cert-manager/ , cert-manager-config/
│   ├── traefik/ identity/ identity-temp/ media/ webapps/ micro/ supabase/ security/ crowdsec/
│   ├── monitoring/ velero/ opennebula/ gaming/ shop/ gridspace/ 3dprinting/ directus/ llama-cpp/
│   └── csi-snapshotter/            # ⚠️ commented out of the kustomization ("can likely be deleted")
├── apps/                           # Slower-sync app layer (interval 5m, dependsOn infrastructure)
│   ├── kustomization.yaml          # resources: user-invite, toolbox, cadam
│   ├── apps.yaml                   # Flux Kustomization object for this layer
│   ├── cadam/ manyfold/ toolbox/ user-invite/ webapps/
│   └── ...
└── graphify-out/                   # Generated code-graph cache — not GitOps input, ignore
```

Two things the old page got wrong: it knew nothing about `apps-source/` (see below), and it implied `flux/apps/` only held `toolbox` + `user-invite`. The tree also contains `cadam/`, `manyfold/`, and `webapps/` — but note that only `user-invite`, `toolbox`, and `cadam` are listed in `flux/apps/kustomization.yaml`, so `manyfold/` and `webapps/` are applied only if something else references them. Always check the resources list.

## Sync Pipeline (from the actual objects)

```
gotk-sync.yaml → GitRepository "beck-cloud"
              → Kustomization path: ./flux            # flux/flux-system/gotk-sync.yaml
    → flux/kustomization.yaml
        ├── flux/flux-system/                          # controllers + self-reconciliation
        └── flux/infrastructure/flux-system/           # config layer
              → ConfigMap beck-cloud-config, Kustomizations:
                  infrastructure        path ./flux/infrastructure        (dependsOn flux-system)
                  apps                  path ./flux/apps         interval 5m
                                        dependsOn: infrastructure, cert-manager-config
                  cert-manager          path ./flux/infrastructure/cert-manager
                  cert-manager-config   path ./flux/infrastructure/cert-manager-config
```

Both `infrastructure` and `apps` use `decryption.provider: sops` with `secretRef: sops-age`, so any Sops-encrypted Secret under those trees is decrypted by the `sops-age` Kustomization in `flux-system`.

`flux/infrastructure/flux-system/` also contains `gitrepo.yaml` and `cert-manager.yaml`, **not listed in that directory's `kustomization.yaml`** — the live GitRepository comes from `gotk-sync.yaml`. Leave those files alone unless you know why they are orphaned.

## What Gets Applied, and What Silently Doesn't

`flux/infrastructure/kustomization.yaml` is the on/off switchboard. Anything not listed there **does not exist as far as the cluster cares**, commented-out entries are dead code, and stale comments there mislead the next reader:

| Entry | Live reality (2026-12-08) |
|---|---|
| `# - ticketing`, `# - support` | never deployed; `# - csi-snapshotter` "can likely be deleted" |
| `#  - sabnzbd`, `# - recyclarr` (inside `flux/infrastructure/media/kustomization.yaml`) | dead — see `docs/services/sabnzbd.md`, `docs/services/recyclarr.md` |
| `media # includes … spotweb` | applied, but the spotweb dir only creates a route + orphaned MariaDB |
| `llama-cpp` | applied, and it is what keeps three orphan PVCs alive — kill-list B7 |
| `flux/apps/toolbox/build-dashboard/` | directory exists, **not** in `flux/apps/toolbox/kustomization.yaml` → never deployed |
| `flux/infrastructure/directus/`, `identity-temp/` | present on disk; check the resources list before assuming they apply |

Rule of thumb when docs and cluster disagree: `kubectl get kustomization -A` and the resources list beat any markdown page.

## Namespace Manifest Patterns

Each namespace directory follows:

```
<namespace>/
├── kustomization.yaml    # Required — lists all resources (this is also the on/off switch)
├── namespace.yaml        # Required — creates the namespace
├── pvcs.yaml             # Optional — consolidated PVCs (media, 3dprinting)
└── <service>.yaml        # Deployment, Service, IngressRoute, Certificate, middlewares
```

**PVC organization** — both patterns remain valid:
1. Consolidated `pvcs.yaml` (`media/`, `3dprinting/`) — preferred for many small config PVCs.
2. Per-service `pvc.yaml` inside the service subdirectory (`webapps/`) — preferred when the PVC is coupled to one service.

**YAML organization** — all-in-one vs split per resource type are both accepted; split is preferred for readability and independent updates.

## App Source Code (this is what changed on 2026-12-03)

Source lives in **`apps-source/`**, not `apps/` and never under `flux/`:

| Tree | Contents |
|------|----------|
| `apps-source/apps/` | admin-panel, emdr, gridspace, landing-page, user-invite |
| `apps-source/tools/` | `_template`, auth-service, base64, beckflow, build-dashboard, cron-jobs, dns-monitor, echo, hash, image-editor, knit-studio, knitting-slicer, load-testing, pricing, qr-generator, status-page, tools-hub, url-shortener, webhook-relay, yaml-json-tool |
| `apps-source/cadam-src/` | CADAM |
| `apps-source/keycloak-theme/` | Keycloak branding |
| `apps-source/role-enforcer/` | RBAC enforcement service |
| `apps-source/scripts/` | maintenance/automation scripts |

New tool from the template: copy `apps-source/tools/_template/`, build in CI, then add a manifest directory under `flux/infrastructure/micro/` and list it in that namespace's `kustomization.yaml`. Index page for the resulting services: `docs/namespaces/micro.md`.

**Images are NOT built in the cluster.** There is no Kaniko and no in-cluster builder (`kubectl get pods -A | grep -c kaniko` → 0; `docs/namespaces/toolbox.md`). GitHub Actions does the work — `.github/workflows/build.yml`, `cadam-build.yml`, `deploy-preview.yml` — and pushes digest-bump commits that Flux then reconciles: see `docs/runbooks/image-digest-bump.md` and commits like `ci: bump image digests from build 411341d…`.

## Related

- `docs/FILING-SYSTEM.md` — naming conventions and filing rules (authoritative)
- `docs/reference/repo-inventory.md` — what lives where, with counts
- `docs/reference/gitops-automation.md` — CI/CD automation around this tree
- `docs/runbooks/deployment-runbook.md` — bootstrap order (13 Ansible playbooks → Flux)
