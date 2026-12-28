# Services Catalog — Detailed Reference

**Last audited:** 2026-12-08 (workboard card `359df783`) — dead services marked as such, cluster counts regenerated  
**Scope:** Every running service with operational details, ports, config locations, and access patterns

> **Read this first.** This catalog lists services that the cluster does **not** run (SABnzbd, SpotWeb's app, Recyclarr, Homepage, Trivy Operator, the `llm` namespace, Toolbox/Kaniko). Each has been re-labelled below with the command that proves it is absent. Where this page and `docs/research/service-removal-inventory.md` disagree, the removal inventory wins — it is the freshest dead/alive truth.
>
> Live counts (2026-12-08, 17:00 UTC regen): 32 namespaces, 110 Deployments, 9 StatefulSets, 9 DaemonSets, 2 CronJobs, 12 HelmReleases, 57 Certificates, 5 Velero BackupSchedules, 74 public hostnames.

---

## 3D Printing Namespace (`3dprinting`)

> New deployment ~2026-07-16. Complete 3D printing management stack.

### Manyfold (Print Management)
| Property | Value |
|----------|-------|
| Image | `ghcr.io/manyfold3d/manyfold:latest` |
| Database | PostgreSQL 17 (manyfold-db, 50 GiB libraries PVC) |
| Cache | Valkey 8 (Redis-compatible, manyfold-redis) |
| Config PVC | 5 GiB local-path |
| Libraries PVC | 50 GiB local-path |
| Status | ✅ Running |

### FDM Monster (Slicer & Print Profiles)
| Property | Value |
|----------|-------|
| Image | `docker.io/fdmmonster/fdm-monster:latest` |
| Database PVC | 5 GiB local-path |
| Media PVC | 5 GiB local-path |
| Status | ✅ Running |

### Spoolman (Filament Tracking)
| Property | Value |
|----------|-------|
| Image | `ghcr.io/donkie/spoolman:latest` |
| Data PVC | 2 GiB local-path |
| Status | ✅ Running |

### OrcaSlicer (Cloud Slicing)
| Property | Value |
|----------|-------|
| Image | `ghcr.io/linuxserver/orcaslicer:latest` |
| Config PVC | 5 GiB local-path |
| Status | ✅ Running |

### BumpMesh (Mesh Generation)
| Property | Value |
|----------|-------|
| Image | `docker.io/library/nginx:alpine-slim` |
| HTML PVC | 200Mi local-path |
| Status | ✅ Running |

---

## Gridspace Namespace (`gridspace`)

> New deployment ~2026-07-16. Custom 3D design platform.
>
> **Correction (2026-12-08):** `kiri.becklab.cloud`, `mesh.becklab.cloud`, and `void.becklab.cloud` are three IngressRoutes (`kiri-moto`, `mesh-tool`, `void-form`) that all target the **single** Service `gridspace`. There are no `kiri-moto`/`mesh-tool`/`void-form` workloads; verify with `kubectl get deploy,ingressroute -n gridspace`.

### Gridspace
| Property | Value |
|----------|-------|
| Image | `ghcr.io/yappingboy/becklab-gridspace:latest` |
| Data PVC | 2 GiB local-path |
| URL | `gridspace.becklab.cloud` (custom app — no SSO) |
| Status | ✅ Running |

### Kiri:moto (Texture Generation)
| Property | Value |
|----------|-------|
| URL | `kiri.becklab.cloud` |
| IngressRoute | `kiri-moto` (middleware: `gridspace-kiri-root-redirect`) |
| TLS | `kiri-tls` (expires 2026-10-13) |
| Status | ✅ Running |

### Mesh Tool
| Property | Value |
|----------|-------|
| URL | `mesh.becklab.cloud` |
| IngressRoute | `mesh-tool` (middleware: `gridspace-mesh-root-redirect`) |
| TLS | `mesh-tls` (expires 2026-10-13) |
| Status | ✅ Running |

### Void:Form
| Property | Value |
|----------|-------|
| URL | `void.becklab.cloud` |
| IngressRoute | `void-form` (middleware: `gridspace-void-root-redirect`) |
| TLS | `void-tls` (expires 2026-10-13) |
| Status | ✅ Running |

---

## Identity & Authentication Namespace (`identity`)

### Keycloak (IdP)
| Property | Value |
|----------|-------|
| Image | `quay.io/keycloak/keycloak:26.0` |
| Database | PostgreSQL via StatefulSet (10 GiB PVC) |
| Realm | `homelab` |
| Federation | LDAP → LLDAP at `ldap://lldap.identity.svc.cluster.local:389` |
| Status | ✅ Running — healthy (0 recent restarts) |

### LLDAP (User Directory)
| Property | Value |
|----------|-------|
| Image | `lldap/lldap:stable` |
| LDAP port | 389/TCP (cluster-internal) |
| Web UI port | 17170/TCP |
| Storage | 5 GiB local-path PVC |
| Groups | `/admins`, `/media` |
| Status | ✅ Running |

### oauth2-proxy (Admin Tier)
| Property | Value |
|----------|-------|
| Image | `quay.io/oauth2-proxy/oauth2-proxy:v7.6.0` |
| Helm chart | oauth2-proxy v7.6.0 |
| Provider | Keycloak OIDC (`homelab` realm) |
| Session store | Redis (local STS, 1 GiB PVC) |
| Group requirement | `/admins` |
| Status | ✅ Running — **FIXED** (was CrashLoopBackOff on 2026-07-12) |

### oauth2-proxy-media (Media Tier)
| Property | Value |
|----------|-------|
| Image | `quay.io/oauth2-proxy/oauth2-proxy:v7.6.0` |
| Helm chart | oauth2-proxy v7.6.0 |
| Provider | Keycloak OIDC (`homelab` realm) |
| Session store | Redis (shared with admin tier) |
| Group requirement | `/media` |
| Status | ✅ Running — **FIXED** (was CrashLoopBackOff on 2026-07-12) |

### Supporting Services
- **logout-page** — nginx:alpine serving logout landing page
- **sso-redirect** — nginx:1.27-alpine, catches 401 errors and redirects to Keycloak login
- **user-invite** — Custom Python app (`ghcr.io/yappingboy/becklab-user-invite:v4.1783837566`) for user provisioning — **UPGRADED** from v1
- **postfix-relay** — `mwader/postfix-relay:latest`, Mailgun API relay (moved from `email` namespace)

---

## Webapps Namespace (`webapps`)

> New consolidation namespace ~2026-07-15. Most user-facing web services migrated here from their individual namespaces.

### Affine Server
| Property | Value |
|----------|-------|
| Image | `ghcr.io/toeverything/affine:stable` |
| Port | 3010/TCP |
| URL | `affine.becklab.cloud` (admin SSO) |
| Config PVC | 1 GiB local-path |
| Storage PVC | 20 GiB local-path |
| PostgreSQL | pgvector:pg16 (10 GiB PVC) |
| Redis | redis:7-alpine |
| Status | ✅ Running |

### Bitwarden Secrets Manager
| Property | Value |
|----------|-------|
| Image | `vaultwarden/server:latest` |
| Port | 80/TCP (internal) |
| Config PVC | 10 GiB local-path |
| URL | `bw.becklab.cloud` (no SSO — Vaultwarden's own auth) |
| Status | ✅ Running |

### Directus 11
| Property | Value |
|----------|-------|
| Image | `directus/directus:11` |
| Port | 8055/TCP |
| Config PVC | 2 GiB local-path |
| URL | `cms.becklab.cloud` (admin SSO) |
| Status | ✅ Running |

### Home Assistant (HAOS VM)
| Property | Value |
|----------|-------|
| Install type | **Home Assistant OS 18.4** (VM) — add-on store available; migrated 2026-12-17 from Container install for Supervisor/add-on support |
| Host | becklab hypervisor (172.16.0.7), libvirt domain `haos-home-assistant` (q35/UEFI, 2 vCPU, 4 GiB, 32 GB raw at `/var/lib/libvirt/images/haos/haos.raw`), autostart on |
| VM address | `172.16.0.112` (DHCP — reserve MAC `02:00:ac:10:00:39` on OpenWrt), Core 2026.12.2 on :8123 |
| Cluster plumbing | Selectorless Service `webapps/home-assistant` + Endpoints → `172.16.0.112:8123`; old Deployment scaled to 0 (rollback: `git revert` + replicas=1) |
| VM shell | `ssh -p 22222 root@172.16.0.112` (dropbear; no sftp — pipe files via `ssh 'cat > path'`) |
| URL | `ha.becklab.cloud` (admin SSO via `sso-admin-chain-no-auth-header`) |
| Special routes | `/api/websocket` (required). `/esphome` + `/mqtt` are **stale** — old sidecars removed; use ESPHome/Mosquitto **add-ons** instead |
| Trusted proxies | `10.42.0.0/16` + `172.16.0.0/16` (Traefik SNAT from node IPs) |
| Status | ✅ Running — legacy PVC `home-assistant-config` retained as rollback seed until ~2026-12-24 |

### Dashy (Service Dashboard) — replaces "Homepage"
| Property | Value |
|----------|-------|
| Namespace / Deployment | `webapps/dashy` (image `lissy93/dashy`) |
| Service | `dashy:8080` (ClusterIP) |
| Route | IngressRoute `webapps/dashy` → `Host(\`home.becklab.cloud\`)` |
| Helm chart | none — plain manifest; **there is no Homepage HelmRelease** |
| Status | ✅ Running |

`gethomepage/homepage` was the previous dashboard and is **not installed**: no workload, no HelmRelease, no `HOMEPAGE_ALLOWED_HOSTS`. Details in `docs/services/homepage.md`.

### Landing Page
| Property | Value |
|----------|-------|
| Image | `node:22-alpine` |
| Port | 80/TCP (custom app) |
| Status | ✅ Running |

### Silex (Design Tool)
| Property | Value |
|----------|-------|
| Image | `silexlabs/silex:3.6.6` |
| Port | 8080/TCP |
| Config PVC (root) | 4 GiB local-path |
| Hosting PVC | 4 GiB local-path (user projects) |
| URL | `silex.becklab.cloud` (admin SSO) |
| Status | ✅ Running |

### OpenClaw
| Property | Value |
|----------|-------|
| URL | `nova.becklab.cloud` (admin SSO) |
| TLS | `nova-tls` (expires 2026-10-16) |
| Status | ✅ Running |

---

## Media Namespace (`media`)

> **Wrong until 2026-12-08:** this namespace is *not* internal-only. Every media app has its own public hostname (`jellyfin`, `sonarr`, `radarr`, `prowlarr`, `bazarr`, `nzbget`, `qbittorrent`, `tdarr`, `swiparr`, `homebox`, `audio`, `requests`, `books`.becklab.cloud). Regenerate with `kubectl get ingressroute -n media -o jsonpath='{.items[*].metadata.name}'`.
> **Dead weight here:** `spotweb.becklab.cloud` routes to a Service with **no Deployment**, `mariadb` is orphaned, SABnzbd is not deployed, Bazarr is broken in place. See `docs/namespaces/media.md`.

### Jellyfin (Media Server)
| Property | Value |
|----------|-------|
| Image | `lscr.io/linuxserver/jellyfin:latest` |
| Port | 8096/TCP |
| Config PVC | 20 GiB local-path |
| Libraries | media-anime (45T), media-movies (45T), media-shows (45T) via LVM PV mounts |
| Status | ✅ Running |

### Sonarr (TV Show Management)
| Property | Value |
|----------|-------|
| Image | `lscr.io/linuxserver/sonarr:latest` |
| Port | 8989/TCP |
| Config PVC | 10 GiB local-path |
| Status | ✅ Running |

### Radarr (Movie Management)
| Property | Value |
|----------|-------|
| Image | `lscr.io/linuxserver/radarr:latest` |
| Port | 7878/TCP |
| Config PVC | 10 GiB local-path |
| Status | ✅ Running |

### Prowlarr (Indexer Aggregator)
| Property | Value |
|----------|-------|
| Image | `lscr.io/linuxserver/prowlarr:latest` |
| Port | 9696/TCP |
| Config PVC | 5 GiB local-path |
| Status | ✅ Running |

### Bazarr (Subtitle Management)
| Property | Value |
|----------|-------|
| Image | `lscr.io/linuxserver/bazarr:latest` |
| Port | 6767/TCP |
| Config PVC | 5 GiB local-path |
| Status | ✅ Running |

### SABnzbd (NZB Downloader) — NOT DEPLOYED
| Property | Value |
|----------|-------|
| Workload | **absent** (`kubectl get deploy -n media` has no `sabnzbd`) |
| Route | **absent** (`sabnzbd.becklab.cloud` matches nothing; its certificate was deleted) |
| Flux | `flux/infrastructure/media/kustomization.yaml` line 25: `#  - sabnzbd` |
| PVC | `sabnzbd-config` still Bound (5 GiB local-path) with **no consumer** — orphan |
| Status | ❌ Kill-list B2 — see `docs/services/sabnzbd.md` |

NZBGet (`nzbget.becklab.cloud`) is the only Usenet downloader in service.

### nzbget (Alternative NZB Downloader)
| Property | Value |
|----------|-------|
| Image | `lscr.io/linuxserver/nzbget:latest` |
| Port | 6789/TCP |
| Config PVC | 5 GiB local-path |
| Status | ✅ Running |

### qBittorrent + Gluetun VPN
| Property | Value |
|----------|-------|
| Image | `lscr.io/linuxserver/qbittorrent:latest` (with Gluetun sidecar) |
| Port | 8080/TCP (Web UI) |
| Config PVC | 5 GiB local-path |
| VPN | Gluetun for anonymized torrenting |
| Status | ✅ Running — **MOVED** from `torrent` namespace |

### Tdarr (Media Transcoding)
| Property | Value |
|----------|-------|
| Image | `ghcr.io/haveagitgat/tdarr:latest` |
| Port | 8265/TCP |
| Config PVC | 5 GiB local-path |
| Status | ✅ Running |

### Jellyseerr (Request Management)
| Property | Value |
|----------|-------|
| Image | `seerr/seerr:latest` |
| Port | 5055/TCP |
| Config PVC | 10 GiB local-path |
| Status | ✅ Running |

### Homebox (Inventory Management)
| Property | Value |
|----------|-------|
| Image | `ghcr.io/sysadminsmedia/homebox:latest` |
| Port | 7745/TCP |
| Config PVC | 10 GiB local-path |
| Status | ✅ Running |

### SpotWeb + MariaDB (Usenet spot indexer) — HALF-DEAD
| Property | Value |
|----------|-------|
| App | **absent** — no `spotweb` Deployment or Service in any namespace |
| Route | IngressRoute `media/spotweb` → `spotweb:80` with **zero endpoints** (`kubectl get endpoints -n media spotweb`) |
| Database | StatefulSet `mariadb` `1/1`, PVC `data-mariadb-0` 5 GiB local-path — orphaned, no client |
| Status | ❌ Kill-list A1 — see `docs/services/spotweb.md`, `docs/services/mariadb.md` |

SpotWeb is a Usenet spot indexer, not a "private torrent tracker" and not "NZB search" — both earlier labels were wrong. `MYSQL_DATABASE=spotweb` still lives in the Sops secret `spotweb-secrets`.

---

## Monitoring Namespace (`monitoring`)

### kube-prometheus-stack (v65.5.0)
Deploys the full Prometheus monitoring stack:

| Component | Type | Details |
|-----------|------|---------|
| kps-operator | Deployment | Prometheus Operator v0.77.2 |
| prometheus-kps-prometheus-0 | StatefulSet | 50 GiB PVC, TSDB storage |
| alertmanager-kps-alertmanager-0 | StatefulSet | 5 GiB PVC |
| kube-prometheus-stack-grafana | Deployment | 10 GiB PVC, dashboards + datasources |
| kube-state-metrics | Deployment | v2.13.0, cluster state metrics |
| prometheus-node-exporter | DaemonSet | Per-node hardware/OS metrics |

### Access
- **Grafana:** `grafana.becklab.cloud` (admin SSO)
- **Hubble UI:** `hubble.becklab.cloud` (admin SSO, network visibility)
- **Prometheus + Alertmanager:** No IngressRoutes — internal only (TLS certs exist: prometheus-tls, alertmanager-tls)

---

## Security Namespace (`security`)

### Wazuh Stack
| Component | Type | Details |
|-----------|------|---------|
| wazuh-manager-master-0 | StatefulSet | SIEM manager master node (0 restarts — **FIXED**, was 641+) |
| wazuh-manager-worker-0,1 | StatefulSet | Manager worker nodes (0 restarts — **FIXED**) |
| wazuh-indexer-0 | StatefulSet | OpenSearch indexer for alert storage |
| wazuh-dashboard | Deployment | Web UI at `wazuh.becklab.cloud` via plain `Ingress` `security/wazuh-dashboard` (not an IngressRoute) |
| wazuh-agent | DaemonSet | Host monitoring agents on both nodes |

### Trivy Operator — NOT RUNNING
| Property | Value |
|----------|-------|
| HelmRelease | `security/trivy-operator` — `Ready=True`, chart `trivy-operator@0.32.0`, release `v7` |
| Workload | **absent** — `kubectl get deploy -A \| grep trivy` returns nothing |
| Namespace `trivy-system` | empty (`kubectl get all -n trivy-system` → No resources found) |
| Leftovers | `Service security/trivy-operator` (ClusterIP None, 133 d, zero endpoints) |
| Status | ❌ Kill-list A2 — **the cluster currently scans nothing**; see `docs/services/trivy-operator.md` |

A Ready HelmRelease is not proof of a running operator. Detection today = Falco + Suricata + Wazuh.

### Suricata (IDS)
| Property | Value |
|----------|-------|
| Image | `jasonish/suricata:8.0.6` |
| Mode | IDS (detect-only) |
| Ruleset | Emerging Threats Open (ETOpen) |
| Deployment | DaemonSet (2/2 pods, one per node) |
| Output | EVE JSON logs → Wazuh manager via syslog port 514/TCP |
| Status | ✅ Running — **NEW** since July 12 |

---

## Crowdsec Namespace (`crowdsec`)

> New deployment 2026-07-20. WAF + behavioral analysis with Traefik bouncer integration.

### Crowdsec LAPI
| Property | Value |
|----------|-------|
| Image | `crowdsecurity/local-api:latest` (via Helm chart v0.20.0) |
| Port | 8080/TCP (cluster-internal) |
| Replicas | 1 |
| Storage | PersistentVolume for config + data |
| Mode | Local-only (no cloud enrollment) |
| Auto-registration | Enabled for agents + bouncer (token-based, cluster IP ranges) |
| Status | ✅ Running |

### Crowdsec Agents
| Property | Value |
|----------|-------|
| Image | `crowdsecurity/falcon:latest` (agent v1.7.0) |
| Deployment | DaemonSet (1 per node, auto-scheduled) |
| Acquisition | Traefik logs (`namespace: traefik`, `program: traefik`) |
| Output | Parsed logs → LAPI for scenario analysis |
| Status | ✅ 2/2 Running |

### Traefik Bouncer Plugin
| Property | Value |
|----------|-------|
| Plugin | `maxlerebourg/crowdsec-bouncer-traefik-plugin` v1.4.5 |
| Mode | Stream (real-time decision streaming via HTTP long-poll) |
| LAPI target | `crowdsec-service.crowdsec.svc.cluster.local:8080` |
| Key | Mounted from `crowdsec-bouncer-key` secret at `/etc/traefik/crowdsec/` |
| Scope | Global on `web` + `websecure` entrypoints |
| Trusted IPs | `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16` |
| Status | ✅ Streaming, registered with LAPI |

---

## Gaming Namespace (`gaming`)

### Crafty Controller (Minecraft Server Management)
| Property | Value |
|----------|-------|
| Image | `registry.gitlab.com/crafty-controller/crafty-4:latest` |
| Ports | 8443/TCP (HTTPS), 8123/TCP (Web UI) |
| Config PVC | 1 GiB local-path |
| World PVC | 20 GiB local-path |
| Logs PVC | 5 GiB local-path |
| Import PVC | 20 GiB local-path |
| Backup PVC | 20 GiB local-path |
| Database | PostgreSQL via StatefulSet (5 GiB PVC) |
| Minecraft access | NodePort :31337 → pod port 25565/TCP |
| Status | ✅ Running |

---

## LLM inference — no namespace at all (retired)

There is **no `llm` namespace**, no llama.cpp ExternalName Service, and no `flux/infrastructure/llm/rho.yaml` (that directory was deleted with the retired LLM stack). Verified 2026-12-08: `kubectl get ns` has no `llm`, and `flux/infrastructure/` contains no `llm/` directory.

What is left is storage debris:

| Object | Detail |
|---|---|
| `llama-cpp` namespace | 3 orphan PVCs, zero pods — `llama-models` 5 TiB RWX (no pod mounts it), `unsloth-home`, `unsloth-storage` 20 GiB each |
| Inference endpoint | **outside the cluster**: Strata on `172.16.0.21:8080` (`/v1`, API-key protected; `/health` open) — `docs/research/strata-inference-hardening.md` |
| GPU plumbing | `kube-system/nvidia-device-plugin-daemonset` (not the empty `nvidia` namespace) |

Do not resurrect `172.16.0.7:8088` or `rho` in docs or configs. Kill-list B7 covers the PVCs.

> Exception added 2026-12-28: **embeddings** (not LLM inference) now run in-cluster in the new
> `embeddings` namespace below. The old llama-cpp endpoints and kill-list plan are unchanged.

---

## Embeddings Namespace (`embeddings`) — added 2026-12-28

OpenClaw's memory-search embedding server. Exists because `memory.search` needs an
`/v1/embeddings` endpoint and Strata (`172.16.0.21:8080`) only serves chat completions —
index rebuilds were 404ing and recall had degraded to keyword-only.

| Property | Value |
|---|---|
| Workload | Deployment `embeddings/openclaw-embeddings`, replicas 1, Recreate |
| Image | `ghcr.io/ggml-org/llama.cpp:server-b5350` (CPU build, pinned) |
| Model | `nomic-embed-text` (v1.5 Q4_K_M GGUF, 768-dim), `--alias nomic-embed-text` |
| Flags | `--embeddings --ctx-size 8192 -b 8192 -ub 2048` (see runbook for why `-ub` matters) |
| Model storage | PVC `embed-data` 2 GiB local-path; initContainer seeds from Hugging Face with byte-size check |
| Endpoint | NodePort `31001` → `http://172.16.0.20:31001/v1` (gateway `memory.search.remote.baseUrl`) |
| Status | ✅ Running (2026-12-28) |

GitOps: `flux/infrastructure/embeddings/`. Recovery: `docs/runbooks/memory-search-recovery.md`.
Deliberately **not** deployed into `llama-cpp` — that namespace stays on the kill list (card `21807ae9`).

---

## OpenNebula Namespace (`opennebula`)

### Sunstone Proxy
| Property | Value |
|----------|-------|
| Service | opennebula-sunstone:2616 |
| URL | `one.becklab.cloud` (admin SSO) |
| Purpose | In-cluster proxy to OpenNebula management UI on the hypervisor |

---

## Velero Namespace (`velero`)

See [Storage & Backups Deep Dive](storage-backups.md) for full details.

- **Velero** v1.15.0 — **5** BackupSchedules (`velero-0`…`velero-4`; `kubectl get schedules.velero.io -A`). Indices are positional and shuffle when the list changes — `velero-3` is the `files` schedule added 2026-12-08, `velero-4` the weekly full.
- **MinIO** — S3-compatible storage backend, 200 GiB LVM PV
- **node-agent** DaemonSet — filesystem backup on both nodes

---

## Toolbox Namespace (`toolbox`)

### Build Containers — DOES NOT EXIST
| Property | Value |
|----------|-------|
| Namespace | empty (`kubectl get deploy,job -n toolbox` → No resources found) |
| Kaniko | zero pods/Deployments cluster-wide (`kubectl get pods -A \| grep -c kaniko` → 0) |
| Flux | `flux/apps/toolbox/kustomization.yaml` applies only `namespace.yaml` + `secret-ghcr-toolbox.yaml`; `build-dashboard/` is unreferenced |
| Status | ❌ Kill-list B1 — see `docs/namespaces/toolbox.md` |

Image builds happen in **GitHub Actions**; the cluster only receives digest-bump commits (`docs/runbooks/image-digest-bump.md`). The historical `build-user-invite` / `build-gridspace` Jobs from this section's old text are long gone.

---

## Swiparr — Deployed Service (2026-07-23)

> "Tinder for movies" — collaborative watch discovery. In `media` namespace alongside Jellyfin stack.

### Swiparr
| Property | Value |
|----------|-------|
| Source | [m3sserstudi0s/swiparr](https://github.com/m3sserstudi0s/swiparr) |
| Image | `ghcr.io/m3sserstudi0s/swiparr:latest` |
| Port | `4321/TCP` |
| Database | SQLite (`/app/data/swiparr.db`) or Turso (remote) |
| Data volume | `2Gi` local-path PVC |
| Provider modes | Jellyfin (full), Emby (experimental), Plex (experimental), TMDB (standalone) |
| SSO | Media tier SSO via `sso-media-chain` |
| IngressRoute | `swiparr.becklab.cloud` (media SSO, `identity-sso-media-chain`) |
| TLS | `swiparr-tls` (letsencrypt-prod, auto-issued) |
| Namespace | `media` |
| Status | ✅ Running |

#### Overview

Swiparr turns "what should we watch?" into a collaborative swipe-based discovery experience. Users create or join sessions, swipe right/left on content from their media library (or TMDB), and get matched recommendations based on group preferences. Supports "any two people" or "unanimous" match strategies, max likes/nopes/matches limits, and guest lending (guests swipe using host's credentials).

#### Architecture

```
┌─────────────────────────────────────────────────────────┐
│  Swiparr (Node.js + Next.js)                           │
│                                                         │
│  PROVIDER_LOCK=true  →  Admin-configured single source  │
│  PROVIDER_LOCK=false →  BYOP — each user connects own   │
│                                                         │
│  Providers: Jellyfin ★  |  Emby △  |  Plex △  |  TMDB  │
│                                                         │
│  Auth: iron-session + encrypted guest tokens            │
│  DB: SQLite (file) or Turso (remote)                    │
└──────────────────────────────┬──────────────────────────┘
                               │
                    Jellyfin/Emby/Plex/TMDB API
```

#### Environment Variables (Key)

| Variable | Required | Default | Notes |
|----------|----------|---------|-------|
| `PROVIDER` | Yes | `jellyfin` | `jellyfin`, `tmdb`, `plex`, or `emby` |
| `PROVIDER_LOCK` | No | `true` | `false` = BYOP mode |
| `JELLYFIN_URL` | Yes* | — | Internal URL of media server |
| `JELLYFIN_PUBLIC_URL` | No | — | Public URL (for client-side access) |
| `TMDB_ACCESS_TOKEN` | Yes* | — | TMDB read-only API token |
| `AUTH_SECRET` | No | Auto-gen | Min 32 chars. Auto-generated on boot if missing |
| `DATABASE_URL` | No | `file:/app/data/swiparr.db` | SQLite path or Turso URL |
| `USE_SECURE_COOKIES` | No | `false` | Set `true` for HTTPS |
| `URL_BASE_PATH` | No | — | Subpath deployment (build-time) |
| `ADMIN_USERNAME` | No | — | Global admin username |
| `ALLOW_PRIVATE_PROVIDER_URLS` | No | `false` | Block LAN URLs for BYOP |
| `USE_STATIC_FILTERS` | No | `false` | Skip dynamic filter fetch (large libs) |

> *Required when that provider is selected.

#### Deployment Plan

Deployed via K3s manifest in `flux/infrastructure/media/swiparr.yaml`. The K3s local-path provisioner was missing from the cluster (manifest existed but deployment was never created) — deployed manually on 2026-07-23.

#### Status
- Provisioner: `local-path-provisioner` (deployed from K3s bundled manifest)
- PVC: `swiparr-data` (2Gi, local-path, bound)
- Pod: `swiparr` (1/1 Running, Next.js 16.1.6)
- IngressRoute: `swiparr.becklab.cloud` → `swiparr:4321` via `sso-media-chain`
- TLS: `swiparr-tls` issued by letsencrypt-prod (HTTP-01 challenge)
- Auth: Built-in auth + Jellyfin provider. Media tier SSO (`sso-media-chain`) via Keycloak `/media` group.
- Provider: Jellyfin at `http://jellyfin.media.svc.cluster.local:8096`

#### SSO Integration
- Uses `identity-sso-media-chain` middleware (oauth2-proxy + Keycloak `/media` group)
- BYOP mode or guest lending works without SSO
- Match strategy: `"any two people"` recommended for group size

#### Considerations
- **Database**: SQLite by default — fine for single-instance, but consider Turso migration for HA
- **PWA**: Ships as PWA — users can install as web app
- **Guest Lending**: Host credentials encrypted at rest via `AUTH_SECRET` while enabled
- **Experimental providers**: Emby and Plex support still improving — Jellyfin is the primary target
- **TMDB mode**: No media server needed — works as standalone discovery tool
- **Port**: Uses non-standard `4321` — not a well-known port
- **local-path provisioner**: Was missing from cluster — deployed from K3s manifest `/var/lib/rancher/k3s/server/manifests/local-storage.yaml` on 2026-07-23
- **AUTH_SECRET**: Auto-generated on first boot and stored in SQLite database (not env var)

---

## Files Namespace (`files`) — Nextcloud (added 2026-12-08)

> Greenfield file sync + share, card `686aa3f2`. Decision memo: `docs/research/nextcloud-vs-owncloud-decision.md` (ownCloud was never deployed — nothing to migrate). Manifests: `flux/infrastructure/files/` (its README is the run-book).

| Property | Value |
|----------|-------|
| App | Nextcloud 35.0.3 — `docker.io/library/nextcloud:35.0-apache` |
| Cron | `nextcloud-cron` Deployment runs `php cron.php` every 60 s (no system-cron sidecar) |
| Database | PostgreSQL 17 (`nextcloud-db`, Service `files-db:5432`, 10 GiB local-path PVC) |
| Cache | Valkey 8 (`nextcloud-redis`, Service `files-redis:6379`, ephemeral) |
| Data PVC | `nextcloud-data` 100 GiB ← static PV `files-nextcloud-lvm` at `/mnt/media/files` on k3s-worker-1, **Retain** policy |
| Route | `files.becklab.cloud` → IngressRoute `files` → Service `nextcloud:80` |
| SSO | Whole route behind `sso-admin-chain` (Keycloak via oauth2-proxy at the edge). App-level OIDC (`user_oidc` app) and WebDAV/desktop-client route exceptions are open follow-ups — sync clients cannot pass the edge chain yet. |
| Backups | Velero `velero-3` (03:00, 14-day TTL) + weekly full |
| Placement | All pods pinned to worker `ip-192-168-100.11` |
| Secrets | `flux/infrastructure/files/nextcloud/secret-sops.yaml` (sops/age) — DB password, initial admin credentials |
| Status | ✅ Running — `docs/namespaces/files.md` |

---

## Not yet documented (known coverage gap, 2026-12-08)

The audit (`docs/DOCS-AUDIT-2026-12-07.md`) found ~30 live workloads with no page here. They are real, public, and undocumented — write them up from the cluster, never from this list:

- **`micro` (22 Deployments, `*.tools.becklab.cloud`)** — tools-hub, status-page, auth-micro, beckflow (+frontend), image-editor (frontend), knit-studio, knitting-slicer, editor (+frontend), markdown, fmt, hash, base64, qr, resize, short, echo, dns, cron, webhook, pricing → index in `docs/namespaces/micro.md`. Exception: `sandbox-portal` (added 2026-12-08, card `0f305290`) has a page: `docs/services/sandbox-portal.md`.
- **`supabase` (10 components)** — Kong/auth/REST/realtime/storage/imgproxy/meta/studio/minio + Postgres → `docs/namespaces/supabase.md`
- **`webapps`** — dashy, admin-panel-api, admin-panel-frontend, emdr, services-page, searxng, searxng-valkey, tooljet, tooljet-postgres, sudoku-meals, role-enforcer, landing-page-gateway
- **`media`** — audiobookshelf, calibre-web-automated, swiparr (documented below), mariadb
- **others** — cadam (`docs/namespaces/cadam.md`), dopamine-shop (`docs/namespaces/shop.md`)

`docs/FILING-SYSTEM.md` claims every service gets a doc at creation. It is not happening. Either enforce it at review time or amend FILING-SYSTEM to exempt single-endpoint `micro` tools under the namespace index page — that is a decision for card `21807ae9`, not a silent drift.

---

*End of services catalog.*
