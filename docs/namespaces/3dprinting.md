# 3dprinting

**Purpose:** 3D-printing stack — print-farm monitoring, filament/spool tracking, model library, slicing.

**Workloads (live, 2026-12-08 — `kubectl get deploy -n 3dprinting`, 7 total):**

| Deployment | Public host | Notes |
|---|---|---|
| `manyfold` | `manyfold.becklab.cloud` | Model library (Rails). Routes carve out `/oauth/*`, `/models`, `/collections`, `/creators`, `/upload` to bypass SSO for the API |
| `manyfold-db` | none | PostgreSQL backing Manyfold |
| `manyfold-redis` | none | Redis cache/queue for Manyfold |
| `fdmmonster` | `fdm.becklab.cloud` (incl. `/api`) | Multi-printer monitor |
| `bumpmesh` | `bump.becklab.cloud` | Bed-mesh / klipper helper |
| `spoolman-app` | see `docs/services/spoolman-app.md` | Filament spool inventory |
| `orcaslicer` | `slicer.becklab.cloud` | Fixed 2026-12-11 (was broken since the securityContext hardening, kill-list A4) — s6 capability keeps added; see `docs/services/orcaslicer.md` |

**Docs:** `docs/services/manyfold.md`, `manyfold-db.md`, `manyfold-redis.md`, `fdmmonster.md`, `bumpmesh.md`, `spoolman-app.md`, `orcaslicer.md`. OAuth2 API credentials for Manyfold are documented in the workspace TOOLS notes and `docs/reference/networking-ingress.md` (the SSO bypass paths above are what make the Tus `/upload` protocol work).

**Watch-out:** `orcaslicer` reports `1/1 Running` while its container spams `s6-applyuidgid: fatal: unable to set supplementary group list: Operation not permitted`. Readiness probes on this namespace lie for linuxserver images; check logs, not pod status.
