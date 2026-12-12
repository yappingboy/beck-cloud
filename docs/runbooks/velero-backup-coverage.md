# Velero backup coverage — volumes, repos, and the wrong-repo bug

Card: workboard `734fe635` (Velero weekly backups silently miss local-path
volume data). Related: `docs/runbooks/directus-legacy-content-loss-2026-12.md`,
`flux/infrastructure/velero/` GitOps, `velero-backup-stall-diagnosis` skill.

## Current architecture (2026-12-12 onward)

- **One namespace per schedule.** Every namespace with Bound local-path PVCs
  has its own daily (or 6 h) schedule; `full-cluster-weekly` is
  **metadata-only** (`defaultVolumesToFsBackup: false`). A shared 4 h window
  across ~15 namespaces meant any single wedge/timeout PartiallyFailed every
  volume upload; per-namespace schedules contain the blast radius. The
  schedule list in the HelmRelease is *ordered*: CR names are `velero-<index>`
  — never reorder.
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

## Root causes found 2026-12-12 (two real faults + one disproved theory)

1. **Wedged node-agent.** The agent on `ip-192-168-100-11` replayed
   `msg="PodVolumeBackup starting"` forever for falco/suricata PVBs; live
   PVBs never advanced. Any backup touching a `.11` pod PartiallyFailed with
   "timed out waiting for all PodVolumeBackups to complete" — that is why
   webapps (mostly `.11`) had 4 snapshots and `.11`-hosted volumes produced
   nothing for weeks. Recovery: delete PVBs whose parent Backup is terminal (`pvb-guard` CronJob automates this),
   `kubectl delete backup <wedged>`, `kubectl rollout restart deploy/velero
   -n velero && kubectl rollout restart ds/node-agent -n velero`. Verified:
   parked files backup completed seconds after restart, uploads flowed;
   per-namespace backfills then filled webapps (14), micro (5), crowdsec,
   gaming, 3dprinting, supabase, monitoring repos.
2. **Multi-TiB LVM volumes starve the single data-path worker.** A
   media-movies PVB sat at 828 GiB / 10.98 TiB for 7+ h blocking every other
   upload. Fixed by `excludedVolumes` on `media-daily`.
3. *(Disproved)* "uploads into the wrong restic repo": a mid-debug reading
   suggested cadam data landed in the webapps repo. The snapshot in question
   (`c88daa37`) belongs to a **webapps** pod (`45xwl`: `pod=webapps
   vol=data repo=.../restic/webapps`) — placement was correct. The
   genuinely-empty repos have mundane causes, see Known gaps: restic validly
   skips empty volumes and PVCs of non-running pods, and reports those
   PVBs as `Completed` with `message="volume was empty so no snapshot was
   taken"`.

## Known gaps / decisions needed from Stephen

- LVM media volumes unbacked (capacity decision, see above).
- **cadam**: its only real PVC (`cadam-manyfold-sync-state`) is mounted
  exclusively by the `cadam-manyfold-sync` CronJob pod, which is never in
  Running phase at backup time, so restic can never snapshot it — and the
  state is re-derivable by design. Excluded from the audit. (If cadam ever
  gets a long-lived pod mounting persistent state, add `cadam:26` back to
  `AUDIT_REPOS`.)
- **gridspace / user-alice**: PVCs Bound and mounted but the directories
  are empty; restic validly reports "volume was empty so no snapshot was
  taken" and their repos stay at zero snapshots. Excluded from the audit;
  re-add if they accumulate data.
- directus-data: the directus pod (on `.11`) is Running and its volume is
  in the webapps schedule; snapshots for it are flowing since 2026-12-12.
  The legacy `bc_*` content loss stays accepted — see its runbook.
- Consider upstream velero upgrade when practical; the legacy restic
  uploader prints deprecation warnings on every run and is slated for
  removal (tracked for a future card).

## Verify coverage manually

```bash
# newest snapshot per repo (also what the audit does):
kubectl exec -n velero deploy/minio -- sh -c 'mc alias set l http://localhost:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null 2>&1; mc ls l/velero-backups/restic/WEBAPPS/snapshots/ | tail -1'
# queue health:
kubectl get backups.velero.io -n velero -o jsonpath='{range .items[*]}{.metadata.name} {.status.phase}{"\n"}{end}' | grep -vE 'Completed|PartiallyFailed|Failed'
# run the audit ad hoc:
kubectl -n velero create job restic-audit-manual --from=cronjob/restic-snapshot-audit
```
