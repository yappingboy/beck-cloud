# Deploy Preview & Dry-Run (CI/CD)

**Last updated:** 2026-12-04 (workboard card 90d8c4e6)
**Scope:** how to validate build+deploy pipeline changes — image builds, flux
manifests, digest bumps — **before they hit the cluster**.

Related: [Image Digest Bump Pipeline](image-digest-bump.md) (what the dry-run
gate protects), [Deployment Runbook](deployment-runbook.md).

## What exists

| Layer | What it proves | Touches cluster? | Touches GHCR/git? |
|---|---|---|---|
| `scripts/flux-dry-run.sh` (local) | every flux kustomization renders; kubeconform schema pass | no (unless `--server`) | no |
| `build.yml` → `Dry-run validate rewritten manifests` step | the **digest bump about to be pushed** still renders | no | no |
| `build.yml` → `workflow_dispatch` `dry_run=true` | whole pipeline runs; images built **without push**, bump diff reported **without commit** | no | **nothing pushed** |
| `Deploy Preview` workflow (`.github/workflows/deploy-preview.yml`) | PRs touching `flux/**` render + validate; manual dispatch shows digest drift ("what would roll next") | no | no |

Motivating incident: commit `8bcb2fb` — a duplicate `securityContext` key
broke `kustomize build` in-cluster after the bump pushed it. The gate in
`update-manifests` now runs the same render **before** the bump commit is
pushed, so that class of failure goes red in CI instead of red in Flux.

## Everyday usage

### 1. Before pushing a `flux/` edit (local)

```bash
# from the beck-cloud repo root; needs kustomize (brew/apt or kubernetes-sigs release)
scripts/flux-dry-run.sh                     # render + (kubeconform if installed)
scripts/flux-dry-run.sh --server            # + kubectl apply --dry-run=server (non-mutating, uses current kubeconfig)
scripts/flux-dry-run.sh --quiet             # only failures + summary
```

`--server` drops SOPS-encrypted Secret documents before hitting the API: the
`ENC[…]` payloads only become valid objects after Flux decrypts them, so
`kubectl` alone cannot round-trip them (everything else is validated live).

Exit code: `0` green, `1` something failed, `2` usage/tooling error.

CI-pinned tool versions (`KUSTOMIZE_VERSION`/`KUBECONFORM_VERSION` in the two
workflows, currently kustomize v5.8.3 + kubeconform v0.8.0):

```bash
curl -fsSL "https://github.com/kubernetes-sigs/kustomize/releases/download/kustomize%2Fv5.8.3/kustomize_v5.8.3_linux_amd64.tar.gz" | tar xz -C ~/.local/bin
curl -fsSL "https://github.com/yannh/kubeconform/releases/download/v0.8.0/kubeconform-linux-amd64.tar.gz" | tar xz -C ~/.local/bin
```

### 2. Preview "what would roll" without building anything

GitHub → Actions → **Deploy Preview** → *Run workflow* (`ref=main`,
`digest_drift=true`). The run summary lists:

- kustomize build results per directory (the exact builds Flux performs),
- kubeconform schema pass,
- **digest drift**: every `ghcr.io/yappingboy/*` pin in `flux/` whose image's
  `:latest` differs — i.e. what the next `update-manifests` bump would roll.
  Manual-bump images (`cadam`, `becklab-gridspace`) are reported separately.

Nothing is pushed. Equivalent locally:

```bash
GHCR_TOKEN=<pat-with-ghcr-pull> scripts/flux-dry-run.sh --digest-drift
# (token optional; falls back to anonymous GHCR tokens for public images)
```

### 3. Full pipeline dry run (dispatch)

GitHub → Actions → **Build and Push** → *Run workflow* → check
**Dry run**. Behaviour with `dry_run=true`:

- every matrix image **builds but is not pushed** (`:latest` stays put),
- `update-manifests` still computes the bump, runs the validation gate, and
  writes the would-be diff into the run summary — **no commit, no push**.

Use it when rehearsing a risky `apps-source/**` change or a
`build.yml`/`flux/` pipeline edit before letting it roll for real.

### 4. PRs touching `flux/**`

The Deploy Preview workflow runs automatically on such PRs (render + schema
pass + drift with an anonymous token). A red preview = Flux would fail to
reconcile after merge; fix before merging.

## How the gate works in build.yml

`update-manifests` order (see the workflow header): rewrite digest pins in the
working tree → **Dry-run validate rewritten manifests** (installs the pinned
kustomize/kubeconform, runs `scripts/flux-dry-run.sh`) → report (dry_run) or
commit+push (normal). A failing render aborts the job **before** any push, so
main never receives an unrenderable manifest. Note `update-manifests` also
gained an explicit `success() &&` in its `if:` — a custom `if` silently
replaces the default needs-succeeded check, and a red matrix must never bump.

## Skip list policy

`scripts/flux-dry-run.skip` lists flux directories that must not be built
(currently only dead trees: the pre-rebuild admin-panel leftover and the
directus schema-dump experiment — each entry documents why). **Adding an
entry is a trade of visibility for green**: prefer fixing/wiring/deleting the
directory. Every skipped directory is listed in the run output and summary.

## Failure triage

| Symptom | Meaning | Fix |
|---|---|---|
| `FAIL <dir>` kustomize build | that tree can't render; Flux would stall at the same dir | read the error (missing file / duplicate key / bad ref), fix, re-run |
| kubeconform invalid | field typo / wrong type on a core kind | fix the manifest (SOPS `sops:` keys are tolerated: strict mode is intentionally off) |
| `--server` FAIL but plain mode OK | API/webhook rejection (CRD validation, admission policy) | the manifest renders but the API won't take it — fix before push |
| `DRIFT <img>` in report | next bump rolls it | expected after builds; act only if surprising |
| `missing/404` in drift report | pin refers to an image GHCR doesn't serve | check rename/deletion (compare with `docs/runbooks/image-digest-bump.md` exceptions) |

## Live verification (2026-12-04)

- Script green: 97 kustomizations built, 4 documented dead-tree skips, kubeconform pass (pinned v5.8.3/v0.8.0).
- Sabotage test: injecting a duplicate `securityContext` key (the `8bcb2fb` class) into `flux/infrastructure/micro/micro-app/tools-hub.yaml` made the script exit 1 at `flux/infrastructure/micro` + parent trees — the gate blocks the bump step.
- `--server`: kubectl `--dry-run=server` pass against the live cluster (non-mutating; SOPS Secret documents excluded — they are only valid after Flux-side decryption). It already earned its keep: it caught `terminationGracePeriodSeconds` misplaced under a container in the recyclarr CronJob (silently pruned by the API because Flux applies non-strict) — fixed by moving it to pod-spec level.
- Drift: `--digest-drift` against GHCR produced the per-image up-to-date/drift table (public pins verified live; private ones need a packages-scope `GHCR_TOKEN`, which the CI secret has).
- Workflow proof: Deploy Preview dispatch run + `build.yml` `dry_run=true` dispatch (see workboard card 90d8c4e6 for run links).