# User Sandbox Prototype Report (card `aba310a5`)

> Live prototype of the tiered hybrid from `user-sandbox-isolation.md`, run 2026-12-07
> against `user-alice` (test user, Jupyter + PVC + SSO ingress) and `user-bob`
> (neighbor tenant). Manifests: `sandbox/prototype/` (applied with kubectl, **not** Flux —
> per-user instances stay out of GitOps per R6).
>
> Verdict: **Tier S1 (namespaces + quota + CNP + RBAC + SSO edge) works and isolation
> holds — all proofs below.** Tier S2 (gVisor) runs workloads but its network datapath
> leaks under our Cilium stack → do not enable `runtimeClassName: gvisor` yet (§F3).
> Two unrelated cluster bugs surfaced along the way (§F1, §F2).

## 1. Pass/fail checklist (memo §5)

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Pod reports gVisor kernel | PASS* | `uname -a` inside runsc pod: `Linux … 4.4.0 #1 SMP Sun Jan 10 15:06:54 PST 2016` (Sentry signature; host is `6.8.0-149`). Jupyter itself started under runsc and passed its `/lab` readiness probe. *But see F3 — network policy leaks under runsc. |
| 2 | Quota refuses 6th pod; hog OOMs at limit; neighbor unaffected | PASS | 5th pod admitted, 6th: `Error from server (Forbidden): … exceeded quota: sandbox-quota, requested: limits.cpu=1,pods=1, used: limits.cpu=1700m,pods=5, limited: limits.cpu=2`. Memory overcommit also refused (`limits.memory=1536Mi … limited: 4Gi`). python bomb pod at 768Mi limit → `OOMKilled`, exitCode 137; neighboring jupyter pod `restarts=0 ready=true` throughout. |
| 3 | Netpol: keycloak svc / node:6443 / other-ns BLOCKED, pypi 443 OPEN | PASS (runc) | From alice's Jupyter pod: k8s `10.43.0.1:443`, `172.16.0.2x:6443`, kubelet `:10250`, `keycloak.identity.svc:8080`, `traefik.svc:80`, `web.user-bob.svc:80`, `jupyter.user-bob.svc:8888` all BLOCKED; own-ns svc OPEN; `deb.debian.org:80`, `pypi.org:443` OPEN (HTTPS GET 200). Bob→alice cross-tenant also BLOCKED both ways. **Under runsc the same probes leak: `10.43.0.1:443` OPEN, UDP DNS broken → F3.** |
| 4 | SSO: anon 401; SSO'd user reaches Jupyter; B cannot reach A | PARTIAL | Anonymous `GET https://alice-sbx.becklab.cloud/lab` → **401** with oauth2 sign-in redirect (verified from LAN + from bob's pod). Logged-in browser flow untested unattended; per-user authz is a real gap: `sso-dev-chain` admits ANY authenticated Keycloak user (F4). Let's Encrypt cert blocked by F1 hairpin bug. |
| 5 | 10-min quota-bounded CPU stress, no neighbor impact | PASS | 4× busy loops capped at `cpu.max = 60000/100000` (600m, read from cgroup v2 in-pod) for ~9 min on the worker: media ns stayed fully Running/Completed, `/readyz` ok, both nodes Ready, load avg normal (4.25 after), jupyter restarts=0. |
| 6 | `delete ns` ⇒ PVC data gone, no orphans | PASS | Throwaway `user-carol` (PVC + marker): after `kubectl delete ns`, PV object `NotFound` and host dir under `/opt/local-path-provisioner/` reported `host-dir-cleaned` on the worker. (Alice/bob left running for inspection.) |
| 7 | RBAC: A's context cannot see B | PASS | `user-alice` SA token kubeconfig: `get pods -n user-alice` OK; `-n user-bob` → `Forbidden … in the namespace "user-bob"`; `get namespaces` → Forbidden cluster-scope; `auth can-i list secrets -n media` → `no`. |

## 2. Gotchas worth the pattern doc (next card `5dae6b02`)

- **F0-a CNP wildcard footgun.** A bare `- {}` as an ingress/egress *rule* is allow-ALL, not
  "same namespace". Same-namespace is an empty selector *inside* `fromEndpoints`/`toEndpoints`
  (`fromEndpoints: [{}]`). First draft silently allowed all ingress.
- **F0-b `enableServiceLinks: false` is mandatory.** A Service named `jupyter` injected
  `JUPYTER_PORT=tcp://10.43.x:8888` → jupyter crashed on startup (`ValueError: invalid
  literal for int()`). Every sandbox pod sets `enableServiceLinks: false`.
- **F0-c FQDN/DNS-visibility rules need LRU.** `toPorts.rules.dns` matchPatterns keep the CNP
  `Valid=False` ("FQDN regex compilation LRU not yet initialized") on this Cilium install —
  plain `port 53 → kube-dns` allow works; skip dns rules until FQDN policy is configured.
- **F0-d ACME solver pods land inside the user namespace** → they need `traefik → :8080`
  ingress (solver listens on 8080, not 80!) and they **consume the user's pod/cpu quota**,
  blocking unrelated workload admissions. Product flow should issue certs in a shared ns or
  use DNS-01.
