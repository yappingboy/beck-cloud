# recyclarr

**Status: NOT DEPLOYED.** There is no Recyclarr CronJob anywhere in the cluster. This page documents intent, not a running job.

**Purpose (if restored):** Recyclarr syncs community quality profiles and custom formats into Radarr, Sonarr, and Prowlarr.

**Live ground truth (2026-12-08):**
| Check | Result |
|---|---|
| `kubectl get cronjob -A` | exactly two CronJobs: `identity/audit-sync` (`*/5 * * * *`) and `media/nzbget-qs-watchdog` (`*/10 * * * *`) |
| `flux/infrastructure/media/kustomization.yaml` | line 11: `# - recyclarr` — commented out, dir never applied |
| `kubectl get cronjob -n media` | `No resources found` for recyclarr |

**Previous text was wrong** because it stated "runs as a CronJob in `media` every 6 hours" (`0 */6 * * *`) with 50m/200m CPU and 64Mi/128Mi RAM as live configuration, and referenced a `secret-recyclarr`. None of it is in the cluster.

**Profile sync today:** Radarr/Sonarr quality profiles are managed by hand in the UI. If drift becomes painful, restore by uncommenting line 11 of the kustomization (the manifests are still in `flux/infrastructure/media/recyclarr/`), then re-verify with `kubectl get cronjob -n media`.

Card `359df783` fix pass, 2026-12-08.
