<!--
  DRAFT v1 — 2026-12-08 — NOT PUBLISHED (publishing requires Stephen's go-ahead)
  Venue: r/homelab (flair: Discussion, or Homelab Gallery with photos)
  Note: marketing copy, tailored to community voice. The repo's ASD-STE100
  Writing-Standard covers technical docs; community posts follow venue norms.
  Verified facts: live status page tools.becklab.cloud/status (20 services),
  pricing from apps-source/tools/pricing/server.js, hardware/specs from
  README.md (AlmaLinux 9, 14×6TB RAID6 ~78TB, OpenNebula 7.2, K3s v1.32).
-->

# r/homelab — launch post draft

**Suggested flair:** Discussion (add rack/hardware photos if posting as Gallery)
**Suggested posting window:** Sunday evening US time (r/homelab peak browsing)

---

## Title

Built by one, running for all: I pointed my homelab at the public internet and launched 15 microservices on it

## Body

The annual "what are you running" energy, but pointed at one thing: I took my homelab, carved out a public corner, and started serving real users off it. Come look, roast the architecture, steal the good parts.

**The box it lives in:**

- AlmaLinux 9 bare metal, 14× 6TB SAS in RAID6 — ~78TB usable on LVM (tolerates two disk failures, because single failure anxiety was ruining my weekends)
- OpenNebula 7.2 as the KVM layer (yes, OpenNebula — it's Proxmox with a control plane you script, and I script everything)
- K3s v1.32 + Cilium on 2 VMs on top
- Everything GitOps through Flux CD — ~60 apps on one 2-node K3s cluster. GitHub Actions builds containers to GHCR, commits the image digest bump back to the repo, Flux reconciles the cluster to it. If it's not in git, it doesn't exist.
- Traefik ingress, cert-manager + Let's Encrypt (44 certs and counting), Prometheus + Grafana, Velero + MinIO backups (multi-schedule + weekly full), Keycloak SSO, SOPS + age for secrets
- [SCREENSHOT: rack / Grafana / status page]

**The new part — BeckCloud Tools:**

15 public microservices in a dedicated namespace with its own resource quotas, so a viral API moment can never take out the media stack. Hashing, URL shortener, converters, markdown rendering, image resize, cron jobs, DNS/TLS monitoring, webhook relay, YAML/JSON tools, QR codes, a canvas image editor, a workflow engine, a request inspector, and two knitting-chart tools (yes, really — [knit.tools.becklab.cloud](https://knit.tools.becklab.cloud) slices knitting charts; ask me about the OCR rabbit hole).

Each one is a single static Go binary under 10MB with health probes and Prometheus metrics — no frameworks, no node_modules, no drama. Typical API response: <50ms. Public status page polls everything every 15 seconds: [tools.becklab.cloud/status](https://tools.becklab.cloud/status)

**Why put it on the public internet?** Three reasons: (1) a homelab you never expose is a expensive toy — I wanted real users, real load, real abuse attempts, (2) the paid tier ($3–12/mo, first 10 founding members get 50% off for life) literally funds the next shelf of disks, and (3) it forces production-grade habits: rate limiting at Traefik, ForwardAuth API keys with instant revocation via Redis, 24h auto-expiring storage for free-tier uploads, security audit before exposing anything.

**What I learned so far:**

- Public edge on a homelab is mostly a discipline problem, not a technology problem — the securityContext hardening (non-root, read-only rootfs) and per-namespace resource quotas did more than any firewall purchase would have
- Free-tier abuse starts within hours of going live; the daily rate-limit caps earn their keep on day one
- The status page is the cheapest trust feature you can ship — it polls every service every 15s and it's public, warts and all

Hub: [tools.becklab.cloud](https://tools.becklab.cloud) · Pricing: [pricing.tools.becklab.cloud](https://pricing.tools.becklab.cloud)

Ask me anything — hardware choices, OpenNebula vs the 47 comments telling me to use Proxmox, the CI pipeline, what broke first when I flipped the public switch, what the Grafana "one operator" dashboard looks like. I'll answer all of it.

— Stephen

## Open questions for Stephen before publishing

1. Open-source stance must match the other venue drafts ("not open source (yet)" is what the selfhosted post says).
2. The "OCR rabbit hole" line about the knitting slicer — accurate? If the slicer doesn't do OCR, cut the parenthetical.
3. Photos: a rack shot + Grafana or status page screenshot will roughly double this post's performance. Gallery flair needs ≥1 photo regardless.
4. Both web UIs (Image Editor UI, Beckflow UI) showed down on the status page at draft time — get 20/20 green before posting.
5. "security audit before exposing anything" — the security-audit-micro doc says a couple items are still open (e.g. the ones closed this week). Confirm audit posture is publishable or soften the line.
