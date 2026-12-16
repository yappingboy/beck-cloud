#!/usr/bin/env python3
"""vps-invoice — BeckCloud VPS tier billing from OpenNebula showback records.

One read is one truth: `oneshowback calculate` (opennebula-showback.timer,
daily, as oneadmin) already stores per-VM monthly HOURS (metered) and RHOURS
(running) inside oned's DB — including for VMs since terminated. This CLI
joins those records to the VPS tier templates and emits the month's invoice:

    tier price is a flat monthly rate, prorated by running hours:
        cost = price * RHOURS / hours_in_month
    so a VM up the whole month bills exactly the advertised price
    ($3 / $7 / $15 / $25 — business-plan #11, docs/reference/vps-offerings.md).

Tier attribution: every showback VM_ID is looked up in `oneacct` deployment
history, whose VM template snapshot carries TEMPLATE_ID (the source template
id at instantiate time — survives renames and terminations). VMs whose source
template is not a VPS tier template (homelab VMs, private copies) are listed
under UNBILLED for human review, never silently priced.

Collection is NOT automated: payment rails await Stephen's decision
(workboard card c07d1e82, options in docs/reference/vps-metering.md).
This output is the ledger input.

Run on becklab as root or oneadmin (ONE_AUTH /var/lib/one/.one/one_auth):

    vps-invoice                      # current month, human-readable
    vps-invoice --month 2026-12      # explicit month
    vps-invoice --month 2026-12 --csv
    vps-invoice --month 2026-12 --recalculate   # force oneshowback calculate first

Stdlib only; OpenNebula 7.2 CLI XML/JSON as inputs.
"""

import argparse
import calendar
import datetime as dt
import os
import subprocess
import sys
import xml.etree.ElementTree as ET
from collections import defaultdict

# tier name -> monthly USD price (business-plan.md #11; keep in sync with
# docs/reference/vps-offerings.md). Template lookup is BY NAME so template ids
# may shift without breaking pricing.
TIER_TEMPLATES = {
    "vps-micro-tpl": 3.00,
    "vps-small-tpl": 7.00,
    "vps-medium-tpl": 15.00,
    "vps-large-tpl": 25.00,
}


def run(cmd):
    """Run a one CLI command, return stdout; abort on failure with stderr."""
    env = dict(os.environ)
    # works as root via the oneadmin core-auth file, or natively as oneadmin
    env.setdefault("ONE_AUTH", "/var/lib/one/.one/one_auth")
    p = subprocess.run(cmd, capture_output=True, text=True, env=env)
    if p.returncode != 0:
        sys.exit(f"error: `{' '.join(cmd)}` failed rc={p.returncode}: "
                 f"{p.stderr.strip() or p.stdout.strip()}")
    return p.stdout


def parse_month(label):
    return dt.datetime.strptime(label, "%Y-%m").date().replace(day=1)


def tier_template_ids():
    """{template_id: (name, monthly_price)} for the shared tier templates."""
    xml = run(["onetemplate", "list", "-x"])
    out = {}
    root = ET.fromstring(xml)
    for tpl in root.iter("VMTEMPLATE"):  # onetemplate pool XML element name
        tid = tpl.findtext("ID")
        name = tpl.findtext("NAME")
        if tid and name in TIER_TEMPLATES:
            out[tid] = (name, TIER_TEMPLATES[name])
    missing = set(TIER_TEMPLATES) - {n for n, _ in out.values()}
    if missing:
        sys.exit(f"error: tier template(s) not found on this OpenNebula: "
                 f"{', '.join(sorted(missing))}")
    return out


def vm_template_map(since):
    """{vm_id: source_template_id} from deployment history snapshots."""
    import json
    data = json.loads(run(["oneacct", "-j", "-s", since.strftime("%Y-%m-%d")]))
    hist = data.get("HISTORY_RECORDS", {}).get("HISTORY", [])
    if isinstance(hist, dict):  # single-record responses unwrap differently
        hist = [hist]
    out = {}
    for rec in hist:
        oid = rec.get("OID")
        tpl_id = (rec.get("VM", {}).get("TEMPLATE", {}) or {}).get("TEMPLATE_ID")
        if oid and tpl_id:
            out[str(oid)] = str(tpl_id)
    return out


