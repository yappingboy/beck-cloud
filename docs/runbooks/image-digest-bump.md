# Image Digest Bump Pipeline (GHCR → Flux)

**Last audited:** 2026-12-03 (workboard card c18e2e0d)
**Live-verified:** run 47167303252 (`Build and Push` @ 5b40906) — matrix green →
`update-manifests` pushed bump commit 3cac4f5 (37 refs / 11 files) → Flux
rolled all 21 workloads to the new digests; audit went 21-STALE → all-OK.

**Scope:** how self-coded service images reach the cluster after a GHCR push, what is automated, and the manual exceptions.

## The flow (automated for all matrix services)

```
push to main (paths: apps-source/**, build.yml)
  └─► .github/workflows/build.yml
        ├─ build job (matrix): docker/build-push-action → ghcr.io/yappingboy/<image>
        │    tags: latest + <sha>   (whole matrix must be green)
        └─ update-manifests job (needs: build, main only, serialized)
             1. discovers every ghcr.io/yappingboy/<img>@sha256:* ref in flux/**
             2. resolves each image's current :latest digest via the GHCR
                registry API (token + Docker-Content-Digest header)
             3. rewrites the refs in place, commits, pushes to main
  └─► Flux kustomize-controller (infrastructure: 1m, apps: 5m) applies and rolls
```

Properties worth knowing:

- **Dry-run gate before the push:** after rewriting digests, `update-manifests`
  runs `scripts/flux-dry-run.sh` (kustomize build + kubeconform) on the
  rewritten tree; a manifest Flux cannot build fails the job **before** the
  bump commit is pushed. See [Deploy Preview & Dry-Run](deploy-preview.md).

- **Digests, never moving tags in manifests.** All `ghcr.io/yappingboy/*` refs in
  `flux/` are pinned `@sha256:…`. The bump job is the only thing that should
  rewrite them (exception: CADAM, below).
- **The bump commit cannot loop CI:** it only touches `flux/**`, which is not a
  trigger path of build.yml, and build.yml only runs the bump on `main` pushes.
- **Red matrix = no bump.** `update-manifests` has a plain `needs: build`; a
  single failing service blocks that run's bump for everyone (catches up on the
  next green run — digests are resolved from the registry at bump time, not
  from build outputs).
- **Concurrency:** job `concurrency.group: manifest-bump` serializes bumpers;
  the push itself retries 3× with rebase.
- **What gets bumped:** every digest ref under `flux/` **plus** matching
  `images:` transformer digests (`name: ghcr.io/yappingboy/<img>` +
  `digest:/newDigest:` in kustomization.yaml files — a transformer silently
  outranks the base manifest; gridspace proved that on 2026-12-03).
  Duplicate references (e.g. `image-editor-api` in three deployments) and
  both `becklab-landing` refs (app + gateway) converge to one digest.

## Verifying the pipeline is healthy

From any machine with cluster + registry access (or just run from a push and
watch the Actions summary "## Digest bump" section — bumped/skipped lists):

```bash
# for each image, compare manifest pin vs GHCR latest (expect equal, or a
# bump commit in flight). Accept list MUST include the OCI single-manifest
# type or cadam:latest 404s:
ACCEPT='application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.docker.distribution.manifest.v2+json'
for img in hash knit-studio echo; do
  tok=$(curl -s -u "yappingboy:$GHCR_TOKEN" "https://ghcr.io/token?scope=repository:yappingboy/$img:pull" | jq -r .token)
  dig=$(curl -s -H "Authorization: Bearer $tok" -H "Accept: $ACCEPT" -o /dev/null -D - \
    "https://ghcr.io/v2/yappingboy/$img/manifests/latest" | awk 'tolower($1)=="docker-content-digest:"{gsub(/\r/,"",$2);print $2}')
  echo "$img latest=$dig pinned=$(grep -rho "yappingboy/$img@sha256:[0-9a-f]*" flux | sort -u | sed 's/.*sha256:\(.\{12\}\).*/\1/')"
  grep -rq "$img@$dig" flux && echo "  OK" || echo "  STALE"
done
```

Note: the `skopeo` binary on the gateway host is a `Not Found` stub; use the
registry API (or `docker buildx imagetools inspect` on a workstation).

## Manual-bump exceptions (SKIP list in build.yml)

### CADAM

CADAM is **deliberately excluded** from the auto-bump (it is in the bump job's
`SKIP` list): images are built by a manual `workflow_dispatch` only
(`.github/workflows/cadam-build.yml`), they bake in env/secrets at build time,
and the patch overlay is sensitive to upstream CADAM HEAD. A rebuild must not
silently roll production.

After a successful **CADAM Build** workflow run:

1. Open the run summary — the last step prints the pushed digest and the exact
   bump commands (`## CADAM built: sha256:…`).
2. Bump the pin and push:

   ```bash
   cd beck-cloud
   sed -i -E 's|ghcr\.io/yappingboy/cadam@sha256:[0-9a-f]+|ghcr.io/yappingboy/cadam@<DIGEST>|g' flux/apps/cadam/app.yaml
   git commit -sam "cadam: bump image digest to <DIGEST12>" && git push
   ```

3. Flux's `apps` Kustomization (~5 min) rolls the Deployment; verify
   `kubectl -n cadam rollout status deploy/cadam` and
   https://cadam.becklab.cloud. Rollback = revert the bump commit.

### becklab-gridspace

Gridspace is also on the SKIP list (added 2026-12-03): its image build clones
GridSpace/grid-apps upstream **unpinned**, so every CI rebuild can carry
untested upstream changes — exactly what produced the readiness-404 crashloop
incident (0241d831, Nov 28). The intentional pin lives in TWO places that must
move together (the `images:` transformer outranks the base manifest):

- `flux/infrastructure/gridspace/gridspace-app/grid-apps.yaml` (`image:` ref)
- `flux/infrastructure/gridspace/kustomization.yaml` (`images:` digest)

Current known-good pin: `sha256:0f2dd852…`. To bump: pick a digest from the
Actions artifact for `becklab-gridspace`, update both files identically, push,
and watch `kubectl -n gridspace rollout status deploy/gridspace` plus the
readiness probe before walking away. Before removing it from SKIP, first pin
the grid-apps clone to a tag/SHA in build.yml.

## role-enforcer: no git manifest (audit finding)

The `identity/role-enforcer` Deployment (live, digest-pinned) is managed
`nova-manual` + Velero-restore labeled and has **no manifest in this repo**, so
no CI path can update it. It stays on its pinned digest until it is given a
proper manifest under `flux/identity/` (tracked as follow-up). Do not add it to
the bump job expecting it to deploy — bump only rewrites refs that exist.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Image built, manifest never bumped | Matrix not fully green (bump needs it); run wasn't on `main`; image on the SKIP list (cadam, becklab-gridspace); or not referenced anywhere under `flux/` |
| Manifest bumped but Deployment unchanged | An `images:` transformer in a parent kustomization.yaml re-pins the image — bump now updates those too, but check `kubectl kustomize <dir>` for manual overrides |
| Bump job 404s for an image that exists | Missing `application/vnd.oci.image.manifest.v1+json` in the `Accept` header (single-manifest images like `cadam` return 404 otherwise) |
| `git push` rejected in bump job | Race with another push; job retries 3× with rebase — if it still fails, re-run the workflow (digests are re-resolved) |
| Pod stuck `ImagePullBackOff` after bump | `ghcr-credentials` secret missing/rotated in that namespace |
| Flux shows old revision | infrastructure syncs 1m, apps 5m; `kubectl get kustomization -n flux-system infrastructure` for `lastAttemptedRevision` |
