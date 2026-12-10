# Velero orphan-PVB wedge — root cause and durable guard (card 636e5bc2)

Date: 2026-12-10. Author: Nova (idle-worker run). Supersedes "just run the
runbook" for the PVB half of velero wedges.

## Symptom (2026-12-03 / -07 / -08 / -10, four recurrences)

- Backups freeze mid-flight with PodVolumeBackup CRs stuck at phase `<none>`.
- node-agent hot-loops `msg="PodVolumeBackup starting"`
  (`pkg/controller/pod_volume_backup_controller.go:118`) at ~200 lines/min
  (measured 960 lines/5min on `node-agent-5hbdb`, 2026-12-10 19:00 UTC), with
  **zero error log lines** — the requeue path is silent.
- With a single data-path worker, in-flight volume backups never get a slot;
  the parent Backup eventually ends `PartiallyFailed` via "timed out waiting
  for all PodVolumeBackups to complete", which leaves its never-started PVBs
  orphaned against a terminal parent — poisoning the queue for the next run.
- Blast radius also wedges the velero **server**: observed 2026-12-10,
  `velero-0-20261210180033` (18:00 identity run) sat in New/empty phase 70+
  min behind the server worker waiting on `media-fixtest-20261210`'s PVBs.

## What it is NOT (ruled out with measurements)

- **Not MinIO / cross-node networking.** 10 health probes from `ip-192-168-100-11`
  to MinIO podIP `10.42.0.231:9000` = 1.1–2.2 ms (2026-12-10 19:04 UTC).
  The ea20de27 "flapping pod-IP networking stalls restic dials" hypothesis is
  dead for this failure mode.
- **Not a stalled upload.** During the live repro, `restic backup
  --tag=volume=media-movies` (first backfill of the 10.5 TB media-movies PV)
  ran at 99.2% CPU for 80+ min — legitimately hashing/scanning, single worker
  busy. Queued PVBs under a still-InProgress parent are normal queueing; the
  pathology is (a) the silent hot-loop and (b) terminal-parent orphans.

## Why velero v1.15.0 GC leaves orphans (investigation item 1)

PVB CRs are owned by their Backup and garbage-collected with it on expiry.
Nothing in v1.15.0 deletes *non-terminal* PVBs when the parent Backup moves
to a terminal phase through the PVB-wait **timeout** path: the server gives
up waiting, marks PartiallyFailed, and moves on; the children keep phase
empty. node-agent's podvolumebackup controller then processes them on every
informer/requeue pass, logs "starting", and returns without ever setting a
phase (v1.15 still has the legacy restic path plus the new single-parallel-
operation data-path gate — queued ops are rejected early and requeued
silently; the orphan never enters either terminal state, so it loops forever).
Upstream fix status could not be confirmed from the release notes we have
offline; see upgrade path below for where this likely changes.

## Durable guard (deployed)

`flux/infrastructure/velero/pvb-guard/guard.yaml` — CronJob `pvb-guard` in
namespace `velero`, every 15 min, python:3.12-alpine + in-cluster REST (same
pattern as `media/nzbget/qs-watchdog.yaml`; no kubectl image — bitnami/kubectl
tags are unreliable, see the velero HelmRelease's CRD-job comment).

Sweeps exactly the proven runbook step 1, conservatively:
- delete PVB iff phase is empty, age > 1 h, and parent Backup is missing or
  Completed/PartiallyFailed/Failed;
- never touches PVBs whose parent is still InProgress (legit queue) —
  including the current live case of a 30-min-plus first backfill;
- emits Warning Events `OrphanPVBSwept` (after deletions) and
  `PVBQueueStarved` (PVB InProgress > 2 h) — visible via
  `kubectl get events -n velero --field-selector source=pvb-guard` without
  digging through Job logs;
- `DRY_RUN` env flips to report-only.

## Blast-radius knobs (investigation item 2) — deliberately NOT changed

- node-agent worker count / parallel data-path ops: no supported v1.15 knob.
- `--item-operation-timeout` (default 4 h): lowering it would kill legitimate
  long restic uploads (media-movies first backfill already exceeds any sane
  lowered value); it does not unblock schedules faster in the observed wedge.
- Real medium-term relief options (need Stephen's call):
  1. Upgrade velero v1.15.0 → v1.18.2 / chart 8.0.0 → 12.2.5 (`helm search
     repo velero/velero -l` 2026-12-10). **`--uploader-type=restic` is
     deprecated on ≥ v1.16** in favour of the node-agent data mover — the
     upload semantics that cause this wedge change there, and the data-mover
     design is what upstream built instead of the restic uploader. 4 chart
     majors = staged, reviewed upgrade; also revisit the corrupted media
     restic repo question (card 01cb55d0) while migrating.
  2. Media-volume sizing reality: first full restic backfill of a 10.5 TB PV
     on one CPU-pinned worker takes many hours no matter the controller
     fix; expect PartiallyFailed media runs until the baseline exists, or
     exclude `media-movies`/`media-anime` from `media-daily` and back them up
     at the storage layer instead.

## Acceptance evidence plan

- Rollout: CronJob applied by Flux; first manual runs (DRY_RUN=true then
  false) logged on-card 636e5bc2.
- Tomorrow 01:00 `media-daily` + 06:00 identity runs must complete with no
  manual intervention; `kubectl get pvb -n velero --no-headers | wc -l`
  should stay ~O(tens); orphans must not survive past sweep window
  (`kubectl get events -n velero | grep pvb-guard`).

## Related

- memory/2026-12-07.md — full runbook + LimitRange history.
- Cards: 636e5bc2 (this), af35f8bc (backup failures, review), 01cb55d0
  (media restic repo corruption), ea20de27 (node .11 networking — now
  de-scoped as cause of PVB wedge).
