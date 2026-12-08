# trivy-operator

**Status: NOT RUNNING.** The HelmRelease exists and reports Ready; no operator pod exists anywhere. Treat this page as a removal candidate, not a service doc. Kill-list item **A2** in `docs/research/service-removal-inventory.md`.

**Purpose (intended):** Kubernetes-native vulnerability scanner for container images and cluster resources, emitting `VulnerabilityReport` / `ConfigAuditReport` CRDs.

**Live ground truth (2026-12-08):**
| Check | Result |
|---|---|
| `kubectl get helmrelease -A` | `security/trivy-operator` present, `Ready=True` (`Helm upgrade succeeded … v7 with chart trivy-operator@0.32.0`) |
| `kubectl get deploy -A \| grep trivy` | no rows |
| `kubectl get pods -A \| grep trivy` | no rows |
| `kubectl get all -n trivy-system` | `No resources found` (namespace exists, empty) |
| `kubectl get svc -n security` | `trivy-operator ClusterIP None 80/TCP 133d` — selectorless leftover, zero endpoints |
| `kubectl get vulnerabilityreports -A` | nothing being produced (no scanner) |

**Why "Ready" lies here:** Helm only reports that the release applied cleanly. The chart's operator Deployment is absent from the cluster, so the release reconciles to a state with no workload, and Flux marks it Ready. A green HelmRelease is not evidence of a running scanner.

**Repo state:** `flux/` manifests for this release were last touched 2026-07-31 and are outside the 2026-12-03 `apps-source` consolidation. See `docs/reference/security-suite.md` for the corrected security-stack narrative.

**Open question for the kill list (do not "fix" silently):** delete the HelmRelease + `trivy-system` namespace + `security/trivy-operator` Service, or reinstall the operator properly. Decision tracked on card `21807ae9` (service-removal sign-off).

**Previously documented (obsolete — kept for git blame):** single-replica Deployment in `security`, 100m/1CPU-1, 256Mi/1Gi, trivy image `0.68.1`, `operator.scanInterval: 12h`, 10 GiB cache volume on `ip-172-16-0-20`, HelmRelease `interval: 1m`. None of that matches the live cluster today.
