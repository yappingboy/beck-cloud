# Launch Blog Post — Venue Drafts

**Status: DRAFT — not published. Publishing requires Stephen's go-ahead.**

Three venue-tailored launch post drafts for the BeckCloud Tools launch (card
9b7a688e, parent d1547885 Phase 5). These supersede the single generic draft
that lived in this file; the original text is preserved in git history
(before commit adding `docs/launch/`).

| Venue | Draft |
|-------|-------|
| r/selfhosted (flair: Project) | [launch/launch-reddit-selfhosted.md](launch/launch-reddit-selfhosted.md) |
| r/homelab (flair: Discussion/Gallery) | [launch/launch-reddit-homelab.md](launch/launch-reddit-homelab.md) |
| Hacker News (Show HN) | [launch/launch-hacker-news.md](launch/launch-hacker-news.md) |

Each draft has an "open questions / pre-publish blockers" block at the bottom.
Shared pre-publish blockers, tracked in each file:

1. Open-source stance — decide once, align all three posts.
2. Status page showed Image Editor UI and Beckflow UI down at draft time
   (2026-12-08) — get 20/20 green before posting anywhere.
3. Screenshots (hub, status page, Grafana) materially improve Reddit traction.

All claims in the drafts were verified against the live status page, pricing
service source, Traefik rate-limit manifests, and a keyless production API
call on 2026-12-08. `tools.becklab.cloud/docs` 404s — do not link it; the
OpenAPI specs live in [docs/openapi/](../openapi/) and are not yet hosted.
