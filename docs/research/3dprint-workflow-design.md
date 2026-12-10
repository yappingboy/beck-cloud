# 3D Print Workflow — Current-State Map & Integration Design

**Card:** `f374cc76-3c3c-4dec-9715-947810483626` (epic: "Streamline the entire 3d printing workflow, from cad to slicing to 3d printer, without leaving the ecosystem")
**Author:** Nova (idle-worker run), 2026-12-10
**Scope:** epic steps 1–3 — map every leg, identify the weakest link, design the integration. Implementation continues in child cards (see Decomposition).

## 1. Current-state map (verified 2026-12-10)

Target chain: **CADAM (CAD) → Manyfold (library) → slicer (G-code) → FDM Monster (print control) → physical printer.** Support: Spoolman (filament), bumpmesh (bed mesh).

| Leg | App / host | Live state (how verified) | Verdict |
|---|---|---|---|
| CAD | `cadam` ns, cadam.becklab.cloud | deploy 1/1 Running (11 restarts, 12d ago); edge returns `401` (Authelia wall, expected) | up; restart history worth watching |
| Library | `3dprinting` ns `manyfold` (+db, +redis), manyfold.becklab.cloud | all pods Running 11d; edge `401`; OAuth2 API paths SSO-bypassed (`/oauth/token`, `/upload` Tus) and previously proven working (upload script + credentials in TOOLS notes) | up; API path is the integration surface |
| **Slicer** | `3dprinting` ns `orcaslicer`, slicer.becklab.cloud (linuxserver/orca-slicer, noVNC :3001) | pod `1/1 Running` but container crash-loops **as of 2026-12-10 17:57 UTC**: `s6-applyuidgid: fatal: unable to set supplementary group list: Operation not permitted` + `chown("/var/lib/nginx/body", 33) failed (1: Operation not permitted)` | **DOWN — weakest link** |
| Print control | `3dprinting` ns `fdmmonster`, fdm.becklab.cloud (hostNetwork, NodePort 30696) | pod Running 11d; edge `401`; API `/api` rule has no middleware per docs | up; registered-printer state unverified (needs auth/DB) |
| Printer | physical fleet | **inventory unknown** — no repo/cluster record of which printers exist, their IPs, or their OctoPrint/Klipper/PrusaLink/Bambu connectors | unverified |
| Filament | spoolman-app, spool.becklab.cloud | pod Running; edge `404` on `/` (app serves at other paths) | up, not yet wired into workflow |

### Naming correction (important)

`kiri.becklab.cloud` is **not a slicer** — it is "Kiri:moto", a gridspace texture-generation route (`IngressRoute kiri-moto` → Service `gridspace`; see `docs/reference/services-catalog.md` correction of 2026-12-08). The slicer is **OrcaSlicer**. Child card `9db1502a` ("Fix Kiri slicer workflow") is misnamed; its actual target is `orcaslicer`.

`"tina2s"` from the custom-printer card = a **Tina 2S printer**: a full slice profile already exists as ConfigMap `toolbox/gridspace-tina2s-device` ("Tina2S PLA Profile" JSON, mounted into a Kaniko job in gridspace work). Printer-profile groundwork is done; wiring it into OrcaSlicer/FDM Monster is not.

## 2. Weakest link

**The slicer.** Two stacked problems:

1. **Broken since the securityContext hardening (kill-list A4).** Current pod spec: pod-level `fsGroup:1000` + container `capabilities: {drop: [ALL]}`. The linuxserver s6 image needs `SETUID`/`SETGID` (for `s6-applyuidgid`) and `CHOWN`/`FOWNER` (nginx `chown` of `/var/lib/nginx/body`) — all dropped. Readiness probes lie; logs tell the truth. Known failure mode, playbook: skill note `s6-capabilities-crashloop`. Removal-vs-keep decision card `21807ae9` referenced in `docs/services/orcaslicer.md` no longer exists on the board, so the implicit decision is: keep and fix.
2. **Wrong shape for "without leaving the ecosystem".** The deployment is a GUI over noVNC — a human clicks around inside a browser VM. There is no slice API, so no CAD→print automation is possible through it, fixed or not.

Runner-up weak link: **printer fleet state** — FDM Monster is up, but whether any printer is registered and reachable is unverified, and it's the one leg that may need hands-on-keel work.

## 3. Integration design

