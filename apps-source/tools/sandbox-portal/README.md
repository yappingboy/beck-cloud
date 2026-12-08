# sandbox-portal

Self-service UI + API for per-user sandbox instances (Tier S1). Card
`0f305290` in the user-sandbox workstream; the design record is
`docs/reference/user-sandbox-pattern.md` and this service is that pattern
"productized" (pattern doc, "Open work": tenant creation without hand-applied
YAML).

Live: **https://sandbox.tools.becklab.cloud** (SSO — `identity/sso-dev-chain`;
any authenticated Keycloak user).

## What it does

Each signed-in user sees their own sandbox and can:

| Action | Effect |
|---|---|
| Create | Renders the pattern: namespace `user-<name>` + `sandbox-quota` + `sandbox-limits` + ServiceAccount + `admin` RoleBinding + `sandbox-baseline` CNP + `allow-acme-http01-solver` CNP, and for the Jupyter catalog item: pinned Jupyter deployment + Service + PVC + Let's Encrypt `Certificate` + `IngressRoute` at `<name>-sbx.becklab.cloud` behind SSO |
| Start / Stop | Scales the Jupyter deployment between 1 and 0 replicas (keeps data + quota) |
| Destroy | `DELETE namespaces/user-<name>` — **cascades, local-path Delete reclaim destroys data immediately** |

Presets `full` / `light` are the quota presets from the pattern doc verbatim.
The Jupyter image is digest-pinned (pattern rule: never copy `:latest` into a
new tenant). To bump it: pull the new digest, create a throwaway sandbox from
the portal with it, run the pattern doc "Verification" checks, then update
`jupyterImage` in `main.go`.

## Identity & safety model

- Caller identity comes from the SSO edge header `X-Auth-Request-User`,
  which Traefik's forwardAuth overwrites on every authenticated request
  (same trust model as admin-panel; anonymous requests never reach handlers).
- A user name is normalized to `[a-z0-9-]{2,22}` (dots/underscores → dashes)
  and users may only ever touch `user-<their-name>`. There is no list-all or
  admin mode — deliberately.
- The portal's ServiceAccount (`micro/sandbox-portal`) has a minimal
  ClusterRole (`sandbox-portal-provisioner`) **and** two
  ValidatingAdmissionPolicies (`sandbox-portal-*-fence`,
  `flux/infrastructure/micro/micro-app/rbac-sandbox-portal.yaml`) that deny
  the SA from creating/deleting namespaces outside the `user-*` shape,
  writing the managed resource types into non-`user-*` namespaces, or binding
  any RoleRef other than the `admin` ClusterRole. If a fence is edited,
  re-run the fence tests below.
- Not implemented here (open in the pattern doc): F4 per-tenant ingress
  authz, idle reaper, Tier S2/gVisor.

## API

All `/api/*` are JSON. `/api/health` needs no auth (probes); the rest read
`X-Auth-Request-User` (`/api/meta` too for the login screen).

```
GET  /api/health            liveness (also /api/meta for catalog + presets)
GET  /api/me                identity → namespace/hostname/exists
GET  /api/instance          status: phase, quota used/hard, workloads, certReady
POST /api/instance          {"preset":"full|light","service":"jupyter|bare"}
                            409 if namespace exists; partial failures are
                            resumable — re-POST skips already-created steps
POST /api/instance/start    jupyter → 1 replica
POST /api/instance/stop     jupyter → 0 replicas
DELETE /api/instance        delete namespace (destroy; immediate data loss)
```

## Development

Go 1.25, stdlib only; the UI is the embedded `static/index.html`. Build with
the repo CI (matrix entry `sandbox-portal`); locally:

```bash
go vet ./... && go build .
```

## Fence tests (run after touching RBAC/VAP or a k8s upgrade)

From inside the portal pod (or any pod bound to the SA):

```bash
SA=system:serviceaccount:micro:sandbox-portal
T=$(cat /var/run/secrets/kubernetes.io/serviceaccount/token)
CA=/var/run/secrets/kubernetes.io/serviceaccount/ca.crt
API=https://kubernetes.default.svc

# must FAIL (VAP namespace fence):
curl -s --cacert $CA -H "Authorization: Bearer $T" -X POST $API/api/v1/namespaces \
  -H 'Content-Type: application/json' -d '{"metadata":{"name":"hack-me","labels":{"x":"y"}}}'
# must FAIL (VAP namespaced fence):
curl -s --cacert $CA -H "Authorization: Bearer $T" -X POST $API/api/v1/namespaces/media/resourcequotas \
  -H 'Content-Type: application/json' -d '{"metadata":{"name":"evil"},"spec":{"hard":{}}}'
```