- **F0-e No tmpl, no mystery handlers.** Worker had no `config.toml.tmpl`; the nvidia runtime
  comes from `/etc/rancher/k3s/config.yaml: default-runtime: nvidia`. Adding a runtime =
  copy generated `config.toml` → `.tmpl`, append handler, restart agent. k3s-agent restart
  (no drain) proved non-disruptive: zero pod restarts, nodes Ready in <30 s, Strata untouched.
- **F0-f kubectl exec heredoc needs `-i`.** Without it stdin is dropped and inline probe
  scripts "pass" vacuously. Re-verify any empty-looking exec output.

## 3. Cluster findings (not sandbox-specific)

- **F1 · pod→own-VIP hairpin broken; breaks HTTP-01 issuance cluster-wide.** Pods cannot
  reach `162.231.160.227` (LAN hosts can, fast). cert-manager self-check (`GET
  http://<host>/.well-known/acme-challenge/…`) times out → new Certificates stay
  `pending` forever. Prime suspect: today's Traefik `externalTrafficPolicy: Local` flip
  (card phase-5-client-ip). Fix or document before renewals start failing; this directly
  gates launch-checklist TLS items.
  **Resolved 2026-12-08 (card d505bdfc) — diagnosis above was wrong in both of its
  assumptions.** The VIP hairpin is *not* broken: pods in every namespace probed
  (default ns, pinned to each node, TCP and HTTP) reach `162.231.160.227:80/443` fine,
  and `externalTrafficPolicy: Local` with 2 Traefik pods (one per node) is not involved.
  The HTTP-01 stall had two sandbox-local causes: (1) `sandbox-baseline` CNP only allows
  Traefik → sandbox pods on the app ports, so the ephemeral cert-manager solver pod
  (`:8089`) was silently dropped on both the LE validator fetch and the self-check —
  this is why *only sandbox-namespace* Certificates stalled; (2) the solver Ingress in
  `user-alice` got no Traefik web-entryPoint router until `spec.ingressClassName:
  traefik` was set on it. Fixes: `sandbox/prototype/11-acme-solver-netpol.yaml`
  (applied to user-alice/user-bob/sbx-probe) + `ingressClassName: traefik` in the
  `letsencrypt-prod` solver template (ClusterIssuer). Proof: `certificate/alice-sbx`
  `Ready=True`, Let's Encrypt cert `notAfter=2027-03-08`, live TLS verified from LAN.
- **F2 · `gvisor/releases/latest` GCS paths are 404**; binaries now ship as GitHub release
  tarballs (`gvisor-x86_64.tar.bz2`), repo renamed `gvisor/gvisor`. Latest shim (2026-11-30)
  speaks containerd **2.x** shim protocol only → `unsupported shim version (3)` on k3s's
  pinned containerd 1.7.23. Working combo on k3s 1.32: nightly `2025-07-15`
  (`runsc release-20250707.0`) from GCS nightly path. Node paths: `/usr/local/bin/{runsc,containerd-shim-runsc-v1}`,
  handler `runsc` in `config.toml.tmpl` (backup `/root/containerd-config.toml.orig-*`),
  RuntimeClass `gvisor` (worker-only scheduling) — all currently INERT (no pod uses it).
- **F3 · gVisor network datapath leaks Cilium policy on this stack.** runsc pod (netstack):
  `10.43.0.1:443` (k8s API svc) OPEN, internet TCP fine, but UDP to kube-dns times out —
  identical pod under runc: API BLOCKED, DNS fine. R4 not enforceable for runsc pods until
  fixed (candidates: runsc netstack vs Cilium endpoint identity on pre-DNAT ClusterIP, UDP
  checksum/offload, or a runsc `--network` mode like `socket`). Track: follow-up card
  "Sandbox: fix gVisor netstack datapath leak before enabling S2". Interim: everything is S1.
- **F4 · sandbox ingress authz is tenant-agnostic today.** `identity/sso-dev-chain` =
  "any authenticated user". Per-tenant gate needs per-user Keycloak group + role-enforcer
  (`X-BeckCloud-Role-Required` header path) or oauth2-proxy `--allowed-usern`. Design input
  for pattern doc.

## 4. State left behind (deliberate, teardown one command)

Running on cluster: ns `user-alice` (jupyter runc + PVC + IngressRoute + pending Cert, RBAC
SA `user-alice`; pods: jupyter, OOMKilled `hog` evidence, recurring acme solver), ns
`user-bob` (jupyter + web). RuntimeClass `gvisor` + node binaries installed but unused.
`kubectl delete ns user-alice user-bob && kubectl delete runtimeclass gvisor` reverses all
of it (data deletion is immediate — local-path Delete reclaim).

Sources: live tests 2026-12-07 22:5x–00:0x UTC; card `aba310a5` comments carry raw probe
outputs. Related: `user-sandbox-isolation.md` (decision memo), cards `bb90da93`,
`45d84e24`, `5dae6b02`.
