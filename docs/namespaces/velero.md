# velero

**Purpose:** Backup and restore.

**What it does:** Runs Velero v1.15.0 with five scheduled backups (live 2026-12-08; `torrent` was merged into `media` in 2026-09, `cattle-system` never existed):
- **identity:** every 6 hours (30-day retention)
- **security:** daily at 02:00 (90-day retention)
- **media:** daily at 01:00 (14-day retention)
- **files:** daily at 03:00 (14-day retention; added 2026-12-08 for Nextcloud)
- **full cluster** (all except `kube-system`): weekly on Sundays at 02:00 (90-day retention)

Velero stores backup objects in MinIO (200 GiB provisioned). Note that the large LVM-backed media data (~140 TiB) is *not* included in Velero backups.