def showback_records(month):
    label = month.strftime("%m/%Y")
    xml = run(["oneshowback", "list", "-x", "-s", label, "-e", label])
    root = ET.fromstring(xml)
    for node in root.iter("SHOWBACK"):
        yield {
            "vmid": node.findtext("VMID"),
            "vmname": node.findtext("VMNAME"),
            "uname": node.findtext("UNAME"),
            "hours": float(node.findtext("HOURS") or 0),
            "rhours": float(node.findtext("RHOURS") or 0),
        }


def main():
    ap = argparse.ArgumentParser(
        description="VPS tier invoices from OpenNebula showback records")
    ap.add_argument("--month", help="billing month YYYY-MM (default: current)")
    ap.add_argument("--csv", action="store_true",
                    help="machine-readable ledger rows instead of a table")
    ap.add_argument("--recalculate", action="store_true",
                    help="run `oneshowback calculate` first (same as the "
                         "daily timer; settles closed months on demand)")
    args = ap.parse_args()

    month = parse_month(args.month) if args.month else \
        dt.date.today().replace(day=1)
    if args.recalculate:
        # Same job the daily timer runs (it recomputes a rolling window;
        # verified: closed months settle to exact full-month hours).
        run(["oneshowback", "calculate"])

    hours_in_month = calendar.monthrange(month.year, month.month)[1] * 24
    tiers = tier_template_ids()
    by_tpl = {tid: (n, p) for tid, (n, p) in tiers.items()}
    vm_tpl = vm_template_map(month - dt.timedelta(days=365))

    billed = []
    unbilled = []
    for rec in showback_records(month):
        tid = vm_tpl.get(rec["vmid"])
        if tid in by_tpl:
            name, price = by_tpl[tid]
            cost = price * rec["rhours"] / hours_in_month
            billed.append(dict(rec, tier=name, price=price, cost=cost))
        else:
            unbilled.append(rec)

    label = month.strftime("%Y-%m")
    if args.csv:
        print("month,user,vm_id,vm_name,tier,running_hours,monthly_price,cost_usd")
        for b in sorted(billed, key=lambda r: (r["uname"], r["vmname"])):
            print(f"{label},{b['uname']},{b['vmid']},{b['vmname']},"
                  f"{b['tier']},{b['rhours']:.2f},{b['price']:.2f},"
                  f"{b['cost']:.2f}")
    else:
        print(f"# VPS invoices for {label} "
              f"(basis {hours_in_month} h, prorated running hours)")
        print(f"{'USER':<14}{'VM':<22}{'TIER':<16}{'RUN_H':>8}"
              f"{'PRICE':>8}{'COST':>8}")
        per_user = defaultdict(float)
        for b in sorted(billed, key=lambda r: (r["uname"], r["vmname"])):
            print(f"{b['uname']:<14}{b['vmname']:<22}{b['tier']:<16}"
                  f"{b['rhours']:>8.2f}{b['price']:>8.2f}{b['cost']:>8.2f}")
            per_user[b["uname"]] += b["cost"]
        for user, total in sorted(per_user.items()):
            print(f"{'':<14}{'TOTAL ' + user:<38}{'':>10}{total:>8.2f}")
        if unbilled:
            print("\n# UNBILLED — VMs outside tier templates (homelab infra "
                  "or private template copies); review, not an error:")
            for r in sorted(unbilled, key=lambda r: (r["uname"], r["vmname"])):
                print(f"#   {r['uname']:<12}{r['vmname']:<24}"
                      f"vm {r['vmid']}  run {r['rhours']:.2f} h")
        if not billed:
            print("(no tier VMs metered for this month)")


if __name__ == "__main__":
    main()
