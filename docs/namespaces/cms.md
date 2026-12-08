# cms

**Status: EMPTY NAMESPACE — the hostname is real, the namespace is not the owner.** `kubectl get all -n cms` returns zero resources (verified 2026-12-08). Kill-list B6 in `docs/research/service-removal-inventory.md`.

**Who actually serves `cms.becklab.cloud`:** Directus, deployed in **`webapps`**.

```
webapps  directus  Host(`cms.becklab.cloud`) && Method(`OPTIONS`)  directus
webapps  directus  Host(`cms.becklab.cloud`)                        directus
```

(`kubectl get ingressroute -A` route-match dump, 2026-12-08; Deployment `webapps/directus` is `1/1`.) See `docs/services/directus.md` and `docs/namespaces/webapps.md`.

**Why the old page was wrong:** it described Directus 13.0.2, its PostgreSQL and Redis instances, and "pods present and serving traffic" as living here. The hostname claim was right; the namespace was not. That mix-up is exactly what makes on-call grep the wrong place first.

**Action:** delete the empty `cms` namespace and its Flux dir when the kill list is approved. No data risk — nothing runs in it.
