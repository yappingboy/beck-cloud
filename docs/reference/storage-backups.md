# Storage & Backups Deep Dive

**Last audited:** 2026-12-08 (workboard card `359df783`) — PVC inventory and backup schedules regenerated from `kubectl`  
**Scope:** Persistent volumes, storage classes, Velero backup strategy, MinIO object storage

> Regenerate before trusting any table here:
>
> ```bash
> kubectl get pvc -A --no-headers | awk '{print $1" "$2" "$3" "$4}'   # ns, name, status, size
> kubectl get pv --no-headers | awk '$7=="<unset>"{print $1,$2,$4,$5,$6}'  # hand-made LVM PVs
> kubectl get schedule.velero.io -n velero -o jsonpath='{range .items[*]}{.metadata.name}{" | "}{.spec.schedule}{" | ns="}{.spec.template.includedNamespaces}{" | ttl="}{.spec.template.ttl}{" | last="}{.status.lastBackup}{"\n"}{end}'
> kubectl get backups.velero.io -n velero --no-headers | sort -k1 | tail -6
> ```

---

## Storage Architecture

```
Host (AlmaLinux 9)
 └── ZFS pool
       │
       ▼
OpenNebula VMs with LVM inside
       │
       ├── k3s-server: /dev/volumes/ (LVM VG for K3s + media storage)
       │     ├── media-anime-lvm    → 45Ti RWX → media/media-anime (PVC)
       │     ├── media-movies-lvm   → 45Ti RWX → media/media-movies (PVC)
       │     ├── media-shows-lvm    → 45Ti RWX → media/media-shows (PVC)
       │     ├── media-downloads-lvm → 5Ti RWX → media/media-downloads (PVC)
       │     └── minio-data         → 200Gi RWO → velero/minio-data (PVC)
       │
       └── k3s-worker-1: /var/lib/rancher/k3s/storage/ (local-path provisioner data)
           └── ~55 PVCs on local-path provisioner (service configs, databases)

```

## Storage Classes

| Name | Provisioner | Reclaim Policy | Binding Mode | Default? | Purpose |
|------|------------|---------------|-------------|----------|---------|
| `local-path` | rancher.io/local-path | Delete | WaitForFirstConsumer | ✅ Yes | K3s default, service configs and databases |

> **Note:** The existing docs mention an `nfs-media` storage class but it's NOT present in the live cluster. Media storage uses static LVM PVs instead of dynamic provisioning.

## Persistent Volumes (Static)

### Large Media Volumes (LVM, RWX, Retain)

| Name | Size | Access Mode | Claim | Purpose |
|------|------|-------------|-------|---------|
| media-anime-lvm | 45 TiB | RWX | media/media-anime | Anime library storage |
| media-movies-lvm | 45 TiB | RWX | media/media-movies | Movie library storage |
| media-shows-lvm | 45 TiB | RWX | media/media-shows | TV show library storage |
| media-downloads-lvm | 5 TiB | RWX | media/media-downloads | Download staging area |
| minio-data | 200 GiB | RWO | velero/minio-data | Velero backup object store |
| torrent-downloads-lvm | 5 TiB | RWX | *(Released)* | Torrent downloads — PV released, torrent namespace emptied |

### Persistent Volume Claims by Namespace

#### `3dprinting` (7 PVCs — NEW)

| PVC Name | Size | Purpose |
|----------|------|---------|
| bumpmesh-html | 200Mi | BumpMesh static HTML |
| fdm-monster-database | 5Gi | FDM Monster database |
| fdm-monster-media | 5Gi | FDM Monster media files |
| manyfold-config | 5Gi | Manyfold configuration |
| manyfold-libraries | 50Gi | Manyfold 3D model libraries |
| orcaslicer-config | 5Gi | OrcaSlicer configuration |
| spoolman-data | 2Gi | Spoolman filament tracking data |

#### `gaming` (6 PVCs)

| PVC Name | Size | Purpose |
|----------|------|---------|
| crafty-backup | 20Gi | World backups |
| crafty-config | 1Gi | Crafty Controller config |
| crafty-import | 20Gi | Resource pack imports |
| crafty-logs | 5Gi | Server logs |
| crafty-world | 20Gi | Minecraft world data |
| pg-data-pp-postgres-0 | 5Gi | PostgreSQL data (Minecraft auth) |

#### `gridspace` (1 PVC — NEW)

| PVC Name | Size | Purpose |
|----------|------|---------|
| gridspace-data | 2Gi | Gridspace application data |

#### `identity` (3 PVCs)

| PVC Name | Size | Purpose |
|----------|------|---------|
| data-keycloak-postgresql-0 | 10Gi | Keycloak PostgreSQL data |
| data-redis-0 | 1Gi | Redis session store for oauth2-proxy |
| lldap-data | 5Gi | LLDAP database |

#### `media` (24 PVCs, live 2026-12-08)

