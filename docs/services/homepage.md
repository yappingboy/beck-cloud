# homepage (dashboard) — served by Dashy

**Status:** The Homepage app (`gethomepage/homepage`) described on this page for a long time **is not deployed**. `home.becklab.cloud` is served by **Dashy** (`webapps/dashy`). Verified 2026-12-08 against the live cluster: `kubectl get ingressroute -n webapps dashy` → `Host(\`home.becklab.cloud\`) → dashy:8080`, and `kubectl get deploy -A` shows `webapps/dashy` (image `lissy93/dashy`) with no `homepage` workload anywhere.

**Purpose:** Cluster dashboard — the link page admins land on at `home.becklab.cloud`.

**What it does:** Dashy renders a configurable widget/link dashboard from a config file. It has no database and no cluster RBAC; links point at the public `*.becklab.cloud` hostnames, so each click goes through Traefik and the target's own SSO chain.

**Reality check (live, 2026-12-08):**
| Item | Value |
|------|-------|
| Namespace | `webapps` |
| Workload | Deployment `dashy`, 1 replica, 100 d old |
| Service | `dashy` ClusterIP `8080/TCP` |
| Route | IngressRoute `webapps/dashy` — `Host(\`home.becklab.cloud\`)` |

**Middleware / Ingress:**
- Route: `home.becklab.cloud` → Service `dashy` (port `8080`).
- SSO: enforced at the edge by the chain attached to the route, not by the app.
- TLS: cert-manager certificate for `home.becklab.cloud` (see `docs/reference/networking-ingress.md`).

**Why the old text was wrong:** it described `ghcr.io/gethomepage/homepage`, a HelmRelease in `webapps`, port `3000`, a `homepage-tls` certificate, and `HOMEPAGE_ALLOWED_HOSTS`. None of those exist live: no `homepage` workload, no `homepage` HelmRelease (the 12 live HelmReleases are cert-manager, crowdsec, oauth2-proxy, oauth2-proxy-media, cilium, kube-prometheus-stack, falco, trivy-operator, wazuh, supabase, traefik, velero).

**Notes:** If Homepage is ever re-adopted, replace this page and update `docs/reference/services-catalog.md` and `docs/namespaces/webapps.md` in the same change. Card `359df783` fix pass, 2026-12-08.
