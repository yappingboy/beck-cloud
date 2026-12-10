# PV/PVC Cleanup Audit (card a43d9dfd)

Date: 2026-12-10 · Auditor: Nova (idle-worker run) · Scope: read-only. **Nothing deleted.**
Method: full `kubectl get pv/pvc/ns/pods -A -o json` cross-reference + workload templates
(statefulset/deployment/job/daemonset/cronjob) + host-side data-freshness checks on
`.20` (ip-172-16-0-20) and `.21` (ip-192-168-100-11).

## Headline

- 76 PVs / 76 PVCs, **all mutually Bound** — zero `Released`, zero `Available`, zero orphaned
  claimRefs, zero PVC-in-dead-namespace. The literal "delete Released/orphan volumes" ask
  has **nothing to delete**.
- 2 PVC/PV pairs are genuinely dead (candidates below).
- 4 volumes *look* dead from inside the cluster but are **live host-side** — do not delete.
- 5 PV objects are **stuck Terminating while still Bound** (accidental `kubectl delete pv`)
  — a landmine, see §4.

## 1. Deletion candidates — awaiting Stephen's approval

### 1a. `gaming/pg-data-pp-postgres-0` (PV `pvc-ca2143ec-6ff5-48d2-af35-fbab4f811973`)
- 5Gi `local-path` on `.20`, dir `/var/lib/rancher/k3s/storage/pvc-ca2143ec..._gaming_pg-data-pp-postgres-0`
- Leftover StatefulSet instance PVC; **no `pp-postgres` workload exists anywhere** (only `crafty`
  remains in `gaming`). Zero pod/job/workload references cluster-wide.
- Data: 46Mi, **untouched since 2026-06-21** (created same day). The Nix postgres process on
  `.21` is unrelated (`/etc/postgresql` data dir).
- PV reclaimPolicy `Delete` → deleting the PVC reclaims PV + directory automatically.
- Action when approved: `kubectl delete pvc -n gaming pg-data-pp-postgres-0`
  (optional 46Mi backup first: `tar` the dir on `.20`).

### 1b. `media/sabnzbd-config` (PV `pvc-8bc195e1-948c-44d3-9ae3-1df3dcb568b4`)
- 5Gi `local-path` on `.21`. Sabnzbd is **confirmed retired**: removal inventory
  `service-removal-inventory.md` item B2 ("Commented out of media kustomization … no route,
  no workload"), no Deployment/Service in namespace, no host process.
- Data: 26Mi config, last real write Sep 8 (sabnzbd.ini Jul 7).
- PV reclaimPolicy `Delete`.
- Action when approved: back up 26Mi, then
  `kubectl delete pvc -n media sabnzbd-config`.

## 2. NOT unused — cluster-invisible consumers (keep)

| PVC | Why it looks dead | Why it is alive |
|---|---|---|
| `llama-cpp/llama-models` (5Ti local `/mnt/media/models`) | no cluster workload in ns | Strata model files; `Strata-data/`, `state` dirs modified Nov; this is Nova's brain storage |
| `media/torrent-downloads` (5Ti local `/mnt/media/downloads`) | qbit mounts `media-downloads`, not this | `intermediate/` written **today 21:53** by host-side downloader outside the cluster |
| `llama-cpp/unsloth-storage` (20Gi) | no cluster pods | 20Mi unsloth/llama.cpp cache touched Nov — active fine-tuning workspace |
| `llama-cpp/unsloth-home` (20Gi) | empty (4Ki) | companion of the above; deletion harmless-but-pointless while unsloth work continues — skip unless Stephen says stop |

## 3. No-action-needed inventory

All other 68 PV/PVC pairs are Bound, referenced by a live pod or workload template, and were
not examined individually. Media LVM volumes untouched per standing rule (140+ TiB, hands off).

## 4. Landmine found: 5 PVs stuck Terminating while still Bound

Someone ran `kubectl delete pv` on **still-bound** PVs; only the `kubernetes.io/pvc-protection`
finalizer is keeping them alive:

| PV | size | deletionTimestamp | claim (still Bound) |
|---|---|---|---|
| `media-anime-lvm` | 45Ti | 2026-07-27 | `media/media-anime` |
| `media-downloads-lvm` | 5Ti | 2026-07-27 | `media/media-downloads` |
| `media-movies-lvm` | 45Ti | 2026-07-27 | `media/media-movies` |
| `media-shows-lvm` | 45Ti | 2026-07-27 | `media/media-shows` |
| `pvc-88ad3fb4-...` (webapps/silex-hosting) | 4Gi | 2026-08-04 | `webapps/silex-hosting` |

Risk: **if anyone ever deletes one of those PVCs, the matching PV object disappears instantly**
(Retain keeps the LVM LV, but the PV/PVC binding and its node-affinity/local-path spec are gone —
silent storage outage on next deploy). A deletion pending since July will also block any
future re-creation of a same-named PV object until the zombie is gone.

There is no supported way to cancel a graceful delete once issued; the finalizer is what makes
it wait. Options for Stephen (separate card recommended):
1. Leave as-is (safe today, trap forever), or
2. Export each PV spec (`kubectl get pv X -o json`, strip status/metadata), delete PVC+PV
   together, recreate PV with same spec + `claimRef` to re-bind — brief downtime per volume,
   the only clean fix.

## 5. Approval request (for the card)

Approving executes exactly:

```bash
kubectl get pvc -n gaming pg-data-pp-postgres-0 -o yaml > /tmp/backup-pg-data-pp.yaml
kubectl get pvc -n media   sabnzbd-config     -o yaml > /tmp/backup-sabnzbd-config.yaml
ssh ubuntu@172.16.0.21 'sudo tar czf /root/sabnzbd-config-backup-20261210.tgz -C /var/lib/rancher/k3s/storage pvc-8bc195e1-948c-44d3-9ae3-1df3dcb568b4_media_sabnzbd-config'
kubectl delete pvc -n gaming pg-data-pp-postgres-0
kubectl delete pvc -n media   sabnzbd-config
```

Reclaims ~46Mi on `.20`, 26Mi on `.21` of local storage. Nothing else qualifies.
