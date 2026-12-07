# New-Service Template

Copy this directory to add a new micro-namespace service. A standard new
service is: **copy + rename + one line in `build.yml` + Flux manifests**.

## 1. Copy and rename

```bash
cp -r apps-source/tools/_template apps-source/tools/<name>
```

- `go.mod` → `module tools/<name>`
- `main.go` → `defaultService = "<name>"` (or set `SERVICE_NAME` env in the Deployment)
- `README.md` → describe your service

The app listens on `:8080` (override with `PORT`) and serves `GET /healthz`,
`GET /api/health`, `GET /` (service info), and echoes any other request as
JSON — a useful default for webhook/debug tools. Delete the echo handlers for
real apps; keep the two health routes and point probes at them.

## 2. build.yml — one line

Add to `jobs.build.strategy.matrix.include` in `.github/workflows/build.yml`:

```yaml
- name: <name>
```

That single line works as long as you follow the conventions:

| item      | convention                                |
|-----------|-------------------------------------------|
| source    | `apps-source/tools/<name>/`               |
| image     | `ghcr.io/yappingboy/<name>`               |
| Dockerfile| `apps-source/tools/<name>/Dockerfile`     |

Non-standard services override the defaults with explicit keys (`image:`,
`context:`, `dockerfile:`) — see the older matrix entries for examples.
Multi-image repos (api+frontend) need one line per image, each with an
explicit `context:`.

## 3. Flux manifests (`flux/infrastructure/micro/`)

Copy the **knitting-slicer** blocks (stateless reference) and replace the name:

1. `micro-app/services/deployments.yaml` — Deployment (probes on `/healthz`).
2. `micro-app/services/svc-defs.yaml` — `<name>-service`, port 8080.
3. `micro-app/services/rate-limits.yaml` — `rate-limit-<name>` Middleware.
4. `micro-app/ingressroutes.yaml` — IngressRoute `Host(\`<name>.tools.becklab.cloud\`)`
   with middlewares `security-headers` (traefik ns), `rate-limit-<name>`,
   `micro-maxbody-default`; `tls.secretName: tools-tls`.
5. `certificate.yaml` — add `<name>.tools.becklab.cloud` to `tools-tls`
   `dnsNames`. The cert is an explicit SAN list, **not** a wildcard; skipping
   this yields TLS errors no health check explains. DNS itself is wildcard.

Stateful services: mount the shared `micro-storage` PVC with
`subPath: <name>` — copy the **knit-studio** block instead.

Render-check before committing:

```bash
kubectl kustomize flux/infrastructure/micro | grep -c <name>
```

## 4. Ship and verify

Push to `main` → Actions builds the matrix → Flux syncs (~2 min after CI):

```bash
kubectl -n micro rollout status deployment/<name>
curl -sS https://<name>.tools.becklab.cloud/healthz
curl -sv https://<name>.tools.becklab.cloud/ 2>&1 | grep 'subject:'   # SAN check
```

Repo convention is digest-pinned images: after the first successful build,
read the running pod's digest and pin it in `deployments.yaml`:

```bash
kubectl -n micro get pod -l app=<name> \
  -o jsonpath='{.items[0].status.containerStatuses[0].imageID}'
```

DNS needs no action (`*.tools.becklab.cloud` resolves via wildcard). No SSO
unless a forward-auth middleware chain is added on purpose. Full prose
procedure: `docs/runbooks/new-service-runbook.md`.

Note: `on.push.paths` cannot exclude this template directory — GitHub skips
the whole push when any changed file matches `paths`. Template-only edits
therefore trigger one harmless full-matrix rebuild.
