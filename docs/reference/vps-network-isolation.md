# VPS Customer Network Isolation (Design + Runbook)

Status: **design applied in part, pilot pending** — card `ab23ce7b`, 2026-12-11.
Hardened now: VNC bound to loopback on tier templates 24–27. Tenant nets and
vrouters: designed + playbook written (`13-one-vps-tenant-net.yml`); pilot
e2e gates the cutover of tier-template NICs off `k3s-ext`. **Until a customer
VM is actually booted on a tenant net and the isolation proofs below pass,
strangers must not be sold VPSes.**

## Problem (audited live 2026-12-11, becklab / OpenNebula CE 7.2 AIO)

- Tier templates `vps-micro/small/large/medium-tpl` (24–27) NIC = `k3s-ext`:
  a **Linux bridge (`br0`) VLAN-untagged member of the homelab LAN**. A customer
  VM is an L2 neighbour of every homelab host — it can ARP-scan and (subject to
  target firewalls) reach 172.16.0.0/16, including the K3s API, Keycloak, NAS.
- VM console: `GRAPHICS LISTEN="0.0.0.0"` — VNC 59xx on every interface.
  ✅ FIXED 2026-12-11: templates 24–27 now `LISTEN="127.0.0.1"` (verified with
  `onetemplate show`; Sunstone console keeps working because noVNC proxies
  from localhost on this AIO host).
- Security groups: SG0 default allow-all; **OpenNebula 7.2 on becklab ships no
  securitygroup CLI** (`onevnet securitygroup ...`, `sg`, `oneguard` all
  absent) — SGs are manageable only via Sunstone/XML-RPC. The design below
  therefore does **not** depend on SGs; they are optional defense-in-depth.

Audit commands (read-only):

```bash
sudo -u oneadmin onevnet list && sudo -u oneadmin onevnet show k3s-ext
sudo -u oneadmin onevrouter list
iptables -S FORWARD            # -P FORWARD ACCEPT, ts-forward only
sysctl net.bridge.bridge-nf-call-iptables   # unloaded (empty)
firewall-cmd --state           # not running
```

## Design: per-tenant private bridge + TurnKey vrouter

Precedent already running on this host: `Innovatests-network` (private bridge
`one1`, 192.168.101.0/24) routed by a **TurnKey "Service Virtual Router"**
VM (VM template 21, appliance image 23, VM 62) with NIC1 on `k3s-ext`. Same
pattern per paying tenant, no new machinery to invent.

```
LAN 172.16.0.0/24 (br0) ── becklab ──┐
                                     │
             ┌───────────────────────┤ (LAN IP from AR "vps-gw" 172.16.0.30-39)
             │                  vr-<tenant> VM  (TurnKey vrouter, NAT4 + DNAT)
             │                  eth0 = 10.77.<N>.1/24
             │                       └── private bridge onev<N> (host-local)
             │                             └── customer VMs 10.77.<N>.10+
        other tenants: separate bridge, separate vnet, separate VR — no
        shared L2 segment anywhere.
```

Per tenant `<slug>`, slot number N (1–254, allocated in order):

