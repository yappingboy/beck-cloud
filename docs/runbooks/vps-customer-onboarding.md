# VPS Customer Onboarding — LLDAP → Sunstone → first VM

Runbook for selling a BeckCloud VPS (business-plan revenue stream #11).
Companion playbooks: `14-one-vps-customer.yml` (this flow), `13-one-vps-tenant-net.yml`
(isolated tenant net + sold SSH port), `12-one-vps-templates.yml` (tier templates).
Card 10891e6c, validated live 2026-12-11. Two statements corrected
2026-12-12 by card 89442087. See
[VPS Self-Service Audit (2026-12-12)](../research/vps-selfservice-audit-2026-12-12.md).
Two blockers now stop onboarding: the edge SSO chain (fact 6) and the tenant
isolation gap (fact 7).

## Architecture facts this runbook depends on (1–5 verified 2026-12-11, 6–7 verified 2026-12-12)

1. **Sunstone login gating.** `/etc/one/auth/ldap_auth.conf` `:group:` is a
   BeckCloud **allowlist patch** (`group_allowlist.rb`, `"|"`-joined DNs):
   `cn=admins,…|cn=vps-customers,…`. Upstream OpenNebula 7.2 with
   `rfc2307bis: true` compares the user's `memberOf` DNs against **one**
   exact DN string — no raw LDAP filters are sent despite upstream docs.
   Users passing the gate land in ONE group `users` (mapping_default 1);
   existing admins keep their hand-placed ONE groups.
   Proof a login works end-to-end without touching Sunstone:
   ```bash
   python3 -c "import sys,xml.sax.saxutils as s;print(f'<AUTHN><USERNAME>{s.escape(sys.argv[1])}</USERNAME><SECRET>{s.escape(sys.argv[2])}</SECRET></AUTHN>',end='')" \
     'user@becklab.cloud' 'PASSWORD' | /var/lib/one/remotes/auth/ldap/authenticate
   # success prints: ldap <urlencoded-user> <urlencoded-user-dn> <ONE group ids>
   ```
   2026-12-11: test-customer (vps-customers member) passed the group gate and
   reached the password stage; wrong passwords are rejected with
   `Bad user/password`; admins unaffected.

2. **lldap 0.6.3 has NO machine API** (exhaustively probed 2026-12-11):
   every HTTP route except `/api/graphql` serves the SPA; `/api/graphql`
   answers 401 `WWW-Authenticate: Bearer` for every operation including
   login mutations; the legacy `POST /api?webjose` login route no longer
   exists. The LDAP layer **drops** group `member` writes (silently at add,
   `Invalid DN syntax` at modify), never persists `mail`/`userPassword` from
   `ldapadd`, and rejects RFC3062 pwd-modify (`PasswordModifyRequestBer`
   parse error). ⇒ Account create, password set, and group membership go
   through the **LLDAP web UI** (SSO-fronted https://lldap.becklab.cloud) —
   a human step. One-time ask of Stephen, then he hands the account its
   password; Nova never sees it.
   ⚠ Group membership lives ONLY in the LLDAP DB (sqlite `memberships`).
   Groups created via raw LDAP (e.g. `cn=vps-customers`) exist for reads but
   have no member list. The offline fallback (used once, DB backed up first
   to `/data/users.db.c108916.*`): scale lldap to 0, insert
   `INSERT INTO memberships (user_id, group_id) VALUES ('<uid>', <gid>);`
   via a one-off pod on PVC `lldap-data`, remove `users.db-wal/-shm`, scale
   back up. Prefer the web UI; sqlite edits are identity-plane surgery.

3. **Guest SSH keys do NOT come from ONE context** on sold images. The
   Ubuntu 24.04 cloud image runs no opennebula-context, so `SSH_PUBLIC_KEY`,
   `GROW_ROOTFS`, `START_SCRIPT` context never execute (this finally explains
   the old "ssh as oneadmin/ubuntu fails immediately post-boot" mystery from
   the bf84f218 e2e). Canonical mechanism: **per-customer cloud-init ISO**
   (`-volid cidata`) attached **at VM create** with
   `DISK=[ …, DEVTYPE="cdrom", READONLY="YES" ]` — omitting DEVTYPE gets
   `PROLOG_FAILURE: Error resizing image`. cloud-init creates OS user
   `customer` (sudo group, key-only), and `resize_rootfs: growpart` grows
   the sold disk (GROW_ROOTFS was proven inert the same way).
   `$USER[SSH_PUBLIC_KEY]` remains the key path for the **TurnKey vrouter**
   (it runs confit) — set it on the ONE user too (playbook 14 step 2).
   k3s-ext has **no DHCP**: k3s-ext eval VMs need a static `network-config`
   in the ISO (netplan `match: { name: "e*" }` + `set-name` — matching a
   literal `eth0` matches nothing on first boot). Tenant-net VMs (playbook
   13, NET_CONTEXT) need none.

4. **Quotas.** OpenNebula 7.2 **does ship a quota CLI** (`onegroup
   quota|batchquota|defaultquota` — an earlier draft of this runbook and
   playbook 14 claimed the opposite and hand-rolled XML-RPC with nonexistent
   method names and fake dims like `VCPU`/`NETWORK_LEASES`; corrected live
   2026-12-11). Aggregate customer entitlement (one shared cap across the
   tier ladder, host has ~15 GiB free next to K3s until the Innovatest VMs
   are reclaimed — see card 109defb8), applied to ONE group `users` and
   verified live:

   ```
   DATASTORE = [ ID = 105, IMAGES = -1, SIZE = 163840 ]   # vps-store, NOT Tank(101)
   VM = [ VMS = -1, MEMORY = 16384, RUNNING_VMS = 4, RUNNING_MEMORY = -1, CPU = 8, RUNNING_CPU = -1, PCI_DEV = -1, PCI_NIC = -1, SYSTEM_DISK_SIZE = -1 ]
   NETWORK = [ ID = 2, LEASES = 8 ]                       # k3s-ext
   ```

   Apply: `onegroup quota 1 <file>` as oneadmin; `-1` = unlimited. Real
   quota dims are MEMORY/CPU-shares/RUNNING_VMS + per-DS SIZE + per-NET
   LEASES. `onegroup show 1` verification (2026-12-11): `MEMORY 16G/16G,
   CPU 1.0/8.00, RUN VMS 0/4, DS 105 3.5G/160G, net 2 LEASES 1/8`.
   ⚠ **Correction 2026-12-12 (card 89442087).** An earlier draft of this
   runbook said a powered-off VM eats the MEMORY cap so "their first boot dies
   on quota". Not true. With group `users` showing `16G / 16G` used (VM 63,
   powered off), `onetemplate instantiate 24` still succeeded and VM 80 reached
   `ACTIVE`. ONE counts powered_off VMs in the usage column but does not refuse
   the boot. Reclaiming the Innovatest VMs (card 109defb8) is still required:
   the KVM host needs free RAM to actually run the sold VM, and the usage
   numbers customers see via `onegroup show 1` are already misleading at 16G/16G.
   Tier groups `vps-tier-micro/small/medium/large` (ONE 100–103) exist as
   placeholders for per-customer caps (`oneuser chgrp` after sale); their
   LLDAP DNs are already in the `:group:` allowlist for a future
   tier-driven login path. Per-tier cap values hang on the billing
   decision (card c07d1e82).

5. **Template integrity.** A bare `onetemplate update <id> <file>` **replaces
   the whole template** — templates 24–27 were found truncated to
   `GRAPHICS=[LISTEN="127.0.0.1"]` on 2026-12-11 (the VNC hardening applied
   that way; restored same run, card 10891e6c). Always send the full body,
   or use `onetemplate update --append`.

6. **Edge SSO blocks customer logins (verified 2026-12-12).**
   `https://one.becklab.cloud` and `https://one.becklab.cloud/RPC2` both answer
   `401` with a `refresh` header that redirects to `oauth2.becklab.cloud`,
   because the route carries `sso-admin-chain` → `keycloak-forwardauth-admin`
   (oauth2-proxy `/oauth2/auth`) → `admin-role-check`. `configmap/oauth2-proxy`
   (ns `identity`) enforces `allowed_groups = ["/admins", "/auditors", …]`, and
   role-enforcer maps `one-admin: admin`. Consequence: the OpenNebula LDAP login
   page is only reachable by BeckCloud admins, so the LDAP group gate in fact 1
   is currently unreachable for customers. Fix options live in the audit. Do not
   solve this by adding customers to `/admins`.

7. **Tenant isolation gap in ONE group `users` (verified 2026-12-12).** Every
   customer lands in the same ONE group `users` (LDAP `mapping_default 1`), and
   OpenNebula 7.2 lets a same-group user read another user's VM. A test user in
   group `users` ran `onevm show 63` for another tenant and got the full template,
   including `CONTEXT` cleartext `PASSWORD=` entries and the VNC `PORT`. The VM's
   permission bits (`GROUP : ---`) do not govern this read. Before seat number
   two: put each customer in their own ONE group (`oneuser chgrp`). Tier groups
   100–103 are empty placeholders today. A deny-by-default IAM policy is the
   alternative.
   Test the policy in a scratch group first — a bad default policy also locks
   the admin UI.

8. **Two base-image options (added 2026-12-16, card 8866d284).**
   `vps-store` carries `ubuntu-24.04-vps-base` (image 26, tiers 24–27) and
   `almalinux-9-vps-base` (image 31, tiers 28–31
   `vps-{micro,small,medium,large}-alma-tpl`, identical specs/pricing).
   Source `AlmaLinux-9-GenericCloud-9.9-20261130.x86_64.qcow2`, sha256
   `8d1aefbea25472d141055c2aa0a9da383fae2a948d676de8a689b47f74c1ee5b`
   (verified against repo.almalinux.org `CHECKSUM`). Fact 3 applies unchanged to
   the Alma image: ONE context is inert, the cidata ISO is the canonical path.
   One gotcha: the Alma image's older cloud-init parses `network-config` with
   the `sysconfig` renderer and rejects `routes: [{to: default}]` with
   `ValueError: Address default is not a valid ip address` — the NIC silently
   stays unconfigured. Write the default route as `to: 0.0.0.0/0`. The raw
   image's default user is `almalinux` (wheel); the customer mechanism creates
   `customer` either way.

## Onboarding steps

1. **LLDAP account** *(human, web UI)* — users.becklab… via SSO: add user
   `<customer>`, email `<customer>@becklab.cloud`, set password (or enable
   self-service reset), join group **vps-customers**.
2. **First login** — **BLOCKED 2026-12-12 (fact 6).** This step assumed the
   customer reaches https://one.becklab.cloud and authenticates to FireEdge with
   LDAP credentials. The Traefik route `opennebula` (ns `opennebula`) puts
   `sso-admin-chain` in front of the whole host, and that chain requires a
   Keycloak group in oauth2-proxy `allowed_groups` (`/admins`, `/auditors`, …).
   A `vps-customers`-only account gets 403 and never sees the ONE login form.
   Pick an option in the audit before you onboard anyone.
3. **SSH key** — save the customer's public key on the hypervisor and run
   playbook 14 (`-e customer=<uid> -e ssh_key_file=…`): registers
   `cust-ci-<customer>` ISO image + sets the ONE user attribute (vrouter path).
4. **Provision the VM** — sales: playbook 13 (tenant net, vrouter, sold port
   `2200+slot`); admin eval: playbook 14 with `-e boot_vm=true -e eval_ip=…`.
   Hand the customer: `ssh customer@<endpoint>`.
5. **Bill** — tier price per business-plan #11; quota caps are group-wide,
   per-customer metering is card c07d1e82 (decision pending).

## Teardown / rotation

- Rotate key: re-run playbook 14 with the new pub key → new ISO; takes
  effect at next VM reboot (VM recreations pick it up immediately).
- Offboard: terminate VMs → `oneimage delete cust-ci-<customer> --force` →
  remove from ONE (`oneuser delete`) → disable in LLDAP UI.

## Evidence (2026-12-11)

- Allowlist patch + `:group:` allowlist: live, `ruby -c` clean, oned+fireedge
  active, driver negative/positive proofs in card 10891e6c comments.
- vps-customers group + test-customer member: LDAP `memberOf` verified.
- Templates 24–27: restored full bodies (micro/small/medium/large specs +
  loopback VNC), `onetemplate show` verified.
- LLDAP DB backup: `/data/users.db.c108916.1796970022` (pre-edit snapshot).
- Boot-level e2e of the cloud-init ISO path, proven by the follow-up
  idle-worker run (VM 79 `vps-e2e-x`, k3s-ext 172.16.0.26, image
  `cust-ci-e2e` attached AT CREATE with `DEVTYPE="cdrom",READONLY="YES"`):
  `ssh customer@172.16.0.26` with the staged test key →
  `uid=1000(customer) gid=1000(customer) groups=1000(customer),27(sudo)`,
  `cloud-init status: done`, root fs `/dev/sda1 8.7G` on the sold 10 GiB
  disk (grown from the ~2G base — cloud-init `resize_rootfs: growpart`
  works, ONE `GROW_ROOTFS` does not). Test artifacts destroyed after the
  proof: VM 79 terminated, `cust-ci-e2e` image deleted,
  `/var/tmp/ci-cust*`, `vps-test-key*`, `vps-e2e-x.vm` removed.
- FireEdge unit is `opennebula-fireedge.service` (enabled, node listening
  on 0.0.0.0:2616) — `systemctl is-active fireedge` finds nothing and is a
  misleading health check.

## Evidence (2026-12-16, card 8866d284 — AlmaLinux option)

- Alma e2e: VM `alma-verify2` (vps-micro-alma-tpl + cidata ISO attached at
  create) → `ssh customer@172.16.0.30` → `AlmaLinux release 9.9`,
  kernel `5.14.0-741.27.1.el9_9`, `uid=1000(customer) groups=...wheel`,
  password auth off, root `/dev/sda4 8.8G` grown from the ~2G base,
  ping 0% loss. All test artifacts destroyed afterwards (VM, `alma-ci-verify`
  CDROM image, `alma-verify-tpl`, `/var/tmp/alma-ci*`); the test IP was chosen
  outside the ONE address pool so no lease was consumed.
- Host-ERROR scheduling trap: from 01:51 UTC nothing new could deploy — host 0
  sat in ERROR (`Error monitoring Host 172.16.0.7 (0): Broken pipe`) and every
  dispatch failed with `Cannot dispatch VM: No hosts enabled to run VMs`
  (VM log). Root cause: three root-owned `-rwxr-x---`
  `authenticate.beckcloud.orig` leftovers (Dec 11 06:04, from the LDAP-auth
  change) in `/var/lib/one/remotes/` made the monitor's
  `rsync -LRaz --delete /var/lib/one/remotes/ 172.16.0.7:/var/tmp/one/` fail
  with exit 23. Fix: chown them to oneadmin, `onehost enable 0` (ONE 7.2 CLI:
  there is no `onehost available`), monitoring back to MONITORED, dispatch
  resumed immediately. Also killed a wedged `one_sched.rb` (process alive but
  zero log output since the 04:32 oned restart) — oned respawns the scheduler
  on its own after a kill. When `onetemplate instantiate` sticks in PENDING,
  check `onehost list` state before blaming the template.
