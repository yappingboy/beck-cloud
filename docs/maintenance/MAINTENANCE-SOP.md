# Maintenance SOPs

**Last updated:** 2026-12-08 (full content rewrite, workboard card `c3bfc533`; every path below re-verified against the repo, every cluster command run live the same day)
**Previous revision:** 2026-07-21
**Scope:** Recurring maintenance tasks, rotation schedules, operational procedures

Repo layout since the 2026-12-03 consolidation: Kubernetes manifests live under `flux/infrastructure/<namespace>/<app>/`, service sources under `apps-source/` (micro tools in `apps-source/tools/`, app sources in `apps-source/apps/`, role-enforcer and keycloak-theme alongside). Current layout details: [`docs/reference/flux-structure.md`](../reference/flux-structure.md).

Hosts: K3s server `ubuntu@172.16.0.20`, K3s worker `ubuntu@172.16.0.21` (media disk `/mnt/media`), hypervisor `root@becklab` (OpenNebula datastores under `/var/lib/one/datastores/`).

> Note: this workstation has **no `velero` CLI** — run velero commands inside the pod:
> `kubectl exec -n velero deploy/velero -- velero <args>`

---

## 1. Daily Checks

| Task | Command | Alert Condition |
|------|---------|----------------|
| Pod health | `kubectl get pods -A` | Any pod not Running/Completed |
| Flux sync | `kubectl get kustomization -A` | Any with `Ready=False` |
| HelmReleases | `kubectl get helmrelease -A` | Any not `Ready` |
| Certificate expiry | `kubectl get certificates -A -o custom-columns='NAME:.metadata.name,NS:.metadata.namespace,NOTBEFORE:.status.notBefore,NOTAFTER:.status.notAfter'` | Any cert `notAfter` < 30 d |
| Velero backups | `kubectl get backups.velero.io -n velero --sort-by=.metadata.creationTimestamp \| tail -8` | Any recent backup `Failed`/`PartiallyFailed` |
| Velero maintain jobs | `kubectl get jobs -n velero \| grep -i maintain` | Any maintain job stuck failing **for days**, see §6 known issue |

## 2. Weekly Tasks

### Backup Verification — 5 schedules (live 2026-12-08)

Defined in `flux/infrastructure/velero/velero-app/velero.yaml` (Helm values `schedules:`), named by chart index `velero-0..4`. All use `snapshotVolumes: false` + `defaultVolumesToFsBackup: true` (restic/file-system backup via node-agent; no volume snapshots on this VM stack).

| Schedule | Cron | Scope | TTL |
|----------|------|-------|-----|
| `velero-0` | `0 */6 * * *` | `identity` | 720 h (30 d) |
| `velero-1` | `0 2 * * *` | `security` | 2160 h (90 d) |
| `velero-2` | `0 1 * * *` | `media` | 336 h (14 d) |
| `velero-3` | `0 3 * * *` | `files` (Nextcloud; added 2026-12-08 with card `686aa3f2`) | 336 h (14 d) |
| `velero-4` | `0 2 * * 0` | all namespaces except `kube-system` | 2160 h (90 d) |

> Drift warning for anyone reading old docs: during 2026-12-08 the schedule set changed twice (a morning state of 4 schedules, then the Helm values sync at 13:10 UTC applied `files-daily` + `full-cluster-weekly`). Anything claiming "4 schedules" predates that sync. Regenerate, don't remember:
> `kubectl get schedules.velero.io -n velero -o custom-columns='NAME:.metadata.name,CRON:.spec.schedule,NS:.spec.template.includedNamespaces,TTL:.spec.template.ttl'`

```bash
# Recent runs
kubectl get backups.velero.io -n velero --no-headers | sort -k1 | tail -10
kubectl get backups.velero.io -n velero <name> -o jsonpath='{.status.phase} errors={.status.errors} warnings={.status.warnings}'

# Describe (velero CLI inside the pod)
kubectl exec -n velero deploy/velero -- velero backup describe <name> --details
```

Coverage gap to keep in mind: `webapps`, `micro`, `supabase`, `3dprinting`, `cadam`, `shop`, `gridspace`, `gaming`, `monitoring` ride only the weekly `velero-4` — a mid-week loss rolls back up to 7 days.

### Certificate Status

```bash
kubectl get certificates -A -o custom-columns='NAME:.metadata.name,NS:.metadata.namespace,READY:.status.conditions[0].status,RENEWAL:.status.renewalTime'
kubectl get orders.acme.cert-manager.io -A 2>/dev/null | head   # stuck orders = issuance trouble
```

### Disk Usage

```bash
# Hypervisor (datastores)
ssh root@becklab 'df -h /var/lib/one/datastores/101'

# K3s worker (media + root)
ssh ubuntu@172.16.0.21 'df -h /mnt/media /'
```

## 3. Monthly Tasks

### SOPS Key Health Check

```bash
# Verify the age key is readable (file exists at repo root: secrets/homelab.agekey)
age-keygen -y < secrets/homelab.agekey

# Rotation history / procedure
grep -n "Last rotated" docs/ansible/SOPS-ROTATION.md
```

Rotation playbook and full procedure: [`docs/ansible/SOPS-ROTATION.md`](../ansible/SOPS-ROTATION.md) (playbook `10-sops-rotate.yml`).

### HelmRelease / Chart Updates

```bash
kubectl get helmrelease -A -o custom-columns='NAME:.metadata.name,NS:.metadata.namespace,REVISION:.status.lastAppliedRevision,READY:.status.conditions[-1].status'
kubectl get helmrepository -A
```

### Security Review

