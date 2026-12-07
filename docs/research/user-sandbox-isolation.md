# BeckCloud User Sandbox: Isolation Decision Memo

> Decision memo for "sandbox services for specific users." Defines what a sandbox is on BeckCloud, evaluates five isolation options against the live K3s + OpenNebula stack, and picks the approach for the prototype (workboard cards `bb90da93` → `45d84e24` → `aba310a5`).
>
> Status: **decision made** — tiered hybrid (per-user namespaces + quotas as the baseline, gVisor RuntimeClass for execute-anything workloads, OpenNebula VMs reserved as an opt-in heavyweight tier). Firecracker and bubblewrap rejected as platform choices.
>
> Date: 2026-12-07

## 1. Verified Environment Facts (2026-12-07)

Everything below was observed live, not remembered.

| Fact | Value | How verified |
| --- | --- | --- |
| Control plane | K3s `v1.32.0+k3s1`, containerd `1.7.23-k3s2` | `kubectl version`, `kubectl get nodes -o wide` |
| Nodes | `ip-172-16-0-20` control-plane (8 vCPU, 15 GB) · `ip-192-168-100-11` worker (28 vCPU, 157 GB, TITAN RTX) | `kubectl get nodes -o wide` |
| OS / kernel | Ubuntu 24.04.4, `6.8.0-149-generic` both nodes | `kubectl get nodes` + `uname -r` over ssh |
| Nested KVM | `/dev/kvm` present on **both** nodes, `vmx` flags 16× (.20) / 56× (.21) | `ls -l /dev/kvm; egrep -c 'vmx\|svm' /proc/cpuinfo` over ssh |
| CNI / policy engine | Cilium + cilium-envoy DS (2/2) + cilium-operator | `kubectl get ds -n kube-system \| grep cilium` |
| RuntimeClasses in use | `crun`, `nvidia`, `nvidia-experimental`, `spin`/`wasmtime`/`wasmer`/`wasmedge`/`lunatic`/`slight`/`wws` | `kubectl get runtimeclass` |
| StorageClass | `local-path` (default), provisioner `rancher.io/local-path`, reclaim `Delete`, `WaitForFirstConsumer` | `kubectl get sc` |
| NetworkPolicy usage | Sparse: 2 in `flux-system` (egress), 2 in `3dprinting` (db/redis allow-lists). No default-deny anywhere | `kubectl get networkpolicy -A` |
| Namespaces | Shared-tenant style: `micro`, `webapps`, `identity`, `gaming`, `media`, `security`, `traefik`, `opennebula` (empty), no per-user namespaces yet | `kubectl get ns` |
| Auth chain | LLDAP → Keycloak → oauth2-proxy → Traefik forwardAuth → role-enforcer; ~35 services covered | `docs/research/rbac-design.md` |
| GitOps | Flux (helm-controller + kustomize-controller healthy); `flux/` = manifests only, source in `apps-source/` | `docs/FILING-SYSTEM.md`, pod checks |
| Adjacent infra | Velero installed (`velero` ns), CrowdSec at edge, Strata inference runs as host systemd on the worker (not a pod) | cluster + `docs/research/strata-inference-hardening.md` |

Two facts drive the whole decision:

1. **Nested KVM works on both K3s nodes.** The becklab OpenNebula host exposes KVM to the node VMs, so hypervisor-class options (Kata, Firecracker) are *feasible*, not automatically excluded.
2. **RuntimeClass plumbing is already proven** (crun, nvidia, a whole wasm family). Adding a handler is a known operation on this cluster, not a moonshot.

## 2. What "Sandbox" Means Here (Requirements)

Threat model first, because it decides everything: sandbox users are **invited humans** (family, friends) onboarded through Keycloak/user-invite, not anonymous strangers. But "their own Jupyter" means **arbitrary code execution** inside the sandbox. So the bar is: survive a curious or sloppy user and ordinary container CVEs cheaply; raise the cost of a deliberate kernel-targeted attack well above the value of what's next door (other users' data, cluster services). Full hard multi-tenant paranoia is not the target.

Requirements the chosen design must meet:

