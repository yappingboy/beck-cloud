# mariadb

**Status: ORPHANED.** This database's only intended client — SpotWeb — is not deployed (kill-list **A1**, `docs/research/service-removal-inventory.md`). The StatefulSet is healthy and consuming resources for nobody.

**What it is:** Relational DB backend, StatefulSet `mariadb` in namespace `media`, image `mariadb:11`, 5 GiB local-path PVC from a volumeClaimTemplate.

**Live ground truth (2026-12-08):**
| Check | Result |
|---|---|
| `kubectl get sts -n media mariadb` | `1/1`, 146 d |
| `kubectl get pvc -n media` | `data-mariadb-0` Bound, 5 GiB local-path |
| Consumers | none — no `spotweb` Deployment/Service exists; `spotweb.becklab.cloud` routes to an endpoint-less Service |

**Resources:**
| Type | Details |
|------|---------|
| CPU | 100m request / 1 limit |
| RAM | 128Mi request / 512Mi limit |
| PVCs | `data` (5 GiB, local-path) via `volumeClaimTemplates` |

**Ports:** `3306` ClusterIP, internal only. No IngressRoute, no external exposure.

**Environment:** `MYSQL_DATABASE=spotweb`, `MYSQL_USER=spotweb`, `MYSQL_ROOT_PASSWORD`/`MYSQL_PASSWORD` from Sops secret `spotweb-secrets`.

**Notes:**
- The Flux dir is `flux/infrastructure/media/spotweb/` (path changed in the 2026-12-03 restructure; older docs said `infrastructure/media/spotweb/` under a different tree).
- Older docs called this "PostgreSQL"; the image is MariaDB 11. That correction stands.
- Kill-list decision (card `21807ae9`) covers deleting this StatefulSet + PVC together with the dead SpotWeb route. Do not scale it down unilaterally — Velero schedules still back it up (see `docs/reference/storage-backups.md`).

Card `359df783` fix pass, 2026-12-08.
