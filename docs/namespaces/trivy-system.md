# trivy-system

**Status: EMPTY NAMESPACE.** `kubectl get all -n trivy-system` → `No resources found` (verified 2026-12-08). It exists solely because the Trivy Operator chart expected it; the operator never ran. Kill-list item **A2**.

**Related leftovers elsewhere:**
- `HelmRelease security/trivy-operator` — present, `Ready=True` (`Helm upgrade succeeded … v7 with chart trivy-operator@0.32.0`), while producing **no pods**.
- `Service security/trivy-operator` — `ClusterIP None 80/TCP`, 133 d, selectorless, zero endpoints.
- The `trivy-system` namespace object itself, plus the stale `operator.excludeNamespaces` list that still names this namespace.

**What this means operationally:** there is currently **no image or config vulnerability scanning** on BeckCloud, and a green HelmRelease hides it. Until Trivy is either reinstalled or removed, say so plainly instead of implying coverage. Detection today comes from Falco + Suricata + Wazuh (`docs/namespaces/security.md`, `docs/reference/security-suite.md`).

**Fix or delete (card `21807ae9`):**
- Keep: reinstall the operator, verify `kubectl get pods -n security -l app.kubernetes.io/name=trivy-operator`, then confirm `kubectl get vulnerabilityreports -A` fills up.
- Remove: delete the HelmRelease, the dangling Service, and this namespace in one commit so the "Ready but empty" trap cannot recur.

Card `359df783` doc pass, 2026-12-08.
