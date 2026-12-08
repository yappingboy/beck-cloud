# spotweb

**Status: HALF-DEAD — route without a backend.** Kill-list item **A1** in `docs/research/service-removal-inventory.md`. Nothing serves `spotweb.becklab.cloud`; requests 502 at Traefik.

**Purpose (product):** SpotWeb is a web front-end for Usenet "spot" posts (a spot indexer/browsing UI). It is **not** a torrent tracker, forum, or private-tracker platform — earlier versions of this page described it as one, which was simply wrong.

**Live ground truth (2026-12-08):**
| Item | Reality |
|---|---|
| Deployment/Service `spotweb` | does not exist (`kubectl get deploy,svc -n media`) |
| IngressRoute `media/spotweb` | present: `Host(\`spotweb.becklab.cloud\`)` → Service `spotweb:80` (no endpoints) |
| StatefulSet `media/mariadb` | `1/1`, 146 d, PVC `data-mariadb-0` 5 GiB local-path — orphaned, its only client was SpotWeb (see `docs/services/mariadb.md`) |
| `flux/infrastructure/media/kustomization.yaml` | line 21 still lists `spotweb` as an applied dir |

**Ports (as-configured, dead):**
- `3306` MariaDB inside the cluster (StatefulSet `mariadb`) — no consumer.
- `spotweb.becklab.cloud` over TLS, middleware chain per the IngressRoute — no backend.

**Environment (MariaDB, live):** `MYSQL_DATABASE=spotweb`, `MYSQL_USER=spotweb`, root/user passwords from Sops secret `spotweb-secrets`.

**Decision pending (do not "fix" silently):** remove route + StatefulSet + PVC + Flux dir, or deploy the missing app. Tracked with the kill list on card `21807ae9`. If the PVC is dropped, take a final Velero backup first — it still holds 146 days of an empty-but-allocated database.

Card `359df783` fix pass, 2026-12-08.
