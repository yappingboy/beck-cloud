# VPS Customer Network Isolation (Design + Runbook)

Status: **pilot-proven 2026-12-11** — card `ab23ce7b`.
Per-tenant private bridge + vrouter isolation booted a real Ubuntu guest
(`cust-demo`, slot 99) and passed every isolation proof (P1–P9 below), then
tore down cleanly. VNC hardened to loopback on tier templates 24–27. Tenant
provisioning automated by `13-one-vps-tenant-net.yml` (built from the
verified pilot flow). Remaining for sales: run the playbook per real tenant
(cutover per onboarding), public IPv4 decision (options table below), and
`onegroup` quotas (sibling card). **Until strangers are actually onboarded
via the playbook, treat it as freshly proven, not battle-tested.**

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
   - Guest addressing: **`NET_CONTEXT="YES"`** makes OpenNebula write a
     `network.yaml` lease into the context device; stock Ubuntu cloud image
     cloud-init applies it statically (pilot-proven). No DHCP service
     anywhere — the vrouter does not need one, and the appliance's DHCP
     confit is broken via CLI anyway (see pilot deltas below).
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
   chokepoint. Enforced by an idempotent rules script SSH-applied after each
   vrouter boot (pilot-verified; playbook task included — the appliance's
   own confit does not apply these), semantics:

   ```bash
   sysctl -w net.ipv4.ip_forward=1
   iptables -t nat -A POSTROUTING -s 10.77.<N>.0/24 -o eth1 -j MASQUERADE
   iptables -t nat -A PREROUTING -d <vr-lan-ip> -p tcp --dport 2200+<N> \
     -j DNAT --to-destination 10.77.<N>.10:22
   iptables -I FORWARD 1 -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT
   # RFC1918 blacklist, own-subnet excluded (else guest<->guest breaks):
   iptables -I FORWARD 2 -s 10.77.<N>.0/24 -d 10.0.0.0/8    ! -d 10.77.<N>.0/24 -j DROP
   iptables -I FORWARD 3 -s 10.77.<N>.0/24 -d 172.16.0.0/12 ! -d 10.77.<N>.0/24 -j DROP
   iptables -I FORWARD 4 -s 10.77.<N>.0/24 -d 192.168.0.0/16 ! -d 10.77.<N>.0/24 -j DROP
   iptables -I FORWARD 5 -d 10.77.<N>.0/24 -p tcp --dport 22 -j ACCEPT
   ```

   Inter-tenant isolation is automatic: every tenant net is inside the
   denied 10/8. Egress is internet-only by construction; add narrow per-
   tenant accept exceptions (above the denies) if a customer ever needs a
   specific homelab endpoint.

## Inbound port policy (default-deny, sold per-VM)

- Only ports mapped by the tenant's vrouter reach a customer VM. Default
  entitlement: **TCP 22 (SSH) + ICMP** (ping within tenant net). HTTP/HTTPS
  added on request as extra DNAT lines in the boundary script (pilot-verified
  pattern; the appliance's SDNAT4/OneGate machinery is not used — confit does
  not apply it via CLI).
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

## Isolation proofs — pilot `cust-demo` slot 99, PASS 2026-12-11

Pilot tenant `cust-demo` (slot 99 → `10.77.99.0/24`, bridge `onev99`,
vrouter VM 69 @ LAN `.23`, guest VM 70 @ `10.77.99.10`), then terminated:

1. ✅ P1 guest reachable on tenant bridge only (host `onev99` probe).
2. ✅ P2 SSH to guest with context key works (also closes the outstanding
   `SSH_PUBLIC_KEY`/cloud-init proof from the bf84f218 e2e) — via
   **`NET_CONTEXT="YES"` static lease: no DHCP server needed anywhere**.
3. ✅ P3 ICMP egress to 1.1.1.1 through vrouter NAT; P6 TCP egress
   (HTTP 301 from 1.1.1.1).
4. ✅ P4 guest→`172.16.0.1` blocked; ✅ P5 guest→K3s API `172.16.0.20:6443`
   blocked by the vrouter deny rules.
5. ✅ P7 sold-port path: `ssh -p 2299 ubuntu@<vr LAN IP>` lands on guest:22
   (DNAT). Inter-tenant falls out of the RFC1918 deny (10/8 covers
   10.77-other-tenant).
6. ✅ P8 guest VNC binds `127.0.0.1` only; ✅ P9 guest ARP exists solely on
   `onev99`, nothing on `br0`.

Pilot deltas from the first-draft design (all folded into playbook 13):

- TurnKey appliance `ONEAPP_VNF_*` confit **does not apply** via CLI context
  (NAT/DHCP stayed off). Boundary/NAT/DNAT live in an idempotent rules script
  applied over SSH after boot; re-apply on each vr reboot (or test inline
  `START_SCRIPT` later).
- `TOKEN=YES` context fails without `TOKEN_PASSWORD` on the creating user —
  omit; OneGate is not needed here.
- Router LAN IP is whatever lease `k3s-ext` hands out (pilot: `.23`); the
  playbook discovers it post-boot as the DNAT anchor. Pinning via
  `onevnet addleases` remains a polish item.
- RFC1918 deny needs `! -d <own-subnet>` or guest↔guest breaks.
- vnet needs an AR covering the router IP (`.1`, size 1) or the vrouter NIC
  lease allocation fails.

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
  provisioning, rewritten around the pilot-verified flow (rules injection,
  NET_CONTEXT statics, lease-anchor discovery). The pilot itself ran the
  same steps manually; the playbook's own end-to-end execution is the last
  unproven glue (e.g. its polling tasks) — first real onboarding must watch
  it.
- ✅ Pilot `cust-demo` e2e passed P1–P9; pilot objects torn down. The
  `vps-gw` AR (172.16.0.30-39 on k3s-ext) stays as the reserved router pool.
- ⏳ Public IPv4 decision (Stephen — table above), template NIC cutover at
  first onboarding (below), quotas on sibling card.

## History

- 2026-12-11: audited, designed, hardened VNC, playbook authored (card `ab23ce7b`, idle-worker run).
- 2026-12-11: pilot `cust-demo` passed isolation proofs P1–P9 (boot, NAT
  egress, LAN+K8s blocked, DNAT sold port, context-key SSH, loopback VNC,
  no ARP on br0), torn down; playbook rewritten to verified flow (same card).
