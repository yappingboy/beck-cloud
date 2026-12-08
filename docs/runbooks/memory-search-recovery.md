# Memory Search Recovery Runbook

Restores semantic memory recall when the index reports "Vector search: paused".

> ## ⚠️ Status 2026-12-08: the endpoint this runbook restores no longer exists
>
> Measured live on 2026-12-08:
>
> | Check | Result |
> |---|---|
> | Gateway config `memory.search` | `provider=openai-compatible`, `model=nomic-embed-text`, `remote.baseUrl=http://172.16.0.20:31000/v1` |
> | `curl http://172.16.0.20:31000/v1/models` | **connection refused** |
> | Any Service on NodePort 31000/31001 | **none** — `kubectl get svc -A` finds no match in any namespace |
> | `llama-cpp` namespace | 3 orphan PVCs, zero pods (`docs/namespaces/llama-cpp.md`) |
> | `openclaw memory status --agent main` | `Vector store: indexed (unprobed)`, `Dirty: yes`, 6183 chunks, cache 13076 entries, **vector dims 2560** |
>
> Consequence: existing vectors still answer queries, but **new/changed files cannot be embedded** — the index is frozen at whatever it last managed and reports `Dirty: yes`. Note the dims mismatch too: cached vectors are 2560-dimensional while `nomic-embed-text` produces 768, so the cache was not built by the model this config names. Do not blindly re-index: switching models silently produces a mixed-dimension store.
>
> **Decision needed before this runbook can work again** (either is a fix; both belong to a human/owner call, not a quiet docs edit):
> 1. Point `memory.search.remote.baseUrl` at the inference host `http://172.16.0.21:8080/v1` with a model that actually serves `/v1/embeddings` there, and accept a full re-embed at its native dimensions. Strata requires an API key; `/v1/models` answers `401 authentication_error` without one.
> 2. Re-deploy a small dedicated embedder (the old `llama-server` + `nomic-embed-text` idea) — but as a real Deployment with an auto-started server, not the manual `kubectl exec … setsid nohup` dance below, and **not** into `llama-cpp`, which the kill list wants deleted.
>
> Steps 1-7 below are kept because they are still the right *shape* for a rebuild once an embedding endpoint exists. Steps 2-4 reference a pod and NodePort that are gone.

## Architecture (2026-09-10 — historical, endpoint retired)

- Embedding server: `llama-server` (from `llama-cpp/llama-server` pod, unsloth image) serving
  `/workspace/embed/nomic-embed-text-v1.5.Q4_K_M.gguf`, alias `nomic-embed-text`, port 36300 in-pod.
- Exposed via NodePort Service `llama-cpp/embeddings-service` → `http://172.16.0.20:31001/v1`.
- OpenClaw config: `memory.search.provider=openai-compatible`,
  `memory.search.model=nomic-embed-text`,
  `memory.search.remote.baseUrl=http://172.16.0.20:31001/v1`.
- **Required server flags:** `--embeddings --ctx-size 8192 -b 8192 -ub 2048`.
  `-ub` (physical ubatch) must exceed the largest chunk OpenClaw embeds (~600 tokens).
  The default 512 causes HTTP 500 "input is too large to process" during reindex.

## Recovery procedure

1. Check status: `openclaw memory status --agent main` (ignore brave plugin config warning).
2. Probe embeddings:
   `curl -s http://172.16.0.20:31001/v1/models` — expect `nomic-embed-text`.
3. If down, relaunch inside the pod (the model file persists on PVC `/workspace/embed/`). Re-download it if lost:
   ```bash
   POD=$(kubectl get pod -n llama-cpp -l app=llama-server -o jsonpath='{.items[0].metadata.name}')
   kubectl exec -n llama-cpp $POD -- sh -c 'setsid nohup /opt/unsloth-studio/llama.cpp/llama-server \
     -m /workspace/embed/nomic-embed-text-v1.5.Q4_K_M.gguf --embeddings \
     --port 36300 --host 0.0.0.0 --alias nomic-embed-text \
     --ctx-size 8192 -b 8192 -ub 2048 > /workspace/embed/server.log 2>&1 < /dev/null &'
   ```
   Re-download model if missing:
   `/opt/unsloth-venv/bin/hf download nomic-ai/nomic-embed-text-v1.5-GGUF nomic-embed-text-v1.5.Q4_K_M.gguf --local-dir /workspace/embed`
4. Long-input proof (must succeed, ~560 tokens):
   ```bash
   python3 -c "import json,urllib.request; t='memory test sentence. '*140; r=urllib.request.Request('http://172.16.0.20:31001/v1/embeddings', data=json.dumps({'model':'nomic-embed-text','input':t}).encode(), headers={'Content-Type':'application/json'}); print(len(json.load(urllib.request.urlopen(r,timeout=30))['data'][0]['embedding']))"
   ```
5. Clear stale reindex lock if present (zero-byte file, no holder process): the lock is
   `~/.openclaw/agents/main/agent/openclaw-agent.sqlite.reindex-lock.sqlite`. `openclaw memory status --fix` may clear it. Else remove the file manually after you confirm no reindex is active.
6. Rebuild: `openclaw memory status --index --agent main`. Expect
   `Semantic vectors: ready`, `Dirty: no`.
7. Verify semantics (query with no keyword overlap must hit the Sep 9 MinIO outage):
   `memory_search "backup storage drive went offline causing failures"` → MEMORY.md#L44 at score ~0.79.

## Gotchas

- The NodePort Service targets pod port 36300, but nothing auto-started the embedding server — which is half of why this broke. As of 2026-12-08 there is no Service and no pod at all (see the status block at the top).
  A pod restart kills it until the deployment bakes in an auto-launch (TODO: sidecar or command wrapper).
- `--embd-batch-size` does not exist in this llama.cpp build. Use `-ub/--ubatch-size`.
- pkill inside `kubectl exec sh -c` also kills the relaunch started in the same shell — kill and launch in separate execs.
- The old ollama-based index (provider=ollama, nomic-embed-text) was superseded 2026-09-10. The embedding cache is provider-keyed, so the first rebuild re-embedded everything (~7k chunks).
