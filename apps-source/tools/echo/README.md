# echo — request inspection micro service

Returns any request back as JSON (method, path, query, headers, body up to
8 KB with truncation flag; bodies containing NUL bytes come back base64).
Useful for debugging webhooks, proxies, and client header behaviour. It is
also the reference deployment of `apps-source/tools/_template/` — the first
service created via the one-line `build.yml` template flow.

- Live: https://echo.tools.becklab.cloud
- `GET /healthz`, `GET /api/health` — probes
- `GET /` — service info
- anything else — request echo

Built automatically via the `- name: echo` matrix line in
`.github/workflows/build.yml`; deployed from `flux/infrastructure/micro`.
See `_template/README.md` for the new-service procedure.
