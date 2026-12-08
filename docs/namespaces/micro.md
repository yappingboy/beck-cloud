# micro

**Purpose:** Single-purpose "tools" microservices behind `*.tools.becklab.cloud`.

**Scale (live, 2026-12-08 17:00 UTC regen; +1 same day for sandbox-portal):** 22 Deployments in namespace `micro`, 20 IngressRoute objects (`sandbox-portal` added by card `0f305290`; `image-editor-frontend-deployment` was the previous addition). This is the largest app namespace by workload count and the one the docs covered least — this page is the index; individual tool docs are still missing (see the coverage gap at the bottom).

**Routing pattern:** one hostname per tool, plus a hub.

| Host | Service (port 80) | Notes |
|---|---|---|
| `tools.becklab.cloud` | `tools-hub-service` | Launcher/hub for everything below |
| `tools.becklab.cloud/status` | `status-page-service` | Status page path rule |
| `auth.tools.becklab.cloud` | `auth-micro` | Shared auth sidecar service (a stray duplicate Service also sits in `default`, kill-list B5) |
| `beckflow.tools.becklab.cloud` | `beckflow-service` (`/api/`) / `beckflow-frontend-service` (UI) | BeckFlow frontend + API |
| `editor.tools.becklab.cloud` | `editor-service` (`/api/`) / `editor-frontend-service` (UI) | |
| `knit-studio.tools.becklab.cloud` | `knit-studio-service` | Knit Studio web suite |
| `knit.tools.becklab.cloud` | `knitting-slicer-service` | Knitting chart slicer |
| `markdown` `fmt` `hash` `base64` `qr` `resize` `short` `echo` `dns` `cron` `webhook` `pricing` `.tools.becklab.cloud` | `<name>-service` | Stateless utilities, one host each |
| `sandbox.tools.becklab.cloud` | `sandbox-portal-service` | **SSO-gated** (`sso-dev-chain`): self-service user-sandbox portal — see `docs/services/sandbox-portal.md` |

**Naming gotcha:** Deployments are named without the suffix (`tools-hub`, `knit-studio`, `echo`); their Services carry `-service` (`tools-hub-service`, `echo-service`). Two Services (`beckflow-frontend-service`, `editor-frontend-service`) select `app: beckflow` and `app: editor` — the same pods as the API Deployments — so `kubectl get deploy <svc-name>` will not find them. Always resolve with `kubectl get svc -n micro <name> -o jsonpath='{.spec.selector}'` before guessing.

**Source:** most of these live in the `apps-source/tools/` tree (see `docs/FILING-SYSTEM.md`, `docs/reference/repo-inventory.md`); images build in GitHub Actions and land as digest-bump commits (`docs/runbooks/image-digest-bump.md`).

**Known docs gap:** the audit (`docs/DOCS-AUDIT-2026-12-07.md`) counts ~19 micro apps with no `docs/services/` page. `docs/FILING-SYSTEM.md` says every service gets a doc at creation; for single-endpoint utilities that is not happening. Either enforce it or amend FILING-SYSTEM to exempt `micro` tools under this index page — that decision is owned by card `21807ae9`/`5dae6b02`, not silently.
