# homebox

**Purpose:** Homebox — inventory and asset tracker for BeckCloud.

**What it does:** Homebox serves as the central database of media assets, recording titles, file hashes, sizes, and provenance. It powers Jellyseerr (movie request system) by providing metadata to match user requests with existing content. The service runs as a lightweight container with minimal resource usage.

**Resources:**
| Type | Details |
|------|---------|
| Image | `ghcr.io/sysadminsmedia/homebox:latest`, 1 replica |
| CPU | 50m request / 500m limit |
| RAM | 128Mi request / 512Mi limit |
| PVCs | `homebox-config` (10 GiB, local-path) for data and uploads, mounted at `/data` |

**Ports:**
- Container `7745` (TCP) — Homebox HTTP
- Service `7745` — ClusterIP
- IngressRoute: `homebox.becklab.cloud` over TLS (Let's Encrypt), middleware `sso-admin-chain` (namespace `identity`)

**Environment variables:**
- `PUID` / `PGID` = `1000`
- `TZ` = `America/New_York`
- `HBOX_AUTH_API_KEY_PEPPER` — auth key pepper

**Notes:** Homebox is tightly coupled with Jellyseerr. Together they form the "request" workflow for movies and shows.

**Incident 2026-12-22:** PVC was mounted at `/app/data` (June 2026, first commit) while HomeBox actually writes its SQLite DB and uploads to `/data`. All inventory data lived in the container's ephemeral layer; the Dec 21 node reboot (boot 2026-12-21 17:57 local) recreated the pod and wiped it. CRI deletes dead containers' writable layers, so the old DB was not recoverable from disk. Fixed by mounting the PVC at `/data` and setting `strategy: Recreate` (RWO local-path + rolling-update deadlock).