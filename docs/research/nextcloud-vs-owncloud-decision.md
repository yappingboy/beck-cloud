# Nextcloud vs ownCloud: Decision Memo

**Date:** 2026-12-08
**Card:** 6efe74fb (storage decision, child of 664ba8b4)
**Related cards:** 686aa3f2 (deploy), c1133dfa (ownCloud retirement)
**Status:** Recommendation. The owner must approve it.

---

## Summary

Deploy Nextcloud as the only file sync service on BeckCloud. Do not deploy ownCloud. Do not run both.

The card asks "replace vs alongside." Neither term fits. ownCloud is not in the cluster. There is nothing to replace, and nothing to run alongside. This memo records that fact and names the target.

## Current State

An audit on 2026-12-08 produced these results:

- No ownCloud workload exists. `kubectl get deploy,sts,pvc -A` returned no ownCloud resources.
- No Nextcloud resources exist either. BeckCloud has no file sync service at all.
- `https://owncloud.becklab.cloud` returns HTTP 404. Traefik has no route for it.
- The GitOps repo never had an ownCloud manifest. `git log --all -S owncloud -i` shows one docs-only commit.
- No Syncthing, Seafile, or similar tool runs in the cluster.
- No user data has ever existed in an ownCloud instance on this cluster.

## Consequences

- Data-loss tolerance: there is no data, so migration risk is zero.
- Migration path: none needed. The deployment is greenfield.
- Card c1133dfa (retire OwnCloud) has no real work. The owner should close it as a no-op once the deploy lands.

## Options

### Option A: Nextcloud only (recommended)

- Nextcloud has active maintenance. It ships yearly major releases and security updates.
- One product gives files, sharing, calendar, contacts, and mail.
- OIDC login works through the `user_oidc` app. It federates with Keycloak in the `homelab` realm. This matches the existing SSO pattern.
- Collabora or OnlyOffice can add office editing later.

### Option B: ownCloud Infinite Scale only

- It is a Go binary with a smaller footprint than Nextcloud. It has native OIDC support.
- It has no built-in calendar, contacts, or mail.
- Its app and client ecosystem is smaller. Community pace is slower.
- Choose it only if a minimal footprint matters more than features.

### Option C: Both products

- Rejected. The two products give the same core function. Two sync services double the maintenance work. They also double the SSO and patch surface. No use case justifies both.

## Resource Cost on This Cluster

Measured with `kubectl top nodes` on 2026-12-08:

| Node | CPU | Memory |
|------|-----|--------|
| ip-172-16-0-20 (control plane) | 7% | 81% |
| ip-192-168-100-11 (worker) | 20% | 71% |

- The control plane uses 81% of its memory. Schedule Nextcloud on the worker.
- Nextcloud with Redis and PostgreSQL needs about 1 core and 1 GiB at idle. The worker has room.
- Use a dedicated PostgreSQL instance and a dedicated Redis instance. Follow the existing manyfold-db pattern in the repo.

## Storage Design

- The default StorageClass `local-path` uses Delete reclaim. It does not support expansion. Do not use it for user files.
- Create a static LVM-backed `local` PV at `/mnt/media/files` on k3s-worker-1. Copy the pattern in `flux/infrastructure/media/pvs-lvm/pvs-lvm.yaml`.
- Use the Retain reclaim policy. Create a 100 GiB logical volume first. A logical volume can grow later.
- Back up the Nextcloud database with Velero, like the other app databases.
- File data needs its own backup plan. Velero file-system backup works for a small volume. Review it again when the data grows.

## Recommendation

Adopt Option A. Deploy Nextcloud alone at `files.becklab.cloud`.

The owner must pick two parameters before the deploy card starts:

1. Hostname: `files.becklab.cloud` or `nextcloud.becklab.cloud`.
2. Starting size for the file volume. The recommended value is 100 GiB.

Card 686aa3f2 (deploy) can start when the owner approves this memo.

---

## Sources

- `kubectl get deploy,sts,pvc -A`, `kubectl get pv -A`, `kubectl get sc`, `kubectl top nodes` on 2026-12-08.
- `git log --all --oneline -S owncloud -i` in this repo.
- `curl -sk -o /dev/null -w "%{http_code}" https://owncloud.becklab.cloud` returned 404.
- `docs/reference/storage-backups.md` and `flux/infrastructure/media/pvs-lvm/pvs-lvm.yaml`.
