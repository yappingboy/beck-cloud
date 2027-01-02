# Namespace Descriptions

**Last updated:** 2027-01-02 (dead-husk removal: `cms`, `nvidia`, `trivy-system` deleted; `toolbox` kept and corrected; `embeddings` and `roborock` added) — prior 2026-12-08 (workboard cards `359df783`, `dbd9d1db`): live inventory added, `micro` corrected, dead entries marked, `files` namespace included in the 17:00Z regen  
**Scope:** Purpose and service inventory for each Kubernetes namespace

---

## Live inventory — 31 namespaces (measured 2027-01-02, after husk removal)

`kubectl get ns --no-headers | awk '{print $1}' | sort` is the only list that cannot go stale. Detail pages live in `docs/namespaces/<name>.md`. Where a page is missing, this file plus `docs/reference/system-overview.md#namespaces--purpose` carry it.

| Namespace | State | Page |
|---|---|---|
| `3dprinting` | 7 workloads | [3dprinting.md](../namespaces/3dprinting.md) |
| `cadam` | 1 workload, new since last audit | [cadam.md](../namespaces/cadam.md) |
| `cert-manager` | platform | [cert-manager.md](../namespaces/cert-manager.md) |
| `cilium-secrets` | Cilium ambient-mode secrets | [cilium-secrets.md](../namespaces/cilium-secrets.md) |
| `crowdsec` | WAF | [crowdsec.md](../namespaces/crowdsec.md) |
| `default` | API Service + stray endpoint-less `auth-micro` | [default.md](../namespaces/default.md) |
| `embeddings` | embedding service, 1 workload, new since 2026-12-08 audit | — |
| `files` | Nextcloud file sync at `files.becklab.cloud`, 4 workloads | [files.md](../namespaces/files.md) |
| `flux-system` | GitOps | [flux-system.md](../namespaces/flux-system.md) |
| `gaming` | Crafty/Minecraft | [gaming.md](../namespaces/gaming.md) |
| `gridspace` | 1 Deployment behind 3 routes | [gridspace.md](../namespaces/gridspace.md) |
| `identity` | SSO + mail relay | [identity.md](../namespaces/identity.md) |
| `kube-node-lease`, `kube-public` | system | respective pages |
| `kube-system` | core, CNI, **and the NVIDIA device plugin** | [kube-system.md](../namespaces/kube-system.md) |
| `llama-cpp` | **3 orphan PVCs, no workloads** | [llama-cpp.md](../namespaces/llama-cpp.md) |
| `media` | 14 workloads + watchdog CronJob | [media.md](../namespaces/media.md) |
| `micro` | 19 workloads, `*.tools.becklab.cloud` | [micro.md](../namespaces/micro.md) |
| `monitoring` | observability | [monitoring.md](../namespaces/monitoring.md) |
| `opennebula` | route + Service only, Sunstone runs on the hypervisor | [opennebula.md](../namespaces/opennebula.md) |
| `roborock` | Roborock vacuum integration, 1 workload, new since 2026-12-08 audit | — |
| `sbx-probe`, `user-alice`, `user-bob` | 🧪 per-user sandbox prototype namespaces (Tier S1: quota, LimitRange, CiliumNetworkPolicy, RBAC, SSO) | sandbox pattern docs, card `aba310a5` |
| `security` | Wazuh + Falco + Suricata; Trivy HelmRelease with no pods | [security.md](../namespaces/security.md) |
| `shop` | `dopamine-shop`, new since last audit | [shop.md](../namespaces/shop.md) |
| `supabase` | 10 components via HelmRelease, new since last audit | [supabase.md](../namespaces/supabase.md) |
| `toolbox` | no workloads, but **keep**: hosts shared build secrets/configs (`ghcr-config` sops secret used by user-invite, `cadam-*` build artifacts) | [toolbox.md](../namespaces/toolbox.md) |
| `traefik` | edge | [traefik.md](../namespaces/traefik.md) |
| `velero` | backups | [velero.md](../namespaces/velero.md) |
| `webapps` | 19 workloads | [webapps.md](../namespaces/webapps.md) |

