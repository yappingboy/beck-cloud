# orcaslicer

**Status: BROKEN SINCE THE securityContext HARDENING (kill-list A4).** Pod reports `1/1 Running` in `3dprinting`, but the container log is a repeating crash loop of the s6 stage that drops privileges (`kubectl logs -n 3dprinting deploy/orcaslicer`, 2026-12-08):

```
s6-applyuidgid: fatal: unable to set supplementary group list: Operation not permitted
2026/12/08 00:59:50 [emerg] 240285#240285: chown("/var/lib/nginx/body", 33) failed (1: Operation not permitted)
```

The linuxserver image needs `SETGID`/`SETUID`-style privileges that the hardened `securityContext` (and `runAsNonRoot`) no longer grants, so nginx inside never binds. `slicer.becklab.cloud` is effectively down. Fix options: add the minimum capabilities this image requires, or switch to an image that runs cleanly as a single non-root UID. Removal/keep decision: card `21807ae9`. Related failure mode: skill note `s6-capabilities-crashloop`.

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
