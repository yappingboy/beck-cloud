# VPS Customer Self-Service — Power Operations and Console

**Audience:** BeckCloud VPS customers (the handout below) and the operator who
runs the interim procedure.
**Card:** `89442087`. Written and verified 2026-12-12 against becklab
(OpenNebula 7.2.0) and the k3s edge.
**Status:** Ready to publish after Blocker 1 closes. Do not send it to a customer
before then, because the sign-in URL does not work for customer accounts today.
Proof and decisions: [VPS Self-Service Audit (2026-12-12)](../research/vps-selfservice-audit-2026-12-12.md).

## 01 Scope

Customers get a KVM virtual machine from a tier template. This procedure covers
power operations and the text console. It does not cover billing, network
changes, disk resize, or backup. Those need an operator.

## 02 What the customer controls

| Need | Operation | Effect on the guest |
|------|-----------|---------------------|
| Start a stopped machine | Resume (start) | Boots from the installed disk. |
| Restart cleanly | Reboot (guest) | The guest shuts down services, then restarts. |
| Recover a hung machine | Reset (hard reboot) | Cuts power and restarts. Risk: unsaved data is lost. |
| Stop cleanly | Power off (shutdown) | The guest shuts down services and stops. |
| Stop a hung machine | Power off (hard) | Cuts power. Risk: unsaved data is lost. |
| Reach a machine with no network | Console | Opens the VNC screen in the browser. No SSH needed. |

CAUTION: A hard operation cuts power without a sync. Run the clean operation
first and wait 2 minutes.

Termination (delete) is not customer self-service. Ask Stephen.

## 03 Customer handout (copy this section)

### 3.1 Get your account

Stephen creates your account and gives you the password. Your account is
`<customer>@becklab.cloud`.

### 3.2 Open your machine list

1. Open `https://one.becklab.cloud`.
2. Enter your account and password.
3. Select **VMs**. Your machine is in the list.

⚠ Not working yet: the BeckCloud edge sends customer accounts to the admin
single sign-on page, which rejects them. Blocker 1 in the audit covers the fix.

### 3.3 Open the console

1. Select your machine in the list.
2. Open the console panel.
3. Use the keyboard inside that window. The console works even when the network
   is broken, so it is how you recover a bad firewall rule.

The console is browser-only. Your machine's VNC port listens on `127.0.0.1` on
the hypervisor, so a VNC client on your laptop cannot reach it. This is by
design.

### 3.4 Run a power operation

1. Select your machine in the list.
2. Open the power menu for that row.
3. Pick the operation from the table in section 02.
4. Wait for the state column to change. A boot takes about 30 seconds.

The state names are: `RUNNING` (booted), `POWEROFF` (stopped, disk kept),
`HOLD` (not allowed to boot), `PENDING` (waiting for capacity), `ARCHIVED`
(deleted).

### 3.5 Limits

| Tier | vCPU | RAM | Disk | Price |
|------|------|-----|------|-------|
| micro | 1 | 1 GiB | 10 GiB | $3 per month |
| small | 2 | 2 GiB | 20 GiB | $7 per month |
| medium | 4 | 4 GiB | 40 GiB | $15 per month |
| large | 8 | 8 GiB | 80 GiB | $25 per month |

Your account also has a cap on total running machines, memory, storage, and IP
leases. Ask for the numbers for your account; they change as the host grows. A
machine that stays `PENDING` has hit a cap.

### 3.6 Command line and API

Not available to customers. Only the browser interface works. Ask for an
operation you need to automate and Stephen will schedule it or approve an API
token.

### 3.7 Get help

Ask Stephen with: your machine name, the state column, the operation you ran,
and the time you ran it. A screenshot of the console helps.

## 04 Operator procedure (interim, verified)

Until Blocker 1 closes, customers ask and the operator acts. Run these on
becklab as `oneadmin`. Replace `<id>` with the VM id.

1. List the customer machines and confirm the owner before you touch anything:

   ```bash
   sudo -u oneadmin onevm list -f id,name,uname,state
   ```

2. Run the operation:

   ```bash
   sudo -u oneadmin onevm shutdown <id>   # clean ACPI shutdown
   sudo -u oneadmin onevm reboot <id>     # clean guest reboot
   sudo -u oneadmin onevm poweroff <id>   # cut power, guest keeps state on disk
   sudo -u oneadmin onevm hold <id>       # keep stopped, block the scheduler
   sudo -u oneadmin onevm resume <id>     # allow boot, then boot
   sudo -u oneadmin onevm reset <id>      # hard reboot
   ```

3. Verify the state change:

   ```bash
   sudo -u oneadmin onevm show <id> | grep -E '^(STATE|LIFETIME_STATUS)'
   ```

Notes from live testing on 2026-12-12:

- All six verbs above are valid. Each one resolves to the XML-RPC call
  `one.vm.action`.
- OpenNebula rejects an operation that does not fit the current state, for
  example: `Error performing action "poweroff": This action is not available for
  state POWEROFF`. That is not a permission failure.
- `onevm terminate <id> --hard` deletes the VM. Never run it for a customer who
  did not ask for deletion.
- `onevm vnc <id>` tries to start a local client (`vinagre`) and fails on a
  headless host. Use the browser console instead.
- Customer account creation and cloud-init key setup belong to
  [VPS Customer Onboarding](vps-customer-onboarding.md).

## 05 Preconditions before the handout ships

1. Blocker 1: give customers a working sign-in path. Needs a decision.
2. Blocker 2: stop cross-tenant VM reads before you sell seat number two. Use
   one ONE group per customer.
3. Confirm the Sunstone button labels with a real customer account. Section 03
   names the operations, not the exact UI labels, because no customer account
   could sign in during this audit.
4. Re-verify the host capacity before each sale. See card `109defb8` for the
   memory the Innovatest VMs still hold.
