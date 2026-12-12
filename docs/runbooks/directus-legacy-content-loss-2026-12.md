# Decision Record: Directus legacy bc_* content loss (2026-12-01) — LOSS ACCEPTED

Workboard card: `aa6f7b3a-53c8-40f9-b9b1-0b13b26ef2aa` (board default, tenant beck-cloud)
Date: 2026-12-12 · Resolved by: Nova (idle worker) · Status: **Accept loss — restore proven impossible**

## Summary

The Directus 11.17.4 upgrade on 2026-12-01 bootstrapped a fresh sqlite DB, destroying the
legacy CMS content (`bc_users`, `bc_tickets`, `bc_audit_log` rows and any page content).
The card asked to decide restore-vs-accept after checking backup availability. The check is
complete: **no backup of the old data exists in any layer**, so option (a) restore is not
available. The loss is formally accepted; this document is the durable record.

## Evidence (all verified 2026-12-12, read-only)

### 1. Velero has no pre-loss volume data for directus-data

- `kubectl -n velero get backups.velero.io` → 144 backups. Namespace coverage:
  `identity` ×94, `security` ×26, `media` ×14, `files` ×5, `crowdsec` ×1, and **4 backups
  with empty `includedNamespaces` (= all namespaces)**: the weekly `velero-3` runs
  2026-11-15, 2026-11-22, 2026-11-29, 2026-12-06. **No backup ever listed webapps
  explicitly.**
- The all-namespace weeklies all ended `PartiallyFailed` with
  `Errors: Velero: message: /timed out waiting for all PodVolumeBackups to complete`
  (run window hit the 4 h timeout; e.g. `velero-3-20261129020039`
  12:51:24 → 16:51:28 UTC).
- `velero backup describe velero-3-20261129020039`: restic was dispatched for
  `webapps/directus-6f4c499fd6-*` (only a deprecation warning, no completion), but the run
  expired before finishing volume uploads.
- Restic repo contents are decisive. The live repo
  `s3:http://minio.velero.svc.cluster.local:9000/velero-backups/restic/webapps`
  (BackupRepository `webapps-default-restic-qp6fq`, resticIdentifier, created ~2026-11-29)
  contains **exactly 4 snapshots, all from 2026-12-06** (landing-page tickets,
  home-assistant, tooljet-pg, landing-page hosting). **Zero snapshots for
  pvc-9c7179e5 (directus-data), ever** — not even the Dec 6 run captured it.
- No older/alternate repo prefixes exist in the bucket (`default`, `webapps-old`,
  `webapps-2024` all return "repository does not exist" from restic).
- API-object-only tarballs (velero `backups/` prefix) contain k8s metadata, not sqlite
  rows — useless for content recovery.

### 2. The PVC itself holds a freshly created DB

- On the worker (`172.16.0.21`,
  `/var/lib/rancher/k3s/storage/pvc-9c7179e5-..._webapps_directus-data/`): a single
  `data.db` plus an **empty** `uploads/` dir (0 files).
- Read-only copy inspected with python sqlite3: 37 tables, `bc_audit_log`/`bc_tickets`/
  `bc_users` exist but are the empty recreations from admin-panel; `directus_users` holds
  only the 3 post-upgrade service users (admin-panel@, admin@, gateway@becklab.cloud);
  **`PRAGMA freelist_count` = 0** — the file was created fresh, so there are no deleted
  pages to carve old rows from.

### 3. No hypervisor or host-level fallback

- becklab (`172.16.0.7`): `virsh snapshot-list` empty for all VMs (one-38, one-39 =
  worker .21 by system-uuid match, one-48). Worker root disk is a flat 306 GB raw
  (`datastores/0/39/disk.0.snap/0`, no backing chain — an old live-snapshot commit left no
  pre-Dec-1 base). No qcow2 snapshot files anywhere under `/var/lib/one/datastores`, no
  backup cron jobs, `/mnt/USB` empty.
- No stray pre-Dec-1 sqlite files under `/var/lib/rancher/k3s/storage` besides unrelated
  apps. The `cms` namespace is empty (no pods, no PVCs).

## What was lost

Legacy CMS-era dynamic content in the old sqlite `bc_*` tables: admin-panel users, ticket
history, audit-log rows, and whatever page content lived in the old Directus install.
The replacement ticket system (`beckcloud_*` collections + admin-panel) has been live since
2026-12-11 and is the system of record going forward.

## Decision and residual risk

- **Decision: accept the loss.** There is nothing to restore from; leaving the card open
  serves no purpose. Do not attempt any "restore" — every candidate source has been
  verified empty or nonexistent.
- **Residual risk (tracked separately, high):** the `velero-3` weekly full-cluster backup
  has been `PartiallyFailed` since at least 2026-11-15 and consistently times out waiting
  for PodVolumeBackups, so most local-path PVCs get no volume data in backups — directus
  included. This same silent gap threatens every stateful webapp PVC. Follow-up card
  covers fixing coverage (drop `restic` for kopia/data mover or scope per-namespace volume
  schedules with a realistic window).

## Reproduce the checks

```bash
# velero coverage
kubectl -n velero get backups.velero.io -o custom-columns='NAME:.metadata.name,PHASE:.status.phase,NS:.spec.includedNamespaces'
kubectl -n velero exec deploy/velero -- /velero backup describe velero-3-20261129020039
# restic snapshots (port-forward minio; creds from secrets velero-repo-credentials / minio-credentials)
kubectl -n velero port-forward svc/minio 19000:9000
restic -r s3:http://localhost:19000/velero-backups/restic/webapps snapshots
# live DB (read-only copy)
ssh ubuntu@172.16.0.21 'sudo cp /var/lib/rancher/k3s/storage/pvc-9c7179e5-*_webapps_directus-data/data.db /tmp/probe.db && sudo chmod 644 /tmp/probe.db'
```
