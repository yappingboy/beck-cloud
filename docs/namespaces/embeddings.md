# embeddings

**Status: LIVE (added 2026-12-28).** OpenClaw memory-search embedding server.

**Why it exists:** the gateway's `memory.search` provider is `openai-compatible` pointing at
`http://172.16.0.20:31001/v1`, model `nomic-embed-text`. Before this, baseUrl pointed at Strata
(`172.16.0.21:8080`), which has no `/v1/embeddings` route — every index repair failed with
`HTTP 404`, the vector store went stale, and `memory_search` silently degraded to keyword-only.

| Object | Detail |
|---|---|
| Deployment | `embeddings/openclaw-embeddings` — llama.cpp `server-b5350` (CPU, pinned), Recreate |
| Command flags | `-m /data/nomic-embed-text-v1.5.Q4_K_M.gguf --alias nomic-embed-text --embeddings --ctx-size 8192 -b 8192 -ub 2048` |
| Service | NodePort `31001` on either cluster node; gateway config uses `172.16.0.20:31001` |
| PVC | `embed-data` 2 GiB local-path — initContainer downloads the GGUF from Hugging Face and verifies size 84106624 |
| GitOps | `flux/infrastructure/embeddings/` (kustomize, part of `infrastructure-apps`) |
| Resources | 2–8 CPU, 1–4 Gi RAM; single slot, batches queue serially. Do NOT shrink to 2 cores —
  a full re-index took 2+ min per small batch on 2 cores against 6.2k chunks; the worker node
  has 28 cores and room. |

**Gotchas:**
- `-ub/--ubatch-size 2048` must exceed the largest OpenClaw chunk (~600 tokens) or long inputs
  HTTP 500 ("input is too large to process") mid-reindex.
- Model vectors are 768-dim. If a future provider/model change alters dims, the rebuild detects
  it; do not hand-mix. See `docs/runbooks/memory-search-recovery.md`.
- This namespace is intentionally separate from `llama-cpp` (kill-list B7, card `21807ae9`);
  deleting `llama-cpp`'s PVCs does not affect this workload — the GGUF here is seeded from
  Hugging Face, not from the retired 5 TiB volume.
- Full re-index (~6k chunks) on 2 CPU cores takes tens of minutes; searches queue behind
  rebuild batches and can time out at 30 s while it runs. Watch progress with
  `kubectl -n embeddings logs -l app=openclaw-embeddings | grep -c 'POST /v1/embeddings'`.