| PVC Name | Purpose | Status note |
|----------|---------|-------------|
| audiobookshelf-config | Audiobookshelf | new since last audit |
| bazarr-config | Bazarr config + DB | app **broken** since 2026-11-29 (`docs/services/bazarr.md`) |
| calibre-web-automated-config | Calibre Web Automated | new since last audit |
| data-mariadb-0 | MariaDB for SpotWeb | ⚠️ **orphan** — no SpotWeb app exists (`docs/services/mariadb.md`) |
| homebox-config | Homebox inventory DB | |
| jellyfin-config | Jellyfin metadata + transcode cache | |
| jellyseerr-config | Jellyseerr config + DB | |
| media-anime / media-movies / media-shows / media-downloads | 45/45/45/5 TiB LVM libraries | ⚠️ **their PVs are `Terminating`** — in-flight storage change, see below |
| media-audiobooks / media-books / media-youtube / media-cache | 5/5/5 TiB libraries + 45 TiB cache | new since last audit |
| nzbget-config | nzbget config | |
| prowlarr-config | Prowlarr config + DB | |
| qbit-config | qBittorrent + Gluetun config | |
| radarr-config | Radarr config + DB | |
| sabnzbd-config | SABnzbd config | ⚠️ **orphan** — SABnzbd is not deployed (`docs/services/sabnzbd.md`) |
| sonarr-config | Sonarr config + DB | |
| swiparr-data | Swiparr SQLite DB | new since last audit |
| tdarr-config | Tdarr transcode config | |
| torrent-downloads | qBit download target (LVM PV) | in active use despite the retired `torrent` namespace name |

**Removed since the last audit:** `spotweb-config` no longer exists. Do not put it back in a table; `docs/services/spotweb.md` records the route + orphaned DB that do remain.

⚠️ **Open storage change (2026-12-08):** PVs `media-anime-lvm`, `media-movies-lvm`, `media-shows-lvm`, `media-downloads-lvm` report **`Terminating`** while their claims still read `Bound`. Someone is mid-deletion of ~140 TiB of libraries. Finish it or roll it back, then update this page and `docs/namespaces/media.md`. These PVs are `Retain`, so a half-finished delete leaves the logical volumes allocated on `becklab` regardless.

#### `monitoring` (3 PVCs)

| PVC Name | Size | Purpose |
|----------|------|---------|
| alertmanager-kps-alertmanager-db-alertmanager-kps-alertmanager-0 | 5Gi | Alertmanager state |
| kube-prometheus-stack-grafana | 10Gi | Grafana dashboards + datasources |
| prometheus-kps-prometheus-db-prometheus-kps-prometheus-0 | 50Gi | Prometheus TSDB |

#### `security` (4 PVCs)

| PVC Name | Size | Purpose |
|----------|------|---------|
| wazuh-indexer-wazuh-indexer-0 | 50Gi | Wazuh OpenSearch indexer |
| wazuh-manager-master-wazuh-manager-master-0 | 50Gi | Wazuh manager master data |
| wazuh-manager-worker-wazuh-manager-worker-0 | 50Gi | Wazuh manager worker 0 data |
| wazuh-manager-worker-wazuh-manager-worker-1 | 50Gi | Wazuh manager worker 1 data |

#### `velero` (1 PVC)

| PVC Name | Size | Purpose |
|----------|------|---------|
| minio-data | 200Gi | Velero backup object store (LVM PV) |

#### `webapps` (9 PVCs — NEW)

| PVC Name | Size | Purpose |
|----------|------|---------|
| affine-config | 1Gi | Affine configuration |
| affine-postgres-data | 10Gi | Affine PostgreSQL (pgvector) data |
| affine-storage | 20Gi | Affine file storage |
| bitwarden-data | 10Gi | Vaultwarden database + attachments |
| directus-data | 2Gi | Directus uploads and extensions |
| home-assistant-config | 5Gi | Home Assistant configuration — **legacy seed only**: HA core moved to HAOS VM 172.16.0.112 on 2026-12-17; delete PVC after rollback window (~2026-12-24). HAOS backups live on the VM (`/mnt/data/backup`) |
| silex-hosting | 4Gi | Silex user projects |
| silex-root | 4Gi | Silex application root |

---

## Backup Strategy (Velero v1.15.0)

