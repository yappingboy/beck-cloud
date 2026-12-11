package main

// BeckCloud Sandbox Portal — self-service per-user sandbox instances (Tier S1).
//
// Card 0f305290. Renders the pattern from
// docs/reference/user-sandbox-pattern.md via the Kubernetes API; the static
// manifests in sandbox/prototype/ stay the human reference corpus. Identity
// comes from the SSO edge (identity/sso-dev-chain → X-Auth-Request-User);
// each caller may only manage their own namespace user-<name>. The portal's
// ServiceAccount RBAC is fenced by ValidatingAdmissionPolicy
// sandbox-portal-*-fence so a compromised portal cannot write outside
// user-* namespaces or create arbitrary namespaces/rolebindings.
//
// No cluster-wide credentials here: in-cluster SA token only, verbs limited
// to the exact resource types the pattern needs (see rbac-sandbox-portal.yaml).

import (
	"bytes"
	"crypto/tls"
	"crypto/x509"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"regexp"
	"sort"
	"strings"
	"time"
)

const version = "2026.12.08-1"

//go:embed static/index.html
var indexHTML []byte

// The edge CSP is `script-src 'self'` (traefik security-headers middleware), which refuses
// an inline <script>, so the portal's JS ships as a same-origin file (card 5b9edc12).
//
//go:embed static/app.js
var appJS []byte

// ---------- config ----------