1. **vnet `cust-<slug>`** — `VN_MAD=bridge`, `BRIDGE_TYPE=linux`,
   `BRIDGE=onev<N>` (auto-created on demand, exists only while VMs attach),
   AR `10.77.<N>.10` – `.100`, `GATEWAY=10.77.<N>.1`, `DNS="1.1.1.1 8.8.8.8"`,
   `SECURITY_GROUPS=0`, shared to group `users` (`um-` like k3s-ext).
   - Private Linux bridge, *not* VLAN-on-br0: VLANs would tag customer
     traffic onto the LAN bridge and demand switch/trunk changes for zero
     extra isolation; the host-local bridge keeps tenants off `br0` entirely.
   - Guest addressing: DHCP **served by the tenant vrouter**
     (`ONEAPP_VNF_DHCP4_ENABLED=YES` on eth0; the TurnKey appliance derives
     its pool from eth0's subnet). Plain Ubuntu cloud image needs no
     OpenNebula context agent for this. Fallback if appliance DHCP misbehaves:
     `FIXED_LEASES=YES` + per-VM lease, and set the guest network via
     cloud-init `vendor-data` (document in pilot notes).
2. **vrouter `vr-<slug>`** — vrouter definition with NIC0 `cust-<slug>`
   (IP `10.77.<N>.1`), NIC1 `k3s-ext` (fixed lease from AR `vps-gw`); VM from
   template 21 with context `ONEAPP_VNF_ROUTER4_ENABLED=YES`,
   `ONEAPP_VNF_NAT4_ENABLED=YES`, `ONEAPP_VNF_NAT4_INTERFACES_OUT=eth1`,
   `ONEAPP_VNF_DHCP4_ENABLED=YES`, `ONEAPP_VNF_DHCP4_INTERFACES=eth0`.
   512 MB / 1 vCPU per router — ~0.5 GiB RAM overhead per tenant, budgeted
   against the ~15 GiB allocatable (see capacity in `vps-offerings.md`).
3. **Boundary inside the vrouter** — required because on this host
   `net.bridge.bridge-nf-call-iptables` is unloaded and firewalld is off:
   NAT'ed tenant→LAN packets are *bridged* on `br0` and never traverse host
   iptables. Host-side filtering cannot see them; the vrouter is the only
   chokepoint. Enforced by context `START_SCRIPT` (runs as root each boot
   inside the appliance, which ships the OpenNebula context agent):

   ```bash
   # tenant -> homelab/RFC1918: DENY (egress is internet-only)
   iptables -I FORWARD 1 -s 10.77.<N>.0/24 -d 10.0.0.0/8,172.16.0.0/12,192.168.0.0/16 -j DROP
   # inter-tenant default: routing table has no path; explicit for clarity
   iptables -I FORWARD 2 -s 10.77.0.0/16 -d 10.77.0.0/16 '!' -d 10.77.<N>.0/24 -j DROP
   # established + DNAT'd sold ports back in
   iptables -I FORWARD 3 -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
   ```

   (Order: accept-established first, then denies, then the DNAT allow for
   `10.77.<N>.0/24` ports 22/80/443 — final rule set implemented and
   proof-tested by the pilot.)

## Inbound port policy (default-deny, sold per-VM)

- Only ports mapped by the tenant's vrouter reach a customer VM. Default
  entitlement: **TCP 22 (SSH) + ICMP** (ping within tenant net). HTTP/HTTPS
  added on request as a `VROUTER=[TYPE="DNAT", INSTANCE_NAME="<vm>",
  PUBLIC_OUT="k3s-ext"]` entry (SDNAT4 in the appliance programs it; pilot
  verifies, fallback is an explicit DNAT line in `START_SCRIPT`).
- Port plan on the vrouter's `vps-gw` LAN IP: SSH `2200+N` → guest `.10:22`,
  web `80N0/80N1`… → guest 80/443. Router-side DNAT means a customer never
  sees a LAN IP of their own; `172.16.0.<vr>:2200+N` is the sold endpoint
  until real public IPv4 lands.
- Sunstone/VNC stay admin-only: console is loopback VNC + noVNC proxy (fixed
  above); do not expose 5900-5999 anywhere.

## Public IPv4 story — options, decision belongs to Stephen

Current state: LAN only (RFC1918 behind 172.16.0.1; no public IPv4 anywhere).

| Option | Cost | What customers get | Ops burden |
|---|---|---|---|
| **A. Uplink-router port forwards** to `172.16.0.<vr>` | free | static port-forwarded SSH/web per tenant on the (dynamic) home IP + DDNS | every tenant = manual router change; no raw everything; dynamic IP |
| **B. Cheap public edge VPS** (e.g. Hetzner CX11 ~€4/mo) WireGuard back to becklab, per-tenant DNAT ranges | ~$5/mo | real public IPv4 incl. arbitrary TCP/UDP, static | one tunnel; tenant map lives on the edge box; margin hit on $3 tier |
| **C. Tailscale funnel / VPN-only** | free | no public IPv4; customers join a tailnet, everything reachable as if LAN | requires customers run Tailscale; funnel is HTTP(S)-only |

Recommendation: **B** before selling to strangers (only option with honest
"your own public IP:ports" marketing); **A** for friends/family pilots.
Do not open sales until this is picked — it is a billing-affecting choice,
tracked here, proposed on card `ab23ce7b`.

## Isolation proofs (pilot checklist — run before cutover)

Pilot tenant `cust-demo` (slot 99 → `10.77.99.0/24`, bridge `onev99`):

1. `cust-demo` VR + one `vps-micro` clone boot on the tenant net; guest gets
   a `10.77.99.x` lease from the vrouter (no LAN DHCP involvement).
2. Guest reaches internet (e.g. `ping 1.1.1.1`, `curl ifconfig.co` shows the
   vrouter's LAN IP after NAT).
3. Guest **cannot** reach `172.16.0.1`, the K3s API, or another tenant's
   guest (DROP rules hold; run two tenants or fake a second bridge lease).
4. SSH via the sold endpoint works: `ssh -p 2200+99 172.16.0.<vr>` lands on
   the guest (DNAT path proven — this is also the guest-SSH-with-context-key
   proof owed since the bf84f218 e2e).
5. Sunstone console opens on the hardened loopback VNC.
6. `onevnet show cust-demo` shows zero leases on `br0`/`k3s-ext` for the
   guest; `arp -an | grep 10.77.99` is host-local.

## Cutover (only after all proofs pass)

1. Clone tier templates per customer with `NIC NETWORK=cust-<slug>`
   (playbook 13 does this); leave the four shared templates on `k3s-ext` for
   admin/eval use **with a doc warning**, or lock them down once all pilots
   move. Do not let customers instantiate raw templates 24–27 post-sale:
   revoke `users`-group `660` on 24–27 at that point and give customers a
   per-tenant cloned template instead.
2. `GROW_ROOTFS`/`SSH_PUBLIC_KEY` verification rides along with proof 4.
3. Update `vps-offerings.md` lifecycle: onboarding = playbook 13 one-liner.

## What landed 2026-12-11 (card `ab23ce7b`)

- ✅ VNC → `127.0.0.1` on templates 24–27 (live, verified).
- ✅ This design + inbound policy + public IPv4 option table.
- ✅ `ansible/playbooks/13-one-vps-tenant-net.yml` — idempotent per-tenant
  provisioning (gw AR, vnet, vrouter def + VM, START_SCRIPT rules, DNAT
  SSH, tier clone). Written per this design; **pilot run is the proof** —
  until executed end-to-end treat the playbook as untested.
- ⏳ Pilot `cust-demo` e2e, template NIC cutover, public IPv4 decision.

## History

- 2026-12-11: audited, designed, hardened VNC, playbook authored (card `ab23ce7b`, idle-worker run).
