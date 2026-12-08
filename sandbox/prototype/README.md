# sandbox/prototype — Tier S1 user-sandbox prototype

Static manifests proving the isolation design from
`docs/research/user-sandbox-isolation.md`; results + caveats in
`docs/research/user-sandbox-prototype-report.md`. The pattern to copy per new
tenant is `docs/reference/user-sandbox-pattern.md`; the create/destroy procedure
is `docs/runbooks/user-sandbox-onboarding.md`.

```
00-users.yaml     namespaces + ResourceQuota + LimitRange + SA/RoleBinding (alice, bob)
10-netpol.yaml    CiliumNetworkPolicy baseline (default-deny; DNS/world-80-443 egress;
                  same-ns + traefik ingress). Read the header comments before editing —
                  `- {}` as a rule is an allow-ALL wildcard.
20-workloads.yaml Jupyter per user + bob's web svc (cross-tenant target) + alice PVC
30-ingress-alice.yaml  cert + IngressRoute behind identity/sso-dev-chain
40-runtimeclass-gvisor.yaml  Tier S2 class — INSTALLED BUT DO NOT SCHEDULE (report F3)
```

Apply: `kubectl apply -f sandbox/prototype/` (deliberately NOT wired into Flux —
catalog/policies are GitOps, per-user instances are API/operator per memo R6).
Tear down: `kubectl delete ns user-alice user-bob && kubectl delete runtimeclass gvisor`.
