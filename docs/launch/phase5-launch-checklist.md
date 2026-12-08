# Phase 5: Launch Checklist — verification report

Card: `d092c980-8f69-4a12-abc0-2681d599693d` · Verified live: 2026-12-08 ~08:25 UTC · Verifier: Nova (idle worker)

Every claim below was regenerated from the live cluster / public endpoints on the verification date.

## Checklist

| # | Item | Verdict | Evidence (2026-12-08) |
|---|------|---------|-----------------------|
| 1 | TLS cert for the Tools surface via cert-manager | ✅ GREEN (with nuance) | `certificate/tools-certificate` (ns micro) `Ready=True`, `notAfter=Mar 6 16:06:33 2027 GMT`. **Nuance:** cert is SAN-based, not a wildcard: 18 SANs = `tools.becklab.cloud` apex + all 17 tool subdomains incl. `auth.` and `pricing.`. New subdomains require adding the SAN (`spec.dnsNames`) — the card's "wildcard" wording was never literally true. External SNI verified via probes below. |
| 2 | Resource quota enforced on all micro services | ✅ GREEN | `resourcequota/micro-quota` active (16 CPU / 16Gi requests + limits). Live enforcement proof: over-quota dry-run pod rejected — `pods "quota-probe" is forbidden: exceeded quota: micro-quota, requested: limits.cpu=14,limits.memory=15Gi, ... limited: limits.cpu=16,limits.memory=16Gi`. Quota also demands explicit limits on **every** pod (a probe pod without limits was rejected: `must specify limits.cpu`). |
| 3 | All deployment rollouts healthy | ✅ GREEN | 19/19 `kubectl rollout status deployment -n micro` → "successfully rolled out" (21 including the 2 restored frontends at end of run). No StatefulSets/DaemonSets in micro. |
| 4 | Pre-built workflows pass | ⚠️ VERIFIED INDIRECT | GitHub Actions API check was blocked (sandbox GH credential expired: `HTTP 401: Bad Credentials`). Indirect proof: digest-bump commit `859b765` ("ci: bump image digests from build 411341d…") was pushed to main **by CI itself** on 2026-12-08; per `build.yml` the `update-manifests` job runs "only when the whole matrix is" green. Latest full build matrix therefore passed. My changes this run touched `flux/**` only, which is documented as a non-trigger path. |
| 5 | Services live and accessible | ✅ GREEN (after fixing 2 reds) | Status page `https://tools.becklab.cloud/status/api`: **20/20 up** (was 18/20 at start). External 200s: `tools.becklab.cloud/`, `pricing`, `beckflow/tools 200`, `editor/ 200`, `tools/status/api 200`. In-cluster sweep: all 21 micro Services respond (404-on-`/` is route-less API root = alive). |

## What this run fixed (item 5 was RED)

`editor-ui` and `beckflow-ui` were down since ≈2026-12-07 22:35 UTC — both public UI roots of the launch surface served nothing.

Root cause: during the services/ consolidation the two nginx frontend **deployments** were left only in the unapplied legacy `service-deployments.yaml`; the Flux-applied `services/deployments.yaml` never received them. Both frontend **Services** in `svc-defs.yaml` selected the API pods instead (`app=editor` / `app=beckflow`; nginx listens on 8080/80, not the API ports). The last old frontend pod died with a digest-bump rollout → public `/` went 404/502.

Fixes, all GitOps (`main`):
- `2804759` — restored `image-editor-frontend-deployment` + `beckflow-frontend-deployment` into `flux/infrastructure/micro/micro-app/services/deployments.yaml` (digest-pinned; CI rewrites `flux/**` `@sha256` refs automatically); repointed `editor-frontend-service → app: image-editor-frontend`, `beckflow-frontend-service → app: beckflow-frontend`. (Service selectors are immutable → both Services deleted + Flux-recreated.)
- `df000c5` — made the restored frontends actually start: `nginx:alpine`-based images need writable `/var/cache/nginx` + `/var/run` as uid 1000 → emptyDir mounts + `automountServiceAccountToken: false`; added alias Service `image-editor-api` (the pinned image has `proxy_pass http://image-editor-api:8080` baked in from the pre-consolidation name).
- Proof: frontend pods `1/1 Running`, nginx access log `GET / → 200` from kube-probes and the status prober; external `https://beckflow.tools.becklab.cloud/ 200`, `https://editor.tools.becklab.cloud/ 200`; status page 20/20.

## Known gaps / follow-ups (not launch blockers, listed honestly)

1. **GH credential expired** — re-run `gh run list -R yappingboy/beck-cloud` after reconnecting GitHub to turn item 4 into a direct check.
2. Child card `d505bdfc` (pod→VIP hairpin breaking ACME HTTP-01 self-check) — this run's
   "verified fixed" probe was a **false green**: it accepted any HTTP response, and a 404 on
   the challenge path *was* the bug (the solver Ingress had no web-entryPoint router, and
   sandbox CNP dropped Traefik→solver:8089 — hairpin itself was never broken). Actually
   fixed + closed 2026-12-08 by card d505bdfc: `sandbox/prototype/11-acme-solver-netpol.yaml`
   + `ingressClassName: traefik` in the `letsencrypt-prod` solver template; proven by
   `alice-sbx` issuing live (LE cert to 2027-03-08). `tools-certificate` renewal risk
   (next HTTP-01 renew ~Feb 2027) is now genuinely unblocked.
3. The `image-editor-api` alias Service should be removed when the frontend image is rebuilt with the current upstream name (comment in `svc-defs.yaml`).
4. `nginx:alpine` frontends run as uid 1000 via emptyDir wrangling; an `nginxinc/nginx-unprivileged` rebuild would be cleaner (follow-up ticket, not blocking).
5. Pre-existing noise excluded from pod scans, per cluster-service-sweep convention: `velero` restic `*-maintain-job` pods failing by design (tracked in card `c3bfc533` MAINTENANCE-SOP scope) and the `user-alice/hog` OOMKilled prototype test pod (sandbox card `aba310a5` artifact).

## Cleanup proof

All probe pods from this run (`sweep-*`, `sweep2-*`) were deleted; final check `kubectl get pods -A | grep -E 'sweep'` → none. No quota-probe object exists (server-dry-run never persists).
