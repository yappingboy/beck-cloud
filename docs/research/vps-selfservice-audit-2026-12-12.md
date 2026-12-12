# VPS Self-Service Audit (2026-12-12)

**Status:** Dated research record. Cite with this date. Re-verify before you act
on it.
**Card:** `89442087` (VPS self-service portal or customer API docs).
**Question:** Can a BeckCloud VPS customer run power operations and open a
console without an operator?

**Answer:** No. Three independent blockers stop customer self-service. The
Sunstone web UI plus written procedures is still the cheapest fix, so the
~3 hour custom dashboard is not needed yet. Build the dashboard only after the
three blockers close, because the dashboard needs the same three fixes.

All findings verified live on becklab (OpenNebula 7.2.0) and the k3s edge on
2026-12-12. The companion procedure is
[VPS Customer Self-Service](../runbooks/vps-customer-selfservice.md).

---

## Blocker 1 — the edge blocks customers from the ONE login page

`https://one.becklab.cloud` serves FireEdge through the k3s edge. That route
carries the admin SSO chain, so a customer never reaches the OpenNebula sign-in
form.

Live route (ns `opennebula`, IngressRoute `opennebula`):

```yaml
routes:
- match: Host(`one.becklab.cloud`)
  middlewares:
  - name: security-headers        # namespace traefik
  - name: sso-admin-chain        # namespace identity
  services:
  - name: opennebula-sunstone
    port: 2616
```

`sso-admin-chain` decomposes to this chain, and the admin oauth2-proxy
instance enforces Keycloak group membership:

```yaml
# middleware sso-admin-chain (ns identity)
chain:
  middlewares:
  - name: oauth2-redirect-admin
  - name: keycloak-forwardauth-admin     # forwardAuth -> oauth2-proxy /oauth2/auth
  - name: admin-role-check              # sets X-BeckCloud-Role-Required: beckcloud.admin

# configmap oauth2-proxy (ns identity)
oidc_groups_claim = "groups"
allowed_groups = ["/admins", "/auditors", "/service", "/dev", "/download",
                  "/cms", "/monitor", "/security", "/gaming", "/3dp", "/infrastructure"]
```

A VPS customer joins only LLDAP group `vps-customers` (onboarding runbook step
1). That group maps to no Keycloak group in `allowed_groups`, so oauth2-proxy
answers 403. Proof that the edge, not OpenNebula, answers first:

```console
$ curl -sk -o /dev/null -w '%{http_code}\n' https://one.becklab.cloud/
401
$ curl -skI https://one.becklab.cloud/ | grep -i '^refresh'
refresh: 0; url=https://oauth2.becklab.cloud/oauth2/start?rd=https://one.becklab.cloud/
```

`docs/runbooks/vps-customer-onboarding.md` step 2 says the customer signs in at
`https://one.becklab.cloud`. That step is not achievable today. The corrected
text is in that file.

**Options (needs Stephen):**

1. Add one hostname with a customer-grade chain, for example
   `vps.becklab.cloud`, and let OpenNebula LDAP auth guard it. This matches the
   design the onboarding runbook already assumes. It exposes a login page to the
   internet, so pair it with rate limiting.
2. Sync LLDAP group `vps-customers` into Keycloak as `/vps-customers` and add a
   second oauth2-proxy instance whose `allowed_groups` is that one group. Admin
   hosts keep the strict instance. Most work, best isolation.
3. Give customers the admin group. Do not do this. It grants every admin host.

---

## Blocker 2 — customers in ONE group `users` can read each other's VMs

This is a security defect, not a missing feature. Every onboarded customer lands
in ONE group `users` (the LDAP gate maps everyone to `mapping_default 1`), and
OpenNebula 7.2 lets a same-group user read another user's VM in full.

Test performed 2026-12-12: created user `nova-c1doc` (core auth, group `users`),
then called the API as that user only.

```console
# as nova-c1doc
$ onevm list            # shows VM 63 (owner innovatest), VM 48, VM 39 …
$ onevm show 63         # returns the FULL VM template of another tenant
```

The returned document includes the `CONTEXT` block and the `GRAPHICS` block. The
context block carries cleartext per-tenant secrets, including a `PASSWORD=`
entry and a cloud-init `sudo` password, and the graphics block exposes the VNC
port (`PORT="59xx"`). Values are not repeated here on purpose. The VM's own
permission bits say no group access, so the bits are not what governs reads:

```console
PERMISSIONS
OWNER : um-
GROUP : ---
OTHER : ---
```

