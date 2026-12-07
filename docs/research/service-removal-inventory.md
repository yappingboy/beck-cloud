# Service Removal Inventory — non-functional candidates (2026-12-07)

Workboard card `2f6f53c1` (child of `be5fc154` "Remove non-functional services from the cluster").
**No deletions were performed on this card.** This is the named candidate list with evidence, feeding the
approval card (`21807ae9`).

Method (all read-only, run 2026-12-07 ~10:57–11:30 UTC):

1. Enumerate: `kubectl get deploy,sts,ds,cronjob -A`, `kubectl get svc -A -o custom-columns=…PORTS:.spec.ports[*].port` (real ports, not memory), `kubectl get ingressroute,ingress -A` + jq host/backend extraction.
2. Pod health: `kubectl get pods -A` non-Running scan (excluded `Completed` and the recurring velero `*-maintain-job` pods, which fail by design; they were in Error state during the scan and are covered by velero-backup-stall-diagnosis, not this doc).
3. Dangling-route cross-check: every IngressRoute backend name vs. the full Service list; every Service vs. Endpoints.
4. In-cluster HTTP probes: one throwaway `curlimages/curl` pod, looped over the real Service FQDN:port list (codes: 200/301/302/307/401/404-at-root = server alive; 000 = transport/dead, re-verified individually). Probe pods deleted after (cleanup verified).
5. Edge probes: all 72 `Host()` rules curl'd externally. Behind the SSO edge, `401` means "edge up, app unverified" — in-cluster probes are the app-health truth.
6. Repo activity: `git log -1 --format=%ci` per flux dir and per `apps-source` app. Caveat: the 2026-11-29 cluster-wide CSP middleware commit touched nearly every flux dir, so "last commit 2026-11-29" is bulk-noise; pre-November dates are the real staleness signal.
7. Traffic: Traefik exposes **no metrics to Prometheus** (`/api/v1/label/__name__/values` contains no `traefik*`), and edge access-log retention is only ~9.2k lines / ~2.75 h (dominated by internet scanner noise against hosts that don't exist here: `test2`, `site`, `nms`, `payment`, `console`…). In that window, no organic requests were seen for any candidate below (only this sweep's own probes). **The window is too short to declare any service "unused by users" — see recommendation at the end.**

Cluster totals: 28 namespaces, ~60 user-facing apps; everything else probed alive (200/302/307, or 401/404-at-root for API services that answer on their own paths).

## A. Dead right now (verified, named)

| # | Service | Evidence (2026-12-07) |
|---|---------|------------------------|
| A1 | **spotweb** (route `spotweb.becklab.cloud`) | IngressRoute exists; **no Deployment, no Service, no Endpoints anywhere** (`kubectl get endpoints -n media spotweb` → `NotFound`). Edge returns Go `404 page not found` (19 B catch-all). `docs/services/spotweb.md` already states: "The Flux dir defines only the MariaDB StatefulSet, the secret, and the IngressRoute. No spotweb Deployment or Service exists in this dir yet, so the IngressRoute has no live backend." The `media/mariadb` StatefulSet (running 145 d) exists **only** to serve spotweb (per same doc) → orphaned DB. Flux dir last substantive touch: CSP bulk commit 2026-11-29. |
| A2 | **trivy-operator** | **No trivy pod exists in the cluster** (`kubectl get pods -A \| grep -i trivy` → none); `trivy-system` ns empty; dangling selectorless Service `security/trivy-operator` with **zero endpoints**. Flux dir `flux/infrastructure/security/trivy-operator/` stale since **2026-07-31**. |
| A3 | **bazarr** (media, `bazarr.becklab.cloud`) | Pod `Running 1/1` but in-cluster probe `http://bazarr.media:6767` → `000`; in-pod check: `BAZARR-NOT-LISTENING`. Container logs end at startup: `2026-11-29 … flask_migrate … ERROR - Error: Can't locate revision identified by '537e9b4d10e3'`. Dead inside since 2026-11-29. Sonarr/Radarr subtitle integration is silently broken; external edge returns 401 (SSO masks the dead app). **Fix-or-remove decision** (it is a dependency of *arr apps, unlike A1/A2). |
| A4 | **orcaslicer** (3dprinting, `slicer.becklab.cloud`) | Pod `Running` 7 d 18 h but in-pod: `ORCA-NOT-LISTENING` on 3001 over both http and https. Container logs: `s6-applyuidgid: fatal: unable to set supplementary group list: Operation not permitted` and `nginx … chown("/var/lib/nginx/body", 33) failed (1: Operation not permitted)` — the documented s6-capabilities-crashloop failure mode after securityContext hardening. Repairable (grant the s6 capability set); edge 401 masks it. **Fix-or-remove decision.** |
| A5 | **beckflow frontend** (micro, `beckflow.tools.becklab.cloud`) | Edge returns **502** (repeated in Traefik access log). Pod `beckflow-service-*` has a single container `beckflow` (`listening on :8080`); Service `beckflow-frontend-service` targets port 80 → nothing (`000`). API half (`/api` → 8080) is alive. **Active project — repo touched 2026-12-07** (`apps-source/apps/`), this is a misconfigured rollout, not a removal candidate. Fix so the decommission run doesn't sweep it up by mistake. |
| A6 | **landing-page** (webapps Deployment + Service) | Superseded by `landing-page-gateway`, which runs the **same image digest** (`becklab-landing@sha256:e81e8395…`) and serves `becklab.cloud` (edge 200, 35 KB). Old `landing-page` Deployment: Service port 80/targetPort 80 vs container port 8080 (probe `000`), app log loop `Redis connection error: WRONGPASS invalid username-password pair or user is disabled.`, and **no IngressRoute references the `landing-page` Service**. Orphaned duplicate → removal candidate (keep gateway). |