**Namespaces that no longer exist** but still appear in old prose: `affine`, `bitwarden`, `email`, `homepage`, `landing`, `llm`, `spotweb`, `torrent`. Deleted 2027-01-02 as dead husks: `cms` (`cms.becklab.cloud` is served by `webapps/directus`), `nvidia` (device plugin runs in `kube-system`), `trivy-system` (Trivy operator lives in `security`). Do not add them back to any page.

---

## System Namespaces

### `flux-system`

Flux CD controllers and GitOps configuration. Self-managing — Flux manages its own manifests.

| Service | Purpose |
|---------|---------|
| Flux controllers | Core GitOps reconciliation engine |
| ConfigMap `beck-cloud-config` | Variable substitution (domain, versions, IPs) |
| GitRepository `beck-cloud` | Source reference to GitHub repo |

### `cert-manager`

TLS certificate management via Let's Encrypt.

| Service | Purpose |
|---------|---------|
| cert-manager | Automatic certificate provisioning and renewal |

### `cert-manager-config`

ClusterIssuer definitions for Let's Encrypt production and staging.

### `kube-system`

K3s core system components (managed by K3s, not Flux).

| Service | Purpose |
|---------|---------|
| Cilium | eBPF CNI, network policies, service mesh |
| CoreDNS | Cluster-internal DNS resolution |
| Metrics server | Resource usage metrics for HPA |
| local-path-provisioner | Dynamic PVC provisioning on host filesystem |

---

## Application Namespaces

### `traefik`

Edge reverse proxy and load balancer. All external traffic enters here.

| Service | Purpose |
|---------|---------|
| Traefik v3.4.3 | Ingress controller, TLS termination, routing |
| Dashboard | Internal Traefik admin UI |
| Middlewares | SSO chains, Crowdsec bouncer, rate limiting |

### `identity`

Authentication, authorization, and user management.

| Service | Purpose |
|---------|---------|
| Keycloak 26.0 | Identity provider, OAuth2/OIDC SSO |
| LLDAP | Lightweight LDAP directory |
| oauth2-proxy (×2) | Admin chain and media chain SSO gateways |
| Redis | Session/cache backend for Keycloak |
| Logout page | Custom SSO logout handler |
| SSO redirect | Centralized SSO redirect service |
| Postfix relay | Email notifications for password resets, etc. |

### `security`

Security monitoring and vulnerability scanning.

| Service | Purpose |
|---------|---------|
| Wazuh | SIEM, log analysis, intrusion detection |
| Trivy Operator | Container image and filesystem vulnerability scanning |
| Suricata | Network intrusion detection (IDS) |
| Falco | Runtime security monitoring (defined, deployment varies) |

### `crowdsec`

Cloud-native WAF and threat intelligence.

| Service | Purpose |
|---------|---------|
| Crowdsec LAPI | Central decision engine and log collection |
| Traefik Bouncer | Middleware that blocks IPs flagged by Crowdsec |

### `monitoring`

Observability and metrics.

| Service | Purpose |
|---------|---------|
| Prometheus | Metrics collection and storage |
| Grafana | Dashboards and visualization |
| Hubble | Cilium network observability UI |

### `media`

Media server and download management stack.

| Service | Purpose |
|---------|---------|
| Jellyfin | Media streaming server |
| Jellyseerr | Media request/discovery interface |
| Sonarr | TV show management and downloading |
| Radarr | Movie management and downloading |
| Prowlarr | Indexer management (shared by Sonarr/Radarr) |
| Bazarr | Subtitle management |
| qBittorrent + Gluetun | Torrent downloading with VPN tunnel |
| SABnzbd | NZB downloading |
| nzbget | Alternative NZB downloader |
| Tdarr | Media transcoding/optimization |
| Homebox | Digital asset/potion management |
| MariaDB | Database for media apps |

### `webapps`

User-facing web applications.

| Service | Purpose |
|---------|---------|
| Affine | Collaborative wiki/note-taking |
| Bitwarden BSM | Password vault |
| Directus | Headless CMS |
| Home Assistant | Home automation |
| Homepage | Dashboard/service launcher |
| Landing page | BeckCloud public-facing website |
| Silex | Static site generator (feeds landing page) |
| OpenClaw | AI assistant platform |

### `velero`

Backup and disaster recovery.

| Service | Purpose |
|---------|---------|
| Velero | Kubernetes backup/restore engine |
| MinIO | Object storage for Velero backups |

