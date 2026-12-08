# Full Deployment Runbook — Bare Metal to Running System

**Last updated:** 2026-12-08 (card `359df783` doc pass — playbook list confirmed against `ansible/playbooks/`, Flux chain corrected against live Kustomizations)  
**Scope:** Complete end-to-end deployment from bare-metal hardware to all services running

**There are 13 playbooks:** `00-prereqs`, `01-raid-storage`, `02-opennebula`, `03-harden`, `04-one-vms`, `05-k3s`, `06-flux`, `07-snapshotter`, `08-ai-sysadmin`, `09-backup-media-nfs`, `10-sops-rotate`, `11-opennebula-ldap`, `99-uninstall`. Verify with `ls ansible/playbooks/`.

---

## Prerequisites

### Hardware

| Component | Specification |
|-----------|---------------|
| Hypervisor host | x86_64 server with 14× 6TB HGST SAS drives, GPU (NVIDIA), minimum 32GB RAM |
| OS | AlmaLinux 9 (OpenNebula CE 7.2 ISO recommended) |
| Network | Static IP, DNS configured for `becklab.cloud` domain |
| External backup drive | USB/SATA drive for NFS media backup |

### Software & Accounts

- **GitHub account** with repository access to `yappingboy/beck-cloud`
- **GITHUB_TOKEN** with repo read/write access (for Flux)
- **Ansible** installed on control machine
- **kubectl** installed and configured
- **SOPS + age** installed for secret management

---

## Phase 1: Bare-Metal Provisioning (Ansible)

All playbooks run from the control machine against `ansible/inventory/hosts.yml`.

### 0. Prerequisites

```bash
cd /path/to/beck-cloud
ansible-galaxy collection install -r ansible/requirements.yml
ansible-playbook -i ansible/inventory/hosts.yml ansible/playbooks/00-prereqs.yml
```

Installs required packages, configures KVM, disables swap, loads kernel modules, sets NTP.

### 1. RAID6 + LVM Storage

```bash
ansible-playbook -i ansible/inventory/hosts.yml ansible/playbooks/01-raid-storage.yml
```

Builds `/dev/md0` (RAID6, ~78TB usable) → `vg_tank` → `lv_tank` → mounted as OpenNebula Tank datastore.

### 2. OpenNebula 7.2

```bash
ansible-playbook -i ansible/inventory/hosts.yml ansible/playbooks/02-opennebula.yml
```

Configures OpenNebula AIO (frontend + KVM node), bridge networking, NAT. Packages pre-installed by CE ISO.

### 3. Host Hardening

```bash
ansible-playbook -i ansible/inventory/hosts.yml ansible/playbooks/03-harden.yml
```

UFW firewall, sysctl tuning, SSH hardening, optional NVIDIA drivers.

### 4. K3s VMs via OpenNebula

```bash
ansible-playbook -i ansible/inventory/hosts.yml ansible/playbooks/04-one-vms.yml
```

Provisions K3s master and worker VMs on OpenNebula (Ubuntu 24.04). Uses `sunbeam-manifest.yaml.j2` template.

### 5. K3s + Cilium Installation

```bash
ansible-playbook -i ansible/inventory/hosts.yml ansible/playbooks/05-k3s.yml
```

Installs K3s v1.32.0 with Cilium CNI on all VM instances.

### 6. Flux CD Bootstrap

```bash
export GITHUB_TOKEN=your_token_here
ansible-playbook -i ansible/inventory/hosts.yml ansible/playbooks/06-flux.yml
```

Installs Flux CLI and bootstraps GitOps. This pulls manifests from `flux/` directory in this repo.

### 7. CSI Snapshot CRDs

```bash
ansible-playbook -i ansible/inventory/hosts.yml ansible/playbooks/07-snapshotter.yml
```

Installs VolumeSnapshot CRDs required for Velero backups.

### 8. AI Sysadmin (Optional)

```bash
ansible-playbook -i ansible/inventory/hosts.yml ansible/playbooks/08-ai-sysadmin.yml
```

Deploys Llamactl + Llama-server (CUDA) on the hypervisor host. Runs on GPU, separate from K3s.

### 9. Backup Media via NFS (Optional)

```bash
ansible-playbook -i ansible/inventory/hosts.yml ansible/playbooks/09-backup-media-nfs.yml
```

Mounts external backup drive and exports via NFS to media namespace.

### 10. SOPS Key Rotation

```bash
ansible-playbook -i ansible/inventory/hosts.yml ansible/playbooks/10-sops-rotate.yml
```

Generates new age keypair, re-encrypts all secrets, commits, and pushes. Run before re-running playbook 06 if keys changed.

### 11. OpenNebula LDAP Auth

