# sabnzbd

**Status: NOT DEPLOYED.** Kill-list item **B2** in `docs/research/service-removal-inventory.md`. This page documents an absence; do not treat it as a live service.

**Purpose (if restored):** SABnzbd — NZB download client, an alternative to NZBGet (`media/nzbget`, which is live at `nzbget.becklab.cloud`).

**Live ground truth (2026-12-08):**
| Check | Result |
|---|---|
| `kubectl get deploy -n media` | 13 deployments, no `sabnzbd` |
| `sabnzbd.becklab.cloud` | absent from every Traefik route match (`kubectl get ingressroute -A -o json` → 73 unique hosts, none match) |
| `flux/infrastructure/media/kustomization.yaml` | line 25: `#  - sabnzbd` — commented out, so Flux never applies the dir |
| `sabnzbd-config` PVC | **exists and is Bound** (5 GiB local-path, `kubectl get pvc -n media sabnzbd-config`) — an orphan with no consumer. Its last queue state is frozen there; delete it only with the kill-list decision |

**Repo state:** `flux/infrastructure/media/sabnzbd/` manifests still exist but are unreferenced. NZBGet is the only downloader in service; qBittorrent (`media/qbit-gluetun`, `qbittorrent.becklab.cloud`) handles torrents.

**Previous text was wrong** because it described a live IngressRoute with `sso-admin-chain`, a running 5 GiB `sabnzbd-config` PVC, and 800m/4-CPU limits as running facts. Restore path: uncomment line 25 in the kustomization, commit, and let Flux apply — then update this page.

Card `359df783` fix pass, 2026-12-08.
