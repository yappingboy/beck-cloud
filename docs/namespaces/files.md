# files

**Purpose:** Group file sync and sharing — Nextcloud at `files.becklab.cloud`.

**Last updated:** 2026-12-08 (workboard card `dbd9d1db`, deployed under card `686aa3f2` the same day)

Newest application namespace in the cluster (32nd ns, 11th app ns). Greenfield deploy — ownCloud was never live, so there was nothing to migrate. The decision record is `docs/research/nextcloud-vs-owncloud-decision.md`.

## Workloads (live, 2026-12-08 17:00 UTC)

| Deployment | Image | Role |
|---|---|---|
| `nextcloud` | `docker.io/library/nextcloud:35.0-apache` | Web app, port 80 behind Service `nextcloud` |
| `nextcloud-cron` | same image | Runs `php /var/www/html/cron.php` every 60 s (no system-cron sidecar) |
| `nextcloud-db` | `docker.io/library/postgres:17-alpine` | Database, Service `files-db:5432`, PVC `nextcloud-db-data` 10 GiB local-path |
| `nextcloud-redis` | `docker.io/valkey/valkey:8-alpine` | Locking/cache, Service `files-redis:6379`, no PVC |

All pods are pinned to worker `ip-192-168-100.11` per the decision memo. App version check: `kubectl -n files exec deploy/nextcloud -- php occ -V` → `Nextcloud 35.0.3`.

## Route and auth

IngressRoute in this namespace matches `Host(\`files.becklab.cloud\`)` → Service `nextcloud:80`, certificate `files-tls`. The whole route sits behind `sso-admin-chain` (identity ns) — Keycloak login via oauth2-proxy at the edge, the `grafana.becklab.cloud` pattern.

**Known gap:** app-level OIDC federation (`user_oidc` app) and WebDAV/desktop-client route exceptions are follow-ups. Until they land, Nextcloud sync clients cannot pass the edge auth chain. The web UI works for SSO users.

## Storage and backups

- PVC `nextcloud-data` 100 GiB ← static PV `files-nextcloud-lvm` (`/mnt/media/files` on k3s-worker-1, created by hand, owned uid 33). Reclaim policy **Retain** — user files survive claim deletion.
- Velero schedule `velero-3` (`0 3 * * *`, 14-day TTL, filesystem backup) plus the cluster-wide weekly. Schedule indices are positional — regenerate, never hardcode.

## Operations

- Manifests and the full run-book: `flux/infrastructure/files/` (`README.md` covers install, secrets, host-dir prep, restore).
- Secrets: `flux/infrastructure/files/nextcloud/secret-sops.yaml` (sops/age) — DB password + initial admin credentials. Rotate the admin password after first login: `kubectl -n files exec deploy/nextcloud -- su -s /bin/sh www-data -c "php occ user:resetpassword admin"`.
- NetworkPolicy: 2 standard policies in this namespace (see `network-policies.yaml`). Also counted in `docs/reference/networking-ingress.md`.
- No Grafana dashboard yet.

**Related:** `docs/reference/services-catalog.md` (Files section), `docs/reference/storage-backups.md` (schedule table), `docs/reference/system-overview.md` (ns table).
