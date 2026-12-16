# VPS Metering & Invoicing (Hypervisor-as-a-Service billing)

Status: **metering live (2026-12-16), collection pending a payment-rails
decision (Stephen)** — card `c07d1e82`, child of `bf84f218`.

This is the billing half of business-plan #11. Tier specs and the sell/no-sell
gates live in `vps-offerings.md`; this page covers usage metering → invoices
and the payment options proposed for decision.

## How metering works (no new daemons)

OpenNebula 7.2 meters every VM natively and becklab ships with
`opennebula-showback.timer` (daily oneshot, as `oneadmin`:
`/usr/bin/oneshowback calculate`). It stores per-VM, per-month records in
oned's DB:

| Field | Meaning |
|---|---|
| `HOURS` | hours the VM held resources in the month (incl. poweroff reservations — `SHOWBACK_ONLY_RUNNING="no"` on this AIO) |
| `RHOURS` | hours actually **running** — this is what customers pay on |
| `CPU/MEMORY/DISK_COST`, `TOTAL_COST` | oned's own cost math — left at zero (see "Why not oned COST") |

Proven live 2026-12-16 (`oneshowback list -s 12/2026 -e 12/2026`): December
records show 264 h for the always-on K3s VMs at day 11, and 0.01–0.03 h for
the e2e test VMs 65–68 — **including VMs terminated mid-month**, which is the
hard part of VPS billing and the reason to use showback instead of polling
`onevm list` from a cron.

## Tier attribution + invoice CLI

`vps-invoice` (installed to `/usr/local/bin/vps-invoice` on becklab by
`ansible/playbooks/15-one-vps-billing.yml`, source
`ansible/playbooks/files/vps-invoice.py`):

1. Reads the month's showback records (`oneshowback list -x`).
2. Joins each `VMID` to its **source template** via the `oneacct` deployment
   history, whose VM snapshot carries `TEMPLATE_ID` — survives VM renames and
   terminations. Customer-chosen VM names are never trusted for pricing.
3. Prices tier templates (`vps-micro/small/medium/large-tpl` looked up **by
   name**, ids may shift) and prorates the flat monthly price by running
   hours: `cost = price × RHOURS / hours_in_month`. Full month ⇒ exactly
   $3 / $7 / $15 / $25 (business-plan #11).
4. Any VM whose source template isn't a tier template (homelab infra,
   customer-cloned private templates) is listed **UNBILLED** for human
   review — never silently priced.

```bash
# on becklab (root or oneadmin)
vps-invoice                      # current month, human table + per-user totals
vps-invoice --month 2026-12      # explicit month
vps-invoice --month 2026-12 --csv      # ledger rows for the books
vps-invoice --month 2026-12 --recalculate  # force oneshowback calculate first
```

Read-only against oned unless `--recalculate`; the daily timer keeps records
current, so month-end re-runs after the last day settle the final number.
Invoices can be archived to `/srv/one-billing/` (ledger dir, `oneadmin`
owned). `oneshowback list` also renders the raw hours for any month:
`oneshowback list -s MM/YYYY -e MM/YYYY`.

**Why not oned COST (DEFAULT_COST / template COST):** it prices per-unit
resource consumption (CPU/MEM/DISK cost coefficients) with `CPU_COST`/
`MEMORY_COST`/`DISK_COST`, not flat tier subscriptions. Mapping four flat
prices onto those coefficients means global `oned.conf` edits + an `oned`
restart on the hypervisor that hosts the whole homelab — bad trade when the
flat tier math is exact and restart-free in `vps-invoice`. Revisit only if
the model ever shifts to true pay-per-use metering.

## Collection — decision needed (Stephen)

`vps-invoice` output is the ledger input; nothing charges anyone. Options,
cheapest first:

1. **Manual ledger + Stripe Payment Links / Bank transfer.** Monthly CSV →
   send each customer a payment link (or wire details); track paid/unpaid in
   a simple ledger file in `/srv/one-billing/`. Zero integration, zero API
   work, ~2 min/customer/month. Suits ≤ 5 pilot customers. Dunning = you
   emailing people, then `onevm poweroff`.
2. **Stripe Billing (subscriptions per tier).** One Stripe product per tier,
   customers subscribe at onboarding, `invoice.payment_failed` webhook →
   `onevm poweroff` (needs the webhook reachable + a tiny receiver service —
   the sandbox-portal pattern fits). Recurring revenue handled properly,
   ~3% + $0.30 per charge. Build cost ~2–3 h. Right choice once there are
   more than a handful of customers.
3. **Stripe metered billing via usage records.** Push per-customer `RHOURS`
   from `vps-invoice --csv` to Stripe as usage events; Stripe renders the
   invoice. True pay-per-use if flat tiers ever feel wrong. Most moving
   parts; only worth it with real demand.
4. **PayPal subscriptions.** Widely recognized, worse webhooks than Stripe,
   similar fees. Fallback if Stripe is ever a problem.

Recommendation: **start (1)** — the sell gate is network isolation anyway
(`vps-network-isolation.md`), so there is no revenue to automate yet; decide
(2) at first 3 paying customers. Tax/invoicing formalities (receipts, VAT/
sales tax thresholds) ride on the same decision — flagging, not deciding.

Open questions that change the answer:
- Refunds/prorations on mid-month termination? Current math handles it
  automatically (prorated by RHOURS).
- Poweroff-but-reserved time (`HOURS` > `RHOURS`)? Currently **not** billed
  (pay-on-running only). If customers abuse poweroff-hoarding, switch to a
  `HOURS` basis — one-line change.

## Operational notes

- Card fees/chargebacks/tax are business decisions — this page only makes
  usage undeniable.
- The showback timer existed but was found **active yet disabled** on the
  AIO (2026-12-16) — a reboot would have silently stopped metering.
  `15-one-vps-billing.yml` now enables + starts it; verify with
  `systemctl is-enabled opennebula-showback.timer` (expect `enabled`).
- Cross-tenant caveat from `research/vps-selfservice-audit-2026-12-12.md`:
  until per-customer ONE groups land, showback's group columns are all
  `users` — irrelevant to `vps-invoice` (it prices by owner + template), but
  it means ONE's own quota UI can't be trusted for per-customer caps yet.

## History

- 2026-12-16: showback metering verified live; `vps-invoice` CLI +
  `15-one-vps-billing.yml` shipped; payment options proposed (card
  `c07d1e82`).
