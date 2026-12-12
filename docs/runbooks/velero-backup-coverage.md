# Velero backup coverage — volumes, repos, and the wrong-repo bug

Card: workboard `734fe635` (Velero weekly backups silently miss local-path
volume data). Related: `docs/runbooks/directus-legacy-content-loss-2026-12.md`,
`flux/infrastructure/velero/` GitOps, `velero-backup-stall-diagnosis` skill.

## Current architecture (2026-12-12 onward)

- **One namespace per schedule.** Every namespace with Bound local-path PVCs
  has its own daily (or 6 h) schedule; `full-cluster-weekly` is
  **metadata-only** (`defaultVolumesToFsBackup: false`). The schedule list in
  the HelmRelease is *ordered*: CR names are `velero-<index>` — never reorder.
- **Volumes:** legacy restic/node-agent uploader on purpose (chart 8.0.0,
  velero v1.15.0, BSL = in-cluster MinIO `velero-backups`).
  Repo payload lives at `restic/<namespace>/{config,keys,data,index,snapshots}`.
- **Excluded from restic (NOT backed up, owner decision pending):** the nine
  LVM RWX media volumes (`media-anime/audiobooks/books/cache/downloads/movies/
  shows/youtube`, `torrent-downloads`). Multi-TiB (media-movies alone ~11 TiB
  used); they always timed out anyway, and restic-ingesting ~30 TiB into the
  50 TiB MinIO bucket needs a capacity decision first.
- `llama-cpp` has no schedule: no running pod mounts its PVCs (restic only
  backs up mounted volumes) and the caches are re-downloadable.
- **Alerts:** velero metrics scraped via `velero` ServiceMonitor
  (`observability.yaml`); rules `VeleroBackupPartialFailed`,
  `VeleroBackupFailed`, `VeleroScheduleNoSuccess` in
  `flux/infrastructure/monitoring/velero-alerts.yaml`. Freshness of actual
  **volume data** is proven by the `restic-snapshot-audit` CronJob
  (newest snapshot object per repo vs schedule window; job failure →
  `KubeJobFailed`). Phase/CR state alone is not trustworthy — see below.

## Root causes found 2026-12-12 (three separate faults)

1. **Wedged node-agent.** The agent on `ip-192-168-100-11` replayed
   `msg="PodVolumeBackup starting"` forever for falco/suricata PVBs; live
   PVBs never advanced. Any backup touching a `.11` pod PartiallyFailed with
   "timed out waiting for all PodVolumeBackups to complete" — that is why
   webapps (mostly `.11`) had 4 snapshots. Recovery: delete PVBs whose parent
   Backup is terminal (`pvb-guard` CronJob automates this),
   `kubectl delete backup <wedged>`, `kubectl rollout restart deploy/velero
   -n velero && kubectl rollout restart ds/node-agent -n velero`. Verified:
   parked files backup completed seconds after restart, uploads flowed.
2. **v1.15.0 uploads into the WRONG restic repo in multi-namespace backups.**
   Manual 6-namespace backfill: webapps PVBs → webapps repo (10/10), micro →
   micro (5/5), but cadam's snapshot (id `c88daa37`) landed in the **webapps**
   repo while `restic/cadam/snapshots/` stayed empty — PVBs still reported
   `Completed` with a snapshot ID. Consequence: restores cannot find those
   volumes. Fix: never mix namespaces in one volume backup → per-namespace
   schedules (above). Do not re-enable volumes on `full-cluster-weekly`.
   Stray foreign snapshot objects were left inside the webapps repo
   (restic filters restore by pod host tag; deleting them needs a restic
   client — cosmetic).
3. **Multi-TiB LVM volumes starve the single data-path worker.** A
   media-movies PVB sat at 828 GiB / 10.98 TiB for 7+ h blocking every other
   upload. Fixed by `excludedVolumes` on `media-daily`.

## Known gaps / decisions needed from Stephen

- LVM media volumes unbacked (capacity decision, see above).
- directus-data now has snapshots (directus pod runs on `.11`), but the
  legacy `bc_*` content loss stays accepted — see its runbook.
- Consider upstream velero upgrade when a release fixes the multi-namespace
  repo mixup (then retest with two-namespace manual backup before trusting).

## Verify coverage manually

```bash
# newest snapshot per repo (also what the audit does):
kubectl exec -n velero deploy/minio -- sh -c 'mc alias set l http://localhost:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null 2>&1; mc ls l/velero-backups/restic/WEBAPPS/snapshots/ | tail -1'
# queue health:
kubectl get backups.velero.io -n velero -o jsonpath='{range .items[*]}{.metadata.name} {.status.phase}{"\n"}{end}' | grep -vE 'Completed|PartiallyFailed|Failed'
# run the audit ad hoc:
kubectl -n velero create job restic-audit-manual --from=cronjob/restic-snapshot-audit
```
