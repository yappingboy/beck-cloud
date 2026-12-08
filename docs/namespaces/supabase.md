# supabase

**Purpose:** Self-hosted Supabase (Postgres + auth + REST + realtime + storage + Studio) as a platform namespace.

**Deployment mode:** the only app namespace installed as a **HelmRelease** rather than plain Kustomize manifests — `HelmRelease supabase/supabase` (one of the 12 live HelmReleases). That is why its object names carry the release prefix `supabase-supabase-*`.

**Workloads (live, 2026-12-08 — `kubectl get deploy,sts -n supabase`, 10 total):**

| Component | Kind |
|---|---|
| `supabase-supabase-db` | StatefulSet (Postgres) |
| `supabase-supabase-kong` | Deployment — API gateway, the only edge entry |
| `supabase-supabase-auth` | Deployment (GoTrue) |
| `supabase-supabase-rest` | Deployment (PostgREST) |
| `supabase-supabase-realtime` | Deployment |
| `supabase-supabase-storage` | Deployment |
| `supabase-supabase-imgproxy` | Deployment |
| `supabase-supabase-meta` | Deployment |
| `supabase-supabase-studio` | Deployment (dashboard) |
| `supabase-supabase-minio` | Deployment (S3-compatible storage backend) |

**Edge:** a single rule — `Host(\`supabase.becklab.cloud\`)` → `supabase-supabase-kong:80`. Kong fans out to auth/rest/storage/realtime internally; do not create per-component routes.

**Operational notes:**
- Upgrades go through the HelmRelease values, not by editing per-component Deployments — Flux will revert hand edits.
- `supabase-supabase-db` is the stateful part; confirm it is inside a Velero backup scope before any upgrade (`docs/reference/storage-backups.md`).
- Credentials live in Sops-encrypted Secrets; never paste them into a page like this one.

**Why this page exists:** undocumented namespace gap from `docs/DOCS-AUDIT-2026-12-07.md`. Card `359df783`, 2026-12-08.