var (
	// nsName enforces the same shape the VAP fence enforces server-side:
	// user-<2..22 chars, alphanumeric with interior dashes>.
	nsNameRe   = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,20}[a-z0-9]$`)
	nonAlnumRe = regexp.MustCompile(`[^a-z0-9]+`)
)

type kubeTarget struct {
	base   string
	caFile string
	client *http.Client
}

// ---------- presets & catalog (pattern doc "Quotas and limits") ----------

type preset struct {
	ID          string            `json:"id"`
	Name        string            `json:"name"`
	Description string            `json:"description"`
	Quota       map[string]string `json:"quota"`
	Summary     []string          `json:"summary"`
	LimitRange  map[string]map[string]string
	WorkloadRes map[string]string // cpuReq, memReq, cpuLim, memLim
	PVCSize     string
}

var presets = map[string]preset{
	"full": {
		ID:          "full",
		Name:        "Full tenant",
		Description: "Daily-driver sandbox: several workloads, 2 CPU / 4 GiB, 10 Gi home.",
		Quota: map[string]string{
			"pods": "5", "services": "2", "persistentvolumeclaims": "2",
			"requests.storage": "10Gi",
			"requests.cpu":     "2", "requests.memory": "4Gi",
			"limits.cpu": "2", "limits.memory": "4Gi",
		},
		Summary: []string{"5 pods", "2 CPU / 4 GiB", "10 Gi storage"},
		LimitRange: map[string]map[string]string{
			"defaultRequest": {"cpu": "100m", "memory": "128Mi"},
			"default":        {"cpu": "1", "memory": "1Gi"},
		},
		WorkloadRes: map[string]string{"cpuReq": "250m", "memReq": "512Mi", "cpuLim": "1", "memLim": "2Gi"},
		PVCSize:     "10Gi",
	},
	"light": {
		ID:          "light",
		Name:        "Light tenant",
		Description: "Occasional use: one small workload, 1 CPU / 1 GiB caps, 4 Gi home.",
		Quota: map[string]string{
			"pods": "3", "services": "2", "persistentvolumeclaims": "2",
			"requests.storage": "5Gi",
			"requests.cpu":     "500m", "requests.memory": "512Mi",
			"limits.cpu": "1", "limits.memory": "1Gi",
		},
		Summary: []string{"3 pods", "1 CPU / 1 GiB", "5 Gi storage"},
		LimitRange: map[string]map[string]string{
			"defaultRequest": {"cpu": "50m", "memory": "64Mi"},
			"default":        {"cpu": "250m", "memory": "256Mi"},
		},
		WorkloadRes: map[string]string{"cpuReq": "50m", "memReq": "128Mi", "cpuLim": "250m", "memLim": "448Mi"},
		PVCSize:     "4Gi",
	},
}

// jupyterImage is digest-pinned (pattern rule: no :latest copies). Digest is
// the one proven live on this cluster on 2026-12-08 (user-alice pod). Bump by
// pulling a new digest and re-verifying the pattern checks; documented in
// README.md.
const jupyterImage = "docker.io/jupyter/base-notebook@sha256:8c903974902b0e9d45d9823c2234411de0614c5c98c4bb782b3d455b3e435e6"

type catalogItem struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Hostname    bool   `json:"hostname"`
}

var catalog = []catalogItem{
	{ID: "jupyter", Name: "Jupyter Notebook", Hostname: true,
		Description: "JupyterLab at <user>-sbx.becklab.cloud behind SSO, with a persistent /home/jovyan/work volume."},
	{ID: "bare", Name: "Bare tenant (kubectl only)", Hostname: false,
		Description: "Empty sandbox: your own namespace, quota, network policy and service account. No workloads, no hostname."},
}

// ---------- identity ----------

type identity struct {
	Raw  string // value of X-Auth-Request-User, for display
	Name string // normalized tenant name (namespace suffix, hostname prefix)
}

func (i identity) ns() string   { return "user-" + i.Name }
func (i identity) host() string { return i.Name + "-sbx.becklab.cloud" }

// resolveIdentity derives the caller identity from the SSO edge header.
// The edge (sso-dev-chain) always overwrites X-Auth-Request-User after a
// successful forwardAuth, so an anonymous/forged request never reaches a
// handler with a value set (same trust model as admin-panel).
func resolveIdentity(r *http.Request) (identity, bool) {
	raw := strings.TrimSpace(r.Header.Get("X-Auth-Request-User"))
	if raw == "" {
		return identity{}, false
	}
	name := nonAlnumRe.ReplaceAllString(strings.ToLower(raw), "-")
	name = strings.Trim(name, "-")
	if len(name) < 2 || len(name) > 22 || !nsNameRe.MatchString(name) {
		return identity{Raw: raw, Name: ""}, false
	}
	return identity{Raw: raw, Name: name}, true
}

// ---------- Kubernetes REST client (in-cluster SA) ----------

const saTokenPath = "/var/run/secrets/kubernetes.io/serviceaccount/token"

type kubeError struct {
	code int
	msg  string
}

func (e *kubeError) Error() string { return fmt.Sprintf("kubernetes: %s", e.msg) }

func newKubeTarget() *kubeTarget {
	base := os.Getenv("K8S_API")
	if base == "" {
		h, p := os.Getenv("KUBERNETES_SERVICE_HOST"), os.Getenv("KUBERNETES_SERVICE_PORT")
		if h != "" && p != "" {
			base = "https://" + h + ":" + p
		} else {
			base = "https://kubernetes.default.svc"
		}
	}
	caFile := os.Getenv("K8S_CA_FILE")
	if caFile == "" {
		caFile = "/var/run/secrets/kubernetes.io/serviceaccount/ca.crt"
	}
	t := &kubeTarget{base: base, caFile: caFile}
	tlsCfg := &tls.Config{MinVersion: tls.VersionTLS12}
	if pem, err := os.ReadFile(caFile); err == nil {
		if pool := x509.NewCertPool(); pool.AppendCertsFromPEM(pem) {
			tlsCfg.RootCAs = pool
		}
	}
	t.client = &http.Client{
		Timeout:   20 * time.Second,
		Transport: &http.Transport{TLSClientConfig: tlsCfg},
	}
	return t
}

// do issues one request against the API server. Empty contentType defaults to
// application/json. On non-2xx it returns a *kubeError carrying the API
// server's status message (quota denials and VAP denials read well from here).
func (t *kubeTarget) do(method, path, contentType string, body []byte, out any) error {
	send := func() (*http.Response, error) {
		var rdr io.Reader
		if body != nil {
			rdr = bytes.NewReader(body)
		}
		r, err := http.NewRequest(method, t.base+path, rdr)
		if err != nil {
			return nil, err
		}
		tok, err := os.ReadFile(saTokenPath)
		if err != nil {
			return nil, fmt.Errorf("read SA token: %w", err)
		}
		r.Header.Set("Authorization", "Bearer "+string(tok))
		if body != nil {
			if contentType == "" {
				contentType = "application/json"
			}
			r.Header.Set("Content-Type", contentType)
		}
		return t.client.Do(r)
	}
	resp, err := send()
	if err != nil {
		return &kubeError{0, "cluster API unreachable: " + err.Error()}
	}
	defer resp.Body.Close()
	respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode == http.StatusUnauthorized {
		// SA tokens rotate while running; retry once with a fresh read.
		if resp2, err2 := send(); err2 == nil {
			resp.Body.Close()
			resp = resp2
			respBody, _ = io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		}
	}
	if resp.StatusCode >= 400 {
		msg := extractStatusMessage(respBody)
		if msg == "" {
			msg = resp.Status
		}
		return &kubeError{resp.StatusCode, msg}
	}
	if out != nil && len(respBody) > 0 {
		if err := json.Unmarshal(respBody, out); err != nil {
			return &kubeError{0, "decode cluster response: " + err.Error()}
		}
	}
	return nil
}

func extractStatusMessage(b []byte) string {
	var s struct {
		Message string `json:"message"`
	}
	if json.Unmarshal(b, &s) == nil {
		return s.Message
	}
	return ""
}

func kubeStatus(err error) int {
	var ke *kubeError
	if errors.As(err, &ke) {
		return ke.code
	}
	return 0
}

// ---------- response helpers ----------

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]string{"error": msg})
}

func kubeToHTTP(w http.ResponseWriter, err error, fallback string) {
	code := kubeStatus(err)
	switch {
	case code == 404:
		writeErr(w, 404, "sandbox not found — create one first")
	case code == 403 || code == 401:
		// Most often the VAP fence or RBAC refusing something the UI should
		// never ask for; surface the cluster message, it is the diagnosis.
		writeErr(w, 502, "cluster refused: "+err.Error())
	case code == 409:
		writeErr(w, 409, err.Error())
	case code == 0:
		writeErr(w, 502, fallback+": "+err.Error())
	default:
		writeErr(w, 502, err.Error())
	}
}

// ---------- handlers ----------

type server struct {
	kube *kubeTarget
}

func (s *server) hMeta(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, 200, map[string]any{
		"service":  "sandbox-portal",
		"version":  version,
		"pattern":  "Tier S1: namespace + ResourceQuota + LimitRange + CiliumNetworkPolicy + RBAC + SSO ingress (docs/reference/user-sandbox-pattern.md)",
		"docs":     "https://github.com/yappingboy/beck-cloud/blob/main/docs/reference/user-sandbox-pattern.md",
		"presets":  []preset{presets["full"], presets["light"]},
		"services": catalog,
		"notices": []string{
			"Destroying a sandbox deletes its data immediately (local-path Delete reclaim). Export anything you need first.",
			"Per-tenant ingress authz is an open gap (finding F4): sandbox hostnames are reachable by every SSO user until it lands. Treat sandbox users as mutually trusting.",
			"Idle sandboxes are not reaped yet (7-day idle TTL is still an open decision).",
		},
	})
}

func (s *server) hMe(w http.ResponseWriter, r *http.Request) {
	id, ok := resolveIdentity(r)
	if raw := r.Header.Get("X-Auth-Request-User"); raw != "" && !ok {
		writeJSON(w, 200, map[string]any{"authenticated": true, "user": raw, "validName": false,
			"hint": "Your sign-in name cannot be mapped to a sandbox name (2–22 chars, lowercase letters, digits, dashes)."})
		return
	}
	if !ok {
		writeErr(w, 401, "unauthenticated — reach this service through the SSO edge (sandbox.tools.becklab.cloud)")
		return
	}
	exists, err := s.namespaceExists(id.ns())
	if err != nil {
		kubeToHTTP(w, err, "namespace lookup failed")
		return
	}
	writeJSON(w, 200, map[string]any{
		"authenticated": true, "user": id.Raw, "name": id.Name,
		"namespace": id.ns(), "hostname": id.host(), "exists": exists,
	})
}

func (s *server) namespaceExists(ns string) (bool, error) {
	err := s.kube.do("GET", "/api/v1/namespaces/"+ns, "", nil, nil)
	if err != nil {
		if kubeStatus(err) == 404 {
			return false, nil
		}
		return false, err
	}
	return true, nil
}

// tenantStatus assembles the instance view; every sub-fetch is best-effort so
// one half-provisioned object cannot blank the whole page.
func (s *server) tenantStatus(id identity) (map[string]any, error) {
	out := map[string]any{"user": id.Name, "namespace": id.ns(), "hostname": id.host()}
	var ns struct {
		Metadata struct {
			CreationTimestamp string            `json:"creationTimestamp"`
			Labels            map[string]string `json:"labels"`
		} `json:"metadata"`
		Status struct {
			Phase string `json:"phase"`
		} `json:"status"`
	}
	if err := s.kube.do("GET", "/api/v1/namespaces/"+id.ns(), "", nil, &ns); err != nil {
		if kubeStatus(err) == 404 {
			return nil, nil // signals "does not exist"
		}
		return nil, err
	}
	out["exists"] = true
	out["phase"] = ns.Status.Phase
	out["createdAt"] = ns.Metadata.CreationTimestamp

	var rq struct {
		Spec   struct{ Hard map[string]string } `json:"spec"`
		Status struct{ Used map[string]string } `json:"status"`
	}
	if err := s.kube.do("GET", "/api/v1/namespaces/"+id.ns()+"/resourcequotas/sandbox-quota", "", nil, &rq); err == nil {
		var keys []string
		for k := range rq.Spec.Hard {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		rows := make([]map[string]string, 0, len(keys))
		for _, k := range keys {
			rows = append(rows, map[string]string{"name": k, "used": rq.Status.Used[k], "hard": rq.Spec.Hard[k]})
		}
		out["quota"] = rows
	}

	var deps struct {
		Items []struct {
			Metadata struct{ Name string } `json:"metadata"`
			Spec     struct {
				Replicas *int `json:"replicas"`
			} `json:"spec"`
			Status struct{ ReadyReplicas int } `json:"status"`
		} `json:"items"`
	}
	if err := s.kube.do("GET", "/apis/apps/v1/namespaces/"+id.ns()+"/deployments", "", nil, &deps); err == nil {
		rows := make([]map[string]any, 0, len(deps.Items))
		for _, d := range deps.Items {
			want := 0
			if d.Spec.Replicas != nil {
				want = *d.Spec.Replicas
			}
			state := "stopped"
			switch {
			case want > 0 && d.Status.ReadyReplicas >= want:
				state = "running"
			case want > 0:
				state = "starting"
			}
			rows = append(rows, map[string]any{"name": d.Metadata.Name, "ready": d.Status.ReadyReplicas, "want": want, "state": state})
		}
		out["workloads"] = rows
	}

	var cert struct {
		Status struct {
			Conditions []struct {
				Type   string `json:"type"`
				Status string `json:"status"`
			} `json:"conditions"`
		} `json:"status"`
	}
	if err := s.kube.do("GET", "/apis/cert-manager.io/v1/namespaces/"+id.ns()+"/certificates/"+id.Name+"-sbx", "", nil, &cert); err == nil {
		ready := "False"
		for _, c := range cert.Status.Conditions {
			if c.Type == "Ready" {
				ready = c.Status
			}
		}
		out["certReady"] = ready == "True"
	}
	return out, nil
}

func (s *server) hGet(w http.ResponseWriter, r *http.Request) {
	id, ok := resolveIdentity(r)
	if !ok {
		writeErr(w, 401, "unauthenticated")
		return
	}
	st, err := s.tenantStatus(id)
	if err != nil {
		kubeToHTTP(w, err, "status failed")
		return
	}
	if st == nil {
		writeJSON(w, 200, map[string]any{"exists": false, "namespace": id.ns()})
		return
	}
	writeJSON(w, 200, st)
}

// manifest builders — the pattern doc turned into JSON bodies.

func (s *server) nsBody(id identity) []byte {
	return jsonMust(map[string]any{
		"apiVersion": "v1", "kind": "Namespace",
		"metadata": map[string]any{
			"name": id.ns(),
			"labels": map[string]string{
				"app.kubernetes.io/part-of":    "user-sandbox",
				"app.kubernetes.io/managed-by": "sandbox-portal",
				"sandbox.beckcloud.io/user":    id.Name,
			},
		},
	})
}

func quotaBody(id identity, p preset) []byte {
	return jsonMust(map[string]any{
		"apiVersion": "v1", "kind": "ResourceQuota",
		"metadata": map[string]any{"name": "sandbox-quota", "namespace": id.ns()},
		"spec":     map[string]any{"hard": p.Quota},
	})
}

func limitsBody(id identity, p preset) []byte {
	return jsonMust(map[string]any{
		"apiVersion": "v1", "kind": "LimitRange",
		"metadata": map[string]any{"name": "sandbox-limits", "namespace": id.ns()},
		"spec": map[string]any{"limits": []any{map[string]any{
			"type":           "Container",
			"defaultRequest": p.LimitRange["defaultRequest"],
			"default":        p.LimitRange["default"],
		}}},
	})
}

func saBody(id identity) []byte {
	return jsonMust(map[string]any{
		"apiVersion": "v1", "kind": "ServiceAccount",
		"metadata": map[string]any{"name": id.ns(), "namespace": id.ns()},
	})
}

func roleBindingBody(id identity) []byte {
	return jsonMust(map[string]any{
		"apiVersion": "rbac.authorization.k8s.io/v1", "kind": "RoleBinding",
		"metadata": map[string]any{"name": id.ns() + "-admin", "namespace": id.ns()},
		"roleRef":  map[string]string{"apiGroup": "rbac.authorization.k8s.io", "kind": "ClusterRole", "name": "admin"},
		"subjects": []any{map[string]string{"kind": "ServiceAccount", "name": id.ns(), "namespace": id.ns()}},
	})
}

// baselineCNP is the sandbox-baseline policy from the pattern doc verbatim
// (traefik ingress 8888/8080; egress same-ns + DNS + world 80/443). The
// comments in 10-netpol.yaml warn why each rule exists — keep them in sync.
func baselineCNP(id identity) []byte {
	return jsonMust(map[string]any{
		"apiVersion": "cilium.io/v2", "kind": "CiliumNetworkPolicy",
		"metadata": map[string]any{"name": "sandbox-baseline", "namespace": id.ns()},
		"spec": map[string]any{
			"endpointSelector": map[string]any{},
			"ingress": []any{
				map[string]any{"fromEndpoints": []any{map[string]any{}}},
				map[string]any{
					"fromEndpoints": []any{map[string]any{"matchLabels": map[string]string{
						"io.kubernetes.pod.namespace": "traefik",
						"app.kubernetes.io/name":      "traefik",
					}}},
					"toPorts": []any{map[string]any{"ports": []any{
						map[string]string{"port": "8888", "protocol": "TCP"},
						map[string]string{"port": "8080", "protocol": "TCP"},
					}}},
				},
			},
			"egress": []any{
				map[string]any{"toEndpoints": []any{map[string]any{}}},
				map[string]any{
					"toEndpoints": []any{map[string]any{"matchLabels": map[string]string{
						"io.kubernetes.pod.namespace": "kube-system",
						"k8s-app":                     "kube-dns",
					}}},
					"toPorts": []any{map[string]any{"ports": []any{
						map[string]string{"port": "53", "protocol": "ANY"},
					}}},
				},
				map[string]any{
					"toEntities": []any{"world"},
					"toPorts": []any{map[string]any{"ports": []any{
						map[string]string{"port": "80", "protocol": "TCP"},
						map[string]string{"port": "443", "protocol": "TCP"},
					}}},
				},
			},
		},
	})
}

func solverCNP(id identity) []byte {
	return jsonMust(map[string]any{
		"apiVersion": "cilium.io/v2", "kind": "CiliumNetworkPolicy",
		"metadata": map[string]any{"name": "allow-acme-http01-solver", "namespace": id.ns()},
		"spec": map[string]any{
			"endpointSelector": map[string]any{"matchLabels": map[string]string{
				"acme.cert-manager.io/http01-solver": "true",
			}},
			"ingress": []any{map[string]any{
				"fromEndpoints": []any{map[string]any{"matchLabels": map[string]string{
					"app.kubernetes.io/name":      "traefik",
					"io.kubernetes.pod.namespace": "traefik",
				}}},
				"toPorts": []any{map[string]any{"ports": []any{
					map[string]string{"port": "8089", "protocol": "TCP"},
				}}},
			}},
		},
	})
}

func pvcBody(id identity, p preset) []byte {
	return jsonMust(map[string]any{
		"apiVersion": "v1", "kind": "PersistentVolumeClaim",
		"metadata": map[string]any{"name": "jupyter-work", "namespace": id.ns()},
		"spec": map[string]any{
			"accessModes": []string{"ReadWriteOnce"},
			"resources":   map[string]any{"requests": map[string]string{"storage": p.PVCSize}},
		},
	})
}

func jupyterBody(id identity, p preset) []byte {
	res := map[string]any{
		"requests": map[string]string{"cpu": p.WorkloadRes["cpuReq"], "memory": p.WorkloadRes["memReq"]},
		"limits":   map[string]string{"cpu": p.WorkloadRes["cpuLim"], "memory": p.WorkloadRes["memLim"]},
	}
	return jsonMust(map[string]any{
		"apiVersion": "apps/v1", "kind": "Deployment",
		"metadata": map[string]any{"name": "jupyter", "namespace": id.ns(), "labels": map[string]string{"app": "jupyter"}},
		"spec": map[string]any{
			"replicas": 1,
			"strategy": map[string]any{"type": "Recreate"},
			"selector": map[string]any{"matchLabels": map[string]string{"app": "jupyter"}},
			"template": map[string]any{
				"metadata": map[string]any{"labels": map[string]string{"app": "jupyter"}},
				"spec": map[string]any{
					"serviceAccountName": id.ns(),
					"enableServiceLinks": false, // pattern rule: env injection crashes jupyter (F0-b)
					"containers": []any{map[string]any{
						"name":  "jupyter",
						"image": jupyterImage,
						"args": []string{
							"start-notebook.py",
							"--ServerApp.ip=0.0.0.0",
							"--ServerApp.token=",
							"--ServerApp.password_required=False",
							"--ServerApp.allow_remote_access=True",
						},
						"ports":          []any{map[string]any{"containerPort": 8888}},
						"resources":      res,
						"readinessProbe": map[string]any{"httpGet": map[string]any{"path": "/lab", "port": 8888}, "initialDelaySeconds": 10, "periodSeconds": 10},
						"volumeMounts":   []any{map[string]any{"name": "work", "mountPath": "/home/jovyan/work"}},
					}},
					"volumes": []any{map[string]any{"name": "work", "persistentVolumeClaim": map[string]string{"claimName": "jupyter-work"}}},
				},
			},
		},
	})
}

func svcBody(id identity) []byte {
	return jsonMust(map[string]any{
		"apiVersion": "v1", "kind": "Service",
		"metadata": map[string]any{"name": "jupyter", "namespace": id.ns()},
		"spec": map[string]any{
			"selector": map[string]string{"app": "jupyter"},
			"ports":    []any{map[string]any{"port": 8888, "targetPort": 8888}},
		},
	})
}

func certBody(id identity) []byte {
	return jsonMust(map[string]any{
		"apiVersion": "cert-manager.io/v1", "kind": "Certificate",
		"metadata": map[string]any{"name": id.Name + "-sbx", "namespace": id.ns()},
		"spec": map[string]any{
			"dnsNames":   []string{id.host()},
			"secretName": id.Name + "-sbx-tls",
			"issuerRef":  map[string]string{"kind": "ClusterIssuer", "name": "letsencrypt-prod"},
		},
	})
}

func ingressBody(id identity) []byte {
	return jsonMust(map[string]any{
		"apiVersion": "traefik.io/v1alpha1", "kind": "IngressRoute",
		"metadata": map[string]any{"name": id.Name + "-sbx", "namespace": id.ns()},
		"spec": map[string]any{
			"entryPoints": []string{"websecure"},
			"routes": []any{map[string]any{
				"match": fmt.Sprintf("Host(`%s`)", id.host()),
				"kind":  "Rule",
				"middlewares": []any{
					map[string]string{"name": "security-headers", "namespace": "traefik"},
					map[string]string{"name": "sso-dev-chain", "namespace": "identity"},
				},
				"services": []any{map[string]any{"name": "jupyter", "port": 8888}},
			}},
			"tls": map[string]any{"secretName": id.Name + "-sbx-tls"},
		},
	})
}

func jsonMust(v any) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return b
}

func (s *server) hCreate(w http.ResponseWriter, r *http.Request) {
	id, ok := resolveIdentity(r)
	if !ok {
		writeErr(w, 401, "unauthenticated")
		return
	}
	if id.Name == "" {
		writeErr(w, 400, "sign-in name cannot be mapped to a sandbox name")
		return
	}
	var req struct {
		Preset  string `json:"preset"`
		Service string `json:"service"`
	}
	body, _ := io.ReadAll(io.LimitReader(r.Body, 16<<10))
	if len(body) > 0 {
		if err := json.Unmarshal(body, &req); err != nil {
			writeErr(w, 400, "invalid JSON body")
			return
		}
	}
	if req.Preset == "" {
		req.Preset = "light"
	}
	if req.Service == "" {
		req.Service = "jupyter"
	}
	p, ok := presets[req.Preset]
	if !ok {
		writeErr(w, 400, "unknown preset (full|light)")
		return
	}
	if req.Service != "jupyter" && req.Service != "bare" {
		writeErr(w, 400, "unknown service (jupyter|bare)")
		return
	}

	log.Printf("create: user=%s ns=%s preset=%s service=%s", id.Raw, id.ns(), req.Preset, req.Service)

	type step struct {
		name string
		path string
		body []byte
	}
	steps := []step{
		{"namespace", "/api/v1/namespaces", s.nsBody(id)},
		{"resourcequota", "/api/v1/namespaces/" + id.ns() + "/resourcequotas", quotaBody(id, p)},
		{"limitrange", "/api/v1/namespaces/" + id.ns() + "/limitranges", limitsBody(id, p)},
		{"serviceaccount", "/api/v1/namespaces/" + id.ns() + "/serviceaccounts", saBody(id)},
		{"rolebinding", "/apis/rbac.authorization.k8s.io/v1/namespaces/" + id.ns() + "/rolebindings", roleBindingBody(id)},
		{"cnp-baseline", "/apis/cilium.io/v2/namespaces/" + id.ns() + "/ciliumnetworkpolicies", baselineCNP(id)},
		{"cnp-acme-solver", "/apis/cilium.io/v2/namespaces/" + id.ns() + "/ciliumnetworkpolicies", solverCNP(id)},
	}
	if req.Service == "jupyter" {
		steps = append(steps,
			step{"pvc", "/api/v1/namespaces/" + id.ns() + "/persistentvolumeclaims", pvcBody(id, p)},
			step{"deployment-jupyter", "/apis/apps/v1/namespaces/" + id.ns() + "/deployments", jupyterBody(id, p)},
			step{"service-jupyter", "/api/v1/namespaces/" + id.ns() + "/services", svcBody(id)},
			step{"certificate", "/apis/cert-manager.io/v1/namespaces/" + id.ns() + "/certificates", certBody(id)},
			step{"ingressroute", "/apis/traefik.io/v1alpha1/namespaces/" + id.ns() + "/ingressroutes", ingressBody(id)},
		)
	}

	for i, st := range steps {
		if err := s.kube.do("POST", st.path, "", st.body, nil); err != nil {
			code := kubeStatus(err)
			if code == 409 {
				// Namespace race or a re-click after a partial success. If the
				// namespace already existed at step 0, refuse cleanly; if it is
				// ours mid-creation, resume from the next step.
				if i == 0 {
					writeErr(w, 409, "a sandbox namespace for you already exists — use Start/Stop/Destroy, or ask an admin if it predates this portal")
					return
				}
				log.Printf("create: resume, %s already exists (%v)", st.name, err)
				continue
			}
			// Partial failure: leave the half-built tenant in place, report the
			// failed step. Re-POSTing /api/instance resumes (409s are skipped).
			log.Printf("create: step %s failed: %v", st.name, err)
			writeErr(w, 502, fmt.Sprintf("sandbox creation failed at step %q: %s. Re-try the create request to resume from where it stopped.", st.name, err))
			return
		}
	}
	resp := map[string]any{"created": true, "namespace": id.ns(), "preset": req.Preset, "service": req.Service}
	if req.Service == "jupyter" {
		resp["hostname"] = id.host()
		resp["note"] = "Let's Encrypt issuance takes a couple of minutes; the hostname answers 401/SSO once the certificate is Ready."
	}
	writeJSON(w, 201, resp)
}

func (s *server) hScale(w http.ResponseWriter, r *http.Request, replicas int) {
	id, ok := resolveIdentity(r)
	if !ok {
		writeErr(w, 401, "unauthenticated")
		return
	}
	patch := jsonMust(map[string]any{"spec": map[string]any{"replicas": replicas}})
	err := s.kube.do("PATCH", "/apis/apps/v1/namespaces/"+id.ns()+"/deployments/jupyter",
		"application/merge-patch+json", patch, nil)
	if err != nil {
		if kubeStatus(err) == 404 {
			writeErr(w, 409, "no Jupyter workload in your sandbox (bare tenants have no workloads to scale)")
			return
		}
		kubeToHTTP(w, err, "scale failed")
		return
	}
	writeJSON(w, 200, map[string]any{"scaled": "jupyter", "replicas": replicas})
}

func (s *server) hDelete(w http.ResponseWriter, r *http.Request) {
	id, ok := resolveIdentity(r)
	if !ok {
		writeErr(w, 401, "unauthenticated")
		return
	}
	// Double guard against typos/mapping bugs: only ever delete our own
	// user-<normalized> namespace, and only the exact shape VAP allows.
	if err := s.kube.do("DELETE", "/api/v1/namespaces/"+id.ns(), "", nil, nil); err != nil {
		kubeToHTTP(w, err, "delete failed")
		return
	}
	log.Printf("destroy: user=%s ns=%s", id.Raw, id.ns())
	writeJSON(w, 202, map[string]any{"destroyed": id.ns(), "note": "Namespace deletion cascades; local-path volumes are deleted immediately (Delete reclaim)."})
}

// ---------- HTTP plumbing ----------

type statusWriter struct {
	http.ResponseWriter
	code int
}

func (sw *statusWriter) WriteHeader(c int) {
	sw.code = c
	sw.ResponseWriter.WriteHeader(c)
}

func middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Defense in depth: the edge already sets security-headers, but the
		// pod is also reachable in-cluster.
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "same-origin")
		w.Header().Set("Content-Security-Policy",
			"default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'")
		sw := &statusWriter{ResponseWriter: w, code: 200}
		start := time.Now()
		next.ServeHTTP(sw, r)
		if strings.HasPrefix(r.URL.Path, "/api/") {
			log.Printf("%s %s -> %d (%s) u=%q", r.Method, r.URL.Path, sw.code,
				time.Since(start).Round(time.Millisecond), r.Header.Get("X-Auth-Request-User"))
		}
	})
}

func main() {
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	s := &server{kube: newKubeTarget()}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, map[string]string{"status": "ok", "service": "sandbox-portal", "version": version})
	})
	mux.HandleFunc("GET /api/meta", s.hMeta)
	mux.HandleFunc("GET /api/me", s.hMe)
	mux.HandleFunc("GET /api/instance", s.hGet)
	mux.HandleFunc("POST /api/instance", s.hCreate)
	mux.HandleFunc("POST /api/instance/start", func(w http.ResponseWriter, r *http.Request) { s.hScale(w, r, 1) })
	mux.HandleFunc("POST /api/instance/stop", func(w http.ResponseWriter, r *http.Request) { s.hScale(w, r, 0) })
	mux.HandleFunc("DELETE /api/instance", s.hDelete)
	mux.HandleFunc("GET /app.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		_, _ = w.Write(appJS)
	})
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			writeErr(w, 405, "method not allowed")
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write(indexHTML)
	})

	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           middleware(mux),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
	}
	log.Printf("sandbox-portal %s listening on :%s", version, port)
	log.Fatal(srv.ListenAndServe())
}
