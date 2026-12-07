# New Service Runbook — Add a Micro-Namespace Service

**Last updated:** 2026-12-07 (workboard card a9e8d1c2)
**Scope:** full procedure to add a self-coded service to the `micro`
namespace: source directory, CI matrix, Flux manifests, ingress, TLS,
optional SSO, deploy, and verification.

The short version lives in
[`apps-source/tools/_template/README.md`](../../apps-source/tools/_template/README.md).
This document is the full procedure with reasons and checks.

Related: [Deploy Preview & Dry-Run](deploy-preview.md),
[Image Digest Bump Pipeline](image-digest-bump.md),
[Deployment Runbook](deployment-runbook.md).

---

## Summary

A standard new service needs seven changes:

1. A source directory at `apps-source/tools/<name>/` (copy `_template`).
2. One line `- name: <name>` in `.github/workflows/build.yml`.
3. A Deployment block in `flux/infrastructure/micro/micro-app/services/deployments.yaml`.
4. A Service block in `flux/infrastructure/micro/micro-app/services/svc-defs.yaml`.
5. A rate-limit Middleware in `flux/infrastructure/micro/micro-app/services/rate-limits.yaml`.
6. An IngressRoute in `flux/infrastructure/micro/micro-app/ingressroutes.yaml`.
7. A SAN entry in `flux/infrastructure/micro/certificate.yaml`.

Push to `main`. GitHub Actions builds the image and pushes it to GHCR
(GitHub Container Registry). The same workflow bumps the digest-pinned image
refs in `flux/`. Flux (the GitOps controller) syncs and starts the workload.

## Prerequisites

- `kubectl` access to the cluster with the `micro` namespace.
- The `kustomize` binary (see [Deploy Preview & Dry-Run](deploy-preview.md) for pinned versions).
- A name for the service. Use lower-case letters and hyphens, for example
  `pdf-tools`. The name selects the route `<name>.tools.becklab.cloud`.
- Resource budget. The namespace `ResourceQuota` (`micro-quota`) allows 16
  CPU and 16 GiB memory for requests, and the same for limits. New services
  must fit inside that budget.

## 1. Create the source directory

1. Copy the template:

   ```bash
   cp -r apps-source/tools/_template apps-source/tools/<name>
   ```

2. Edit `go.mod`: set `module tools/<name>`.
3. Edit `main.go`: set `defaultService = "<name>"`. Alternatively set the
   `SERVICE_NAME` environment variable in the Deployment and keep the file.
4. Replace `README.md` with a description of the service.
5. Keep the two health routes: `GET /healthz` and `GET /api/health`.
   Delete the echo handlers for a real application.
6. Keep `GET /` (service info) or replace it with the real handler.
7. Build the image locally before you push, if Docker is available:

   ```bash
   docker build -t <name>:test apps-source/tools/<name>
   ```

The template listens on port `8080`. Override with `PORT`. The Dockerfile
must stay at the context root (`apps-source/tools/<name>/Dockerfile`).

### Conventions the one-line CI entry depends on

| Item | Convention |
|------|------------|
| Source | `apps-source/tools/<name>/` |
| Image | `ghcr.io/yappingboy/<name>` |
| Dockerfile | `apps-source/tools/<name>/Dockerfile` |

A service that breaks a convention must carry explicit `image:`, `context:`,
or `dockerfile:` keys in the matrix entry. Multi-image repositories
(api + frontend) need one entry per image, each with an explicit `context:`.

## 2. Add the CI matrix entry

1. Open `.github/workflows/build.yml`.
2. Find `jobs.build.strategy.matrix.include`.
3. Add one line to the one-line convention block:

   ```yaml
   - name: <name>
   ```

That is the complete pipeline change. The workflow then:

- Builds on every push to `main` that touches `apps-source/**`.
- Pushes `:latest` and a `sha` tag to GHCR.
- Runs the `update-manifests` job, which rewrites every
  `ghcr.io/yappingboy/<name>@sha256:*` reference in `flux/` to the new
  digest, validates the render, and pushes the bump commit.

Manual exceptions exist for `cadam`, `becklab-gridspace`, and
`role-enforcer`. Read [Image Digest Bump Pipeline](image-digest-bump.md)
before you add or remove an exception.

Do not add `flux/**` to `on.push.paths`. The bump commits touch `flux/`
only, and the current trigger cannot re-fire on them.

## 3. Add the Flux manifests

All five files sit under `flux/infrastructure/micro/`. The kustomization
already aggregates them, so no kustomization edit is needed.

Reference blocks to copy:

- Stateless service: copy the **knitting-slicer** blocks.
- Stateful service: copy the **knit-studio** block and add a volume
  (section 6).

Give every new object the labels `app: <name>` and `service: micro`. Use a
unique `app` value. Several older services share a label value, which makes
their Service selectors ambiguous. New services must not repeat that.

### 3.1 Deployment (`micro-app/services/deployments.yaml`)

Append a `---` separated block:

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: <name>
  namespace: micro
  labels:
    app: <name>
    service: micro
