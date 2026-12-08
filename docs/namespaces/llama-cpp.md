# llama-cpp

**Status: REMNANTS ONLY — 3 PVCs, zero workloads.** The in-cluster LLM stack that used this namespace is retired; inference moved to the Strata host. Kill-list context **B7** in `docs/research/service-removal-inventory.md`.

**What is left (live, 2026-12-08 — `kubectl get pvc -n llama-cpp`):**

| PVC | Size | Mode | StorageClass / volume | PV reclaim policy |
|---|---|---|---|---|
| `llama-models` | 5 TiB | RWX | LV `llama-models-lvm` | **Retain** |
| `unsloth-home` | 20 GiB | RWO | local-path `pvc-88c8f266-b311-49be-a4d0-b6b4f3eee40f` | **Delete** |
| `unsloth-storage` | 20 GiB | RWO | local-path `pvc-9337e3fe-0ea1-43c9-b55f-572b3ab07af1` | **Delete** |

`kubectl get pods -A -o json | grep -c llama-models` → **0**: no pod mounts the 5 TiB model volume today.

**Where inference actually runs:** the Strata inference server on the TITAN RTX box `ubuntu@172.16.0.21` (`http://172.16.0.21:8080/v1`, LAN-bound, API-key protected; `/health` unauthenticated). Runbook: `docs/research/strata-inference-hardening.md`. Nothing in the cluster serves `llama`/`ollama`/`rho` endpoints any more — `docs/reference/services-catalog.md` had exactly that stale claim until this pass.

**⚠ Deleting these PVCs is not a free cleanup:**
- `unsloth-home` / `unsloth-storage` bind PVs with **`Delete`** reclaim policy on `local-path` → removing the PVC destroys the data permanently. Snapshot first if any fine-tune weights matter.
- `llama-models` uses an LVM LV with **`Retain`**, so the 5 TiB logical volume survives PVC deletion and keeps eating capacity until the LV itself is removed (`docs/reference/storage-backups.md`, `docs/namespaces/media.md` for the LVM layout).

**Decision owner:** the kill list (card `21807ae9`). Recommended order: confirm no offline copy is needed → back up whatever matters → delete PVCs → remove the LV → delete the namespace → remove the Flux dir. Card `359df783` doc pass, 2026-12-08.
