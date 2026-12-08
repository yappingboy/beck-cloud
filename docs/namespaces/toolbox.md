# toolbox

**Status: EMPTY NAMESPACE — manifests exist, nothing is deployed.** `kubectl get deploy,job -n toolbox` → `No resources found` (verified 2026-12-08). Kill-list context **B1** in `docs/research/service-removal-inventory.md`.

**Why nothing runs:** `flux/apps/toolbox/kustomization.yaml` lists only:

```yaml
resources:
  - namespace.yaml
  - secret-ghcr-toolbox.yaml
```

`flux/apps/toolbox/build-dashboard/` (`app.yaml`, `service.yaml`, `ingress.yaml`, `certificate.yaml`, `kustomization.yaml`) is **not referenced**, so Flux never applies it. The directory was last touched 2026-12-07 — intent pending, not a live service.

**Corrections to the old page:** it claimed Kaniko build pods run here, that "Kaniko agent deployments" live in the namespace, that registry credentials come via sealed secrets (they are a plain `secret-ghcr-toolbox` Sops-managed Secret), and that "new images are being built regularly." All false. Image builds happen in **GitHub Actions**, with digest bumps landing as commits like `ci: bump image digests from build …` — see `docs/runbooks/image-digest-bump.md`.

**Options (pick one, don't leave it half-open):**
1. Ship it: add `- build-dashboard` to the kustomization, verify `kubectl -n toolbox get deploy`, and update this page.
2. Retire it: delete `flux/apps/toolbox/` and the namespace with the dead-manifest sweep.

Either way this page must stop describing a build system that does not exist. Card `359df783` fix pass, 2026-12-08.
