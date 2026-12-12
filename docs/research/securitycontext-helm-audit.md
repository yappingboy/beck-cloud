# securityContext coverage on Helm-managed workloads

Card: `7c921c2f` (follow-up to `6ec3adbb`, which covered repo-authored manifests).
Audited: 2026-12-11, K3s 1.30.14, 12 HelmReleases, 173 workload objects.

## What was actually missing

The earlier card counted `securityContext:` present in repo YAML (25/53 files). That
metric never covered Helm-rendered workloads, where hardening has to go through
HelmRelease values. Live audit of every Deployment/StatefulSet/DaemonSet/CronJob
(terminal Jobs excluded), counted two ways because init containers do not behave like main
containers:

| | baseline | after this card |
| --- | --- | --- |
| live workloads audited | 132 | 132 |
| main container already `drop: [ALL]` | 102 | 108 |
| **main container missing drop-ALL** | **30** | **24** |
| workloads whose only gap is an init container | 3 | 3 |
| missing drop-ALL counting init containers too | 33 | 27 |
| ...of the 30, effective uid 0 in-pod | 14 | not re-probed |
| ...already running unrooted | 10 | not re-probed |
| ...undeterminable (distroless, no shell to probe) | 6 | not re-probed |

The 30 to 24 delta is exactly the six patched workloads: hubble-ui, node-exporter and supabase
auth/imgproxy/kong/minio. The three init-container-only workloads are
`monitoring/kube-prometheus-stack-grafana` (init-chown-data), `supabase/supabase-supabase-auth`
(init-db) and `kube-system/cilium` (config, mount-bpf-fs), and none is patchable from values -
the supabase chart contains no `initContainers` string anywhere in its 88 templates, so those
init specs are hardcoded rather than values-driven.

State the counting basis when re-auditing: comparing the main-container baseline against an
init-inclusive re-audit makes it look like 3 workloads regressed when nothing did, which is
exactly the sort of arithmetic error that ends up as a bogus "gap closed" claim.

Effective uid came from `kubectl exec <pod> -- id -u`. `pod.status.containerStatuses[].user`
is unset on this cluster (needs the SupplementalGroupsPolicy gate, not on 1.30), so the
declared fields alone could not answer "is this actually root?".

## Patches applied (values only, no live edits)

Seven workloads (eight containers) across four HelmReleases after the wazuh-dashboard
re-land (see the resolution section), all verified in the live spec *and*
by `kubectl exec … -- id` afterwards: node-exporter uid 65534, hubble-ui 1001, auth 1000,
imgproxy 999, kong 1001, minio 65532. Prometheus confirms both node-exporter targets still
scrape (`up{job=~".*node-exporter.*"}` = 1 on both nodes), and `readOnlyRootFilesystem: true`
survived on node-exporter rather than being replaced. All were **already** running unrooted,
so adding `runAsNonRoot`/`allowPrivilegeEscalation` cannot break them; it stops a future
image or values change from silently reverting them.

| HelmRelease | key | workloads |
| --- | --- | --- |
| monitoring/kube-prometheus-stack | `prometheus-node-exporter.containerSecurityContext` | node-exporter (uid 65534) |
| kube-system/cilium | `hubble.ui.frontend.securityContext`, `hubble.ui.backend.securityContext` | hubble-ui (uid 1001) |
| security/wazuh | `dashboard.securityContext` (reverted, then re-landed, see below) | wazuh-dashboard (uid 1000) |
| supabase/supabase | `deployment.{auth,imgproxy,kong,minio}.securityContext` | auth 1000, imgproxy 999, kong 1001, minio 65532 |