- **R1 Identity/tenancy.** One user = one sandbox boundary, mapped to Keycloak groups, consistent with the existing RBAC design.
- **R2 Workload class.** Catalog instances (Jupyter, sandboxed shell, throwaway test stacks) that can run arbitrary user code.
- **R3 Resource caps.** Hard CPU, memory, pod-count, and storage caps per user so no one can starve cluster services or the RAM headroom Strata needs on the worker. Sane prototype default: 2 CPU / 4 GiB memory / 5 pods / 10 Gi storage per user.
- **R4 Network.** Default-deny. Allow: same-sandbox east-west, cluster DNS, outbound HTTP/HTTPS to the internet (pip/npm/apt). Deny: every cluster-internal range (`172.16.0.0/12`, `192.168.100.0/24`), kube API (6443), kubelets, NodePorts, other namespaces. Inbound only through Traefik + the SSO chain (per-user hostname like `<user>.becklab.cloud`, or a path under an SSO middleware).
- **R5 Persistence.** One PVC per user (plus workspace volume), quota-enforced. Deleting the sandbox wipes it (`local-path` uses `Delete` reclaim); anything worth keeping is the user's job to export, or opt-in Velero later.
- **R6 Lifecycle.** Self-service create/start/stop/destroy without a git PR per instance (GitOps owns the catalog and policies; per-user instances come from an API/operator). Idle reaper for forgotten sandboxes.
- **R7 No blast radius.** A sandbox at full quota must not degrade `media`, `webapps`, monitoring, or Strata.
- **R8 Secrecy.** No cross-user visibility (no `list` outside own namespace), no secrets in sandbox env beyond the user's own.

## 3. Options Evaluated

| Option | Isolation | K3s integration | Self-service fit | Ops overhead | Verdict |
| --- | --- | --- | --- | --- | --- |
| A. Per-user namespace + ResourceQuota + LimitRange + Cilium NetworkPolicy + RBAC | Medium (shared kernel; a runc/containerd escape is a node escape) | Native, zero new components | Excellent: namespaces + quotas are just API objects | Low: all YAML/policy | **Adopt as baseline** |
| B. gVisor (`runsc`) RuntimeClass on K3s | High for exec workloads (Sentry intercepts syscalls; kernel attack surface ~gone) | Good: RuntimeClass already proven here; needs `runsc` on nodes + containerd `config.toml.tmpl` (k3s documented override) | Good: per-pod `runtimeClassName` | Medium: node-level install via Ansible; k3s agent restart; known syscall gaps (no GPU, some io features) | **Adopt for R2 workloads** |
| B'. Kata (`kata-qemu`) — checked while evaluating B | Very high (per-pod VM) | Feasible: nested KVM verified | Same as B | Higher: nested-virt perf tax, more moving parts than runsc | Fallback if runsc compat bites |
| C. Firecracker microVMs | Very high | Poor: no CRI support in stock containerd; needs firecracker-containerd/Kata-FC sidecars bolted onto k3s's pinned containerd (`1.7.23-k3s2`) | OK once built | High: custom integration to maintain forever, for ≤ 10 users | **Reject (revisit on trigger, §6)** |
| D. OpenNebula VMs per user | Highest (real VM, own kernel) | None: outside K8s entirely — no quota/RBAC/NetworkPolicy reuse, no Traefik SSO auto-wiring (`opennebula` ns is still empty) | Needs a whole provisioning portal | High: separate lifecycle, images, backups | **Reserve as opt-in tier** for "give me a whole box" requests |
| E. bubblewrap / user namespaces | Low-medium, host-level only | None: not schedulable, no quota/ingress integration | Poor for services | Low per box | **Reject as platform**; fine as a hardening layer inside a sandbox image |

Notes on the scoring:

- Option A alone fails R2's threat model: Jupyter = arbitrary code on `runc`, sharing the node kernel with every other tenant and (via host systemd, not a pod) Strata. Good baseline, not sufficient for exec workloads.
- Option B buys most of the VM-class protection against syscall attacks for arbitrary code at container convenience. The k3s side is a documented pattern: drop the `runsc` binary on nodes, add a runtime handler to the containerd `config.toml.tmpl` override, declare a `RuntimeClass`. The cluster already runs ten RuntimeClasses, so the plumbing risk is low.
- C only wins over B when untrusted strangers arrive *and* density matters. At BeckCloud scale it is a maintenance liability.
- D is the answer to a different question ("I want my own server"); keeping it as a documented tier stops that request from polluting the k8s design.
- gVisor caveat: no NVIDIA support inside `runsc` pods. Consistent with "no GPU in user sandboxes"; the TITAN stays Strata's.

## 4. Decision: Tiers

```
Tier S1  Catalog sandbox      per-user namespace + ResourceQuota + LimitRange
(default)                     + Cilium default-deny + RBAC + SSO ingress
                              → game servers, test stacks, anything that isn't arbitrary code

Tier S2  Code-exec sandbox    S1 + runtimeClassName: gvisor, scheduled on the worker
(Jupyter, shell, "try stuff")  (157 GB node; .20 stays free of sandbox churn)

Tier S3  VM tenant (opt-in)   OpenNebula VM, separate automation project,
                              only when someone actually asks for a full box
```