spec:
  replicas: 1
  selector:
    matchLabels:
      app: <name>
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxSurge: 1
      maxUnavailable: 0
  template:
    metadata:
      labels:
        app: <name>
        service: micro
    spec:
      imagePullSecrets:
      - name: ghcr-credentials
      securityContext:
        runAsNonRoot: true
        runAsUser: 1000
        runAsGroup: 1000
        seccompProfile:
          type: RuntimeDefault
      containers:
      - name: <name>
        image: ghcr.io/yappingboy/<name>@sha256:<digest>
        imagePullPolicy: Always
        ports:
        - containerPort: 8080
          name: http
        livenessProbe:
          httpGet:
            path: /healthz
            port: 8080
          initialDelaySeconds: 10
          periodSeconds: 10
        readinessProbe:
          httpGet:
            path: /healthz
            port: 8080
          initialDelaySeconds: 5
          periodSeconds: 5
        resources:
          requests:
            cpu: 50m
            memory: 128Mi
          limits:
            cpu: 500m
            memory: 384Mi
        securityContext:
          capabilities:
            drop:
            - ALL
```

Rules:

- Keep both probes on `/healthz`.
- Keep the pod and container `securityContext` blocks. The namespace
  expects non-root, unprivileged pods with all capabilities dropped.
- The first commit needs an initial image reference. Two patterns are in
  use: a 64-zero digest placeholder (`status-page`, 704d757) or the
  `:latest` tag (`pricing`, a61fc65). The CI bump replaces either with the
  first real digest (section 8).

### 3.2 Service (`micro-app/services/svc-defs.yaml`)

```yaml
apiVersion: v1
kind: Service
metadata:
  name: <name>-service
  namespace: micro
  labels:
    app: <name>
    service: micro
spec:
  selector:
    app: <name>
  ports:
    - port: 8080
      targetPort: 8080
      protocol: TCP
      name: http
```

### 3.3 Rate limit (`micro-app/services/rate-limits.yaml`)

Every public route needs a rate limit. Pick a sustained average and a
burst:

```yaml
apiVersion: traefik.io/v1alpha1
kind: Middleware
metadata:
  name: rate-limit-<name>
  namespace: micro
spec:
  rateLimit:
    average: 100
    burst: 20
    period: 60s
```

### 3.4 IngressRoute (`micro-app/ingressroutes.yaml`)

```yaml
apiVersion: traefik.io/v1alpha1
kind: IngressRoute
metadata:
  name: <name>
  namespace: micro
  labels:
    app: <name>
    service: micro
spec:
  entryPoints:
    - websecure
  routes:
    - match: Host(`tools.becklab.cloud`) && PathPrefix(`/<short>`)
      kind: Rule
      middlewares:
        - name: security-headers
          namespace: traefik
        - name: rate-limit-<name>
          namespace: micro
        - name: micro-maxbody-default
          namespace: micro
      services:
        - name: <name>-service
          port: 8080
  tls:
    secretName: tools-tls