wazuh-dashboard was patched on 2026-12-11 and **reverted the same day** because no upgrade of
that release could finish — see [Why wazuh could not be released](#why-wazuh-could-not-be-released).
It was re-landed on 2026-12-12 after the PKI rotation; live verification: new pod
`wazuh-dashboard-5fcf46f6fc-27psv` reports `uid=1000(wazuh-dashboard) gid=1000(wazuh-dashboard)`
and the rendered container securityContext carries runAsNonRoot/1000/1000/drop ALL. See
[wazuh PKI rotation resolved it](#resolved-wazuh-pki-rotation-card-4ed324dd-2026-12-12).

Chart value keys were never guessed. Each was checked against the *installed* release
(`helm get values -a`), and pod-vs-container placement was read out of the chart
templates pulled from the release secret, because the name is not a hint:
wazuh `dashboard.securityContext` renders container-level, while wazuh `indexer.securityContext`
feeds the same-named value into a **pod**-shaped block (`fsGroup`). Copying one key to the
other would have produced an invalid `capabilities` under a podSecurityContext.
Verified before commit by rebuilding each installed chart from its release secret and
diffing `helm template` baseline vs patched: only the intended workload changed in each
release, zero collateral diffs. Render-noise control: two *identical* baseline renders of
each chart differ only in `Secret` objects (cilium regenerates leaf certs per render
because `helm template` has no cluster access for the chart's `lookup`-based CA reuse);
DaemonSet/StatefulSet/Deployment objects were byte-identical between identical renders,
so the workload diffs belong to the patch and nothing else.

## Why wazuh could not be released

The dashboard patch was correct and fully verified: rendered container securityContext
`{runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, allowPrivilegeEscalation: false,
capabilities: {drop: [ALL]}}`, and the pod ran at `uid=1000(wazuh-dashboard) gid=1000(wazuh-dashboard)`
with the service endpoint live. It was still reverted, because **no** upgrade of this release can
finish — the failure is in the chart's post-upgrade hook, not in anything the patch touched:

```text
Helm upgrade failed for release security/wazuh with chart wazuh@2.0.0:
  post-upgrade hooks failed: 1 error occurred:
  * job wazuh-indexer failed: BackoffLimitExceeded

# from the hook job (securityadmin.sh):
Will connect to wazuh-indexer:9200 ... done
ERR: An unexpected SSLHandshakeException occured: Received fatal alert: certificate_unknown
```

Flux rolls the release back on each failure (`Remediated=True RollbackSucceeded`), and every
rollback rewrites the dashboard Deployment, which restarts the dashboard pod. Leaving the patch
in place therefore cost a dashboard restart roughly every 8 minutes for no security gain. Same
fault and same mitigation as earlier commits `45dee04` ("security-init hook job fails on any helm
upgrade (SSL certificate_unknown vs long-lived cluster certs)") and `658dc74`, so this is a
regression of a known defect rather than a new one; it also blocks every future wazuh change.

Root cause, from the secrets:

```text
# secret admin-tls — used by securityadmin.sh, does NOT chain to the cluster CA
issuer=CN=wazuh-admin, O=Wazuh      subject=CN=wazuh-admin, O=Wazuh   (self-signed)
sha1 42:F8:B7:93:85:09:59:CD:07:61:7F:32:9E:58:E0:9E:ED:40:CE:4A
openssl verify -CAfile <indexer root-ca> admin.crt  -> fails

# live indexer CA, read from the pod
subject=CN=wazuh-indexer, O=Wazuh   notAfter=Jul 28 13:34:57 2027 GMT
sha1 54:D8:64:5C:A1:20:29:D3:F9:29:72:6E:B2:19:86:BA:A8:8C:E6:86
openssl verify -CAfile <indexer root-ca> dashboard.crt -> OK
```

Only the admin credential is off-CA, which is exactly the one the hook authenticates with. The
certs here are manually managed (no cert-manager `Certificate` exists for wazuh PKI in the
`security` namespace — only the ingress cert), so the fix is to reissue `admin-tls` signed by
the indexer CA rather than to switch a value. Follow-up tracked separately; until then wazuh
stays on the pre-patch securityContext and its `runAsNonRoot` gap remains open.


## Resolved: wazuh PKI rotation (card 4ed324dd, 2026-12-12)

The hook blocker is gone. The card asked to reissue `admin-tls` under the indexer CA; that turned
out to be impossible: **the original CA private key was never stored anywhere** (checked cluster
secrets, repo + full git history, sandbox filesystem, both k3s hosts, the indexer PV). Reissue
became rotation:

- New self-signed root CA `CN=wazuh-indexer,O=Wazuh`, RSA-4096, `notAfter 2029-12-11`,
  sha1 `2E:D2:97:53:0E:C3:70:B2:84:74:DD:F0:38:1D:4C:64:F1:8F:76:CD`.
- Leaves signed 397 d (`notAfter 2028-01-12`): indexer node cert (SANs added: `wazuh-indexer`
  + svc names + localhost + 127.0.0.1 — the old cert had none), admin, filebeat, dashboard.
- Admin DN must be constructed `/C=US/L=California/O=Company/CN=admin` so its **RFC2253 rendering
  `CN=admin,O=Company,L=California,C=US` string-matches `plugins.security.authcz.admin_dn`
  order-sensitively**. Two dead ends prove the matching rules: openssl `-subj "...L=California,C=US"`
  builds one *multi-value* RDN (rejected), and forward-DER order renders reversed in RFC2253
  (rejected). Only reversed-DER/forward-RFC2253 passes.
- The four cert secrets (`admin-tls`, `node-tls`, `dashboard-tls`, `filebeat-tls`) now live in the
  repo as SOPS-encrypted manifests (`flux/infrastructure/security/wazuh/secret-wazuh-*.yaml`,
  commits `fd04a82`, `adc4737`, `eefff50`); the chart never owned them, so no Helm ownership
  conflict. The CA key + cert live in `pki/wazuh-indexer-ca.sops.yaml`, which **no Kustomization
  references** — the CA key stays out of the cluster.
- The indexer's NetworkPolicy admits clients on `job-name=wazuh-indexer` only; any ad-hoc
  securityadmin test pod must carry exactly that job name or it dies with a misleading
  "no OpenSearch running" (it is a Cilium deny, not a down service).
- Rollout order: secrets via Flux → restart indexer (subPath cert mounts never refresh in place)
  → restart managers + dashboard. Proof: securityadmin full push `Done with success`, and Helm
  release `security/wazuh` reached **rev 19 deployed / UpgradeSucceeded at 04:52 UTC** — the first
  non-rollback completion this release has ever had, with the re-landed securityContext change as
  the vehicle.
- Side effect worth knowing: `filebeat → indexer` TLS used `verification_mode: full` against a
  SAN-less CN-only node cert, which Go rejects outright. **wazuh-alerts ingestion had been dead
  since 2026-07-30** (69 docs, single `wazuh-alerts-4.x-2026.07.30` shard). After rotation the
  indexer takes `wazuh-alerts-4.x-2026.12.12` with fresh documents within minutes. Four months of
  security events nobody was searching.

## Intentional root / capability exceptions


Left alone on purpose. These are not oversights:

- **cilium-agent, cilium-nodeinit, cilium-operator** — eBPF/datapath control plane; the
  chart ships explicit per-container capability sets (`securityContext.capabilities.ciliumAgent`)
  and a deliberate operator `securityContext: {}`. Blast radius is the whole cluster.
- **falco, wazuh-agent** — host visibility agents; wazuh's chart sets
  `agent.securityContext.privileged: true` by design.
- **wazuh-manager-master/worker** — run as root and drop per-worker; chart adds `SYS_CHROOT`.
- **velero, velero node-agent** — node-agent pinned `runAsUser: 0` by chart default (backs up
  host-mounted volumes); velero server chowns RWO backup volumes at runtime.
- **crowdsec-agent, crowdsec-lapi** — agent reads host logs/docker socket. Additionally the
  crowdsec chart exposes **zero** securityContext value keys, so it is not patchable from
  values at all; needs an upstream key or a chart fork.
- **local-path-provisioner** (helm-managed outside any HelmRelease, provisioned at bootstrap)
  — writes host paths under `/var/lib/rancher`, needs root.
- **manyfold, manyfold-db/redis, orcaslicer, spoolman-app, bumpmesh, nextcloud\*** — these
  already `drop: [ALL]` and re-add `CHOWN,DAC_OVERRIDE,FOWNER,SETGID,SETUID`. They are s6/s6-rc
  based images (see `s6-capabilities-crashloop` runbook) that must start as root to chown and
  setuid; `runAsNonRoot: true` puts them straight into CrashLoop. Documented exceptions.

## Two things that actually broke on apply (read before adding more)

1. **`runAsNonRoot` is not enough when the image USER is a name.** supabase auth
   (`supabase/gotrue`), `kong/kong` and `wazuh/wazuh-dashboard` all set a *named*   USER, so kubelet refuses to admit them:
   `container has runAsNonRoot and image has non-numeric user (kong), cannot verify
   user is non-root` → the new ReplicaSet sits in `CreateContainerConfigError`
   forever and the HelmRelease times out (`context deadline exceeded`) while the
   old ReplicaSet keeps serving, so nothing looks broken from the outside.
   Fix: pin `runAsUser`/`runAsGroup` to the numeric ids the image already uses
   (probe with `kubectl exec <old-pod> -- id`): gotrue 1000/1000, kong 1001/1001,
   wazuh-dashboard 1000/1000, imgproxy 999/999, minio 65532/65532.
   imgproxy and minio were fine without it - their images use numeric USERs.
   Always confirm the rollout, not just the rendered spec: a spec-level audit
   passes while the pods never start.
2. **Editing the cilium HelmRelease rolls the CNI agent.** Any values change bumps
   the chart's hubble TLS checksum (leaf certs regenerate every render under the
   existing CA), so `cilium-agent` pods restart on both nodes. Verified harmless
   here - `cilium status` OK, zero x509 errors, `cilium-ca` byte-identical
   (uid + sha256 unchanged) - but it is a cluster-wide network-datapath restart,
   so do it deliberately, not as a drive-by, and check
   `kubectl -n kube-system logs -l k8s-app=cilium | grep x509` afterwards.

## Still open (deliberately not touched here)

1. **supabase db / studio / storage / realtime / meta / rest** run as uid 0. Unlike the four
   patched services there is no evidence they can run unrooted: the images assume root at
   startup. Needs per-service uid work plus a restore/upgrade drill, not a values one-liner.
2. **crowdsec** — blocked by the chart, see above. ~~security/wazuh dashboard~~ — **closed
   2026-12-12**: PKI rotated, hook green, securityContext re-landed (see
   [Resolved: wazuh PKI rotation](#resolved-wazuh-pki-rotation-card-4ed324dd-2026-12-12)).
   Remaining wazuh hygiene: leaf expiry 2028-01-12, CA expiry 2029-12-11 — there is no
   cert-manager automation for these secrets.
3. **Non-chart workloads missing drop-ALL** are out of this card's "HelmRelease values" scope
   and should be picked up as raw-manifest work: `identity/audit-sync` (CronJob + its child
   Jobs), `velero/pvb-guard` (CronJob), `shop/dopamine-shop`,
   `user-alice/jupyter`, `user-bob/jupyter`, `user-bob/web`.
4. Undetermined set (distroless, no shell): `cilium-operator`, `supabase-rest`,
   `velero`, `velero-node-agent`, plus the two CronJobs. Re-probe with an ephemeral
   debug container (`kubectl debug --target`) rather than guessing from image names.

## Re-audit recipe

```bash
kubectl get deploy,sts,ds,cronjob,job -A -o json   # flag containers without capabilities.drop ALL
helm get values -n <ns> <release> -a              # keys the INSTALLED chart version accepts
# templates + deployed config live in the release secret; note the double base64:
kubectl get secret sh.helm.release.v1.<rel>.v<rev> -n <ns> \
  -o jsonpath='{.data.release}' | base64 -d | base64 -d | gunzip
```
