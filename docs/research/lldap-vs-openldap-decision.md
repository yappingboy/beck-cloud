# LLDAP vs OpenLDAP: Decision Memo

**Date:** 2026-12-11
**Card:** aa0d7413 (identity backend decision, opened 2026-08-23)
**Status:** Decided: **keep LLDAP.** No infrastructure change. Owner countersign optional; the running system stays as-is either way. Reopen triggers are explicit below.

---

## Summary

Keep LLDAP as the single identity backend for BeckCloud. Do not migrate to OpenLDAP. Do not run both.

The audit behind this memo found an identity stack that is small (10 users, 21 groups), fully integrated (6 consumers), cheap to run (1 CPU-milli, ~1 MiB measured), actively backed up (Velero restic covers `identity`), and upstream-maintained (LLDAP v0.6.4 shipped 2026-12-05, six days before this audit). OpenLDAP solves problems BeckCloud does not have at this scale, and migrating would force code changes in three home-grown apps that use LLDAP's GraphQL API.

One real LLDAP limitation exists and is already worked around with documentation: the LDAP layer drops group `member` writes, so group membership changes go through the GraphQL API or (fallback) a direct SQLite insert. That gap is tracked in the VPS onboarding runbook and does not change the decision.

## Current State (measured 2026-12-11)

Workload facts:

- `lldap/lldap:stable` reports **lldap 0.6.3**, Deployment `lldap` in `identity`, 1/1 Running, 0 restarts.
- `kubectl top pods -n identity`: **1m CPU, 1Mi memory**. Requests 100m/128Mi, limits 1 CPU/512Mi (`flux/infrastructure/identity/lldap/lldap.yaml`).
- Store: SQLite `sqlite:///data/users.db?mode=rwc`, file size 147 KiB on PVC `lldap-data` (5 GiB, `local-path`).
- Table counts from a copy of `/data/users.db`: **10 users, 21 groups, 36 memberships**, 0 group attribute overrides.

Consumers (all verified in live manifests/config):

| Consumer | Protocol | Evidence |
|---|---|---|
| Keycloak LDAP federation | LDAP `ldap://lldap.identity.svc.cluster.local:389` | `component` row `ldap` in realm homelab; `vendor=other`, `usersDn=ou=people,dc=becklab,dc=cloud`, `editMode=WRITABLE`, `importEnabled=true`; **8 federated users** imported |
| OpenNebula FireEdge/Sunstone | LDAP via NodePort **31389** | `ansible/playbooks/11-opennebula-ldap.yml` (bind `uid=admin,ou=people,...`, group filter `cn=admins`) |
| `user-invite` app | GraphQL `http://lldap.identity.svc.cluster.local:17170` | `flux/apps/user-invite/deployment.yaml` |
| `admin-panel` (Directus ext) | GraphQL `http://lldap.identity:17170` (user CRUD) | `flux/infrastructure/webapps/admin-panel/admin-panel.yaml` |
| `landing-page` gateway | GraphQL `...:17170` | `flux/infrastructure/webapps/landing-page/landing-page-gateway.yaml` |
| VPS customer onboarding | LDAP reads + membership procedure | `docs/runbooks/vps-customer-onboarding.md`, `ansible/playbooks/14-one-vps-customer.yml` |

Backup coverage:

- Velero schedules every ~6 h plus weekly; `identity` appears in the PodVolumeBackup namespace set, so `lldap-data` PVC contents get file-level backup (verified via `kubectl get podvolumebackups.velero.io -n velero`, 2026-12-11).
- In-PVC SQLite snapshots also exist: `users.db.bak` (2026-08-08) and `users.db.c108916.1796970022` (2026-12-11), each ~140 KiB.

Upstream status:

- LLDAP: latest release **v0.6.4, published 2026-12-05** (GitHub releases API). Cluster runs 0.6.3; bump is routine.
- OpenLDAP: 2.6.x stable series remains maintained, but **OpenLDAP is not deployed anywhere on BeckCloud** and never has been in this repo's history.

## Evaluation Against The Card's Six Criteria

1. **User/group count.** 10 users, 21 groups, 36 memberships. SQLite single-writer is irrelevant at this scale; LLDAP's own docs and issue history only care at thousands of entries. OpenLDAP's MDB advantage is zero here. **Keep.**
2. **Sync/backup reliability.** Single-file store: backup is one copy, restore is one copy plus pod restart (minutes). Velero restic already covers the PVC, and ad-hoc `.bak` snapshots are free to make. The "single point of failure" concern is real for a multi-node HA directory, which BeckCloud is not. **Keep.**
3. **Keycloak compatibility.** Both work. Live federation uses `vendor=other` and works today with 8 imported users. OpenLDAP would allow `vendor=openldap` native mapping - a marginal config nicety, not a feature gain. **Tie, slight keep (zero migration risk beats a rebind exercise).**
4. **OpenNebula compatibility.** FireEdge does a plain simple-bind LDAP search; both servers answer it. LLDAP is *proven live* against FireEdge including the customer group-gate patch (runbook test note, 2026-12-11). OpenLDAP would need the same ansible rewrite and re-test. **Keep.**
5. **Future cloud services / customer LDAP groups.** This is the only criterion where OpenLDAP looks stronger (granular ACLs), so it deserves the closest look. The known LLDAP gap: "The LDAP layer **drops** group `member` writes (silently at add...)" (`docs/runbooks/vps-customer-onboarding.md`, lines ~31-39); membership lives only in the SQLite `memberships` table and is managed via GraphQL or the documented sqlite fallback. But customer VPS access never authenticates against the raw directory: customers land in ONE group `users` behind an allowlist patch, and isolation is done at the network/tenant layer (card ab23ce7b). Selling "LDAP for customers" would mean exposing a *homelab* directory to strangers; the correct answer if that ever becomes a product is a dedicated per-product directory, not a bigger homelab directory. **Keep, with trigger (see below).**
6. **Admin tooling.** LLDAP ships a web UI (SSO + Crowdsec in front). OpenLDAP needs phpLDAPadmin or LDAP Admin, i.e. another web app to patch and harden, or raw `ldapmodify`. **Keep.**

