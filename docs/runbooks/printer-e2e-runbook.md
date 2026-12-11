# Printer fleet → FDM Monster → E2E print runbook

**Cards:** `d90896e7-54d2-4423-9c9f-e8d752d0ca9e` (epic gate, child of `f374cc76`) · design: [3dprint-workflow-design.md](../research/3dprint-workflow-design.md)
**Verified:** 2026-12-11 (idle-worker run). FDM Monster **2.1.1**, ns `3dprinting`, `fdm.becklab.cloud` (hostNetwork pod on k3s `.20`, NodePort 30696).

## Gate definition (what "done" means)

CADAM model → Manyfold library → headless slice → G-code upload → FDM Monster starts job → **first layer moves**, nobody SSHes anywhere or touches the printer console.

## State as verified 2026-12-11

| Fact | Value | Evidence |
|---|---|---|
| Registered printers | exactly **1**: id 1, name `Prusa` | `printer` table in `/app/database/fdm-monster.sqlite` (copied from pod) |
| URL / type | `http://172.16.50.5` · `printerType=1` = **Moonraker** (Klipper), enum from `/app/dist` (`Moonraker = 1`, `PrusaLink = 2`) | sqlite + grep |
| Floor | `Stephen Office` | `floor` table |
| Printer reachability | **DEAD**: ARP `FAILED` from `.20` and sandbox; `EHOSTUNREACH` in `MoonrakerWebsocketAdapter` logs since the 2026-11-29 pod boot; ping sweep of `172.16.50.1–.60` from `.20` → zero live hosts, all ARP `INCOMPLETE` | `ip neigh`, `kubectl logs deploy/fdmmonster -n 3dprinting` |
| Ever worked? | No proof: only 2 jobs ever (`X-Motor_Holder_x1-002/003.gcode`, 2026-08-20), both still `PENDING`, never `PRINTING` | `print_job` table |
| Printer API key | empty on the registration (`apiKey=''`, `username=''`) | `printer` table |
| FDM Monster auth | `loginRequired: true`; users `admin`, `yappingboy`; **0 API keys** in DB; password not in repo nor secret store | `settings`/`user`/`api_key` tables |

### Suspected config bug

Moonraker's default port is **7125**, but the registration uses `http://172.16.50.5` (port 80, that's the Fluidd/Mainsail web UI if anything, not the API). Even with the printer powered on, this URL likely fails. Fix during re-registration.

## What the gate needs from Stephen (blockers, in order)

1. **Is the printer alive and where?** Power state of the Klipper machine behind `172.16.50.5`, its actual model, and a DHCP reservation/static IP. `172.16.50.0/24` currently has zero live hosts: dark VLAN or device off.
2. **Moonraker facts**: API port (default 7125) and whether `moonraker.conf` sets an `[api] key` (needs `~/printer_data/config/moonraker.conf` on the printer's SD/Pi).
3. **FDM Monster credential**: log into `fdm.becklab.cloud` → Settings → API Keys → create one, then store it in the Control UI secret store as `FDM_MONSTER_API_KEY` (no plaintext in chat/repo). Alternatively confirm the `admin` password is in your password manager; the agent only ever needs the API key.
4. **Slicer canonical path** (card `72a5998d`): GUI-only OrcaSlicer cannot feed the E2E gate; no slice API exists. Decide: temporary capability-add GUI + manual slice, or build the headless slice service. Without this, leg 2 of the chain stays human-powered.

## Once the printer is back: resume steps

```bash
# 1. Prove Moonraker (from k3s .20 or any host on the LAN):
curl -sS http://<printer-ip>:7125/printer/info   # expect {"result":{"status":"ready"...}}

# 2. Re-register / fix (UI: fdm.becklab.cloud → Settings → Printers → Prusa → Edit):
#    URL  http://<printer-ip>:7125   (Moonraker)
#    API key: from moonraker.conf if set. Then verify card turns green/online.

# 3. Auth headless (docs: https://docs.fdm-monster.net/docs/developer/api/ (this build is 2.1.1); if a path 404s, read the live controllers inside the pod: /app/dist/controllers/*.controller.js):
#    POST /api/auth/login {"password":"***"} → token
#    GET  /api/printers            → printer list, check isConnected
#    POST /api/printer-files/upload (multipart; header fdm-monster-file-upload: {"fileName":"benchy.gcode","path":"","printerId":1})
#    POST /api/printers/1/print    {"fileName":"benchy.gcode"}   # route /:id/print exists in the 2.1.1 build
```

4. Watch the job: `GET /api/print-jobs`: status should leave `PENDING` → `OPERATIONAL`/printing. The two August `PENDING` rows can then be cleaned from the UI (they poison the queue view).
5. E2E test artifact: any small STL from Manyfold → slice (manual via slicer.becklab.cloud noVNC until the headless service exists) → upload → start → watch first layer via camera or eyeball.
6. Optional follow-ups already on the epic: Spoolman spool wiring, FDM Monster webhooks → status page.

## Evidence appendix (all commands re-runnable)

```bash
# DB state (read-only copy):
POD=$(kubectl get pod -n 3dprinting --no-headers | awk '/fdmmonster/{print $1}')
kubectl cp -n 3dprinting "$POD:/app/database/fdm-monster.sqlite" /tmp/fdm.sqlite
sqlite3 -header /tmp/fdm.sqlite 'select id,name,printerURL,printerType,enabled from printer;'
sqlite3 /tmp/fdm.sqlite 'select count(*) from api_key; select count(*) from print_job;'

# Printer socket errors:
kubectl logs -n 3dprinting deploy/fdmmonster | grep -iE 'moonraker|EHOSTUNREACH' | tail

# Device reachability (run from a LAN host, e.g. k3s .20):
ping -c1 -W2 172.16.50.5; ip neigh show 172.16.50.5
```

**Secret hygiene:** the sqlite `settings` table contains FDM Monster's JWT signing secret and the `user` table contains bcrypt hashes. Never copy those into docs, commits, or chat. The DB copy used above was read locally from `/tmp/fdm.sqlite`.

## Security note (flagged, not acted on)

`fdm.becklab.cloud` `/api` bypasses the SSO middleware at Traefik (by design for API clients), and API auth is just the app login. With `loginRequired: true` and zero API keys that's acceptable today, but when the API key is created, give it the minimum role (no admin) and keep `AUTH_CONFIG` rotation in mind.
