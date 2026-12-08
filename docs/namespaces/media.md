# media

**Purpose:** The Jellyfin-based media stack.

**Workloads (live, 2026-12-08 — `kubectl get deploy,sts,cronjob -n media`):**

| Workload | Kind | Public host |
|---|---|---|
| `jellyfin` | Deployment | `jellyfin.becklab.cloud` |
| `jellyseerr` | Deployment | `requests.becklab.cloud` |
| `sonarr` | Deployment | `sonarr.becklab.cloud` |
| `radarr` | Deployment | `radarr.becklab.cloud` |
| `prowlarr` | Deployment | `prowlarr.becklab.cloud` |
| `bazarr` | Deployment | `bazarr.becklab.cloud` — **broken**, see `docs/services/bazarr.md` (kill-list A3) |
| `nzbget` | Deployment | `nzbget.becklab.cloud` |
| `qbit-gluetun` | Deployment | `qbittorrent.becklab.cloud` |
| `tdarr` | Deployment | `tdarr.becklab.cloud` |
| `swiparr` | Deployment | `swiparr.becklab.cloud` |
| `homebox` | Deployment | `homebox.becklab.cloud` |
| `audiobookshelf` | Deployment | `audio.becklab.cloud` |
| `calibre-web-automated` | Deployment | `books.becklab.cloud` |
| `mariadb` | StatefulSet | none — orphaned, see `docs/services/mariadb.md` |
| `nzbget-qs-watchdog` | CronJob `*/10 * * * *` | none |

**Corrections to the previous version of this page:**
1. **There is no `media.becklab.cloud`.** The old text said the stack is "internal-only … accessible only via the admin dashboard at `media.becklab.cloud`". Zero route matches that host (checked against all 97 IngressRoute rules / 73 unique hosts). Every app workload above is exposed on its own hostname; only the StatefulSet and the watchdog CronJob are cluster-internal.
2. **SABnzbd is not deployed** (`#  - sabnzbd` is commented out in `flux/infrastructure/media/kustomization.yaml`); NZBGet and qBittorrent do the downloading. See `docs/services/sabnzbd.md`.
3. **SpotWeb is dead weight here**: IngressRoute `media/spotweb` (`spotweb.becklab.cloud`) points at a Service with no Deployment, and the `mariadb` StatefulSet exists for nobody. Kill-list A1.
4. **Recyclarr does not run** (no CronJob; `# - recyclarr` commented out). See `docs/services/recyclarr.md`.

**SSO:** each route carries its own middleware chain; the media-facing oauth2-proxy instance is `identity/oauth2-proxy-media` (see `docs/services/oauth2-proxy-media.md`, `docs/reference/networking-ingress.md`). Don't assume a single `sso-media-chain` covers the namespace — inspect the route.

**Housekeeping:** `docs/reference/storage-backups.md` for PVC/backup detail, `docs/research/service-removal-inventory.md` for the dead/alive truth.
