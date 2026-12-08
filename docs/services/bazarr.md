# bazarr

**Status: BROKEN IN PLACE (kill-list A3).** The pod reports `1/1 Running` in `media`, but the app never completes startup. Last application log line, still the tail today (checked 2026-12-08):

```
2026-11-29 12:16:31,795 - flask_migrate  (758d92bddb28) :  ERROR (__init__:113) - Error: Can't locate revision identified by '537e9b4d10e3'
```

The image is a 2024-12-17 linuxserver build (`v1.4.5-ls282`); its Alembic migration history no longer matches the config volume, so Bazarr sits there doing nothing. `bazarr.becklab.cloud` therefore serves a non-functioning UI. Restore path: pin a newer `lscr.io/linuxserver/bazarr` tag and let Alembic upgrade the DB, or restore `bazarr-config` from a pre-2026-11-29 snapshot. Removal decision: card `21807ae9`.

**Purpose:** Bazarr — automated subtitle manager for Jellyfin.

**What it does:** Bazarr monitors Sonarr/Radarr download events, fetches subtitles from providers (OpenSubtitles.), and places them into the appropriate media folders so Jellyfin can serve them. It runs as a lightweight container with minimal footprint.

**Resources:**
| Type | Details |
|------|---------|
| Image | `lscr.io/linuxserver/bazarr:latest`, 1 replica |
| CPU | 100m request / 1 limit |
| RAM | 256Mi request / 1Gi limit |
| PVCs | `bazarr-config` (5 GiB, local-path) for provider settings and cache. `media-movies` and `media-shows` (45 TiB each, LVM-backed) |

**Ports:**
- Container `6767` (TCP) — Bazarr HTTP API
- Service `6767` — ClusterIP
- IngressRoute: `bazarr.becklab.cloud` over TLS (Let's Encrypt), middleware `sso-admin-chain` (namespace `identity`)

**Environment variables:**
- `PUID` / `PGID` = `1000`
- `TZ` = `America/New_York`

**Notes:** Bazarr is tightly coupled with Sonarr/Radarr. It does not operate in isolation.