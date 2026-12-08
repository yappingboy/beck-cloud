# Per-user sandbox pattern

**Last audited:** 2026-12-08  
**Scope:** The proven design for per-user sandbox namespaces (Tier S1) on BeckCloud: namespaces, quotas, network policy, RBAC, ingress, and lifecycle.

This page documents the pattern that the 2026-12-07 prototype proved live. Three pages form the record:

- [Isolation decision memo](../research/user-sandbox-isolation.md) — option evaluation and tier choice.
- [Prototype report](../research/user-sandbox-prototype-report.md) — live proofs and failure notes from 2026-12-07.
- This page — the pattern to copy for each new user.

To add or remove a sandbox, use [User sandbox onboarding](../runbooks/user-sandbox-onboarding.md).

## Status

| Item | State | Detail |
|---|---|---|
| Tier S1 baseline | Proven live | Namespaces `user-alice`, `user-bob`, `sbx-probe` run the pattern now. |
| Tier S2 (gVisor) | Frozen | The RuntimeClass exists. Do not schedule pods on it. See "Tier S2 rules". |
| Tier S3 (VM tenant) | Design only | Not implemented. |
| Per-tenant ingress authz | Open gap | Any authenticated user passes the current chain. See "Ingress and SSO". |
| Idle reaper | Not implemented | Open decision: 7-day idle TTL (memo section 6). |

## Tiers

| Tier | Use | Mechanism |
|---|---|---|
| S1 (default) | Catalog services: Jupyter, test stacks, game servers | Namespace + ResourceQuota + LimitRange + CiliumNetworkPolicy + RBAC + SSO ingress |
| S2 | Arbitrary-code workloads | S1 + `runtimeClassName: gvisor` on the worker |
| S3 | "Give me a whole box" requests | OpenNebula VM, outside Kubernetes, separate automation |

S2 is frozen. Under the current Cilium stack, a gVisor pod leaks network policy: the pod reaches the Kubernetes API ClusterIP, and UDP DNS fails (report finding F3). Until that datapath is fixed, run every sandbox pod under the default runtime (runc). Track the fix on workboard card `aba310a5` follow-ups.

## Component inventory

The prototype manifests in `sandbox/prototype/` are the reference corpus. They are applied with `kubectl` and are deliberately **not** wired into Flux. GitOps owns cluster-wide policies and the service catalog. Per-user instances come from an operator or an API (requirement R6 in the memo): today that is **sandbox-portal** (`https://sandbox.tools.becklab.cloud`, source `apps-source/tools/sandbox-portal/`, page `docs/services/sandbox-portal.md`), which renders exactly this pattern for the signed-in user. The hand-applied runbook stays valid for repair and for tenants created before/around the portal.

| File | Resources | Purpose |
|---|---|---|
| `00-users.yaml` | Namespace, ResourceQuota, LimitRange, ServiceAccount, RoleBinding | One tenant per namespace, hard caps, tenant-scoped admin |
| `10-netpol.yaml` | CiliumNetworkPolicy `sandbox-baseline` | Default-deny plus the minimal allow list |
| `11-acme-solver-netpol.yaml` | CiliumNetworkPolicy `allow-acme-http01-solver` | Certificate issuance inside a sandbox |
| `20-workloads.yaml` | Deployment, Service, PersistentVolumeClaim | Catalog service instance per tenant |
| `30-ingress-alice.yaml` | Certificate, IngressRoute | SSO-fronted public hostname |
| `40-runtimeclass-gvisor.yaml` | RuntimeClass `gvisor` | Tier S2 handler, currently inert |

## Naming and labels

| Object | Convention | Example |
|---|---|---|
| Namespace | `user-<name>` | `user-alice` |
| Namespace labels | `app.kubernetes.io/part-of: user-sandbox`, `sandbox.beckcloud.io/user: <name>` | `alice` |
| ResourceQuota | `sandbox-quota` (fixed name) | — |
| LimitRange | `sandbox-limits` (fixed name) | — |
| ServiceAccount | same name as the namespace | `user-alice` |
| RoleBinding | `user-<name>-admin` | `user-alice-admin` |
| Public hostname | `<user>-sbx.becklab.cloud` | `alice-sbx.becklab.cloud` |
| TLS secret | `<host-prefix>-tls` | `alice-sbx-tls` |

