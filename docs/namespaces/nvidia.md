# nvidia

**Status: EMPTY NAMESPACE.** `kubectl get all -n nvidia` returns zero resources (verified 2026-12-08). The namespace is a leftover from an earlier layout and holds nothing.

**Where the GPU plumbing actually lives:** the NVIDIA device plugin runs in **`kube-system`** as DaemonSet `nvidia-device-plugin-daemonset` (2/2 desired/ready on both K3s nodes, 92 d). That DaemonSet is what registers `nvidia.com/gpu` allocatable resources with the kubelet, so pods anywhere in the cluster can request GPU compute.

**Why the old page was wrong:** it described the device plugin deployment (and driver integration) as living in this namespace. It never did in the current layout — the Helm chart that ships it targets `kube-system`.

**GPU consumers:** inference does **not** run in-cluster. The Strata inference server is a host-level service on the TITAN RTX box `172.16.0.21:8080` (see `docs/research/strata-inference-hardening.md`). The retired in-cluster LLM stack (`llama-cpp` namespace) left only PVC remnants behind — see `docs/namespaces/llama-cpp.md`.

**Cleanup candidate:** delete the empty `nvidia` namespace with the rest of the dead-manifest sweep (kill-list B6 in `docs/research/service-removal-inventory.md`). Until then, treat this page as the pointer to `kube-system`.
