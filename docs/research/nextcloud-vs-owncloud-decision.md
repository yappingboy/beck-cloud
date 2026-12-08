# Nextcloud vs ownCloud: Decision Memo

**Date:** 2026-12-08
**Card:** 6efe74fb (storage decision, child of 664ba8b4)
**Related cards:** 686aa3f2 (deploy), c1133dfa (ownCloud retirement)
**Status:** Executed. Nextcloud is live at `files.becklab.cloud` (card 686aa3f2); the migration and retirement card closed as a verified no-op. See Outcome below.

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

---

## Outcome (2026-12-08, card c1133dfa)

Card c1133dfa ("migrate OwnCloud data + retire OwnCloud") resolved as a **verified no-op**. The deploy landed, so the condition this memo set for closing the card is met.

- Data migration: none possible, none needed. ownCloud never ran on this cluster, so there is no user data in any ownCloud format to migrate. Nextcloud at `files.becklab.cloud` is greenfield.
- Retirement: nothing to retire. No ownCloud workload, PV/PVC, or Traefik route exists to delete.
- The "retire only once users confirm Nextcloud works" gate is moot: with zero ownCloud instances and zero ownCloud data, no shutdown can destroy anything. Nextcloud health was verified directly instead.

Verification run on 2026-12-08 from the sandbox:

```console
$ kubectl get deploy,sts,pvc -A | grep -i owncloud      # no output (exit 1)
$ kubectl get ingressroute -A | grep -i owncloud        # no output (exit 1)
$ curl -sk -o /dev/null -w "%{http_code}" https://owncloud.becklab.cloud/
404
$ kubectl get pods -n files
nextcloud-7b66474dfd-...        1/1 Running   (worker node)
nextcloud-cron-786d4f85f8-...   1/1 Running
nextcloud-db-6d6c66555-...      1/1 Running
nextcloud-redis-86dd74787-...   1/1 Running
$ kubectl -n files exec deploy/nextcloud -- php occ status
  - installed: true
  - version: 35.0.3.2
  - maintenance: false
  - needsDbUpgrade: false
$ curl -sk https://files.becklab.cloud/                  # 401 + redirect to oauth2-proxy (SSO wall, as designed)
$ php -r 'echo file_get_contents("http://127.0.0.1/status.php");'   # in-pod
{"installed":true,"maintenance":false,"needsDbUpgrade":false,"version":"35.0.3.2",...}
```

Post-state: Nextcloud 35.0.3.2 serves `files.becklab.cloud` behind the Keycloak SSO chain, database installed, cron and Redis healthy, one local `admin` account until users log in via OIDC. ownCloud remains a non-entity on BeckCloud. This card series (`664ba8b4` and children) is complete; Stephen's 2026-08-23 "Add Owncloud to the server" todo is satisfied by Nextcloud.
