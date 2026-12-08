# security

**Purpose:** Runtime and threat detection — Falco, Suricata, and the Wazuh stack.

**What it does (live, 2026-12-08):**
- **Falco** — DaemonSet `falco`, syscall-time anomaly detection (`HelmRelease security/falco`).
- **Suricata** — DaemonSet `suricata`, network IDS on the cluster's mirrored/tapped traffic.
- **Wazuh** — `wazuh-manager-master` + `wazuh-manager-worker` (StatefulSets), `wazuh-indexer` (StatefulSet), `wazuh-dashboard` (Deployment at `wazuh.becklab.cloud`), and the `wazuh-agent` DaemonSet shipping endpoint data to the manager. `HelmRelease security/wazuh`.
- **Trivy Operator** — the HelmRelease `security/trivy-operator` exists and reports Ready, but **no operator pod exists** in `security` or `trivy-system`; only a selectorless `trivy-operator` Service (133 d, zero endpoints) remains. See `docs/services/trivy-operator.md` and kill-list A2.

**Two corrections to the old page:**
1. It claimed this namespace "hosts **Vaultwarden BSM** (`bw.becklab.cloud`)". It does not. Bitwarden Secrets Manager runs in **`webapps`**: `kubectl get ingressroute -n webapps bitwarden-secrets-manager` → `Host(`bw.becklab.cloud`)` → Service `bitwarden-secrets-manager`, with Deployment `webapps/bitwarden-secrets-manager` `1/1`. See `docs/services/bitwarden-secrets-manager.md` and `docs/namespaces/webapps.md`.
2. It described Trivy as a running "mutating admission webhook and periodic image scanner". Nothing scans today.

**Workloads:** 3 DaemonSets (`falco`, `suricata`, `wazuh-agent`), 1 Deployment (`wazuh-dashboard`), 3 StatefulSets (`wazuh-indexer`, `wazuh-manager-master`, `wazuh-manager-worker`). HelmReleases: `falco`, `wazuh`, `trivy-operator` (dead).

**Docs:** `docs/reference/security-suite.md`, `docs/namespaces/crowdsec.md`, `docs/services/wazuh-*.md`.
