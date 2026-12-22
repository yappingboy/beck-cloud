# crowdsec/crowdsec-app

**Purpose:** WAF + IP reputation protection

**What it does:** Crowdsec HelmRelease, Traefik Bouncer middleware (stream mode), and secret key configuration.

**Services:**
- `helmrelease` — Crowdsec HelmRelease
- `bouncer-middleware` — Traefik Middleware
- `secrets` — Crowdsec secret

## Ops notes

### Agent LAPI enrollment deadlock (fixed 2026-12-22)

**Symptom:** `crowdsec-agent-*` pods stuck `0/1`, init container
`wait-for-lapi-and-register` in `CrashLoopBackOff` with
`http 403 Forbidden: API error: user '<pod>': user already exist`.

**Root cause:** crowdsec chart ≤ 2.0.0-rc.1 registers each agent under its pod
name unconditionally on every init-container run, and keeps the resulting
credentials only in an EmptyDir. A hard node reset wipes the EmptyDir but not
LAPI's machine DB (PVC); kubelet replays init under the same pod name, LAPI
403s, agents never come back. Incident: bx665 main agent died 2026-12-12
20:41 UTC, bgndk 2026-12-16 01:54 UTC, init crashloop since the 2026-12-19
kernel reboot. The 2026-12-21 hard reset (ECC) was NOT the cause — it only
re-wiped the EmptyDir mid-outage.

**Fix:** idempotent init script injected via `spec.postRenderers` in
`helmrelease.yaml` (reuse credentials if present; else enroll under a
timestamped machine name so the name can never collide).

**Housekeeping — stale machines:** timestamped enrollments accumulate on every
pod recreation. Prune machines whose last update is older than ~7d (they are
dead by definition; heartbeat interval is 4h):

```sh
kubectl -n crowdsec exec deploy/crowdsec-lapi -- sh -c \
  'cscli machines list -o json' | python3 -c "
import json,sys,datetime
d=json.load(sys.stdin)
cut=datetime.datetime.now(datetime.timezone.utc)-datetime.timedelta(days=7)
for m in d:
    lu=m.get('last_update')
    if lu and datetime.datetime.fromisoformat(lu.replace('Z','+00:00'))<cut:
        print(m['machine_id'])" | xargs -r -n1 -I{}
  kubectl -n crowdsec exec deploy/crowdsec-lapi -- cscli machines delete {} -f
```

**Verification after a change:** `flux reconcile kustomization infrastructure
--with-source`, then watch `kubectl -n crowdsec get pods -w` until both agents
are `1/1`, and `cscli decisions list`/`cscli machines list` shows current agents
with fresh heartbeats.

