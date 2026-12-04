# Micro-Service OpenAPI Specs

OpenAPI 3.1 specifications for every self-coded service in the `micro`
namespace. One file per service, generated from (and kept in sync with) the
route handlers in `apps-source/tools/<service>/`.

| Spec file | Service | Public host | Auth |
| --- | --- | --- | --- |
| `hash.yaml` | hash | `hash.tools.becklab.cloud` | none |
| `url-shortener.yaml` | url-shortener | `short.tools.becklab.cloud` | none |
| `converter.yaml` | converter (base64) | `base64.tools.becklab.cloud` | none |
| `fmt.yaml` | yaml-json-tool | `fmt.tools.becklab.cloud` | none |
| `qr-generator.yaml` | qr-generator | `qr.tools.becklab.cloud` | none |
| `image-editor.yaml` | image-editor-api | `editor.tools.becklab.cloud` (also `resize.`, `markdown.` — same image today) | none |
| `cron-jobs.yaml` | cron-jobs | `cron.tools.becklab.cloud` | API key / JWT (paid tier, edge ForwardAuth) |
| `dns-monitor.yaml` | dns-monitor | `dns.tools.becklab.cloud` | API key / JWT (paid tier, edge ForwardAuth) |
| `webhook-relay.yaml` | webhook-relay | `webhook.tools.becklab.cloud` | none (per-endpoint HMAC optional) |
| `beckflow.yaml` | beckflow API | `beckflow.tools.becklab.cloud` | none |
| `auth.yaml` | auth-micro v2 | `auth.tools.becklab.cloud` | admin bearer for key mgmt; ForwardAuth for `/auth` |
| `echo.yaml` | echo | `echo.tools.becklab.cloud` | none |
| `knit-studio` | static web app, no JSON API | `knit-studio.tools.becklab.cloud` | — |
| `knitting-slicer.yaml` | knitting-slicer | `knit.tools.becklab.cloud` | none |

`all-services.yaml` is a directory-only OpenAPI document (service list for
tooling); the specs above are the source of truth for endpoints.

## Conventions

- All tool services share the response envelope
  `{status: success|error, result: …, meta: {requestId}}` (beckflow adds
  `meta.timestamp` and a top-level `error` field; auth-micro errors use
  `{status, error, meta}`).
- Every service exposes `GET /healthz` (plain `ok`, except echo which returns
  JSON). Prometheus `/metrics` endpoints are cluster-internal and documented.
- Rate limiting and the paid-tier ForwardAuth are enforced by Traefik
  middlewares in `flux/infrastructure/micro/micro-app/` — not in the
  services themselves. 429s and auth 401s (`X-Auth-Error`) come from the edge.

## Validation

Specs are validated with Redocly CLI using `redocly.yaml` in this directory
(`recommended` ruleset; the one documented exception is the shortener's
302-only redirect route). From this directory:

```bash
cd docs/openapi
npx -y @redocly/cli@1.34 lint hash.yaml        # one spec
for f in *.yaml; do npx -y @redocly/cli@1.34 lint "$f" || break; done
```

All 13 service specs and the directory doc currently pass with 0 errors.

## Keeping in sync

When you add or change a route in a service, update its spec in the same PR.
Acceptance for this directory (Workboard card a5a47bde): every spec committed,
validates cleanly, and matches the routes registered in `main.go` /
`server.js` / `main.py`.
