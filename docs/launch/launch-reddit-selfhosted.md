<!--
  DRAFT v1 — 2026-12-08 — NOT PUBLISHED (publishing requires Stephen's go-ahead)
  Venue: r/selfhosted (flair: Project)
  Note: marketing copy, tailored to community voice. The repo's ASD-STE100
  Writing-Standard covers technical docs; community posts follow venue norms.
  Verified facts: service list from live status page (tools.becklab.cloud/status,
  20 services), pricing from apps-source/tools/pricing/server.js, free tier
  tested keyless 2026-12-08. Free-tier caps per tool from
  flux/infrastructure/micro/micro-app/services/rate-limits.yaml.
-->

# r/selfhosted — launch post draft

**Suggested flair:** Project
**Suggested posting window:** weekday EU morning / US early morning

---

## Title

I got tired of paying for five tiny SaaS tools, so I built my own API platform on my homelab — 15 microservices on K3s, public endpoints, honest free tier

## Body

Long-time lurker, first launch post. I know how this sounds — stay with me, the architecture is the point, the product is just what fell out of it.

**What it is:** BeckCloud Tools — 15 small, boring, useful APIs (hashing, URL shortener, base64/converters, markdown→HTML, image resize, cron-as-a-service, DNS/TLS monitoring, webhook fan-out, YAML/JSON format+diff, QR codes, a browser image editor, a tiny workflow engine, a request inspector, and two knitting-chart tools because my partner knits). Everything runs on my own hardware at home. Public hub: [tools.becklab.cloud](https://tools.becklab.cloud) · live status page (polls every 15s): [tools.becklab.cloud/status](https://tools.becklab.cloud/status)

**The stack (this is the self-hosted part):**

- Bare metal: AlmaLinux 9, 14× 6TB SAS in RAID6 (~78TB usable) + LVM
- OpenNebula 7.2 as the KVM hypervisor; K3s v1.32 + Cilium on 2 VMs
- ~60 apps on one 2-node K3s cluster, 100% Flux CD GitOps — no kubectl against prod, ever. CI builds images to GHCR and the pipeline commits the digest bump back to the repo; Flux reconciles. What's in git is what's running.
- Traefik for ingress with per-service rate-limit middlewares, cert-manager + Let's Encrypt (44 certs), Prometheus + Grafana, Velero + MinIO for backups, Keycloak for accounts
- Each tool is a single static Go binary under 10MB, no CGO, non-root with a read-only rootfs, `/healthz` + `/metrics` built in. The whole tool namespace has CPU/memory quotas so nothing noisy can starve the media stack.

**The public API tier:** the part I added so strangers can pay my electric bill. Free tier is live immediately — no signup, no key, just call it. Example, verified against production as I type:

```bash
curl -X POST https://hash.tools.becklab.cloud/api/v1/hash \
  -H 'content-type: application/json' \
  -d '{"algo":"sha256","input":"hello"}'
# {"status":"success","result":{"hash":"2cf24dba...938b9824"}, ...}
```

Free tier is daily-limited per tool (~100 req/day baseline, enforced at the Traefik layer). Paid tiers are API-key (Go ForwardAuth service, keys stored hashed in Redis, JWTs revocable instantly): $3/10k calls, $7/100k, $12/1M. Uploads on the free tier expire after 24h automatically. Pricing page: [pricing.tools.becklab.cloud](https://pricing.tools.becklab.cloud)

**Honest disclosures** (because I'd want these in your post):

1. It's me. One operator, one site, no redundancy across regions. Uptime target is "surprisingly good", not "five nines". The status page is public and polls every 15 seconds — I'd rather you watch real numbers than trust a SLA.
2. There are paid tiers. The homelab runs regardless; paid just gets me more disks and covers abuse capacity (rate limits + key system exist mainly so free-tier folks never share a bucket with a botnet).
3. It's not open source (yet). The business plan pays for the hardware. I'll answer any architecture question in the comments in as much detail as people want — manifests pattern, GitOps pipeline, rate-limit tuning, the works.
4. Abuse controls on the shortener (expiry, no phishing, kill-switch) because I value my IP reputation.

**What I'd actually love from this community:** roasting. Which of these tools would you self-host in a heartbeat, which are worth $3/mo to never think about, and what did I miss on the security audit of a public-edge-on-a-homelab setup? This is my first time exposing a homelab service to r/ - if I'm about to get pwned, tell me before the internet does.

Happy to go deep in the comments on anything — Flux + GHCR digest-pinning, Cilium, hardening a homelab edge, running 78TB of RAID6 at home, why OpenNebula instead of Proxmox, all of it.

— Stephen

## Open questions for Stephen before publishing

1. **Open-source stance** — the post says "not open source (yet)". Confirm, or reword (e.g. "considering publishing the Go services under MIT"). First HN comment will ask this; answer should match across venues.
2. OpenNebula/Proxmox jab is a deliberate engagement hook — keep or cut?
3. "partner knits" line — OK to include? It humanizes and the knitting tools are real (knit.tools.becklab.cloud, knit-studio.tools.becklab.cloud).
4. Fix before posting: the two web UIs (Image Editor UI, Beckflow UI) showed down on the status page at draft time — green them first or the top comment will be "status page says you're down".
5. Attach 1–2 screenshots to the post (hub + Grafana dashboard) — r/selfhosted engagement tracks strongly with visuals.