## Options

### Option A: Keep LLDAP (chosen)

Six working integrations, trivial footprint, easy backup/restore, active upstream. Zero migration risk. One documented LDAP-write gap with an existing workaround.

### Option B: Migrate to OpenLDAP now

Rejected. Estimated 1-2 engineer-days plus a burn-in week, including GraphQL rewrites or replacement tooling for `user-invite`, `admin-panel`, and the landing-page gateway. Buys schema breadth and ACIs nobody consumes today, and adds cn/config, TLS-on-LDAP, schema, and acl maintenance to the ops list. The Nextcloud-vs-ownCloud memo's logic applies: do not pay migration cost for capability you do not use.

### Option C: Run both, synced

Rejected. A directory-to-directory sync is a split-brain generator and a second source of truth for authentication. No use case justifies it at any scale below an enterprise.

## Decision And Reopen Triggers

Keep LLDAP. Revisit this memo when **any** of these becomes true:

1. Human accounts exceed ~200, or more than ~50 distinct apps bind over LDAP (SQLite write contention becomes measurable).
2. A product genuinely needs customer-facing directory features (per-customer subtrees, ACIs, anonymous reads). Build it as a separate directory; do not migrate the homelab one.
3. Multi-node HA for authentication becomes a hard requirement (LLDAP is single-instance by design).
4. An application needs overlays/schemas LLDAP cannot express (its attribute-schema system is limited; today only 3 custom user attributes exist).
5. LLDAP upstream goes quiet: no release for 18 months. (Not the case: v0.6.4 landed 2026-12-05.)

## Follow-Ups (small, not blocking)

- Bump `lldap:stable` from 0.6.3 to 0.6.4 via digest pin; routine patch.
- Keep the runbook's sqlite group-membership fallback current if upstream adds LDAP write support, and delete the workaround when it exists.

## Contingency Migration Plan (only if a trigger fires)

1. Export: `ldapsearch -x -H ldap://lldap.identity.svc.cluster.local:389 -D '<admin>' -w - -b dc=becklab,dc=cloud` to LDIF. Convert LLDAP's `groupOfURLs` groups to `groupOfNames`/`posixGroup`; `entryUUID` values will change, so Keycloak re-import is required regardless.
2. Deploy OpenLDAP (same base DN `dc=becklab,dc=cloud`) in `identity`, `cn=config`-only tuning, per-app bind DNs with read-only ACLs, TLS via existing cert-manager for `ldaps:`.
3. Parallel run: daily `ldapsync` LLDAP -> OpenLDAP; test matrix (admin login, federated user login, FireEdge admin + one VPS customer, user-invite flow).
4. Rebind: Keycloak LDAP storage provider (vendor `openldap`), ansible playbook 11 (`lldap_host`/`lldap_port` become OpenLDAP service), NodePort 31389 preserved to contain the blast radius. The three GraphQL consumers are the real work: add an LDAP path or keep LLDAP as a write-only admin frontend during transition.
5. Cutover: freeze LLDAP writes (scale its writable consumers), final `ldapsync`, repoint services, burn in 1 week, retire LLDAP pod after 30 days but keep the PVC for rollback.
6. Rollback at any step: repoint service selectors/DNs back; LLDAP data stays intact until final retirement.

---

## Sources

- `kubectl get pods/deploy -n identity`, `kubectl top pods -n identity` (2026-12-11 ~09:50 UTC).
- `lldap --version` in pod; `ls -la /data` (users.db 147456 bytes, bak files listed).
- SQLite counts: `kubectl cp` of `users.db` + `SELECT COUNT(*)` per table (temp copy deleted after read).
- Keycloak component config: `psql` on `keycloak-postgresql-0` (`component.provider_id='ldap'` config rows; `bindCredential` excluded; `SELECT count(*) FROM user_entity WHERE federation_link IS NOT NULL` = 8).
- `kubectl get schedules.velero.io -A`; `kubectl get podvolumebackups.velero.io -n velero` (namespaces incl. `identity`).
- `flux/infrastructure/identity/lldap/lldap.yaml`, `flux/apps/user-invite/deployment.yaml`, `flux/infrastructure/webapps/admin-panel/admin-panel.yaml`, `ansible/playbooks/11-opennebula-ldap.yml`, `docs/runbooks/vps-customer-onboarding.md`, `docs/services/lldap.md`, `docs/reference/storage-backups.md`.
- `https://api.github.com/repos/lldap/lldap/releases/latest` -> `v0.6.4`, `2026-12-05T01:27:58Z`.
