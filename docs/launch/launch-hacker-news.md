<!--
  DRAFT v1 — 2026-12-08 — NOT PUBLISHED (publishing requires Stephen's go-ahead)
  Venue: Hacker News (Show HN)
  Note: marketing copy, tailored to community voice. The repo's ASD-STE100
  Writing-Standard covers technical docs; community posts follow venue norms.
  Show HN rules: account must be able to see its own post; link the thing
  itself, story in the comment; no tracked URLs; one item at a time.
  Facts verified 2026-12-08: keyless free tier tested against
  hash.tools.becklab.cloud; status page live (20 services); pricing tiers
  from apps-source/tools/pricing/server.js; OpenAPI specs live in repo
  docs/openapi (not hosted — do NOT link /docs, it 404s).
-->

# Hacker News — Show HN draft

**Suggested title (74 chars, within HN's 80-char limit):**

> Show HN: BeckCloud Tools – 15 small APIs running on a home-lab K3s cluster

**Link target:** https://tools.becklab.cloud (the hub — people can try a tool from
the homepage without installing anything, which is the Show HN bar)

**Show HN body comment (the story, since HN requires the submission to link the
thing itself):**

---

I run a homelab (AlmaLinux bare metal, 78TB RAID6, OpenNebula KVM, K3s + Cilium, ~40 services, all Flux GitOps) and I got tired of maintaining five tiny SaaS dependencies for my side projects. So I built the versions I wanted and pointed them at the public internet.

15 services now live: hashing, URL shortener, base64/converters, markdown→HTML, image resize, scheduled HTTP jobs (cron), DNS/HTTP/TLS monitoring, webhook fan-out, YAML/JSON format+diff, QR generation, a browser image editor, a small workflow engine, a request inspector, and two knitting-chart tools.

Technical notes, since this is the part you're here for:

- Every core service is one static Go binary, <10MB, no CGO, non-root, read-only rootfs.
- Deploy pipeline: GitHub Actions builds to GHCR, then commits the image digest bump back to the repo; Flux reconciles the cluster. The repo diff *is* the audit log of what's running.
- Rate limiting is Traefik middleware, tuned per service (free tier ≈100 req/day/tool). Paid auth is a Go ForwardAuth service: API keys hashed in Redis, JWTs validated against Redis on every request, revocation propagates on the next request, not the next cache expiry.
- Free-tier uploads land in per-service ephemeral volumes and expire in 24h. Tested the expiry loop end-to-end; persistent storage is the paid tier.
- Public status page polls all 20 services every 15s: https://tools.becklab.cloud/status
- It's one operator and one rack. No SLA, no region redundancy — the status page is public specifically so you can watch me fail in real time.

Free tier needs no account or key:

```
$ curl -sS -X POST https://hash.tools.becklab.cloud/api/v1/hash \
    -H 'content-type: application/json' -d '{"algo":"sha256","input":"hello"}'
{"status":"success","result":{"hash":"2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"},...}
```

Paid tiers are $3–12/mo (10k–1M calls); first 10 founding members are 50% off for life. The money buys disks, not a second office.

Obvious questions I'll answer quickly: "is it open source" — see open questions below; "why not run these yourself" — you absolutely can, that's why they're tiny single binaries, and half the audience for a URL shortener is people who don't want another container to babysit; "will it live" — the homelab runs ~40 services for myself already, the public tier is a namespace with quotas, not a startup on life support.

Roast away — especially on what I should add to the edge security story before this post ages.

---

## Anticipated comments + prepared answers (for Stephen, in-thread replies)

1. **"Source?"** — Decide before launch. If keeping closed: "Not yet. Each service is a small single-binary Go program; I'm weighing publishing them under MIT once the paid tier is stable. Ask me which one first and I'll tell you what's fiddly." If open: link the repo in this comment instead — an empty "plans to open source someday" is the classic Show HN downvotable answer.
2. **"Why not just use Cloudflare Workers / X?"** — honest answer: cold starts + one-vendor lock-in vs. running binaries I wrote; plus the homelab existed already, marginal cost is electricity.
3. **"Homelab + public traffic = DDoS victim"** — free-tier caps at Traefik, shortener has abuse controls + kill switch, namespace CPU/memory quotas isolate it from the rest of the stack. Concede single-site risk honestly; don't bluff about resilience.
4. **"URL shortener = spam/phishing vector"** — expiry, rate limits, manual kill switch, abuse contact. Have the policy page (or a paragraph in the hub) ready before posting.
5. **"knitting??"** — lean in, it's the most upvotable comment thread. knit-studio is a chart editor at knit-studio.tools.becklab.cloud.

## Rules check before posting

- Post from an account with comment history that isn't 3 days old if avoidable; Show HN requires the linked thing to be something you can try — hub qualifies.
- One submission; do not cross-post the same link to lobste.rs the same hour.
- No UTM tags in URLs (HN flags tracked links).
- First 2 hours matter most; block time to answer comments.

## Pre-publish blockers (same list, tracked once)

- Image Editor UI + Beckflow UI showed down on the status page at draft time — green before posting.
- Open-source stance (changes both the body and answer #1).
- ~~`tools.becklab.cloud/docs`~~ does not exist (404) — the old combined draft linked it; these drafts don't. If an API reference should be public, host docs/openapi/all-services.yaml first and link that.