Rejected: Firecracker as a platform (C), bubblewrap as a platform (E). Watch item: Kata (B') as the drop-in fallback if a required package breaks under gVisor.

Why hybrid instead of "gVisor for everything": most catalog services do not need the syscall layer, and every pod under `runsc` pays a compatibility and syscall-proxy tax. Making exec workloads carry it (and only them) keeps breakage contained and keeps the baseline pure GitOps YAML.

## 5. Implementation Sketch (hand-off to prototype card `aba310a5`)

1. **Namespace template.** `user-<name>` with ResourceQuota (R3 numbers), LimitRange defaults, `RoleBinding` to a Keycloak-mapped user/group subject. Prototype: static YAML for one test user; productize as a small controller or admin-panel action later (pattern doc card).
2. **Network policy.** Write CiliumNetworkPolicy (or verify which enforcement path owns standard `NetworkPolicy` objects on this cluster before writing; Cilium is deployed and kube-router's netpol controller may also be active in k3s). Rules per R4: allow DNS + internet HTTP/HTTPS, deny `172.16.0.0/12`, `192.168.100.0/24`, 6443, kubelet ports, other namespaces.
3. **gVisor on the worker.** Ansible: install `runsc` (matching release pinned), register handler in k3s `config.toml.tmpl`, restart k3s agent on the worker. Cordon/drain first; Strata is host systemd and survives, but coordinate anyway (node runs most stateful pods). Add `runtimeclass/gvisor.yaml` to `flux/infrastructure/`.
4. **Ingress.** `<user>.becklab.cloud` → sandbox svc through the existing sso chain middleware; verify anonymous requests get 401.
5. **Reaper.** Prototype = CronJob deleting sandboxes idle > N days (flag day for a comment); productize later.

**Prototype pass/fail checklist** (all seven must pass to call it "isolation holds"):

- [ ] Jupyter pod reports the gVisor kernel (`uname -a` inside the pod prints the runsc signature) — proves the handler is actually applied.
- [ ] Quota: 6th pod refused; memory hog OOM-killed at limit, neighbor pod unaffected.
- [ ] Netpol: `curl` to Keycloak svc, to `172.16.0.20:6443`, and to the other user's namespace all fail; `pypi.org:443` works.
- [ ] SSO ingress: anonymous → 401; SSO'd user → Jupyter; user B cannot reach user A's host.
- [ ] CPU stress at quota for 10 min while monitoring a `media` svc and control plane: no degradation.
- [ ] `kubectl delete ns user-test` → PVC data gone (local-path Delete reclaim), no orphaned ingress/middleware.
- [ ] RBAC: user A's kubeconfig/context cannot `get pods -n user-b`.

## 6. Open Decisions (for Stephen)

1. **Internet egress**: full HTTP(S) out (friendliest, exfil-friendly but only their own data is in there), or FQDN allow-list to package mirrors? Recommendation: full egress, they're invited guests.
2. **Idle TTL**: 7 days feels right for a homelab; reaper deletes PVCs.
3. **GPU policy**: none for sandboxes (recommended; Strata owns the TITAN).
4. **Storage defaults**: 10 Gi quota per user on `local-path`; revisit if the catalog grows past ~5 users.

## 7. Re-evaluation Triggers

Revisit this memo if any of these become true:

- Sandboxes host **untrusted** users (strangers, public signup) → move Tier S2 to Kata and re-open Firecracker (nested KVM already verified on both nodes, so the door is open).
- More than ~20 concurrent sandboxes or GPU-in-sandbox demand → capacity + scheduling design needed, worker split likely.
- A required workload breaks under gVisor and Kata's nested-virt tax is unacceptable → look at `crun`/userns-based kubelet rootless options.
- k3s tracks a containerd major with new sandbox APIs (P2P sandbox landscape has been moving) → re-check firecracker-containerd maintenance status.

## 8. Risks and Caveats

- **`local-path` + `Delete` reclaim** means namespace deletion is data destruction. The reaper and any self-service "destroy" button need a confirmation step or grace period.
- **Policy engine ambiguity**: Cilium is deployed, but k3s also bundles a netpol controller unless disabled at install. The prototype must verify which one enforces stock `NetworkPolicy` objects before trusting any test result.
- **gVisor compatibility**: syscalls Jupyter/Python don't need are still real for *some* packages (io_uring, fuse). Fallback is Kata, not debugging gVisor.
- **Node restarts during rollout**: adding the runtime handler restarts the k3s agent. Strata survives (host service) but the drain window must be scheduled.
- **Nested KVM dependency**: options B'/C silently depend on becklab exposing KVM to node VMs. That is currently undocumented infrastructure luck; whatever tier uses it should get an Ansible assertion so a host config change doesn't break it invisibly.

---

*Sources: live `kubectl`/ssh inspection on 2026-12-07; `docs/research/rbac-design.md`; `docs/research/strata-inference-hardening.md`; `docs/FILING-SYSTEM.md`. Parent cards: workboard `bb90da93` (raw todo), `45d84e24` (this memo), next up `aba310a5` (prototype).*
