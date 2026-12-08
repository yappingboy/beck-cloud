# sandbox-portal

**Purpose:** Self-service UI + API for per-user sandbox instances (Tier S1). Lets every SSO user create, start/stop and destroy their own `user-<name>` sandbox namespace — the "productize tenant creation" item of the [per-user sandbox pattern](../reference/user-sandbox-pattern.md) (card `0f305290`).

**URL:** `https://sandbox.tools.becklab.cloud` — the only `*.tools` host behind SSO on purpose (`identity/sso-dev-chain`); the API scopes everything to the caller from `X-Auth-Request-User`.

**What it does:** Renders the pattern verbatim via the Kubernetes API: namespace + `sandbox-quota` + `sandbox-limits` + ServiceAccount + `admin` RoleBinding + `sandbox-baseline` CNP + `allow-acme-http01-solver` CNP, plus (for the Jupyter catalog item) digest-pinned Jupyter, Service, PVC, Let's Encrypt Certificate and IngressRoute at `<user>-sbx.becklab.cloud`. Presets are the pattern's full/light quotas. Start/stop scale Jupyter 0↔1; destroy deletes the namespace (data dies immediately — `local-path` Delete reclaim).

**Resources:**
| Type | Details |
|------|---------|
| CPU | 25m request / 500m limit |
| RAM | 64Mi request / 256Mi limit |
| PVCs | None (stateless; tenants live cluster-side) |

**RBAC model:** SA `micro/sandbox-portal` + `sandbox-portal-provisioner` ClusterRole (exact resource types only) fenced by two ValidatingAdmissionPolicies (`sandbox-portal-*-fence`): namespaces only `user-<name>` create/delete, managed writes only into `user-*` namespaces, RoleBindings only `ClusterRole/admin`. Fence proofs + re-test commands: `apps-source/tools/sandbox-portal/README.md`.

**Middleware / Ingress:**
- `micro/sandbox-portal` IngressRoute, middlewares: `security-headers` (traefik), `rate-limit-sandbox-portal`, `micro-maxbody-default`, `sso-dev-chain` (identity). TLS via shared `tools-tls` (SAN `sandbox.tools.becklab.cloud`).

**Notes:**
- Deliberately no admin/list-all mode; F4 (per-tenant ingress authz) and the idle reaper remain open in the pattern doc.
- Kubeconfig/token hand-out for the tenant SA is still an admin task (runbook).
