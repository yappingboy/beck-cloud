# VPS Offerings (Hypervisor-as-a-Service)

Status: **templates live, not yet for sale** — applied 2026-12-11 (card `bf84f218`),
boot-tested, but billing, quotas, and customer network isolation are open
(see child cards / follow-ups below).

Revenue stream #11 of `business-plan.md`: real KVM VMs on the `becklab`
hypervisor (OpenNebula CE 7.2 AIO, 172.16.0.7), sold as "Real VMs, not
containers. Full root access. $3/mo."

## Offerings (OpenNebula VM templates, all `oneadmin`-owned, shared to group `users`)

| Template | vCPU | CPU share | RAM | Disk (Tank) | Price |
|---|---|---|---|---|---|
| `vps-micro-tpl` | 1 | 0.5 (shared) | 1 GiB | 10 GiB | $3/mo |
| `vps-small-tpl` | 2 | 2 (dedicated) | 2 GiB | 20 GiB | $7/mo |
| `vps-medium-tpl` | 4 | 4 (dedicated) | 4 GiB | 40 GiB | $15/mo |
| `vps-large-tpl` | 8 | 8 (dedicated) | 8 GiB | 80 GiB | $25/mo |

- Base image: `ubuntu-24.04-vps-base` (Ubuntu 24.04 LTS generic cloud image,
  cloud-init built in), datastore `vps-store` — a fs/**local**-TM image DS
  bind-mounted from the 50 TiB `vg_tank` LVM volume (~5 TiB free).
  Why not `Tank` directly: a VM's image datastores must use the same transfer
  mode as the system DS (`local` on this AIO). Tank is shared-TM → attach-only
  data disks. The `default` DS is local-TM but has ~26 GiB free — never place
  customer disks there.
- `CPU_MODEL = host-passthrough` on every tier (same x86-64-v2 rationale as
  the K3s VMs; see `04-one-vms.yml`).
- Disk grows to the sold size via context `GROW_ROOTFS = YES`.
- Hostname + SSH key via context: `SET_HOSTNAME = $NAME`,
  `SSH_PUBLIC_KEY = $USER[SSH_PUBLIC_KEY]` — each customer keeps their key on
  their OpenNebula user record; templates never embed keys.
- NIC: shared `k3s-ext` vnet (br0 LAN bridge). ⚠️ Customer VMs are currently
  L2 neighbours of the homelab. **Do not sell to strangers until network
  isolation lands.** Isolation design + per-tenant provisioning: see
  `vps-network-isolation.md` (card `ab23ce7b`); tier-template NICs stay on
  `k3s-ext` until the pilot proofs there pass.
- Console: `GRAPHICS LISTEN="127.0.0.1"` since 2026-12-11 — VNC binds loopback
  only; Sunstone console works via the localhost noVNC proxy on this AIO host.

## Applying / re-applying

```bash
cd ansible && ansible-playbook -i inventory/hosts.yml playbooks/12-one-vps-templates.yml
```

Idempotent; also documents every `onetemplate`/`oneimage` object this creates.
Live quick-check from the hypervisor:

```bash
su - oneadmin -c 'onetemplate list; oneimage list'
```

## Manual boot test (proof recipe)

```bash
# as oneadmin on becklab
onetemplate instantiate vps-micro-tpl --name vps-e2e-test
# scheduler places it in ~20 s; if it ever lingers PENDING >1 min, force —
onevm deploy vps-e2e-test 0   # only for multi-DS VMs is this required
onevm show vps-e2e-test        # wait RUNNING, note NIC IP
ping -c3 <ip>                  # from becklab or any LAN host
ssh <ip> -l <customer-user>    # key from $USER[SSH_PUBLIC_KEY]
onevm terminate vps-e2e-test
```

Also note: `onevm delete` is not a command (it dumps the man page); it is
`onevm terminate`.

Verified 2026-12-11 (card `bf84f218` proof): instantiated, reached RUNNING,
DHCP lease on k3s-ext, ICMP reply to hypervisor. NOT yet verified: guest SSH
login with the context key (both `oneadmin` and `ubuntu` refused immediately
after boot — likely first-boot cloud-init timing; confirm at first real
onboarding) and root-fs growth to the sold size. See follow-ups.

## Capacity

Single host, 220 GiB RAM. With K3s running, ~15 GiB is allocatable right now
— business-plan's "4 medium VMs or equivalent" cap holds. Two poweroff
Innovatest test VMs (`samsampson-test` 16 GiB, `vr-Innovatests-*` 0.5 GiB)
block a further ~16.5 GiB; reclaim or migrate them before scaling sales.
Disk capacity is not the constraint (`vps-store` on `vg_tank`: ~5.1 TiB free;
`Tank` LVM volume holds the media store, same underlying pool).

## Customer lifecycle (today, manual)

1. ⚠️ Sunstone login is currently gated to the LLDAP `admins` group
   (`11-opennebula-ldap.yml` sets the LDAP auth filter that way). Customers
   cannot log into Sunstone until that filter is widened or a separate
   customer group is introduced — treat that change as part of onboarding.
2. First successful login auto-creates the OpenNebula user (auto-user-
   creation symlink). Move them into ONE group `users`.
3. Set their `SSH_PUBLIC_KEY` user attribute.
4. They can instantiate the four shared templates (`660`, group `users`).
5. Enforce limits with ONE group quotas (`onegroup update` mem/CPU/VNET) —
   **not yet configured**; until then the honor system is the only cap.

## Open follow-ups before real sales

- Verify guest SSH (context `SSH_PUBLIC_KEY` → which OS user?) and
  `GROW_ROOTFS` root expansion inside a booted VPS; if cloud-init ignores
  `GROW_ROOTFS`, add a growpart/resize2fs `START_SCRIPT` to the templates.
- Quotas per customer group (`onegroup`), mapped to tier entitlements.
- Network isolation: **designed, partially applied** — per-tenant private
  bridge + TurnKey vrouter, inbound default-deny, public IPv4 options table in
  `vps-network-isolation.md`. Open there: pilot e2e, template NIC cutover,
  public IPv4 decision (Stephen).
- Billing/metering: **metering done 2026-12-16** — showback hours → tier
  invoices via `vps-invoice` on becklab (`vps-metering.md`); payment rail
  (Stripe/ledger) awaits Stephen's decision.
- Self-service portal or documented API for customers (business-plan #11
  estimates ~3 h for a start/stop/console dashboard).
- Reclaim the poweroff Innovatest test VMs to free 16.5 GiB.
- Firewall/Egress: VMs boot with VNC on 0.0.0.0 — fine on LAN, review before
  exposing Sunstone/VNC ranges.

## History

- 2026-08-23: card created from raw todo.
- 2026-12-11: base image + 4 tier templates created and shared; e2e boot
  test passed; playbook `12-one-vps-templates.yml` + this doc committed
  (card `bf84f218`).
- 2026-12-16: metering/invoicing shipped — `15-one-vps-billing.yml` +
  `vps-invoice` CLI + `vps-metering.md` (card `c07d1e82`).
- 2026-12-11: network isolation designed (`vps-network-isolation.md`), VNC
  hardened to loopback on 24–27, playbook `13-one-vps-tenant-net.yml`
  authored (card `ab23ce7b`).