## B. Dead manifests / orphaned objects (cleanup backlog, zero runtime impact)

| # | Object | Evidence |
|---|--------|----------|
| B1 | `flux/apps/toolbox/build-dashboard/` | `app.yaml`, `ingress.yaml`, `service.yaml`, `certificate.yaml` exist but the parent `flux/apps/toolbox/kustomization.yaml` only lists `namespace.yaml` + `secret-ghcr-toolbox.yaml` → **never deployed**. `toolbox` ns contains only the namespace + GHCR secret. Dir touched 2026-12-07 → confirm owner intent (finish vs delete). |
| B2 | `flux/infrastructure/media/sabnzbd/` | Commented out of media kustomization (`#  - sabnzbd`); no route, no workload. Sweep-skill note matches: "No `sabnzbd` Service exists in the namespace". |
| B3 | `flux/infrastructure/csi-snapshotter/` | Commented out in `flux/infrastructure/kustomization.yaml`: `#  - csi-snapshotter # Can likely be deleted` (author's own note, stale since 2026-05-12). |
| B4 | `flux/infrastructure/identity-temp/` | Not referenced by any kustomization; contains only `kustomization.yaml` + `limits.yaml`; stale since 2026-08-10. |
| B5 | Service `default/auth-micro` | Zero endpoints; the real `auth-micro` runs in `micro` ns. Leftover in `default`. |
| B6 | Empty namespaces: `cms`, `nvidia` | `cms`: 0 resources — `cms.becklab.cloud` is actually served by `webapps/directus` (alive: 302 in-cluster, 82 requests in log window). `nvidia`: 0 resources (device plugin lives in `kube-system`). |
| B7 | `llama-cpp` namespace remnants | Inference intentionally retired from cluster (`deployment.yaml`/`embeddings-service.yaml` commented out; strata now runs as host service on 172.16.0.21). Kustomization still applies namespace + PVCs: `llama-models` **5 TiB RWX**, `unsloth-home` 20 Gi, `unsloth-storage` 20 Gi (88–90 d). **Verify before any reclaim — the strata/unsloth work on .21 may consume the backing volumes.** |

## C. Alive — do not touch (notable near-misses)

- `opennebula` ns: sunstone runs on external VM `172.16.0.7` behind a selectorless Service with manual Endpoints; in-cluster probe → `302`. Alive. Same pattern: `webapps/openclaw-gateway` → `172.16.0.22` (403 = authed gateway, alive).
- `gridspace` (kiri/mesh/void): single app answering all three hosts (301/404-root = alive).
- API microservices (`base64`, `hash`, `markdown`, `qr`, `short`, `webhook`, `echo`, `fmt`, `editor`, `dns`, `cron`, `auth-micro`): 404/403/401 **at root** means the HTTP server is up and simply has no `/` route — alive, not "broken pages".
- `searxng` external 429 = rate limiter doing its job (in-cluster 429 too); `cadam`, `supabase`, `tooljet`, `affine`, `admin-panel`, `dopamine-shop`, `emdr`, `sudoku-meals`, `silex`, `dashy`, `home-assistant`, `hubble-ui`, full identity/* and monitoring/* stack: all probe alive.
- velero `*-maintain-job` Error pods: known churn (velero-backup-stall-diagnosis territory), excluded from the pod scan by design — noted here as the exclusion.

## Recommendation for the approval card

1. Remove-now (safe, dead): A1 spotweb (route + orphaned mariadb), A2 trivy-operator, A6 landing-page, B2–B6 dead manifests/objects.
2. Fix-or-remove (user-facing, repairable): A3 bazarr, A4 orcaslicer.
3. Fix-don't-remove: A5 beckflow frontend (active project, 502).
4. Before decommissioning anything on "nobody uses it" grounds: enable Traefik Prometheus metrics (`--metrics.prometheus`) or extend access-log retention, then re-run the traffic check over ≥7 days. The current log window (~2.75 h) and missing router metrics cannot prove non-use.
5. `llama-cpp` PVCs are the big reclaim (5+ TiB) but need explicit confirmation from the .21 strata/unsloth owner first.
