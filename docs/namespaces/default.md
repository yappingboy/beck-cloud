# default

**Purpose:** Kubernetes default namespace. Should be empty.

**What actually lives here (live, 2026-12-08 — `kubectl get svc,deploy -n default`):**

| Object | Detail | Verdict |
|---|---|---|
| `service/kubernetes` | `ClusterIP 10.43.0.1 443/TCP`, 198 d | Permanent — the API Service every pod's `kubernetes.default.svc` resolves to. Never delete. |
| `service/auth-micro` | `ClusterIP 8080/TCP`, 125 d, **zero endpoints** | Stray leftover (kill-list **B5**). The real workload is `micro/auth-micro`; this Service was created here during early bring-up and never cleaned up. Anything accidentally pointing at `default/auth-micro:8080` silently hangs on connect. |

No Deployments, StatefulSets, DaemonSets, Jobs, or Pods (beyond none) — `kubectl get all -n default` shows only the two Services above.

**Rule:** workloads belong in purpose-built namespaces (`webapps`, `micro`, `identity`, `media`, …). If you find something new in `default`, it is a mistake — check `kubectl get all -n default` during cleanup sweeps and delete the stray Service once the kill list is approved (card `21807ae9`).
