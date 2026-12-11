# orcaslicer

**Status: FIXED 2026-12-11** (cards `9db1502a` / `7b964ecc`; beck-cloud `76ed89f` + `e748063`). Historical fault, kept for the record: pod reports `1/1 Running` in `3dprinting`, but the container log is a repeating crash loop of the s6 stage that drops privileges (`kubectl logs -n 3dprinting deploy/orcaslicer`, 2026-12-08):

```
s6-applyuidgid: fatal: unable to set supplementary group list: Operation not permitted
2026/12/08 00:59:50 [emerg] 240285#240285: chown("/var/lib/nginx/body", 33) failed (1: Operation not permitted)
```

The 2026-11-29 drop-ALL hardening left this s6/PUID image with zero capability keeps, so the bundled nginx never bound 3001 and `slicer.becklab.cloud` was effectively down. Fix applied: `add:[CHOWN, DAC_OVERRIDE, FOWNER, SETGID, SETUID]` on top of `drop:[ALL]` — the family keeps set (spoolman/manyfold/bumpmesh) plus `CHOWN` for nginx chowning its temp dirs to the worker uid; no `NET_BIND_SERVICE` (this nginx binds 3001). Verified 2026-12-11: logs free of fatals, `https://127.0.0.1:3001/` answers 200 in-pod (`<title>OrcalSlicer`), and `slicer.becklab.cloud` returns 401 from `sso-admin-chain` only. Time-boxed: `SETUID`/`SETGID` re-open part of the hardening until the headless slice-service decision (card `72a5998d`, Stephen's call). Old removal/keep card `21807ae9` no longer exists on the board. Related failure mode: skill note `s6-capabilities-crashloop`.

**Purpose:** OrcaSlicer — browser-accessible 3D slicing engine for FDM printers.

**What it does:** OrcaSlicer is a fork of PrusaSlicer/BambuStudio that prepares 3D models for printing by generating G-code. This deployment runs the Linuxserver.io containerized version, which exposes OrcaSlicer's graphical interface over VNC/noVNC on port 3001, allowing remote access via a web browser. Configurations, printer profiles, and material presets are persisted on a dedicated PVC.

**Resources:**
| Type | Details |
|------|---------|
| CPU | 500m request / 4 limit |
| RAM | 2Gi request / 8Gi limit |
| PVCs | `orcaslicer-config` (5 GiB, local-path, node `ip-192-168-100-11`) |

**Ports:**
- `3001` — OrcaSlicer noVNC web UI (ClusterIP, internal). Labeled as `https` in the service.

**Middleware / Ingress:**
- Ingress: `slicer.becklab.cloud` → Service `orcaslicer` (port 3001). Managed by Traefik with TLS.

**Environment variables:**
- `PUID` — `1000`
- `PGID` — `1000`
- `TZ` — `America/New_York`

**Notes:** Heavy resource allocation (4 CPU / 8Gi RAM limits) reflects the compute-intensive nature of slicing operations, especially for large or complex models. Node-locked to `ip-192-168-100-11` (K3s worker) for local storage access.

## Custom printer profiles (GitOps)

Card `63bae334` (2026-12-11): ConfigMap `orca-profiles-beckcloud` (this dir, `tina2s-profiles.yaml`) mounts a custom OrcaSlicer vendor `BeckCloud` into the image at `resources/profiles/` — vendor manifest via `subPath` file mount, profile tree as a directory mount. Ships **Kingroon Tina2S** (0.4 nozzle): 100×120×100 mm bed, direct drive, retraction 1.5 mm / 40 mm/s, Marlin G-code with `G29` bed mesh and the community purge-line start/end from the old Cura 4.7.0 profile (`apps-source/apps/gridspace/tina2s-configmap.yaml`), plus process `0.20mm Standard @BeckCloud Tina2S` (0.2 layers, 3 walls, 10% grid) and filament `BeckCloud Tina2S PLA` (200/210 °C nozzle via process preset, 50/55 °C bed, 15 mm³/s max flow). Select in-app: Create Printer → vendor **BeckCloud** → Kingroon Tina2S.

Tina2S is the community name for the Kingroon KP3S / TINA2 board line; Orca 1.9 bundles only the KP3S **PRO** variants, so the original was added here. The Cura `M203 Z-10` end-gcode quirk was dropped and `M140 S0` (bed off) added. Profiles live on the image path, not the config PVC — they survive PVC resets and roll out with Flux. FDM Monster registration + physical fleet facts remain on card `d90896e7`.
