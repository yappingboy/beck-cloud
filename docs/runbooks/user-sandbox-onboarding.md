# User sandbox onboarding

**Last updated:** 2026-12-08

Create or destroy one per-user sandbox namespace (Tier S1). The design and the rules behind each step are in [Per-user sandbox pattern](../reference/user-sandbox-pattern.md).

NOTE: Since 2026-12-08 the everyday path is self-service: [sandbox-portal](https://sandbox.tools.becklab.cloud) renders all of this for the signed-in user (create / start / stop / destroy). Keep using this runbook when the portal is down, when repairing a half-created tenant, or when a tenant needs something the portal does not model yet (custom catalog service, non-`<user>` naming).

## Prerequisites

- `kubectl` cluster-admin access to the BeckCloud cluster.
- The user exists in Keycloak. See [Keycloak and LLDAP setup](../keycloak-setup.md).
- A chosen quota preset: full (5 pods, 2 CPU, 4Gi) or light (3 pods, 1 CPU, 1Gi). See the quota table in the pattern doc.
- A hostname `<user>-sbx.becklab.cloud` that resolves to the Traefik edge address.
- The reference manifests in `sandbox/prototype/`.

## Create the tenant namespace

1. Copy `sandbox/prototype/00-users.yaml` to a working file, for example `00-<name>.yaml`.
2. Keep one block of each kind: Namespace, ResourceQuota, LimitRange, ServiceAccount, RoleBinding.
3. Replace every `user-alice` string with `user-<name>`.
4. Replace the label value `alice` with `<name>`.
5. Set the ResourceQuota `hard` values to the chosen preset.
6. Apply the file.

   ```bash
   kubectl apply -f 00-<name>.yaml
   ```

7. Verify the quota object exists.

   ```bash
   kubectl describe resourcequota sandbox-quota -n user-<name>
   ```

## Apply the network policies

1. Copy `sandbox/prototype/10-netpol.yaml`. Replace `namespace:` with `user-<name>`.
2. List every sandbox service port in the Traefik ingress block (`toPorts` under the `fromEndpoints` Traefik rule).
3. Copy `sandbox/prototype/11-acme-solver-netpol.yaml`. Replace `namespace:` with `user-<name>`.
4. Apply both files.

   ```bash
   kubectl apply -f 10-netpol-<name>.yaml 11-acme-netpol-<name>.yaml
   ```

5. Verify both policies report `Valid=True`.

   ```bash
   kubectl get cnp -n user-<name>
   ```

NOTE: A bare `- {}` rule in an ingress or egress list allows all traffic. Never edit the policies into that shape.

## Deploy the workloads

1. Copy the tenant block from `sandbox/prototype/20-workloads.yaml`.
2. Change the namespace on every resource.
3. Check each pod spec before you apply it:
   A. `enableServiceLinks: false` is set.
   B. `serviceAccountName: user-<name>` is set.
   C. Every container declares requests and limits within the preset.
   D. No `runtimeClassName` is set.
4. Apply the workloads and wait for the rollout.

   ```bash
   kubectl apply -f 20-workloads-<name>.yaml
   kubectl rollout status deployment/jupyter -n user-<name>
   ```

## Expose the sandbox through SSO

1. Copy `sandbox/prototype/30-ingress-alice.yaml`.
2. Replace `alice-sbx` with `<user>-sbx` in the Certificate, dnsNames, IngressRoute, and route match.
3. Replace the TLS secret name and the backend Service name and port.
4. Apply the file.

   ```bash
   kubectl apply -f 30-ingress-<name>.yaml
   ```

5. Watch the Certificate until it reports `Ready=True`. Issuance takes a few minutes.

   ```bash
   kubectl get certificate -n user-<name> -w
   ```

6. If the Certificate stays pending, check these two causes in order:
   A. The `allow-acme-http01-solver` policy is applied in this namespace.
   B. The solver Ingress has `ingressClassName: traefik` (set on the ClusterIssuer solver template).

## Verify isolation

Run all four checks. The expected results are the pattern itself; see [Verification](../reference/user-sandbox-pattern.md#verification).

1. Probe from inside the tenant. From a tenant pod, the Kubernetes API address and a neighbor namespace service must fail. The internet must work.

   ```bash
   kubectl exec deploy/jupyter -n user-<name> -- sh -c \
     'timeout 5 curl -sso /dev/null -m 4 https://pypi.org/ && echo WORLD_OK; \
      timeout 5 curl -sk -m 4 https://10.43.0.1:443 >/dev/null 2>&1 || echo API_BLOCKED'
   ```

2. Verify RBAC scope with impersonation.

   ```bash
   kubectl auth can-i get pods -n user-<name> \
     --as system:serviceaccount:user-<name>:user-<name>
   kubectl auth can-i get pods -n media \
     --as system:serviceaccount:user-<name>:user-<name>
   ```

   Expected: `yes`, then `no`.

3. Verify SSO. An anonymous request must return 401.

   ```bash
   curl -sk -o /dev/null -w '%{http_code}\n' \
     https://<user>-sbx.becklab.cloud/lab
   ```

4. Verify the quota cap. Apply one more pod than the `pods` value allows. The request must be refused with `exceeded quota: sandbox-quota`.

## Hand over credentials

1. Create a token for the tenant ServiceAccount.

   ```bash
   kubectl create token user-<name> -n user-<name>
   ```

2. Build a kubeconfig for the cluster with that token and the tenant namespace as default.
3. Send the kubeconfig and the hostname to the user through a private channel.
4. Tell the user that deletion destroys data and that exports are their responsibility.

## Destroy a sandbox

CAUTION: Namespace deletion destroys all tenant data immediately. The `local-path` volumes use the Delete reclaim policy. Confirm with the user first.

1. Delete the namespace.

   ```bash
   kubectl delete ns user-<name>
   ```

2. Verify the namespace and its data are gone.

   ```bash
   kubectl get ns user-<name>        # expected: NotFound
   ```

3. Revoke any issued token or kubeconfig.
4. Remove the DNS record for `<user>-sbx.becklab.cloud`.

## Related documents

- [Per-user sandbox pattern](../reference/user-sandbox-pattern.md)
- [Prototype report](../research/user-sandbox-prototype-report.md)
- [New service runbook](new-service-runbook.md)