- **Trivy is not deployed.** `trivy-system` has no operator pod (a dangling selectorless Service remains); do not run `trivyimagecache` commands — they return nothing meaningful. Verify against live state before writing scan procedures.
- **Wazuh:** check the dashboard (`wazuh.becklab.cloud`) for high-severity alerts.
- **CrowdSec:** bans flow through the Traefik bouncer; check `crowdsec` namespace LAPI for false-positive bans if users report 429s.

## 4. Quarterly Tasks

### SOPS Key Rotation

Rotate the SOPS age keypair every 90 days or after any suspected compromise — see [`docs/ansible/SOPS-ROTATION.md`](../ansible/SOPS-ROTATION.md).

### Documentation Audit

1. Compare `docs/reference/` against live cluster state (regeneration commands are at the top of each page).
2. Verify runbooks still work: `docs/runbooks/` (`deployment-runbook.md`, `new-service-runbook.md`, `procedures-runbook.md`, `user-sandbox-onboarding.md`, `image-digest-bump.md`, `deploy-preview.md`).
3. Check namespace descriptions against `kubectl get ns`.
4. Update `Last audited:` dates; note the workboard card that drove the pass.

### Log Rotation

```bash
# On the K3s server
ssh ubuntu@172.16.0.20 'du -sh /var/log/k3s* /var/log/pods/ 2>/dev/null'
# Truncate only if excessive (>1 GB)
ssh ubuntu@172.16.0.20 'truncate -s 0 /var/log/k3s-server.log'
```

## 5. Annual Tasks

### Full Disaster Recovery Test

1. Snapshot dashboard state (screenshots of key charts).
2. Provision a fresh VM.
3. Run `docs/runbooks/deployment-runbook.md` from scratch.
4. Restore a real Velero backup (a `velero-4` weekly is the best candidate) into the test cluster and compare.
5. Update the runbook with every discrepancy found.

A restore drill is the only proof a backup is worth anything — the last recorded rehearsal was `restore-test-20261112`.

### Infrastructure Audit

1. Review namespaces for unused services (`docs/research/service-removal-inventory.md` is the running inventory).
2. Audit PVC usage and capacity planning.
3. Review network policies (19 standard + 6 Cilium sandbox policies as of 2026-12-08).
4. Audit RBAC roles and bindings (`docs/rbac-system.md`).
5. Review and update Ansible playbooks (`ansible/playbooks/`).

## 6. Incident Response

### Pod CrashLoopBackOff

```bash
kubectl describe pod <pod> -n <ns>
kubectl logs <pod> -n <ns> --tail=100
kubectl logs <pod> -n <ns> --previous --tail=100
kubectl get events -n <ns> --sort-by=.lastTimestamp | tail -20
```

### Certificate Renewal Failure

```bash
kubectl get certificates.cert-manager.io -A | grep -v True
kubectl get orders.acme.cert-manager.io -A
kubectl describe clusterissuer letsencrypt-prod        # NOTE: the issuer is letsencrypt-prod
```

HTTP-01-specific gotchas (December 2026, cards `d505bdfc`/`83b5397`/`4109bc6`): the ACME solver Ingress must exist **in the certificate's own namespace** — this bit sandbox (`user-*`) namespaces; pod→VIP reachability is fine, don't chase phantom hairpin failures; check the solver Ingress before suspecting DNS or the router.

### Flux Sync Failure

```bash
kubectl logs -n flux-system -l app=helm-controller --tail=100
kubectl logs -n flux-system -l app=kustomize-controller --tail=100
kubectl describe kustomization <name> -n flux-system
```

### Velero Backup Failure

```bash
kubectl get backups.velero.io -n velero --sort-by=.metadata.creationTimestamp | tail
kubectl exec -n velero deploy/velero -- velero backup describe <name> --details
kubectl exec -n velero deploy/velero -- velero backup logs <name> | grep -i error | head
kubectl logs -n velero -l deploy=velero --tail=100
```

### Known ongoing issue: restic `maintain-job` failures (as of 2026-12-08)

The `media` restic repository fails repository maintenance — the `<repo>-maintain-job-*` pods retry and fail:

```text
An error occurred when running repo prune
error="failed to prune repo: error running command=restic prune --repo=s3:http://minio.velero.svc.cluster.local:9000/velero-backups/restic/media ..."
Load(<index/55f5ff90c8>, 0, 0) returned error, retrying ...: The specified key does not exist.
Fatal: The specified key does not exist.
```

Meaning: an index blob referenced by the media restic repo is missing in MinIO (repo corruption, likely from a partially deleted snapshot/object). Backups still upload, but prune/unlock can't run and **repository space is never reclaimed**. Old kopia-era maintain jobs (`velero-*`, `webapps-*` kopia, 9+ days) and one-off restic failures in other namespaces also appear in `kubectl get jobs -n velero`; the media restic one is the actionable one. Remediation path (needs a maintenance window, test against a copy first):

```bash
# 1. Integrity check from inside the velero pod
kubectl exec -n velero deploy/velero -- sh -c \
  'restic -r s3:http://minio.velero.svc.cluster.local:9000/velero-backups/restic/media \
   -r "s3:http://minio.velero.svc.cluster.local:9000/velero-backups/restic/media" \
   --password-file /tmp/credentials/velero/velero-repo-credentials-repository-password check'

# 2. If check reports missing blobs: rebuild-index, then forget/prune
# 3. Verify a fresh velero-2 backup + restore of one PVC before closing the incident
```

While this is open, treat `media` restores as unverified and rely on MinIO bucket-level copies for anything irreplaceable in `media`.

---

*End of maintenance SOPs.*
