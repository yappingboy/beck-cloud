# Innovatest test VM reclaim (becklab) — AWAITING OWNER SIGN-OFF

Workboard card: `109defb8-9ce7-42c1-b9c0-1703a5773a6a` (parent `bf84f218`).
Status: verified & staged. **Do not run the terminate commands until owner confirmation is recorded on the card.**

## Why

becklab host RAM is the binding constraint for VPS sales (business-plan "4 medium or equivalent").
Total 219.8G, allocated 204.5G → only ~15.3G allocatable with K3s up. Two poweroff VMs from the
July Innovatests POC still hold ~16.9G in the scheduler pool.

## Verified state (2026-12-12 01:55 UTC, read-only `one*` CLI checks on becklab / 172.16.0.7)

| Item | Fact |
|---|---|
| VM 62 `vr-Innovatests-Router-0` | 512M / 1 CPU, POWEROFF since 2026-07-17 (147 d). Owner `yappingboy:oneadmin`. Instance of virtual router 4 `Innovatests-Router` (NICs: Innovatests-network, k3s-ext). |
| VM 63 `samsampson-test-2` | 16G / 1 CPU, POWEROFF since 2026-07-17. Owner `innovatests:users`. ETH0 172.16.0.24 (k3s-ext). |
| Scheduler hold | POWEROFF VMs keep their reservation: 16G + 0.5G = ~16.9G. |
| Network impact | Innovatests-network (vnet 3) has exactly 1 used lease — the router itself (`V:62`, 192.168.101.2). No other VM sits on the private net, so terminating router + test VM breaks nobody's connectivity. |
| Data safety | VM 63's OS disk is registered image **#24 `samsampson-test`** (3.5G, `innovatests:users`, default datastore). Registered images survive `onevm terminate`; the VM can be re-instantiated from it in ~a minute. |
| Untouched | VM 38 k3s-server, 39 k3s-worker-1, 48 Ubuntu Minimal (all running). |

## Commands (gated on sign-off; run as oneadmin on becklab)

```bash
# Router (owner: yappingboy/Stephen) — terminate the vrouter, not just the VM,
# or the scheduler may recreate VM 62 under vrouter 4:
onevrouter terminate 4

# Tenant VM (owner: innovatests/samsampson) — frees 16G, keeps image #24:
onevm terminate 63 --keep-disk

# Verify headroom restored (USED ALLOCATED should drop to ~187.6G, ~32G free):
onehost show 172.16.0.7   # MEMORY section
onevm list
```

Partial options: only 63 approved → +16G (enough for 2 mediums). Only 62 → +0.5G (noise).
If 63's owner wants the VM record itself kept, `onevm delete 63` after they pull a copy is NOT
safe-by-default — `terminate --keep-disk` is the chosen path (image survives either way).

## Owner confirmation draft (Stephen sends; Nova does not contact owners externally)

> Becklab cleanup: your July POC VMs — `samsampson-test` (VM 63, 16G) and `Innovatests-Router`
> (VM 62 / vrouter 4) — have been powered off since July 17. I'd like to terminate the VM records
> on <date> to free ~17G for the VPS store. Your base disk image (`samsampson-test`, 3.5G) stays
> in the catalog, so rebuilding the VM takes a minute whenever you need it. Reply OK and I'll proceed.

## Recovery

Record confirmation (who/when) as a comment on card `109defb8`, run the commands, verify
`onehost show` allocated drops, unblock/complete the card.
