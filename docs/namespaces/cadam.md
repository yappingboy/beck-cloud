# cadam

**Purpose:** CADAM — browser CAD workspace.

**Live (2026-12-08):** one workload, Deployment `cadam`, exposed at `cadam.becklab.cloud` via IngressRoute `cadam/cadam` → `Host(\`cadam.becklab.cloud\`)` → Service `cadam`.

**Source:** built from `apps-source/cadam-src/` (see `docs/reference/repo-inventory.md`); image published by GitHub Actions and pinned by digest (`docs/runbooks/image-digest-bump.md`).

**Why this page exists:** the namespace was created after the last full docs pass and had no page at all — one of the seven gaps listed in `docs/DOCS-AUDIT-2026-12-07.md`. Card `359df783`, 2026-12-08.

**Open item:** no dedicated `docs/services/cadam.md` yet (resource limits, PVC, auth chain unverified). Fill it in when the service is next touched rather than guessing from the page you are reading.
