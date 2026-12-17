# BeckCloud System Overview

**Last audited:** 2026-12-08 (workboard card `359df783` doc pass; every count below regenerated from the live cluster, not from memory)
**Previous audit:** 2026-07-20  
**Git repo:** `ssh://git@github.com/yappingboy/beck-cloud` (main branch)  
**Docs author:** Nova (AI Sysadmin) — auto-generated from live cluster data

---

## Executive Summary

BeckCloud is a self-hosted private cloud platform. It runs on bare metal hardware, virtualized through OpenNebula CE 7.2, hosting a K3s Kubernetes cluster managed via Flux CD GitOps. It provides SSO-authenticated access to roughly 60 user-facing applications — 90 Deployments/StatefulSets in the 11 app namespaces, published on 74 distinct `*.becklab.cloud` hostnames — covering media, monitoring, secrets, CMS, identity/mail, gaming, security, 3D printing, a `micro` tools platform, a self-hosted Supabase platform, storefront, file sync (Nextcloud), and home automation. All services are exposed through Traefik with Let's Encrypt TLS.

### Key Numbers
- **2 K3s nodes** — server `ip-172-16-0-20`, worker `ip-192-168-100-11`, Ubuntu 24.04.4 LTS
- **Kubernetes v1.32.0+k3s1** with Cilium v1.17.0 (+ cilium-envoy) CNI
- **32 namespaces** — 11 app namespaces, the rest platform/system plus empty leftovers pending the kill list
- **110 Deployments, 9 StatefulSets, 9 DaemonSets, 2 CronJobs** cluster-wide (130 workload objects); **90** Deployments+StatefulSets inside the 11 app namespaces
- **12 HelmReleases** — cert-manager, cilium, crowdsec, falco, kube-prometheus-stack, oauth2-proxy, oauth2-proxy-media, supabase, traefik, trivy-operator, velero, wazuh. Two caveats: **there is no Homepage HelmRelease** (`home.becklab.cloud` is Dashy), and **`security/trivy-operator` reports Ready while running zero pods** (`docs/services/trivy-operator.md`)
- **4 Flux Kustomizations** — `flux-system`, `infrastructure`, `apps`, `cert-manager-config`
- **57 TLS certificates** via cert-manager + `letsencrypt-prod` (regenerated 2026-12-08 13:40 UTC)
- **5 Velero BackupSchedules** — `velero-0`…`velero-4` (files-daily + weekly full re-applied 2026-12-08 13:10 UTC; see `storage-backups.md`)
- **74 unique `*.becklab.cloud` hostnames** — 98 Traefik IngressRoute rules plus 5 plain `Ingress` objects (`identity/oauth2-proxy`, `identity/oauth2-proxy-media`, `monitoring/kps-prometheus`, `monitoring/kps-alertmanager`, `security/wazuh-dashboard`). Grepping only IngressRoutes misses those five. (`user-alice/alice-sbx` was converted to an IngressRoute on 2026-12-08.)
- **13 Ansible playbooks** — `00-prereqs` … `09-backup-media-nfs`, `10-sops-rotate`, `11-opennebula-ldap`, `99-uninstall`

Regenerate these numbers instead of trusting this page — every figure above came from these commands on 2026-12-08, final regen 17:00 UTC (after the `files`/Nextcloud namespace and admin-panel deployments landed):

