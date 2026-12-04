#!/usr/bin/env bash
# flux-dry-run.sh — render + validate this repo's Flux manifests WITHOUT
# touching the cluster. This is the dry-run/preview backbone of the CI/CD
# pipeline:
#
#   - .github/workflows/build.yml update-manifests job runs it (kustomize +
#     kubeconform) AFTER rewriting digest pins and BEFORE pushing the bump,
#     so a manifest that cannot render never reaches the cluster (guards
#     against fsGroup-style duplicate-key regressions, see commit 8bcb2fb).
#   - .github/workflows/deploy-preview.yml runs it on PRs touching flux/**
#     and on manual dispatch.
#   - Humans run it before pushing a flux/ change.
#
# Usage:
#   scripts/flux-dry-run.sh                 # kustomize build + kubeconform
#   scripts/flux-dry-run.sh --server        # + kubectl apply --dry-run=server
#   scripts/flux-dry-run.sh --digest-drift  # report flux pins vs GHCR :latest
#   scripts/flux-dry-run.sh --quiet         # only failures + summary
#
# Modes are additive (--digest-drift can combine with --server etc.).
#
# Env overrides:
#   FLUX_ROOT      flux tree root           (default: flux)
#   SKIP_FILE      skip-list path           (default: scripts/flux-dry-run.skip)
#   KUSTOMIZE      kustomize binary         (default: kustomize)
#   KUBECONFORM    kubeconform binary       (default: kubeconform; skipped if absent)
#   OWNER          GHCR owner for drift     (default: yappingboy)
#   GHCR_TOKEN     GHCR PAT for drift       (optional; anonymous pull fallback)
#   GITHUB_STEP_SUMMARY  markdown summary is appended when set
#
# Exit codes: 0 = everything passed, 1 = at least one failure, 2 = bad usage.
set -uo pipefail

SERVER=0; DRIFT=0; QUIET=0
for a in "$@"; do
  case "$a" in
    --server) SERVER=1 ;;
    --digest-drift) DRIFT=1 ;;
    --quiet) QUIET=1 ;;
    -h|--help) sed -n '2,33p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "flux-dry-run: unknown flag: $a (see --help)" >&2; exit 2 ;;
  esac
done

ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"
FLUX_ROOT=${FLUX_ROOT:-flux}
SKIP_FILE=${SKIP_FILE:-scripts/flux-dry-run.skip}
KUSTOMIZE=${KUSTOMIZE:-kustomize}
KUBECONFORM=${KUBECONFORM:-kubeconform}
OWNER=${OWNER:-yappingboy}

command -v "$KUSTOMIZE" >/dev/null 2>&1 || {
  echo "flux-dry-run: '$KUSTOMIZE' not found. CI installs a pinned copy first;" >&2
  echo "locally: brew install kustomize / download from kubernetes-sigs releases." >&2
  exit 2; }
[ -d "$FLUX_ROOT" ] || { echo "flux-dry-run: no $FLUX_ROOT/ here ($ROOT)" >&2; exit 2; }

OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT

# ---------- skip list ----------
declare -A SKIP=()
if [ -f "$SKIP_FILE" ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    line=${line%%#*}
    line=$(printf '%s' "$line" | tr -d '[:space:]')
    [ -n "$line" ] && SKIP[$line]=1
  done < "$SKIP_FILE"
fi

built=0; skipped=0; failed=0
FAILED_DIRS=""; SKIPPED_DIRS=""

echo "== flux-dry-run: kustomize build ($FLUX_ROOT/, $($KUSTOMIZE version 2>/dev/null | head -1)) =="
while IFS= read -r k; do
  d=$(dirname "$k")
  if [ -n "${SKIP[$d]:-}" ]; then
    skipped=$((skipped+1)); SKIPPED_DIRS="$SKIPPED_DIRS $d"
    [ "$QUIET" = 0 ] && echo "SKIP  $d (see $SKIP_FILE)"
    continue
  fi
  name=${d//\//_}
  if err=$("$KUSTOMIZE" build "$d" 2>"$OUT/$name.err" >"$OUT/$name.yaml"); then
    built=$((built+1))
    [ "$QUIET" = 0 ] && echo "OK    $d"
  else
    failed=$((failed+1)); FAILED_DIRS="$FAILED_DIRS $d"
    echo "FAIL  $d"
    sed 's/^/      /' "$OUT/$name.err" | head -12
  fi
done < <(find "$FLUX_ROOT" -name kustomization.yaml | sort)

# ---------- schema pass (kubeconform, if available) ----------
CONFORM=""
if [ "$built" -gt 0 ] && [ "$failed" = 0 ] && command -v "$KUBECONFORM" >/dev/null 2>&1; then
  echo "== kubeconform schema pass =="
  # NB: no -strict — SOPS-encrypted Secrets carry a top-level `sops:` field
  # that strict additionalProperties rules reject as invalid. We keep the
  # required-field / type-mismatch checks, which is what catches typos.
  cat "$OUT"/*.yaml 2>/dev/null | "$KUBECONFORM" -ignore-missing-schemas \
      > "$OUT/kubeconform.txt" 2>&1
  rc=$?
  if [ "$rc" != 0 ]; then
    failed=$((failed+1)); FAILED_DIRS="$FAILED_DIRS kubeconform"
    grep -v 'schema not found' "$OUT/kubeconform.txt" | head -20
    echo "FAIL  kubeconform (exit $rc)"
  else
    CONFORM=$(tail -1 "$OUT/kubeconform.txt")
    echo "$CONFORM"
  fi
else
  command -v "$KUBECONFORM" >/dev/null 2>&1 || echo "note: kubeconform not on PATH — schema pass skipped"
fi

# ---------- server dry-run (opt-in, needs kubeconfig; non-mutating) ----------
if [ "$SERVER" = 1 ] && [ "$failed" = 0 ]; then
  echo "== kubectl apply --dry-run=server (non-mutating) =="
  command -v kubectl >/dev/null 2>&1 || { echo "flux-dry-run: --server needs kubectl" >&2; exit 2; }
  sops_skipped=0
  while IFS= read -r k; do
    d=$(dirname "$k")
    [ -n "${SKIP[$d]:-}" ] && continue
    name=${d//\//_}
    [ -s "$OUT/$name.yaml" ] || continue
    srv="$OUT/$name.server.yaml"
    # SOPS-encrypted Secrets only become valid objects after Flux decrypts
    # them (ENC[..] is not base64), so kubectl would reject them; drop those
    # documents for the API-validation pass.
    if command -v python3 >/dev/null 2>&1; then
      python3 - "$OUT/$name.yaml" "$srv" <<'PYEOF'
import sys, re
src, dst = sys.argv[1], sys.argv[2]
docs = re.split(r'(?m)^---\s*$', open(src).read())
keep = [x for x in docs if 'ENC[' not in x]
open(dst, 'w').write('\n---\n'.join(keep))
PYEOF
    else
      cp "$OUT/$name.yaml" "$srv"
    fi
    if grep -q '^' "$srv" 2>/dev/null; then
      if err=$(kubectl apply --dry-run=server -f "$srv" 2>&1 >/dev/null); then
        [ "$QUIET" = 0 ] && echo "OK    $d (server)"
      else
        failed=$((failed+1)); FAILED_DIRS="$FAILED_DIRS $d(server)"
        echo "FAIL  $d (server)"; printf '%s\n' "$err" | grep -v 'last-applied-configuration' | head -8
      fi
    else
      sops_skipped=$((sops_skipped+1))
      [ "$QUIET" = 0 ] && echo "SKIP  $d (server: SOPS-only content)"
    fi
  done < <(find "$FLUX_ROOT" -name kustomization.yaml | sort)
  [ "$sops_skipped" != 0 ] && echo "note: $sops_skipped dir(s) server-skipped as SOPS-only"
fi

# ---------- digest drift report (opt-in; read-only GHCR queries) ----------
if [ "$DRIFT" = 1 ]; then
  echo "== digest drift: flux pins vs GHCR :latest (no writes) =="
  ACCEPT='application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.docker.distribution.manifest.v2+json'
  # Manual-bump exceptions, same policy as build.yml update-manifests.
  DRIFT_SKIP="cadam becklab-gridspace"
  DRIFT_LINES=""; DRIFT_SKIP_LINES=""; DRIFT_MISS=""
  for img in $(grep -rhoE "ghcr\.io/${OWNER}/[a-z0-9._-]+@sha256:[0-9a-f]+" "$FLUX_ROOT" \
                | sed -E "s|ghcr\.io/${OWNER}/([a-z0-9._-]+)@.*|\1|" | sort -u); do
    pin=$(grep -rhoE "ghcr\.io/${OWNER}/${img}@sha256:[0-9a-f]+" "$FLUX_ROOT" | head -1 | sed -E "s|.*@||")
    if printf '%s\n' "$DRIFT_SKIP" | grep -qw "$img"; then
      DRIFT_SKIP_LINES="$DRIFT_SKIP_LINES\n- \`$img\` — manual bump (policy), pin \`${pin:0:12}\`"
      continue
    fi
    bearer=""
    if [ -n "${GHCR_TOKEN:-}" ]; then
      # PAT auth fails on some scopes; fall back to anonymous before giving up.
      bearer=$(curl -sf -u "${OWNER}:${GHCR_TOKEN}" "https://ghcr.io/token?scope=repository:${OWNER}/${img}:pull" | jq -r .token 2>/dev/null) || bearer=""
    fi
    if [ -z "$bearer" ]; then
      # Anonymous GHCR pull: NO Authorization header on the token endpoint.
      bearer=$(curl -sf "https://ghcr.io/token?service=registry.docker.io&scope=repository:${OWNER}/${img}:pull" | jq -r .token 2>/dev/null) || bearer=""
    fi
    [ -n "$bearer" ] || { DRIFT_MISS="$DRIFT_MISS\n- \`$img\` — token error (private without GHCR_TOKEN?)"; continue; }
    dig=$(curl -sf -H "Authorization: Bearer ${bearer}" -H "Accept: $ACCEPT" -o /dev/null -D - "https://ghcr.io/v2/${OWNER}/${img}/manifests/latest" \
          | awk 'tolower($1)=="docker-content-digest:"{gsub(/\r/,"",$2);print $2}') || dig=""
    [ -n "$dig" ] || { DRIFT_MISS="$DRIFT_MISS\n- \`$img\` — :latest not found in GHCR"; continue; }
    if [ "$dig" = "$pin" ]; then
      [ "$QUIET" = 0 ] && echo "OK    $img @ ${pin:0:12} (up to date)"
    else
      echo "DRIFT $img pinned ${pin:0:12} -> :latest ${dig:0:12} (next bump rolls it)"
      DRIFT_LINES="$DRIFT_LINES\n- \`$img\`: \`${pin:0:12}\` → \`${dig:0:12}\`"
    fi
  done
  printf 'drift lines:%b\nmanual:%b\nmisses:%b\n' "${DRIFT_LINES:- \n- none}" "${DRIFT_SKIP_LINES}" "${DRIFT_MISS}" > "$OUT/drift.txt"
  sed 's/\\n/\n/g' "$OUT/drift.txt"
  # Drift is a report, not a gate: unresolvable images (private without a
  # token, renamed, manual-exception images) warn but never fail the run.
  [ -n "$DRIFT_MISS" ] && echo "note: digest drift had unresolved images (see list above)"
fi

# ---------- summary ----------
STATUS=PASS
[ "$failed" != 0 ] && STATUS=FAIL
echo "== summary: $STATUS — built=$built skipped=$skipped failed=$failed${CONFORM:+ | $CONFORM} =="
[ -n "$FAILED_DIRS" ] && echo "failed:$FAILED_DIRS"
[ -n "$SKIPPED_DIRS" ] && echo "skipped:$SKIPPED_DIRS (documented in $SKIP_FILE)"

if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo "### Flux dry-run: **$STATUS**"
    echo "- kustomize build: **$built OK**, $skipped skipped (documented dead trees), **$failed failed**"
    [ -n "$CONFORM" ] && echo "- schema pass: $CONFORM"
    [ -n "$FAILED_DIRS" ] && echo "- failed:$FAILED_DIRS"
    if [ "$DRIFT" = 1 ]; then
      echo "- digest drift (what the next bump would roll):"
      sed 's/^/  /' "$OUT/drift.txt" | sed 's/\\n/\n/g'
    fi
    echo "_dry-run only: nothing was pushed to GHCR, git, or the cluster._"
  } >> "$GITHUB_STEP_SUMMARY"
fi

[ "$failed" = 0 ] || exit 1