Impact for sold VPS seats: any customer can read any other customer's host name,
private IP, VNC port, and context passwords, then connect the console with those
credentials. This affects the current accounts in group `users`
(`david42bec`, `innovatest`, `yappingboy`) and every future customer.

**Mitigations, in order of preference:**

1. One ONE group per customer, applied with `oneuser chgrp` at onboarding. The
   tier groups `vps-tier-micro/small/medium/large` (ONE ids 100-103) exist but
   hold 0 users. Per-customer groups also give per-customer quotas, which the
   billing card (`c07d1e82`) needs anyway.
2. A deny-by-default identity and access management (IAM) policy that limits
   VM read and manage rights to the owner. Test it in a scratch group first. A
   wrong default policy locks the admin user out of the UI too.
3. Keep shared group `users` and accept cross-tenant disclosure. Do not sell
   seats this way.

Do not fix this by hand-editing the ONE database.

---

## Blocker 3 — no API or CLI path for customers

The card's cheap option assumed customers could use the `one` CLI against the
XML remote procedure call (XML-RPC) application programming interface (API). They
cannot, and no customer-facing CLI install is documented because the endpoint is
not reachable.

`oned` serves XML-RPC on `becklab:2633`, which is not published. The published
path is the same SSO-guarded host:

```console
$ curl -sk -o /dev/null -w '%{http_code}\n' -X POST -H 'Content-Type: text/xml' \
    --data '<methodCall><methodName>one.system.version</methodName><params></params></methodCall>' \
    https://one.becklab.cloud/RPC2
401          # oauth2-proxy redirect body, not an XML-RPC fault
```

Verified locally on becklab: `http://localhost:2633/RPC2` answers XML-RPC
(HTTP 200, auth fault without credentials). So the API works. The edge hides it
from password-only clients. Basic-auth access needs an oauth2-proxy bypass for
`/RPC2`, which would expose a privileged password API to the internet. Do not
open that without a decision.

Recommendation: keep customers on the web UI. Document the CLI as an operator
interface (the appendix in the companion runbook). If a customer API becomes a
sellable feature, gate it on a token, an allowlisted source range, and its own
hostname.

---

## Fact checks done during the audit

These correct or confirm statements in `docs/runbooks/vps-customer-onboarding.md`.

| # | Statement | Result | Evidence |
|---|-----------|--------|----------|
| 1 | Powered-off VMs consume the group MEMORY cap, so a new customer VM "dies on quota". | **False as written.** | Group `users` showed `16G / 16G` used (VM 63, powered off). `onetemplate instantiate 24` still succeeded and VM 80 reached `ACTIVE`. ONE counts the usage but does not block the boot. |
| 2 | Tier templates 24-27 exist with the business-plan specs. | True. | `onetemplate show 24..27`: micro 1 vCPU/1 GiB/10 GiB $3, small 2/2/20 $7, medium 4/4/40 $15, large 8/8/80 $25. |
| 3 | Group `users` caps: 4 running VMs, 16384 MB, 8.0 CPU shares, DS 105 = 160 GB, net 2 = 8 leases. | True. | `onegroup show 1` output on 2026-12-12. |
| 4 | Console access is web-only. | True. | Templates set `GRAPHICS=[LISTEN="127.0.0.1", TYPE="VNC"]`; VNC ports start at 5900 (`VNC_PORTS` in `/etc/one/oned.conf`). The browser console runs through `opennebula-fireedge` plus `guacd` (`guacd` in `/etc/one/fireedge-server.conf`, listener on port 4822). A customer VNC client cannot dial the VM. |
| 5 | `opennebula-sunstone.service` must run for the UI. | **False.** | Unit is `inactive` and `/etc/one/sunstone-server.conf` does not exist in OpenNebula 7.2. The UI is FireEdge (`opennebula-fireedge.service`, active, port 2616). The k3s Service is only named `opennebula-sunstone`. |
| 6 | The customer CLI verbs for power operations. | True, all valid. | `onevm hold/resume/poweroff/shutdown/reboot/reset/suspend/stop/undeploy/terminate/cancel` all resolve to `one.vm.action`. Probe: each verb against VM 999999 returns `[one.vm.action] Error getting virtual machine [999999]`, never "unknown command". |

---

## Cleanup and safety notes

- Test user `nova-c1doc` deleted, its credential file removed, and the test VM
  80 hard-terminated. Verified: `onevm list -x` has no VM 80, `oneuser list` has
  no `nova-c1doc`.
- No production VM was powered, rebooted, or reconfigured.
- Secrets seen during the cross-tenant read are not quoted in this record.
- A second run should re-check Blocker 2 after per-customer groups exist.