### Infrastructure
- **Helm chart:** velero v8.0.0
- **Version:** Velero v1.15.0
- **Object storage:** MinIO at `http://minio.velero.svc.cluster.local:9000` (S3-compatible, path-style)
- **Region:** us-east-1 (MinIO doesn't enforce regions but requires one)
- **Access mode:** ReadWrite
- **Node agent:** Deployed as DaemonSet on both nodes for FS backup support

### Backup Schedules — 5 (live 2026-12-08, 13:10 UTC sync)

There are **five**, defined as Helm values `schedules:` in `flux/infrastructure/velero/velero-app/velero.yaml` (chart names the Schedule objects by index, `velero-0`…`velero-4`).

| Schedule | Cron | Namespaces (`spec.template.includedNamespaces`) | TTL |
|----------|------|-----------------------------------------------|-----|
| `velero-0` | `0 */6 * * *` | identity | 720h (30 d) |
| `velero-1` | `0 2 * * *` | security | 2160h (90 d) |
| `velero-2` | `0 1 * * *` | media | 336h (14 d) |
| `velero-3` | `0 3 * * *` | files (Nextcloud; added 2026-12-08, card `686aa3f2`) | 336h (14 d) |
| `velero-4` | `0 2 * * 0` | all except kube-system | 2160h (90 d) |

> Drift note: earlier on 2026-12-08 this page said "four, not five" — that was true for a few hours. The Helm values sync at 13:10 UTC re-added the weekly full-cluster schedule (`velero-4`) and repurposed index 3 for the new `files` schedule. Schedule *names are positional indices*, so they shuffle whenever the list changes; never reference `velero-N` in tooling without regenerating.

**Coverage consequence worth stating plainly:** `webapps`, `micro`, `supabase`, `3dprinting`, `cadam`, `shop`, `gridspace`, `gaming`, and `monitoring` get **one backup a week**. Losing a `supabase` or `webapps` database mid-week rolls back up to 7 days. If that is unacceptable, add a daily app-namespace schedule instead of discovering it during a restore.

### Backup Configuration
All schedules use `snapshotVolumes: false` and `defaultVolumesToFsBackup: true`, meaning Velero performs filesystem-level backups via the node-agent rather than cloud volume snapshots. This is appropriate for a VM-based infrastructure where block volume snapshots aren't available.

### Recent Backup Activity

Ages go stale within hours — list them rather than copying a table:

```bash
kubectl get backups.velero.io -n velero --no-headers | sort -k1 | tail -8
kubectl get backups.velero.io -n velero <name> -o jsonpath='{.status.phase} {.status.errors} {.status.warnings}'
```

As of 2026-12-08: 198 Backup objects exist; newest are `velero-0-…` (every 6 h), the last Sunday full (`velero-3-20261206020050`, taken while index 3 still held the weekly schedule) and `velero-3-20261208131058` created at the schedule sync. The next weekly full runs Sunday 2026-12-13 under index 4. The last recorded restore rehearsal was `restore-test-20261112` (26 days). A restore drill is the only proof a backup is worth anything.

### Velero node-agent maintain jobs

Each namespace gets periodic `*-default-restic-*-maintain-job` pods. Current state (2026-12-08):

- ✅ Completed: `3dprinting`, `cadam`, `crowdsec`, `flux-system`, `gaming`, `gridspace`, `identity`, `micro`, `monitoring`, `security`, `supabase`, `traefik`, `webapps`
- ❌ **Error (4 retries, ~8 h old): `media-default-restic-pk5jt-maintain-job-*`** — media's maintain job is failing repeatedly, which lines up with the `Terminating` media PVs. Treat media filesystem backups as suspect until this is green.
- ⚠️ Historical: `velero-default-restic-*` hit the same self-referential pattern 40 h ago (2 Errors, then Completed) — Velero fighting over its own storage backend.

Check with `kubectl get pods -n velero --no-headers | grep maintain-job | grep -v Completed`.

### Important Notes
- **Volume data IS included** via FS backup (node-agent reads PVC content on each node)
- **Minio-data PV itself** lives in velero namespace. Velero backs up its own storage backend's metadata. The actual S3 buckets are stored on the minio-data LVM volume.
- **Media library files** (the 180+ TiB of movies/shows/anime) are NOT backed up by Velero. These live on large LVM PVs that would take impractical time to backup at full frequency. Document the recovery plan separately.

---

## CSI Snapshotter

The cluster has a snapshot class deployed via Flux (`flux/infrastructure/csi-snapshotter/`). However, `snapshotVolumes: false` is set on all Velero schedules, so snapshots are not used in backups. This may be for future use or manual disaster recovery.

---

## Storage Capacity Summary

| Category | Total Used | Notes |
|----------|-----------|-------|
| Media library (LVM PVs) | ~140 TiB | anime(45T) + movies(45T) + shows(45T) + downloads(5T) |
| Velero MinIO data | 200 GiB | Backup object store |
| 3D Printing PVCs | ~72 GiB | 7 PVCs on local-path |
| Security PVCs | 200 GiB | Wazuh stack (4 × 50Gi) |
| Webapps PVCs | ~51 GiB | 9 PVCs on local-path |
| Other service configs | ~160 GiB | identity, gaming, media, monitoring, gridspace |
| **Total persistent storage** | **~140.6 PiB + 483 GiB** | Media dominates by far |

---

*End of storage & backups deep dive.*