### `opennebula`

Hypervisor management UI.

| Service | Purpose |
|---------|---------|
| Sunstone | OpenNebula web dashboard (proxy) |

### `gaming`

Gaming infrastructure.

| Service | Purpose |
|---------|---------|
| Crafty Controller | Minecraft server management |

### `3dprinting`

3D printing management stack.

| Service | Purpose |
|---------|---------|
| Manyfold | Print library management |
| FDM Monster | Slicer and print profiles |
| Spoolman | Filament inventory tracking |
| OrcaSlicer | Cloud-based slicing |
| BumpMesh | Mesh generation tool |

### `gridspace`

Custom 3D design tools.

| Service | Purpose |
|---------|---------|
| Gridspace apps | 3D modeling and design tools |
| Kiri:moto | Parametric jewelry design |
| Mesh Tool | Mesh processing |
| Void:Form | 3D form generation |

### `micro`

BeckCloud Micro — **19 Deployments** (not 13) exposed to the internet under `*.tools.becklab.cloud`, plus a hub. Full routing table: [micro.md](../namespaces/micro.md).

| Service | Purpose |
|---------|----------|
| tools-hub-service | Launcher/hub at `tools.becklab.cloud` |
| status-page-service | `tools.becklab.cloud/status` |
| auth-micro | JWT/API key validation (Go, <5MB) |
| hash-service | Hash generation (SHA-256, MD5, etc.) |
| short-service | URL shortener |
| base64-service | Base64 encode/decode |
| markdown-service | Markdown/Pandoc conversion |
| resize-service | Image resize (libvips) |
| cron-service | Scheduled jobs |
| dns-service | DNS monitoring |
| webhook-service | Webhook relay |
| fmt-service | YAML/JSON formatting |
| qr-service | QR code generation |
| editor-service + `editor-frontend-service` | Image editor (browser-facing) |
| beckflow-service + `beckflow-frontend-service` | Workflow orchestration (browser-facing) |
| knit-studio-service | Knit Studio web suite |
| knitting-slicer-service | Knitting chart slicer (`knit.tools…`) |
| pricing-service | Pricing calculator |
| echo-service | Echo/debug endpoint |

Naming gotcha: Deployments drop the `-service` suffix their Services carry (`tools-hub` → `tools-hub-service`), and the two `*-frontend-service` Services are backed by pods owned by other Deployments. Resolve selectors with `kubectl get svc -n micro <name> -o jsonpath='{.spec.selector}'`.

**Security:** Rate limiting per service, CORS for browser services, auth middleware for paid tier, IP whitelist for admin. Request size limits apply. Shared 10 GiB PVC. 4 CPU / 2 GiB resource quota. *(Re-verify these quota/limit claims against `kubectl get resourcequota,limitrange -n micro` before quoting them — they were not re-checked on 2026-12-08.)*

---

## Not Kubernetes namespaces — Flux manifest directories

These are directories under `flux/infrastructure/`. They apply cluster-scoped objects and are **not** visible in `kubectl get ns`:

| Directory | What it applies |
|---|---|
| `rbac/` | Cluster-level RBAC roles and bindings |
| `sources/` | HelmRepository/HelmRelease source definitions |
| `configs/` | Cluster-wide configuration (StorageClasses, CoreDNS) |
| `controllers/` | Infrastructure controllers (Cilium HelmRelease, NVIDIA device plugin) |
| `csi-snapshotter/` | VolumeSnapshotClass definitions — **commented out** of `flux/infrastructure/kustomization.yaml` ("can likely be deleted") |

See `docs/reference/flux-structure.md` for what is actually applied and what sits commented.

---

## Flux Apps Namespace (`flux/apps/`)

User-facing apps managed separately from infrastructure with a 5-minute sync interval.

| Service | Purpose |
|---------|---------|
| user-invite | User provisioning/invitation app |
| toolbox | ⚠️ Kaniko build containers **never deployed** — namespace empty, `build-dashboard/` unreferenced ([toolbox.md](../namespaces/toolbox.md)) |
| cadam | CADAM app manifests (deployed; `cadam.becklab.cloud`) |
| manyfold/, webapps/ | Present on disk; check `flux/apps/kustomization.yaml` before assuming they apply |
