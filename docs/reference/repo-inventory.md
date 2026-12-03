# Repository Inventory — Service Source & Layout

Generated 2026-12-03 by the source-consolidation refactor
(workboard 2c61647b, from d03663da). One-stop map of where every
self-hosted service's source lives and how it reaches the cluster.

## Layout rules (normative)

See `docs/FILING-SYSTEM.md` → *Source Placement Rules*:

1. All custom source lives under `apps-source/` (`apps/` = user-facing web
   apps, `tools/` = microservices; copy `tools/_template` for new services).
2. `flux/` holds deployable manifests only — no source, static assets,
   scratch YAML, or tool caches.
3. A service move = `git mv` under `apps-source/` + its `.github/workflows/build.yml`
   matrix entry updated in the **same PR**. Flux never sees a path change, so
   GitOps sync can never break mid-move.

## Service source map (post-consolidation)

| Service | Source (build context) | Image (`ghcr.io/yappingboy/…`) | Flux manifests |
|---|---|---|---|
| admin-panel | `apps-source/apps/admin-panel/` | `admin-panel` | `flux/infrastructure/webapps/admin-panel/` |
| emdr | `apps-source/apps/emdr/` | `emdr` | `flux/infrastructure/webapps/emdr/` |
| gridspace | `apps-source/apps/gridspace/` | `becklab-gridspace` (manual digest bump) | `flux/infrastructure/gridspace/` |
| landing-page | `apps-source/apps/landing-page/` | `becklab-landing` | `flux/infrastructure/webapps/landing-page/` |
| user-invite | `apps-source/apps/user-invite/` | `becklab-user-invite` | `flux/apps/user-invite/` |
| build-dashboard | `apps-source/tools/build-dashboard/` | `build-dashboard` | `flux/apps/toolbox/build-dashboard/` |
| auth-service | `apps-source/tools/auth-service/` | `auth-micro` | `flux/infrastructure/micro/` |
| beckflow | `apps-source/tools/beckflow/` (api + frontend) | `beckflow`, `beckflow-frontend` | `flux/infrastructure/micro/` |
| image-editor | `apps-source/tools/image-editor/` (api + frontend) | `image-editor-api`, `image-editor-frontend` | `flux/infrastructure/micro/` |
| knit-studio | `apps-source/tools/knit-studio/` | `knit-studio` | `flux/infrastructure/micro/` |
| knitting-slicer | `apps-source/tools/knitting-slicer/` | `knitting-slicer` | `flux/infrastructure/micro/` |
| tools-hub | `apps-source/tools/tools-hub/` | `tools-hub` | `flux/infrastructure/micro/` |
| echo / hash / base64 / qr-generator / url-shortener / webhook-relay / yaml-json-tool / cron-jobs / dns-monitor | `apps-source/tools/<name>/` | same name | `flux/infrastructure/micro/` |
| role-enforcer | `apps-source/role-enforcer/` | `role-enforcer` (manual; Velero-restored manifests) | none in repo |
| cadam | upstream Adam-CAD/CADAM + `flux/apps/cadam/patches/` overlay; patched reference tree in `apps-source/cadam-src/` | `cadam` (dispatch-only build, manual bump) | `flux/apps/cadam/` |
| keycloak login theme | `apps-source/keycloak-theme/` | (theme zip → ConfigMap/job) | `flux/infrastructure/identity/keycloak/` |

Build pipeline for all matrix services: `.github/workflows/build.yml`
(see also `docs/runbooks/image-digest-bump.md`). Non-code infrastructure
(ansible/, flux/, secrets/) is unchanged by this refactor.

## What was scattered → where it went

| Before (2026-12-03) | After | Why |
|---|---|---|
| `apps/tools/build-dashboard/` (repo root) | `apps-source/tools/build-dashboard/` | Only service source outside `apps-source/` at root; matches `tools/` convention |
| `flux/infrastructure/webapps/emdr/static/` | `apps-source/apps/emdr/` | Web-app source (index.html, nginx conf, Dockerfile) living inside the *manifests* tree; not referenced by emdr's `kustomization.yaml`, so Flux is unaffected |
| `apps-source/admin-panel/` | `apps-source/apps/admin-panel/` | User-facing web app belongs under `apps/` like its peers |
| `cadam-src/` (repo root) | `apps-source/cadam-src/` | Custom source tree; single home for all source |
| `flux/apps-source/` (Kustomization CR + kaniko references) | deleted | Dead kaniko-era sync: no cluster `apps-source` Flux Kustomization object exists (verified via `kubectl get kustomization -n flux-system`), no kustomization references it, and the kaniko YAMLs it pointed at are already gone (replaced by `build.yml` in CI) |
| `flux/ghcr-config-field.yaml`, `flux/ghcr-config-temp.yaml`, `flux/ghcr-temp-encrypt.yaml` | deleted | **Plaintext base64 GitHub/Docker registry credentials committed at the flux/ root.** See follow-up: rotate tokens + purge from git history |
| `flux/test-sops.yaml`, `tmp/cadam-debug.yaml` | deleted | One-off scratch files |
| `apps-source/apps/admin-panel/node_modules/` (595 tracked files) | untracked (kept on disk) | Install artifact; Dockerfile builds Go from `main.go` only; `node_modules/` now gitignored |
| `*/graphify-out/` tool caches (ansible/, docs/, flux/) | untracked (kept on disk) | Generated cache; gitignored |

## Flux-safety evidence

- `flux/kustomization.yaml` (cluster Kustomization `flux-system`, path `./flux`)
  includes only `flux-system/` + `infrastructure/flux-system/` — none of the
  deleted/moved directories were resources anywhere.
- `flux/infrastructure/webapps/emdr/kustomization.yaml` lists
  deployment/service/ingress/certificate only — `static/` was never a resource.
- Verified: `kubectl kustomize` output for `flux/`, `flux/apps/`,
  `flux/infrastructure/`, `flux/infrastructure/webapps/emdr/`, and
  `flux/apps/toolbox/` is byte-identical before vs. after the moves.

## Known remaining debris (deliberately out of scope here)

- **Rotate the leaked registry tokens and purge `flux/ghcr-*.yaml` from git
  history** (tracked since 2025; deletion here only fixes the tree tip).
  Separate security task.
- Namespace rename migration (workboard b2f69e6d) will restructure `flux/`
  namespace directories — including the orphaned `flux/infrastructure/identity-temp/`
  and unmanaged extras under `flux/apps/` (`manyfold/`, `webapps/`,
  `apps.yaml`, `flux-toolbox.yaml`, `cadam/schema-job.yaml` are not in any
  kustomization `resources:` list).
- Agent/ops files tracked at root (`MEMORY.md`, `HEARTBEAT.md`, `memory/`,
  `pass`, `fine-tune/`) — intentional today; relocate only if the agent
  workspace layout changes.