```bash
ansible-playbook -i ansible/inventory/hosts.yml ansible/playbooks/11-opennebula-ldap.yml
```

Wires OpenNebula Sunstone/FireEdge to LLDAP for authentication.

### 99. Teardown (destructive — read before running)

```bash
ansible-playbook -i ansible/inventory/hosts.yml ansible/playbooks/99-uninstall.yml
```

This playbook was missing from this runbook entirely until 2026-12-08. It tears down the stack. Run `--check --diff` first, and confirm backups are verifiable in MinIO plus off-cluster before touching it — teardown also invalidates the LVM logical volumes behind `docs/reference/storage-backups.md`.

---

## Phase 2: Flux GitOps Deployment

After Ansible playbooks 00-06 complete (Flux lands in 06; 07-11 layer on storage snapshots, the AI sysadmin host, NFS media backup, SOPS rotation, and LDAP for Sunstone), Flux deploys everything from the `flux/` directory.

### Flux Dependency Chain (live objects, 2026-12-08)

`kubectl get kustomization -A` returns exactly **four** Kustomizations. The old "infrastructure-sources → controllers → configs → apps" chain described a bootstrap layout that no longer exists.

```
flux-system (gotk-sync, path ./flux)
  └── infrastructure   path ./flux/infrastructure        # sources → controllers → configs → all namespaces
  ├── cert-manager        path ./flux/infrastructure/cert-manager
  ├── cert-manager-config path ./flux/infrastructure/cert-manager-config
  └── apps         path ./flux/apps           interval 5m, dependsOn infrastructure + cert-manager-config
```

`flux/infrastructure/kustomization.yaml` then applies: cert-manager, traefik, identity, rbac, security, crowdsec, media, monitoring, velero, opennebula, webapps, supabase, gaming, shop, 3dprinting, gridspace, micro, llama-cpp, registry-creds. Commented-out entries (`ticketing`, `support`, `csi-snapshotter`) are not deployed — see `docs/reference/flux-structure.md` for the full applied/not-applied table.

### Verify Deployment

```bash
# Check Flux sync status
kubectl get kustomization -n flux-system

# Check all pods
kubectl get pods -A

# Check HelmReleases
kubectl get helmrelease -A

# Check TLS certificates
kubectl get certificates -A
```

---

## Phase 3: Post-Deploy Configuration

### DNS Records

Point the following A records to your public IP:

- `*.becklab.cloud` (wildcard recommended) or individual records for each service

### Keycloak + LLDAP Setup

Follow the [Keycloak Setup Guide](../keycloak-setup.md) to configure:

1. LLDAP user/group creation
2. Keycloak realm and LDAP federation
3. oauth2-proxy client configuration
4. Group-based access control

### SOPS Key Setup

Copy your age key to the hypervisor:

```bash
scp ~/.config/sops/age/homelab.agekey becklab:/root/beck-cloud/secrets/homelab.agekey
```

---

## Phase 4: Verification Checklist

### Infrastructure

- [ ] RAID6 array healthy: `cat /proc/mdstat`
- [ ] LVM volumes active: `vgs && lvs`
- [ ] OpenNebula VMs running: `onevm list`
- [ ] K3s nodes ready: `kubectl get nodes`
- [ ] Cilium CNI active: `cilium status`

### Services

- [ ] All pods running: `kubectl get pods -A` (no CrashLoopBackOff)
- [ ] Traefik routes working: `kubectl get ingressroute -A`
- [ ] TLS certificates issued: `kubectl get certificates -A` (all Ready=true)
- [ ] Keycloak accessible: `https://keycloak.becklab.cloud`
- [ ] LLDAP accessible: `https://lldap.becklab.cloud`
- [ ] Grafana accessible: `https://grafana.becklab.cloud`

### Backups

- [ ] Velero schedules created: `kubectl get schedules -n velero`
- [ ] Test backup completed: `kubectl get backups -n velero`
- [ ] MinIO accessible (if configured)

### Security

- [ ] Wazuh dashboard accessible: `https://wazuh.becklab.cloud`
- [ ] Crowdsec bouncer active: `kubectl get pods -n crowdsec`
- [ ] Trivy Operator scanning: `kubectl get trivyoperatorconfig -n security`

---

## Troubleshooting

See [Procedures & Runbook](procedures-runbook.md) for common issues and resolutions.

### Quick Diagnostics

```bash
# Flux sync errors
kubectl logs -n flux-system -l app=helm-controller --tail=50

# Pod crash loops
kubectl describe pod <pod-name> -n <namespace>
kubectl logs <pod-name> -n <namespace> --previous

# Certificate issues
kubectl describe certificate <cert-name> -n <namespace>

# DNS resolution inside cluster
kubectl run -it --rm debug --image=busybox -- nslookup <hostname>
```
