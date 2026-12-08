# Service Removal Approval Checklist — sign-off sheet (2026-12-08)

Workboard card `21807ae9` "Service removal: get approval on the kill list" (child of `be5fc154`).
Evidence for every item: `docs/research/service-removal-inventory.md` (card `2f6f53c1`, commit `4930006`).
Downstream work: card `e751c782` (decommission run) stays blocked until this sheet is signed.

**Hard gate: nothing gets removed, fixed, or reclaimed without a mark on this sheet.**

How to sign: for each numbered decision, mark exactly one option (`[x]`). Add notes inline if a
decision needs a caveat. When every line has a mark, flip card `21807ae9` to done (or tell Nova the
marks in chat and they get transcribed here). "Approve all recommendations" is a valid signature
for lines where you agree with the recommendation wholesale — mark them individually to be safe.

Legend: **remove** = decommission workload/manifest + PVC/secrets as noted · **keep** = leave as-is,
not a removal candidate · **fix** = repair in place, stays on cluster.

## Group 1 — Remove-now candidates (verified dead, no user dependency)

These fail liveness probes or deploy nothing; they do not depend on the "nobody uses it" traffic
evidence (which the inventory flags as too weak — ~2.75 h of logs, no Traefik metrics). Dead ≠ unused:
no traffic proof needed to remove a service with no backend at all.

| # | Item | What removal covers | Recommendation | Decision (mark one) |
|---|------|--------------------|----------------|---------------------|
| 1 | A1 spotweb route + `media/mariadb` | Delete IngressRoute `spotweb.becklab.cloud`, `media/mariadb` StatefulSet + its PVC (existed only for spotweb). Dump DB first if any value is suspected. | **remove** | ☐ remove ☐ keep ☐ fix |
| 2 | A2 trivy-operator | Delete empty `trivy-system` ns, dangling `security/trivy-operator` Service, `flux/infrastructure/security/trivy-operator/`. | **remove** | ☐ remove ☐ keep ☐ fix |
| 3 | A6 landing-page (old) | Delete `webapps` Deployment `landing-page` + Service (port-mismatched, no route, duplicate of `landing-page-gateway` at same image digest). Gateway keeps serving `becklab.cloud`. | **remove** | ☐ remove ☐ keep ☐ fix |

## Group 2 — Fix-or-remove (user-facing, repairable)

| # | Item | Situation | Recommendation | Decision (mark one) |
|---|------|-----------|----------------|---------------------|
| 4 | A3 bazarr | Pod Running but app dead inside since 2026-11-29 (`flask_migrate … Can't locate revision identified by '537e9b4d10e3'`); Sonarr/Radarr subtitle integration silently broken. | **fix** (it is an *arr dependency; image rollback or DB migration repair) | ☐ remove ☐ keep ☐ fix |
| 5 | A4 orcaslicer | Pod Running but nothing listens on 3001; s6-capabilities-crashloop after securityContext hardening (`s6-applyuidgid: fatal: unable to set supplementary group list`). Documented repairable pattern. | **fix** (s6 capability set) — remove only if the 3D-printing flow is abandoned | ☐ remove ☐ keep ☐ fix |

## Group 3 — Record only (no removal decision)

| # | Item | Note | Decision |
|---|------|------|----------|
| 6 | A5 beckflow frontend | Active project, repo touched 2026-12-07. `beckflow-frontend-service` targets port 80 → nothing; edge 502. Misconfigured rollout → **fix-don't-remove**; keep it out of the decommission sweep. Track as its own card if needed. | ☐ acknowledged |

## Group 4 — Dead manifests / orphaned objects (zero runtime impact)

| # | Item | What removal covers | Recommendation | Decision (mark one) |
|---|------|--------------------|----------------|---------------------|
| 7 | B1 `flux/apps/toolbox/build-dashboard/` | Never deployed (parent kustomization omits it); dir touched 2026-12-07. Finish it or delete the manifests. | owner intent: ☐ remove ☐ keep | ☐ remove ☐ keep |
| 8 | B2 `flux/infrastructure/media/sabnzbd/` | Commented out, no workload, no route. | **remove** | ☐ remove ☐ keep ☐ fix |
| 9 | B3 `flux/infrastructure/csi-snapshotter/` | Commented out with author's own note `# Can likely be deleted`. | **remove** | ☐ remove ☐ keep ☐ fix |
| 10 | B4 `flux/infrastructure/identity-temp/` | Referenced by nothing; stale since 2026-08-10. | **remove** | ☐ remove ☐ keep ☐ fix |
| 11 | B5 Service `default/auth-micro` | Selectorless leftover, zero endpoints; real auth-micro runs in `micro`. | **remove** | ☐ remove ☐ keep ☐ fix |
| 12 | B6 Empty namespaces `cms`, `nvidia` | Both 0 resources (`cms.becklab.cloud` is served by `webapps/directus`; device plugin is in `kube-system`). | **remove** | ☐ remove ☐ keep ☐ fix |

## Group 5 — Big reclaim (needs explicit confirmation, do not batch)

| # | Item | Risk | Recommendation | Decision (mark one) |
|---|------|------|----------------|---------------------|
| 13 | B7 `llama-cpp` PVCs: `llama-models` 5 TiB RWX, `unsloth-home` 20 Gi, `unsloth-storage` 20 Gi | Inference retired from cluster to strata on `172.16.0.21`, but the .21 host may still consume the RWX backing volumes. Deleting the PVCs could pull storage out from under the model files. | **hold** until confirmed nothing on .21 reads the volumes; then reclaim separately, snapshot-first | ☐ remove ☐ keep ☐ fix |

## Conditional approvals (mark to authorize)

- ☐ 14. Authorize enabling Traefik Prometheus metrics (`--metrics.prometheus`) so future
  "nobody uses it" claims rest on ≥7 days of router-level traffic instead of a 2.75 h log window.
- ☐ 15. After marks above are final, the decommission run (card `e751c782`) may execute every
  `remove` mark in one GitOps pass, deleting nothing that is not marked.

## Sign-off

- Reviewer: Stephen
- Date: ____
- Anything ambiguous defaults to **keep**.
