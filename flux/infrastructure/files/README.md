# files

Nextcloud — group file sync + share at https://files.becklab.cloud.

- **Why it exists:** Greenfield file sync service; decision memo in
  `docs/research/nextcloud-vs-owncloud-decision.md` (ownCloud was never
  deployed — nothing to migrate). Card 686aa3f2.
- **What runs here:** `nextcloud` (apache image, `/var/www/html` on the
  `nextcloud-data` static local PV), `nextcloud-cron` (system cron backend),
  `nextcloud-db` (PostgreSQL 17, `local-path`), `nextcloud-redis` (valkey 8,
  ephemeral). All pinned to `ip-192-168-100-11` (worker) per the memo.
- **SSO:** the whole route sits behind `sso-admin-chain` (identity ns) —
  Keycloak login via oauth2-proxy at the edge, same pattern as
  `grafana.becklab.cloud`. App-level OIDC federation (`user_oidc` app) and
  WebDAV/desktop-client route exceptions are follow-ups; until they land,
  sync clients can't pass the auth chain.
- **Storage:** `files-nextcloud-lvm` static local PV at
  `/mnt/media/files` on k3s-worker-1, **Retain** — user files survive claim
  deletion. Host dir is created by hand (`mkdir -p /mnt/media/files`,
  owned uid 33).
- **Backups:** Velero `files-daily` schedule (03:00, 14-day TTL, restic FS
  backup) in `flux/infrastructure/velero/velero-app/velero.yaml`, plus the
  cluster-wide weekly.
- **Secrets:** `nextcloud/secret-sops.yaml` (sops/age) holds the DB password
  and the initial Nextcloud admin credentials. Rotating the admin password
  after first login is recommended:
  `kubectl -n files exec deploy/nextcloud -- su -s /bin/sh www-data -c "php occ user:resetpassword admin"` (then store the new value via sops).
- **Grafana:** no dashboard yet.
- **External state:** none.