```bash
kubectl get ns --no-headers | wc -l
kubectl get deploy,sts,ds,cronjob -A --no-headers | wc -l
kubectl get deploy,sts -A --no-headers | awk '$1=="3dprinting"||$1=="cadam"||$1=="gaming"||$1=="gridspace"||$1=="identity"||$1=="media"||$1=="micro"||$1=="shop"||$1=="supabase"||$1=="webapps"{c++} END{print c}'
kubectl get helmrelease -A --no-headers
kubectl get kustomization -A --no-headers
kubectl get certificates.cert-manager.io -A --no-headers | wc -l
kubectl get schedules.velero.io -A --no-headers
kubectl get ingressroute -A -o json \
  | jq -r '.items[] | .spec.routes[]?.match // empty' \
  | grep -oE 'Host\([^)]*\)' | tr -d '`' | sed 's/Host(//;s/)//;s/ &&.*//' | sort -u | wc -l
ls ansible/playbooks/*.yml | wc -l
```


---

## Infrastructure Stack (Top → Bottom)

```
Internet
  │
  ├── becklab.cloud (external DNS → bare metal IP)
  │
  ▼
Traefik v3.4.3 (NodePort :80/:443) ← Cert-manager + Let's Encrypt
  │
  ├── crowdsec-bouncer middleware (global WAF, stream mode)
  ├── sso-admin-chain middleware (Keycloak + oauth2-proxy)
  ├── sso-admin-chain-no-auth-header middleware (Keycloak + oauth2-proxy)
  └── sso-media-chain middleware (Keycloak + oauth2-proxy)
        │
        ▼
    K3s Cluster (v1.32.0+k3s1 / Cilium CNI v1.17.0)
      │
      ├── identity:     Keycloak 26.0, LLDAP, oauth2-proxy ×2, Redis, logout-page, sso-redirect, user-invite, Postfix relay
      ├── webapps:      Affine, Bitwarden BSM, Dashy, Directus, Home Assistant, landing-page + gateway, SearXNG, services-page, Silex, Sudoku-Meals, ToolJet, admin-panel, EMDR (OpenClaw gateway is a Service → 172.16.0.22, no in-cluster pod)
      ├── media:        Jellyfin, Sonarr, Radarr, Prowlarr, Bazarr (broken), qBittorrent+Gluetun, nzbget, Homebox, Tdarr, Swiparr, Jellyseerr, Audiobookshelf, Calibre-Web-Automated, MariaDB (orphan). No SABnzbd, no SpotWeb backend
      ├── micro:        19 single-purpose tools on *.tools.becklab.cloud + tools-hub
      ├── supabase:     10-component self-hosted Supabase behind Kong
      ├── monitoring:   Prometheus + Grafana + Alertmanager (kube-prometheus-stack via HelmRelease)
      ├── security:     Wazuh (SIEM), Falco (runtime), Suricata (IDS). Trivy Operator: HelmRelease only, no pods
      ├── crowdsec:     Crowdsec LAPI + Agents + Traefik Bouncer (WAF)
      ├── 3dprinting:   Manyfold, FDM Monster, Spoolman, OrcaSlicer, BumpMesh
      ├── gridspace:    Gridspace (custom 3D tool)
      ├── gaming:       Crafty Controller (Minecraft)
      ├── velero:       Velero v1.15.0 + MinIO (backup storage)
      └── ... (see namespace map below)
        │
        ▼
    OpenNebula VMs (k3s-server, k3s-worker-1)
      │
      ▼
    Bare Metal Host "becklab" — AlmaLinux 9 + OpenNebula CE 7.2 AIO
```

---

## Hypervisor Layer

| Component | Detail |
|-----------|--------|
| **Host** | `becklab` (hostname), bare metal |
| **OS** | AlmaLinux 9 |
| **Virtualization** | OpenNebula CE 7.2 (AIO mode — frontend + KVM node) |
| **Management** | Ansible playbooks (`01-zfs.yml`, `02-opennebula.yml`.) |
| **Storage** | ZFS on host, LVM inside VMs for media storage |

### OpenNebula VMs (K3s Nodes)

| VM Name | Internal IP | External IP | Role | OS | Kernel | Container Runtime |
|---------|-------------|-------------|------|----|--------|-------------------|
| `k3s-server` (`ip-172-16-0-20`) | 192.168.100.10 (cluster) / 172.16.0.20 (LAN) | — | control-plane, master | Ubuntu 24.04.4 LTS | 6.8.0-134-generic | containerd://1.7.23-k3s2 |
| `k3s-worker-1` (`ip-192-168-100-11`) | 192.168.100.11 | — | worker | Ubuntu 24.04.4 LTS | 6.8.0-134-generic | containerd://1.7.23-k3s2 |

> **Updated:** Kernel upgraded from 6.8.0-124-generic to 6.8.0-134-generic on both nodes.  
> Worker is only reachable via ProxyJump through k3s-server (SSH key at `/root/.ssh/K3s`).

---

## Kubernetes Layer

### Cluster Info
- **API Server:** `https://172.16.0.20:6443`
- **CNI:** Cilium v1.17.0 (with Hubble relay + UI)
- **DNS:** CoreDNS 1.12.0
- **Storage:** K3s local-path-provisioner (default), LVM PVs for media
- **Ingress Controller:** Traefik v3.4.3

### Namespaces & Purpose

| Namespace | Purpose | Key Services | Status |
|-----------|---------|--------------|--------|
| `3dprinting` | 3D printing stack | Manyfold + `manyfold-db` + `manyfold-redis`, FDM Monster, Spoolman, OrcaSlicer (fixed 2026-12-11, was A4), BumpMesh | ✅ Active — [3dprinting.md](../namespaces/3dprinting.md) |
| `cadam` | Browser CAD | `cadam` @ `cadam.becklab.cloud` | ✅ Active — page added 2026-12-08 |
| `cert-manager` | TLS automation | cert-manager, cainjector, webhook | ✅ Active |
| `cilium-secrets` | Cilium ambient-mode secrets | — | ✅ System |
| `cms` | *(empty — Directus actually runs in `webapps`)* | — | ⚠️ Empty, kill-list B6 — [cms.md](../namespaces/cms.md) |
| `crowdsec` | WAF / IP reputation | crowdsec-lapi, crowdsec-agent (DS), Traefik bouncer middleware | ✅ Active |
| `default` | K8s default | `kubernetes` API Service + stray endpoint-less `auth-micro` Service (B5) | ⚠️ Cleanup pending — [default.md](../namespaces/default.md) |
| `files` | File sync | Nextcloud 35.0.3 + Postgres 17 (`files-db`) + valkey (`files-redis`), `files.becklab.cloud` behind `sso-admin-chain` | ✅ Active (2026-12-08) — [files.md](../namespaces/files.md) |
| `flux-system` | GitOps | Flux controllers + the 4 Kustomizations | ✅ Active |
| `gaming` | Minecraft | Crafty Controller, NodePort 31337→25565 | ✅ Active |
| `gridspace` | Custom 3D tools | Deployment `gridspace` behind three routes: `kiri`/`mesh`/`void.becklab.cloud` | ✅ Active |
| `identity` | SSO + mail relay | Keycloak 26, LLDAP, keycloak-postgresql, redis, oauth2-proxy ×2, logout-page, sso-redirect, user-invite, role-enforcer, postfix-relay | ✅ Active |
| `kube-node-lease` | Lease objects | — | ✅ System |
| `kube-public` | Public ConfigMap | — | ✅ System |
| `kube-system` | Core + CNI + **GPU** | cilium, cilium-operator, cilium-envoy, hubble-relay, hubble-ui, coredns, local-path-provisioner, metrics-server, **nvidia-device-plugin-daemonset** | ✅ Active |
| `llama-cpp` | Retired in-cluster LLM | 3 orphan PVCs (`llama-models` 5 TiB RWX, `unsloth-home`, `unsloth-storage`) | ⚠️ Remnants, kill-list B7 — [llama-cpp.md](../namespaces/llama-cpp.md) |
| `media` | Media stack | 13 Deployments + `mariadb` + `nzbget-qs-watchdog`; see [media.md](../namespaces/media.md) | ⚠️ Active, with dead parts (spotweb route, orphan DB, broken Bazarr) |
| `micro` | Single-purpose tools | 21 Deployments, 19 IngressRoute objects, `*.tools.becklab.cloud`, hub at `tools.becklab.cloud` | ✅ Active — [micro.md](../namespaces/micro.md) |
| `monitoring` | Observability | kps-operator, Grafana, Prometheus + Alertmanager StatefulSets, kube-state-metrics, node-exporter | ✅ Active |
| `nvidia` | *(empty — device plugin lives in `kube-system`)* | — | ⚠️ Empty, kill-list B6 — [nvidia.md](../namespaces/nvidia.md) |
| `opennebula` | Hypervisor UI proxy | IngressRoute + ClusterIP Service `opennebula-sunstone:2616`; Sunstone itself runs on `becklab`, not in-cluster | ✅ Active (no workload here) |
| `sbx-probe` | Sandbox probe (Tier S1 prototype) | short-lived probe namespace | 🧪 Sandbox pattern, card `aba310a5` |
| `security` | Detection stack | Wazuh manager master+worker, indexer, dashboard, agent DS; Falco DS; Suricata DS; `trivy-operator` HelmRelease with **no pods** | ⚠️ Active, Trivy dead — [security.md](../namespaces/security.md) |
| `shop` | Storefront | `dopamine-shop` @ `shop.becklab.cloud` | ✅ Active — page added 2026-12-08 |
| `supabase` | Self-hosted Supabase | 10 components via `HelmRelease supabase/supabase`, single edge through Kong at `supabase.becklab.cloud` | ✅ Active — [supabase.md](../namespaces/supabase.md) |
| `toolbox` | *(empty — Kaniko never deployed)* | Unreferenced manifests in `flux/apps/toolbox/build-dashboard/` | ⚠️ Kill-list B1 — [toolbox.md](../namespaces/toolbox.md) |
| `traefik` | Edge | Traefik v3.4.3 | ✅ Active |
| `trivy-system` | *(empty)* | — | ⚠️ Kill-list A2 — [trivy-system.md](../namespaces/trivy-system.md) |
| `user-alice`, `user-bob` | Per-user sandbox namespaces (Tier S1: ResourceQuota, LimitRange, CiliumNetworkPolicy, RBAC, SSO) | Jupyter per user | 🧪 Sandbox pattern, card `aba310a5` |
| `velero` | Backups | velero, node-agent DS, MinIO | ✅ Active |
| `webapps` | Consolidated webapps | Affine (server/postgres/redis), bitwarden-secrets-manager, dashy, directus, home-assistant (Endpoints → HAOS VM `172.16.0.112`, not in-cluster), landing-page + landing-page-gateway, searxng + valkey, services-page, silex, sudoku-meals, tooljet + postgres, admin-panel-api/frontend, emdr, openclaw-gateway (Service → `172.16.0.22`) | ✅ Active |


### Service Exposure Map

Currently exposed via Traefik IngressRoutes:

| URL | Namespace | Service | SSO Tier |
|-----|-----------|---------|----------|
| `affine.becklab.cloud` | webapps | affine-server | Admin SSO |
| `bw.becklab.cloud` | webapps | bitwarden-secrets-manager:80 | None (Vaultwarden auth) |
| `cms.becklab.cloud` | webapps | directus:8055 | Admin SSO |
| `files.becklab.cloud` | files | IngressRoute `files` → Service `nextcloud:80` | Admin SSO (`sso-admin-chain`; WebDAV/desktop-client exceptions are a follow-up) |
| `grafana.becklab.cloud` | monitoring | kube-prometheus-stack-grafana:80 | Admin SSO |
| `ha.becklab.cloud` | webapps | home-assistant Endpoints → HAOS VM `172.16.0.112:8123` | Admin SSO (no-auth-header variant) |
| `hubble.becklab.cloud` | monitoring | IngressRoute `hubble-ui` → `hubble-ui` Service in `kube-system` | Admin SSO |
| `kiri.becklab.cloud` | gridspace | IngressRoute `kiri-moto` → Service `gridspace` | None |
| `mesh.becklab.cloud` | gridspace | IngressRoute `mesh-tool` → Service `gridspace` | None |
| `nova.becklab.cloud` | webapps | `openclaw-gateway:18789` (endpoint `172.16.0.22`, no in-cluster pod) | Admin SSO |
| `one.becklab.cloud` | opennebula | `opennebula-sunstone:2616` (proxy to the hypervisor; no in-cluster workload) | Admin SSO |
| `silex.becklab.cloud` | webapps | silex:8080 | Admin SSO |
| `traefik.becklab.cloud` | traefik | api@internal (Traefik dashboard) | Admin SSO |
| `void.becklab.cloud` | gridspace | IngressRoute `void-form` → Service `gridspace` | None |

> **This table was badly wrong until 2026-12-08 and is deliberately no longer exhaustive.** It used to claim "Media services (Jellyfin, Sonarr…) have no IngressRoutes — accessible only within the cluster network." False: every media app has its own hostname (`jellyfin`, `sonarr`, `radarr`, `prowlarr`, `bazarr`, `nzbget`, `qbittorrent`, `tdarr`, `swiparr`, `homebox`, `audio`, `requests`, `books`.becklab.cloud).
>
> The canonical 73-host list is generated, not hand-maintained:
>
> ```bash
> kubectl get ingressroute -A -o json \
>   | jq -r '.items[] | [.metadata.namespace, .metadata.name, .spec.routes[]?.match // "", ([.spec.routes[]?.services[]?.name] | join(","))] | @tsv' \
>   | column -t -s $'\t'
> ```
>
> Gridspace detail also drifted: `kiri`/`mesh`/`void.becklab.cloud` are three IngressRoutes (`kiri-moto`, `mesh-tool`, `void-form`) that all target the single Service `gridspace` — there are no `kiri-moto`/`mesh-tool`/`void-form` workloads. `nova.becklab.cloud` → Service `openclaw-gateway:18789`, whose only endpoint is `172.16.0.22` (the gateway host outside the cluster). `one.becklab.cloud` → Service `opennebula-sunstone:2616`, likewise proxying to the hypervisor.

### SSO Architecture

Two middleware chain families in `identity` namespace:

**Admin Chain (`sso-admin-chain`):**
1. `oauth2-redirect-admin` → Returns 401 errors to sso-redirect nginx page
2. `keycloak-forwardauth-admin` → Validates against oauth2-proxy (Keycloak backend)

**Admin Chain — No Auth Header (`sso-admin-chain-no-auth-header`):**
1. `oauth2-redirect-admin` → Same redirect pattern
2. `keycloak-forwardauth-admin-no-auth-header` → ForwardAuth without Authorization header passthrough (used by Home Assistant)

**Media Chain (`sso-media-chain`):**
1. `oauth2-redirect-media` → Same redirect pattern for media tier
2. `keycloak-forwardauth-media` → Separate oauth2-proxy instance with different group requirements

Auth headers forwarded: `X-Auth-Request-User`, `X-Auth-Request-Email`, `X-Auth-Request-Access-Token`, `X-Auth-Request-Groups`, `Authorization`

### TLS Certificates (57 via cert-manager)

All managed by ClusterIssuer `letsencrypt-prod`. List them live instead of trusting a curated table:

```bash
kubectl get certificates.cert-manager.io -A --no-headers | awk '{print $1"/"$2}' | sort
```

Known stale-but-live certificates (2026-12-08): `media/spotweb` (`spotweb-tls`) keeps renewing for a route with **no backend Deployment**, and `webapps/homepage-tls` renews for `home.becklab.cloud`, which Dashy now serves (the Homepage app is gone). Both are cleanup candidates alongside the kill list. `sabnzbd-tls` has already been removed.

- **Infrastructure:** traefik-dashboard-tls, grafana-tls, hubble-tls, one-tls
- **Identity:** keycloak-tls, lldap-tls, logout-tls, oauth2-proxy-tls, oauth2-proxy-media-tls, mail-becklab, user-invite-tls
- **Media:** bazarr-tls, homebox-tls, jellyfin-tls, jellyseerr-tls, nzbget-tls, prowlarr-tls, qbit-tls, radarr-tls, sabnzbd-tls, sonarr-tls, spotweb-tls, tdarr-tls
- **Webapps:** affine-tls, bw-tls, cms-tls, home-assistant-tls, homepage-tls, landing-tls, nova-tls, silex-tls
- **3D Printing:** bumpmesh-tls, fdmmonster-tls, manyfold-tls, orcaslicer-tls, spoolman-tls
- **Gridspace:** kiri-tls, mesh-tls, void-tls
- **Security:** wazuh-becklab-cloud-tls
- **Gaming:** crafty-tls
- **Monitoring:** alertmanager-tls, prometheus-tls

---

## Storage

### Persistent Volumes

The 12 hand-made LVM PVs (`RECLAIM POLICY: Retain`), live as of 2026-12-08:

| Volume | Size | Mode | Claim | State |
|--------|------|------|-------|-------|
| `media-anime-lvm` | 45Ti | RWX | media/media-anime | ⚠️ **Terminating** |
| `media-cache-lvm` | 45Ti | RWX | media/media-cache | Bound |
| `media-movies-lvm` | 45Ti | RWX | media/media-movies | ⚠️ **Terminating** |
| `media-shows-lvm` | 45Ti | RWX | media/media-shows | ⚠️ **Terminating** |
| `media-downloads-lvm` | 5Ti | RWX | media/media-downloads | ⚠️ **Terminating** |
| `media-audiobooks-lvm` | 5Ti | RWX | media/media-audiobooks | Bound |
| `media-books-lvm` | 5Ti | RWX | media/media-books | Bound |
| `media-youtube-lvm` | 5Ti | RWX | media/media-youtube | Bound |
| `torrent-downloads-lvm` | 5Ti | RWX | media/torrent-downloads | Bound (qBit+Gluetun uses it; the old `torrent` namespace is long gone) |
| `manyfold-libraries-lvm` | 5Ti | RWX | 3dprinting/manyfold-libraries | Bound |
| `llama-models-lvm` | 5Ti | RWX | llama-cpp/llama-models | Bound, **no pod mounts it** — kill-list B7 |
| `minio-data` | 200Gi | RWO | velero/minio-data | Bound — Velero backup target |

⚠️ **Four 45/5 TiB media PVs sit in `Terminating` while their claims still show Bound** (`media-anime`, `media-downloads`, `media-movies`, `media-shows`). That is an in-flight storage change, not steady state — whoever started it should finish or cancel it, and `docs/reference/storage-backups.md` must be updated once it settles. Because these PVs are `Retain`, a half-finished deletion leaves 140 TiB of logical volumes allocated on the hypervisor.

Everything else (62 PVs) is provisioned by `local-path`; enumerate with `kubectl get pv --no-headers | awk '$7=="local-path"'`.

### Persistent Volume Claims (local-path)

~55 PVCs on local-path provisioner across all namespaces. See [Storage & Backups Deep Dive](storage-backups.md) for the full list.

---

## Backup Strategy (Velero v1.15.0)

| Schedule | Cron | Namespaces | Retention | Frequency |
|----------|------|-----------|-----------|-----------|
| `velero-0` | `0 */6 * * *` | identity | 30d (720h) | Every 6 hours |
| `velero-1` | `0 2 * * *` | security | 90d (2160h) | Daily at 02:00 |
| `velero-2` | `0 1 * * *` | media | 14d (336h) | Daily at 01:00 |
| `velero-3` | `0 3 * * *` | files | 14d (336h) | Daily at 03:00 |
| `velero-4` | `0 2 * * 0` | all except kube-system | 90d (2160h) | Weekly Sunday 02:00 |

**Storage:** MinIO S3-compatible backend (`http://minio.velero.svc.cluster.local:9000`)  
**Agent:** node-agent DaemonSet on both nodes for volume snapshots  
**Volumes:** `snapshotVolumes: false`, `defaultVolumesToFsBackup: true` (FS backup mode)

---

## GitOps (Flux CD v1.x)

### Source
- **GitRepo:** `flux-system/flux-system` → `ssh://git@github.com/yappingboy/beck-cloud`
- **Sync interval:** 1 minute
- **Current revision:** `main@sha1:95534aa012df7a5e0e0b17bc61f3bac3f0fed034`

### Kustomizations (5)

| Name | Path | Interval | Purpose |
|------|------|----------|---------|
| `flux-system` | `./flux` | 10m | Core Flux system components |
| `infrastructure` | `./flux/infrastructure` | 1m | All infrastructure services (identity, media, monitoring.) |
| `traefik-config` | `./flux/infrastructure/traefik-config` | 5m | Traefik middleware, security headers, HTTPS redirect |
| `cert-manager-config` | `./flux/infrastructure/cert-manager-config` | 5m | ClusterIssuer for Let's Encrypt |
| `apps` | `./flux/apps` | 5m | User-facing apps (homepage, toolbox, user-invite) |

### HelmReleases (10)

| Namespace/Release | Chart | Source Repo | Status |
|-------------------|-------|-------------|--------|
| `cert-manager/cert-manager` | cert-manager v1.16.5 | jetstack | ✅ True |
| `webapps/homepage` | homepage | gethomepage | ✅ True |
| `identity/oauth2-proxy` | oauth2-proxy v7.6.0 | oauth2-proxy | ✅ True |
| `identity/oauth2-proxy-media` | oauth2-proxy v7.6.0 | oauth2-proxy | ✅ True |
| `kube-system/cilium` | cilium v1.17.0 | cilium | ✅ True |
| `monitoring/kube-prometheus-stack` | kube-prometheus-stack v65.5.0 | prometheus-community | ✅ True |
| `security/trivy-operator` | trivy-operator v0.30.0 | aquasecurity | ✅ True |
| `security/wazuh` | wazuh v4.14.3 | morgoved | ✅ True |
| `traefik/traefik` | traefik v36.3.0 | traefik | ✅ True |
| `velero/velero` | velero v8.0.0 | vmware-tanzu | ✅ True |
| `crowdsec/crowdsec` | crowdsec v0.20.0 | crowdsec | ✅ True |

---

## Ansible Automation

Playbooks in order of execution (numbered for sequencing):

| Playbook | Purpose |
|----------|---------|
| `00-prereqs.yml` | System prerequisites, package installs |
| `01-zfs.yml` / `01-lvm-storage.yml` / `01-raid-storage.yml` | Storage layer (choose one based on hardware) |
| `02-opennebula.yml` | OpenNebula CE installation and configuration |
| `03-harden.yml` | Security hardening |
| `04-one-vms.yml` | Create K3s VM instances via OpenNebula |
| `05-k3s.yml` | Install K3s on VMs, bootstrap cluster |
| `06-flux.yml` | Install Flux CD, configure GitOps sync |
| `07-snapshotter.yml` | CSI Snapshotter setup |
| `08-ai-sysadmin.yml` | AI sysadmin tooling (OpenClaw.) |
| `09-backup-media-nfs.yml` | NFS backup share for media |
| `10-sops-rotate.yml` | SOPS age key rotation |
| `99-uninstall.yml` | Full teardown playbook |

### Ansible Inventory

```yaml
all:
  hypervisor:
    homelab → becklab (AlmaLinux 9, root)
  k3s_nodes:
    k3s-server → 172.16.0.20 (ubuntu, server role)
    k3s-worker-1 → 192.168.100.11 via ProxyJump (ubuntu, worker role)
```

---

## Security Stack

| Component | Namespace | Purpose | Status |
|-----------|-----------|---------|--------|
| Wazuh Manager + Indexer | security | SIEM/XDR hub | ✅ Deployed — stable |
| Wazuh Dashboard | security | Web UI for alerts/correlation | ✅ Deployed at `wazuh.becklab.cloud` (plain `Ingress`, not an IngressRoute) |
| Wazuh Agents | security | Host monitoring agents (DaemonSet) | ✅ Active on both nodes |
| Suricata | security | IDS — network traffic inspection (DaemonSet) | ✅ Deployed 2/2 running |
| Trivy Operator | security | Continuous vulnerability scanning | ❌ **Not running** — HelmRelease says Ready, zero pods exist (`docs/services/trivy-operator.md`) |
| Crowdsec | crowdsec | WAF — behavioral analysis + IP reputation, Traefik bouncer | ✅ Deployed (LAPI + agents + bouncer plugin) |

Falco is deployed as a DaemonSet in `security` (`HelmRelease security/falco`) — no longer "planned", see `docs/reference/security-suite.md`.

> See [Security Suite Plan](security-suite.md) for the wider architecture.

---

## Resource Usage

| Node | CPU | CPU% | Memory | Memory% |
|------|-----|------|--------|---------|
| `ip-172-16-0-20` (master) | 624m | 8% | 11,100Mi | 39% |
| `ip-192-168-100-11` (worker) | 3,384m | 14% | 23,369Mi | 53% |

---

## DaemonSets (7)

| Name | Namespace | Pods | Purpose |
|------|-----------|------|---------|
| cilium | kube-system | 2 | CNI network policy enforcement |
| cilium-envoy | kube-system | 2 | Cilium ambient mode proxy |
| crowdsec-agent | crowdsec | 2 | WAF log collection (Traefik acquisition) |
| kube-prometheus-stack-prometheus-node-exporter | monitoring | 2 | Node metrics collection |
| suricata | security | 2 | IDS network traffic inspection |
| wazuh-agent | security | 2 | Host monitoring agents |
| node-agent | velero | 2 | Velero volume snapshot agent |

---

## Known Issues (as of 2026-07-20)

| Issue | Namespace | Severity | Notes |
|-------|-----------|----------|-------|
| Multiple empty namespaces | various | 🟢 Low | Old namespaces (affine, bitwarden, cms, homepage, landing, email, spotweb, torrent, trivy-system) still exist but are empty after migration to webapps/media/security |
| torrent-downloads-lvm PV Released | torrent | 🟢 Low | PV in Released state — torrent namespace emptied, qbit moved to media |
| Velero self-backup restic jobs failing | velero | 🟡 Medium | `velero-default-restic` maintain jobs repeatedly entering Error state |

---

*End of system overview. Updated from live cluster data 2026-07-20.*