Principle: keep the existing apps as the system of record; connect them with their native APIs; only build the one component that doesn't exist yet (headless slicing). No new SSO walls on machine-to-machine paths (Manyfold precedent: carve out API paths at the edge).

```
CADAM ──(1) Tus upload──▶ Manyfold ──(2) STL fetch──▶ slice-svc (NEW) ──(3) G-code──▶ FDM Monster ──▶ printer
                              ▲                           ▲                              │
                              └── optional: auto-import ◀─┘            (4) job status ◀───┴──▶ Spoolman
```

- **(1) CADAM → Manyfold.** Use the Manyfold OAuth2 `client_credentials` token + Tus `POST /upload` (paths already SSO-bypassed; working client exists: workspace `upload-to-manyfold.py`). Options: CADAM-side "Send to library" button (needs custom-app change) or a Manyfold-side pull/watched-folder sync. Pick: button later, pull sync first — zero CADAM code.
- **(2) Library → slice.** Interim: fix the Orca GUI for manual slicing (capability add, see 2.1). Target: a small **headless slice service** — container running `orca-slicer`/`prusa-slicer --headless` against a job queue, printer profiles mounted from ConfigMaps (Tina2S profile already exists), STL in via Manyfold URL, G-code out to a bucket/PVC. This is the "never leave the ecosystem" piece.
- **(3) G-code → printer.** FDM Monster REST API (register printer, upload file, start job). Prerequisite: printer inventory — model, IP, connector (OctoPrint/Klipper/PrusaLink/Bambu). Needs Stephen (which printers, where, on the network?).
- **(4) Status/filament.** FDM Monster webhooks → status page later; Spoolman can absorb spool data once jobs actually run.

### 2.1 Interim slicer fix (candidate manifest change)

Add to `orcaslicer` container securityContext (minimum the s6/nginx stage asks for):

```yaml
capabilities:
  drop: [ALL]
  add: ["SETUID", "SETGID", "CHOWN", "FOWNER"]
```

This partially re-opens the hardening (SETUID/SETGID is privilege sprawl — a container can switch UID at runtime). Cleaner long-term: an image that runs as one non-root UID without s6 (the headless slice service is exactly that). Flag: cluster-security reviewer sign-off, or time-box the capability add until the headless service replaces the GUI.

## 4. Decomposition (board state)

| Card | Title | Status | Notes |
|---|---|---|---|
| `9db1502a` | Fix "Kiri" slicer → actually: **fix orcaslicer s6 crash-loop** | todo, high | Add `SETUID/SETGID/CHOWN/FOWNER`; verify via logs + noVNC load, not pod status. Comment with correction posted. |
| `63bae334` | Custom printer support (Tina2S) | todo, normal | Profile JSON already in `toolbox/gridspace-tina2s-device`; re-scope to Orca/FDM-Monster wiring. Comment posted. |
| NEW | CADAM→Manyfold auto-export (Tus pull sync) | todo | Blocked on nothing; can start any time. |
| NEW | Decision: GUI slicer + capability-add vs. headless slice service | needs-owner | Stephen call: accept temporary SETUID/SETGID vs. build priority. |
| NEW | Printer inventory + FDM Monster registration + end-to-end CADAM→print test | todo, blocked-on-human | Needs physical/network printer facts. |

Epic close: this card completes as **orchestration** (map + weakest link + design + decomposition). Legs 1–3 ship through the child cards; a future run marks the chain done when a model reaches the print bed untouched by hand.

## 5. Evidence appendix

- `kubectl -n 3dprinting get deploy,pods` — 7/7 pods `1/1 Running`, 11d (2026-12-10).
- `kubectl -n 3dprinting logs deploy/orcaslicer` — s6 fatal + nginx chown errors timestamped 2026-12-10 17:57 UTC.
- `kubectl get deploy orcaslicer -n 3dprinting -o jsonpath=...securityContext` → `{"fsGroup":1000,"seccompProfile":{"type":"RuntimeDefault"}}` / `{"capabilities":{"drop":["ALL"]}}`.
- Edge probes (curl, `-w %{http_code}`): cadam/manyfold/slicer/fdm `401` (SSO), bump `200`, spool `404` on `/`.
- Docs relied on: `docs/namespaces/3dprinting.md`, `docs/services/orcaslicer.md` (kill-list A4), `docs/services/fdmmonster.md`, `docs/reference/services-catalog.md` (Kiri:moto correction).