```

Two route shapes are in use:

- Subdomain: `match: Host(\`<name>.tools.becklab.cloud\`)`. Add the host to
  the certificate (section 4).
- Apex path: `Host(\`tools.becklab.cloud\`) && PathPrefix(\`/<short>\`)`.
  Set `priority: 100` on the route, like the status-page route. An explicit
  priority stops the tools-hub host-only route from shadowing it. The path
  arrives unstripped; the app must handle its own prefix.

The three middlewares are mandatory: `security-headers` (the shared
security header set), `rate-limit-<name>` (section 3.3), and
`micro-maxbody-default` (the body-size cap). Use
`micro-maxbody-image` only for upload services.

### 3.5 Do not forget the interactions

A missing rate-limit Middleware stops the IngressRoute from becoming
active; Traefik logs a "middleware not defined" error. A missing certificate
SAN gives TLS errors that no health check explains. DNS itself is wildcard
(`*.tools.becklab.cloud`), so DNS needs no change.

## 4. Update the certificate

1. Open `flux/infrastructure/micro/certificate.yaml`.
2. Add the new host to `spec.dnsNames` of `tools-certificate`.
3. Commit in the same push as the IngressRoute.

`tools-tls` carries an explicit SAN list, not a wildcard. cert-manager
renews the certificate when the `dnsNames` list changes. Only subdomain
routes need an entry; apex-path routes reuse `tools.becklab.cloud`.

## 5. Optional: add SSO

Micro services are public by default. Add Keycloak (the identity provider)
SSO only on purpose.

1. Pick a chain from
   `flux/infrastructure/identity/sso-middlewares/sso-middlewares.yaml`.
   Existing chains include `sso-admin-chain`, `sso-dev-chain`,
   `sso-media-chain`, and `sso-monitor-chain`. Each chain contains a
   forward-auth call to oauth2-proxy and a 401 redirect to the login
   service `sso-redirect`.
2. Add the chain to the route middlewares of the IngressRoute:

   ```yaml
   - name: sso-admin-chain
     namespace: identity
   ```

3. Make sure the intended users belong to a group in the `allowed_groups`
   list of oauth2-proxy. The main proxy reads
   `flux/infrastructure/identity/oauth2-proxy/oauth2-proxy.yaml`; the media
   proxy keeps a second file. A group outside the list gets a 403 after
   login.
4. To create a new chain, copy an existing chain block, rename it, and keep
   the two `identity` namespace references. Read the comment inside
   `sso-admin-chain-no-auth-header`: some apps reject a forwarded
   `Authorization` header.
5. The app can read identity from the forwarded headers
   `X-Auth-Request-User`, `X-Auth-Request-Email`, and
   `X-Auth-Request-Groups`.

## 6. Optional: persistent storage

Stateful services share the `micro-storage` PVC instead of claiming new
storage. Copy the knit-studio block and set a private subdirectory:

```yaml
      volumes:
      - name: data
        persistentVolumeClaim:
          claimName: micro-storage
      containers:
      - name: <name>
        volumeMounts:
        - name: data
          mountPath: /data
          subPath: <name>
```

`runAsUser: 1000` must match the ownership of the subdirectory on the PVC.
Create the subdirectory once if the app does not create it.

## 7. Validate before you push

Run these from the repository root:

```bash
scripts/flux-dry-run.sh --quiet
kubectl kustomize flux/infrastructure/micro | grep -c <name>
```

The first command renders every Flux kustomization and validates the
schemas. It must exit `0`. The second confirms your five objects render.
Optionally run `scripts/flux-dry-run.sh --server` for a live API dry-run
against the current kubeconfig.

## 8. Ship and pin the first digest

1. Commit all changes and push to `main`. Source, CI, and manifest changes
   may share one commit.
2. Wait for the `Build and Push` workflow to finish. The digest bump needs
   a fully green matrix.
3. The `update-manifests` job pushes a bump commit that rewrites the
   initial reference to the real digest. Flux applies it within about two
   minutes. A 64-zero placeholder keeps the new pod in `ImagePullBackOff`
   until that bump lands. This is expected and affects only the new
   service.
4. If the first build fails, fix the app and push again. Nothing rolled:
   CI pushes nothing, and Flux only follows `flux/`.

The repository pins digests, so no `:latest` tag or placeholder may stay.
The CI bump normally handles pinning. If it skips your image (a registry
miss shows in the job summary), pin it by hand:

```bash
kubectl -n micro get pod -l app=<name> \
  -o jsonpath='{.items[0].status.containerStatuses[0].imageID}'
```

Copy the `sha256:` part into `deployments.yaml` and push.

## 9. Verify

```bash
kubectl -n micro rollout status deployment/<name>
curl -sS https://tools.becklab.cloud/<short>/healthz     # apex-path route
curl -sS https://<name>.tools.becklab.cloud/healthz      # subdomain route
curl -sv https://<name>.tools.becklab.cloud/ 2>&1 | grep 'subject:'
flux get kustomizations --all-namespaces | grep micro
```

Expected results:

- `rollout status`: `deployment "<name>" successfully rolled out`.
- `/healthz`: `{"status":"ok", ...}`.
- `subject:`: a certificate line that contains the requested host.
- `flux get kustomizations`: `Ready` for the micro kustomizations.

With SSO enabled, also confirm: an unauthenticated `curl` returns a 3xx to
the login flow, and a logged-in browser session reaches the app.

## 10. Documentation and listing

1. Add `docs/services/<name>.md` with purpose, route, owner, and runbook
   links. Follow the [Writing Standard](../Writing-Standard.md).
2. Add the service to the tools-hub page if users should find it there.
   `tools-hub.yaml` holds the hub deployment.
3. `docs/reference/services-catalog.md` is regenerated by Nova; leave it
   alone unless you regenerate it.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Pod `ImagePullBackOff` | Wrong image name, bad `ghcr-credentials` secret, or digest CI never bumped. Check the GHCR repository name matches the matrix entry. |
| Pod `CreateContainerConfigError` | Secret or PVC reference missing in the manifest. |
| Route returns TLS error | Host missing from `certificate.yaml` (section 4). |
| Route returns 404, pod healthy | Service selector does not match the pod label, or `targetPort` differs from `containerPort`. |
| IngressRoute never becomes active | A referenced Middleware is missing, usually `rate-limit-<name>`. `kubectl -n micro describe ingressroute <name>` shows the error. |
| Namespace quota rejects the pod | Requests exceed `micro-quota` (16 CPU / 16 GiB). Lower requests or remove a service. |
| CI did not build the service | The commit did not touch `apps-source/**`, or the matrix entry is misspelled. |
| Old image still running after a new build | `flux get kustomizations` not `Ready`, or the bump job was red. Check the Actions run. |

## Time budget

CI matrix build: 3 to 10 minutes. Flux sync: about 2 minutes after CI
goes green. Certificate renewal after a SAN change: up to 1 hour. A
standard new service should be live within 15 minutes of the push.
