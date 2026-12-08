# BeckCloud — Private Cloud Platform

A production-grade homelab running on bare-metal hardware, virtualized through OpenNebula, hosting K3s Kubernetes with ~60 user-facing applications (90 app workloads, 74 public hostnames) managed entirely via Flux CD GitOps.

**Built by one. Running for all.**

---

## Filing System

Please review docs/FILING-SYSTEM.md for specific naming conventions and templates.

---


## Architecture at a Glance

```
Bare Metal (AlmaLinux 9)
  → RAID6 (14× 6TB SAS, ~78TB) + LVM
    → OpenNebula 7.2 (KVM hypervisor)
      → K3s v1.32 + Cilium (2 VMs: 1 master, 1 worker)
        → Flux CD GitOps → 90 app workloads in 11 app namespaces (32 namespaces total)
```

## Key Numbers

Measured against the live cluster on **2026-12-08**. These numbers drift every release — regenerate them with the commands in [System Overview](docs/reference/system-overview.md#key-numbers) rather than editing them from memory.

| Metric | Value |
|--------|-------|
| Kubernetes | v1.32.0+k3s1 with Cilium v1.17.0 CNI, 2 nodes (server + worker), Ubuntu 24.04.4 |
| Namespaces | 32 total; 11 host applications, the rest platform/system or empty-and-pending-cleanup |
| App workloads | 90 Deployments + StatefulSets in app namespaces |
| Cluster workloads | 110 Deployments, 9 StatefulSets, 9 DaemonSets, 2 CronJobs |
| Public hosts | 74 unique `*.becklab.cloud` hostnames over 98 IngressRoute rules + 5 plain Ingress objects |
| HelmReleases | 12 (cert-manager, cilium, crowdsec, falco, kube-prometheus-stack, oauth2-proxy ×2, supabase, traefik, trivy-operator, velero, wazuh) |
| Kustomizations | 4 (`flux-system`, `infrastructure`, `apps`, `cert-manager-config`) |
| TLS Certificates | 57 via cert-manager + Let's Encrypt |
| Backup Schedules | 5 Velero BackupSchedules (`velero-0` … `velero-4`) |
| Ansible playbooks | 13 (`00-prereqs` … `11-opennebula-ldap`, plus `99-uninstall`) |

## Quick Links

| Resource | Link |
|----------|------|
| **Full documentation** | [docs/index.md](docs/index.md) |
| **Deployment runbook** | [docs/runbooks/deployment-runbook.md](docs/runbooks/deployment-runbook.md) |
| **System overview** | [docs/reference/system-overview.md](docs/reference/system-overview.md) |
| **Services catalog** | [docs/reference/services-catalog.md](docs/reference/services-catalog.md) |
| **Namespace descriptions** | [docs/reference/namespace-descriptions.md](docs/reference/namespace-descriptions.md) |
| **Maintenance SOPs** | [docs/maintenance/MAINTENANCE-SOP.md](docs/maintenance/MAINTENANCE-SOP.md) |
| **Brand guide** | [docs/brand/BRAND-GUIDE.md](docs/brand/BRAND-GUIDE.md) |

## Deployment

Bare-metal provisioning via Ansible, then GitOps via Flux CD:

```bash
# Provision bare metal (13 playbooks, sequential)
ansible-galaxy collection install -r ansible/requirements.yml
ansible-playbook -i ansible/inventory/hosts.yml ansible/playbooks/00-prereqs.yml
ansible-playbook -i ansible/inventory/hosts.yml ansible/playbooks/01-raid-storage.yml
# ... through 11-opennebula-ldap.yml (99-uninstall.yml tears the stack down)
# Full sequence: see docs/runbooks/deployment-runbook.md

# Flux deploys everything else from flux/ directory automatically
```

## Secrets

SOPS with age encryption. Key at `secrets/homelab.agekey`. See [SOPS Rotation](docs/ansible/SOPS-ROTATION.md).

## Design Decisions

- **OpenNebula 7.2** — AIO KVM hypervisor. K3s runs on VMs for isolation.
- **RAID6 + LVM** — ~78TB usable, tolerates 2 disk failures
- **Cilium** — eBPF networking with VPN kill-switch for torrent pods
- **Flux (pull)** — No external CI with cluster credentials
- **lldap + Keycloak** — Lightweight LDAP with full OAuth2/OIDC SSO
- **Velero + MinIO** — Multi-schedule backup strategy