## Quotas and limits

The ResourceQuota is the hard cap. It counts every pod in the namespace, including temporary cert-manager solver pods. LimitRange applies defaults when a pod omits them.

Prototype values:

| Quota | alice (full tenant) | bob (light tenant) |
|---|---|---|
| pods | 5 | 3 |
| services | 2 | 2 |
| persistentvolumeclaims | 2 | 2 |
| requests.storage | 10Gi | 5Gi |
| requests.cpu / limits.cpu | 2 / 2 | 500m / 1 |
| requests.memory / limits.memory | 4Gi / 4Gi | 512Mi / 1Gi |

LimitRange defaults: alice requests 100m CPU and 128Mi, limits 1 CPU and 1Gi per container; bob requests 50m and 64Mi, limits 250m and 256Mi.

Rules:

- Size each tenant from these two presets. Record the choice where you create the namespace.
- Keep the sum of all tenant memory limits below the headroom that the Strata inference service needs on the worker (157 GB node, about 94 GB for Strata). The prototype stress test showed no neighbor impact at quota (report check 5).
- The quota rejection message is the diagnosis path. A pod refused with `exceeded quota: sandbox-quota` means the tenant is at its cap, including hidden consumers such as solver pods.

CAUTION: The `local-path` storage class uses the Delete reclaim policy. Namespace deletion destroys user data immediately.

## Network policy

Engine facts, verified live on 2026-12-07:

- Write policies as CiliumNetworkPolicy (CNP). Cilium runs with `enable-policy=default` and the L7 proxy. CNP is the only engine on this cluster that can express world-only egress. A stock NetworkPolicy cannot deny ClusterIP traffic, because the policy engine sees the pod IP after NAT, not the service VIP.
- The cluster enforces policy empirically, not by CRD status alone. Verify every policy change with in-pod probes.

Traffic matrix of `sandbox-baseline`:

| Direction | Target | Result |
|---|---|---|
| egress | same namespace | allowed |
| egress | kube-dns, port 53 | allowed |
| egress | internet (entity `world`), TCP 80 and 443 | allowed |
| egress | Kubernetes API, ClusterIPs, node networks, kubelets, NodePorts, other namespaces | denied |
| egress | internet, other ports and protocols | denied |
| ingress | same namespace | allowed |
| ingress | Traefik pods to the sandbox service port (8888) and 8080 | allowed |
| ingress | everything else | denied |

Mandatory rules when you write or edit a sandbox CNP:

1. Never use a bare `- {}` as an ingress or egress rule. It is an allow-ALL wildcard (report finding F0-a). "Same namespace" is an empty selector inside `fromEndpoints` or `toEndpoints`.
2. Keep egress to `toEntities: world` plus the DNS allow. Do not replace `world` with a CIDR list; the cluster CIDRs are excluded by the entity itself.
3. Do not add FQDN rules (`toPorts.rules.dns` with `matchPatterns`). This Cilium install returns `Valid=False` for them ("FQDN regex compilation LRU not yet initialized", finding F0-c).
4. Apply `allow-acme-http01-solver` in every namespace that issues a Certificate. Without it the solver pod cannot pass the Traefik hop and the Certificate stays pending forever (finding F1, resolved 2026-12-08).
5. The solver policy selects only pods labeled `acme.cert-manager.io/http01-solver: "true"` and opens only port 8089 to Traefik. It is temporary and minimal by design.

## RBAC

Each tenant namespace gets a ServiceAccount named like the namespace, bound to the built-in `admin` ClusterRole through a RoleBinding. The binding grants admin only inside that namespace.

Verified scope (report check 7, using the alice service account token):

- `get pods -n user-alice` works.
- `get pods -n user-bob` returns Forbidden.
- Cluster-scoped `get namespaces` returns Forbidden.
- `auth can-i list secrets -n media` returns `no`.

Hand the user a kubeconfig or token bound to that ServiceAccount. Never hand out a cluster-scoped credential. Mapping Keycloak groups to these service accounts is open work; see [RBAC design](../research/rbac-design.md).

## Ingress and SSO

A sandbox is public only through Traefik. The pattern uses the existing chain:

1. A Certificate with the `letsencrypt-prod` ClusterIssuer and the tenant hostname.
2. An IngressRoute on the `websecure` entrypoint with two middlewares: `security-headers` (namespace `traefik`) and `sso-dev-chain` (namespace `identity`).
3. The route forwards to the sandbox Service on its app port.

Certificate issuance inside a sandbox namespace needs three things:

- The `allow-acme-http01-solver` CNP (previous section, rule 4).
- `spec.ingressClassName: traefik` on the Certificate's solver template. Without it the solver Ingress gets no Traefik router.
- Enough pod and CPU quota for the solver pod. The solver runs in the tenant namespace and consumes tenant quota (finding F0-d). Prefer DNS-01 or a shared issuing namespace if quota is tight.

Proof on 2026-12-08: `certificate/alice-sbx` is `Ready=True`, Let's Encrypt chain valid to 2027-03-08, and anonymous requests get HTTP 401.

Known gap (finding F4): `sso-dev-chain` admits any authenticated Keycloak user. Tenant A's hostname is reachable by user B today. The per-tenant gate needs one of these designs:

- A per-user Keycloak group plus the role-enforcer header path (`X-BeckCloud-Role-Required`).
- oauth2-proxy `--allowed-usern` per route.

Until one lands, treat sandbox users as mutually trusting.

## Workload rules

- Set `enableServiceLinks: false` on every sandbox pod. Service environment injection crashed Jupyter during the prototype (finding F0-b).
- Do not set `runtimeClassName: gvisor` on any pod (finding F3).
- Reference the tenant ServiceAccount (`user-<name>`) for workloads.
- Declare resource requests and limits on every container.
- Pin workload images to a digest or a version tag. The prototype uses `jupyter/base-notebook:latest`; do not copy that habit.
- Give persistence through one PVC per workload on `local-path`. Keep total claims within `requests.storage`.
- Never mount cluster secrets or other namespaces' data into a sandbox.

## Lifecycle

| Action | Method | Effect |
|---|---|---|
| Create | [sandbox-portal](https://sandbox.tools.becklab.cloud) (self-service) or [onboarding runbook](../runbooks/user-sandbox-onboarding.md) (manual) | New isolated tenant |
| Modify | kubectl against the tenant namespace | Quota or policy change takes effect immediately |
| Reap idle | not implemented | Open decision: delete sandboxes idle for 7 days |
| Destroy | `kubectl delete ns user-<name>` | Data destroyed immediately (Delete reclaim). Also revoke the user token. |

Prototype teardown reverses everything: `kubectl delete ns user-alice user-bob sbx-probe && kubectl delete runtimeclass gvisor`.

## Open work

| Item | Source |
|---|---|
| Fix the gVisor netstack datapath leak before enabling S2 | report F3 |
| Per-tenant ingress authz (group plus role-enforcer, or allowed-usern) | report F4 |
| Idle reaper with a grace period | memo sections R6 and 6 |
| Kubeconfig/token hand-out from the portal (still an admin task) | this doc, RBAC section |
| Ansible role for the runsc node install before adding a second gVisor node | `sandbox/prototype/40-runtimeclass-gvisor.yaml` header |
| Decide internet egress: full HTTP(S) or package-mirror allow list | memo section 6 |

## Verification

Run these checks after any pattern change. The prototype report carries the full outputs.

1. Quota: apply one pod beyond `pods` or `limits.cpu`; the API server must refuse with `exceeded quota: sandbox-quota`.
2. Network: from a sandbox pod, the Kubernetes API ClusterIP (10.43.0.1:443), `172.16.0.20:6443`, and a neighbor namespace service must all fail; `https://pypi.org` must return HTTP 200.
3. SSO: an anonymous HTTPS request to the tenant hostname must return 401.
4. RBAC: the tenant service account must be Forbidden against every other namespace and against cluster-scoped lists.
5. Policy validity: `kubectl get cnp -n user-<name>` must show `Valid=True` for both policies.

## Related documents

- [Isolation decision memo](../research/user-sandbox-isolation.md)
- [Prototype report](../research/user-sandbox-prototype-report.md)
- [User sandbox onboarding](../runbooks/user-sandbox-onboarding.md)
- [Networking and ingress](networking-ingress.md)
- [Namespace descriptions](namespace-descriptions.md)
- `sandbox/prototype/README.md` — apply and teardown commands
