package main

import (
	"bytes"
	"crypto/tls"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// ============================================================
// BeckCloud Admin Panel API
// Go backend: Directus + Keycloak + K8s + Redis
// ============================================================

// ---- Config ----

type config struct {
	directusURL   string
	directusEmail string
	directusPass  string
	keycloakURL   string
	k8sAPI        string
	redisHost     string
	redisPort     int
	redisPass     string
	port          string
	lldapURL      string
	lldapAdminUser string
	lldapAdminPass string
	lldapToken     string
	lldapTokenTTL  int // seconds before refresh
}

var cfg config
var adminToken string // Directus admin JWT
var tokenExpiry time.Time
var tokenMu sync.Mutex

// ---- Directus Auth ----

func getDirectusToken() (string, error) {
	tokenMu.Lock()
	defer tokenMu.Unlock()

	if adminToken != "" && time.Now().Before(tokenExpiry) {
		return adminToken, nil
	}

	if cfg.directusPass == "" {
		return "", fmt.Errorf("DIRECTUS_PASSWORD is not configured")
	}

	// Directus 10/11 login endpoint; the v9 /admin/auth/login/v2 route is gone
	// and now falls through to the SPA catch-all (returns HTML, not JSON).
	url := cfg.directusURL + "/auth/login"
	payload := map[string]string{
		"email":    cfg.directusEmail,
		"password": cfg.directusPass,
		"mode":     "json",
	}

	body, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}

	resp, err := http.Post(url, "application/json", bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		detail, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return "", fmt.Errorf("directus auth failed: %d: %s", resp.StatusCode, strings.TrimSpace(string(detail)))
	}

	var result struct {
		Data struct {
			AccessToken string `json:"access_token"`
		} `json:"data"`
	}

	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return "", fmt.Errorf("directus auth returned non-JSON response: %w", err)
	}

	if result.Data.AccessToken == "" {
		return "", fmt.Errorf("no access_token in directus auth response")
	}

	adminToken = result.Data.AccessToken
	// Access tokens are short-lived JWTs (ACCESS_TOKEN_TTL, default 15 min).
	// Align the cache with the token's own exp claim, 60s of slack; fall back
	// to a conservative 10 min if the JWT shape ever changes.
	tokenExpiry = time.Now().Add(10 * time.Minute)
	if exp, ok := jwtExpiry(adminToken); ok {
		tokenExpiry = exp.Add(-60 * time.Second)
	}
	return adminToken, nil
}

// jwtExpiry reads the exp claim from the access token (a JWT). Signature is
// not verified - the value only sizes our refresh window.
func jwtExpiry(token string) (time.Time, bool) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return time.Time{}, false
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return time.Time{}, false
	}
	var claims struct {
		Exp int64 `json:"exp"`
	}
	if err := json.Unmarshal(raw, &claims); err != nil || claims.Exp == 0 {
		return time.Time{}, false
	}
	return time.Unix(claims.Exp, 0), true
}

// legacyItemsPath maps Directus v9 admin CRUD routes onto the v10+/11 native
// REST API, e.g. /admin/collections/bc_users/items?fields=x -> /items/bc_users?fields=x
var legacyItemsPath = regexp.MustCompile(`^/admin/collections/([^/]+)/items`)

func directusPath(path string) string {
	return legacyItemsPath.ReplaceAllString(path, "/items/$1")
}

// ---- Directus API Helpers ----

func directusGet(path string) ([]byte, error) {
	token, err := getDirectusToken()
	if err != nil {
		return nil, err
	}

	url := cfg.directusURL + directusPath(path)
	req, err := http.NewRequest("GET", url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Accept", "application/json")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		body, _ := io.ReadAll(resp.Body)
		return nil, fmt.Errorf("directus %d: %s", resp.StatusCode, string(body))
	}

	return io.ReadAll(resp.Body)
}

func directusPost(path string, body interface{}) ([]byte, error) {
	token, err := getDirectusToken()
	if err != nil {
		return nil, err
	}

	data, _ := json.Marshal(body)
	url := cfg.directusURL + directusPath(path)
	req, err := http.NewRequest("POST", url, bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		body, _ := io.ReadAll(resp.Body)
		return nil, fmt.Errorf("directus %d: %s", resp.StatusCode, string(body))
	}

	return io.ReadAll(resp.Body)
}

func directusPatch(path string, body interface{}) ([]byte, error) {
	token, err := getDirectusToken()
	if err != nil {
		return nil, err
	}

	data, _ := json.Marshal(body)
	url := cfg.directusURL + directusPath(path)
	req, err := http.NewRequest("PATCH", url, bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		body, _ := io.ReadAll(resp.Body)
		return nil, fmt.Errorf("directus %d: %s", resp.StatusCode, string(body))
	}

	return io.ReadAll(resp.Body)
}

func directusDelete(path string) ([]byte, error) {
	token, err := getDirectusToken()
	if err != nil {
		return nil, err
	}

	url := cfg.directusURL + directusPath(path)
	req, err := http.NewRequest("DELETE", url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Accept", "application/json")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		body, _ := io.ReadAll(resp.Body)
		return nil, fmt.Errorf("directus %d: %s", resp.StatusCode, string(body))
	}

	return io.ReadAll(resp.Body)
}

// ---- K8s API Helpers ----

func k8sGet(path string) ([]byte, error) {
	caCert := os.Getenv("K8S_CA_CERT")
	token := os.Getenv("K8S_TOKEN")
	if caCert == "" {
		if data, err := os.ReadFile("/var/run/secrets/kubernetes.io/serviceaccount/ca.crt"); err == nil {
			caCert = string(data)
		}
	}
	if token == "" {
		if data, err := os.ReadFile("/var/run/secrets/kubernetes.io/serviceaccount/token"); err == nil {
			token = strings.TrimSpace(string(data))
		}
	}

	if caCert == "" || token == "" {
		return nil, fmt.Errorf("K8s credentials not available")
	}

	url := cfg.k8sAPI + path
	req, err := http.NewRequest("GET", url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Accept", "application/json")

	tr := &http.Transport{
		TLSClientConfig: &tls.Config{InsecureSkipVerify: true},
	}
	client := &http.Client{Transport: tr, Timeout: 15 * time.Second}

	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		body, _ := io.ReadAll(resp.Body)
		return nil, fmt.Errorf("k8s %d: %s", resp.StatusCode, string(body))
	}

	return io.ReadAll(resp.Body)
}

// ---- Redis Helper ----

func redisCmd(cmd ...string) ([]interface{}, error) {
	url := fmt.Sprintf("http://%s:%d", cfg.redisHost, cfg.redisPort)
	payload := map[string]interface{}{
		"cmd": cmd,
	}
	data, _ := json.Marshal(payload)

	resp, err := http.Post(url+"/command", "application/json", strings.NewReader(string(data)))
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		body, _ := io.ReadAll(resp.Body)
		return nil, fmt.Errorf("redis %d: %s", resp.StatusCode, string(body))
	}

	var result struct {
		Data []interface{} `json:"data"`
	}
	json.NewDecoder(resp.Body).Decode(&result)
	return result.Data, nil
}

// ---- Keycloak Helpers ----

func kcGet(path string) ([]byte, error) {
	clientID := os.Getenv("KC_CLIENT_ID")
	clientSecret := os.Getenv("KC_CLIENT_SECRET")
	_ = os.Getenv("KC_USERNAME")
	_ = os.Getenv("KC_PASSWORD")

	tokenURL := cfg.keycloakURL + "/realms/homelab/protocol/openid-connect/token"
	payload := fmt.Sprintf("grant_type=client_credentials&client_id=%s&client_secret=%s", clientID, clientSecret)

	resp, err := http.Post(tokenURL, "application/x-www-form-urlencoded", strings.NewReader(payload))
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	var kcToken struct {
		AccessToken string `json:"access_token"`
	}
	json.NewDecoder(resp.Body).Decode(&kcToken)

	resp2, err := http.Get(cfg.keycloakURL + path)
	if err != nil {
		return nil, err
	}
	defer resp2.Body.Close()

	return io.ReadAll(resp2.Body)
}

// ---- Request Body Helper ----

func readBody(w http.ResponseWriter, r *http.Request) ([]byte, interface{}) {
	if r.Method != "POST" && r.Method != "PATCH" && r.Method != "PUT" {
		return nil, nil
	}

	body, err := io.ReadAll(r.Body)
	if err != nil {
		w.WriteHeader(400)
		json.NewEncoder(w).Encode(map[string]string{"error": "failed to read body"})
		return nil, nil
	}

	var parsed interface{}
	if err := json.Unmarshal(body, &parsed); err != nil {
		w.WriteHeader(400)
		json.NewEncoder(w).Encode(map[string]string{"error": "invalid JSON"})
		return nil, nil
	}

	return body, parsed
}

// ---- Route Handlers ----

func handleDashboardSummary(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		w.WriteHeader(405)
		return
	}

	result := map[string]interface{}{
		"timestamp": time.Now().UTC().Format(time.RFC3339),
	}

	// Pod counts
	nsData, err := k8sGet("/api/v1/namespaces")
	if err == nil {
		var nsList struct {
			Items []struct {
				Metadata struct {
					Name string `json:"name"`
				} `json:"metadata"`
			} `json:"items"`
		}
		json.Unmarshal(nsData, &nsList)

		totalPods := 0
		readyPods := 0
		pendingPods := 0
		crashLoop := 0

		for _, ns := range nsList.Items {
			podsData, err := k8sGet("/api/v1/namespaces/" + ns.Metadata.Name + "/pods")
			if err != nil {
				continue
			}
			var pods struct {
				Items []struct {
					Status struct {
						Phase string `json:"phase"`
						ContainerStatuses []struct {
							State struct {
								Waiting *struct {
									Reason string `json:"reason"`
								} `json:"waiting"`
							} `json:"state"`
						} `json:"containerStatuses"`
					} `json:"status"`
				} `json:"items"`
			}
			json.Unmarshal(podsData, &pods)

			for _, p := range pods.Items {
				totalPods++
				switch p.Status.Phase {
				case "Running":
					readyPods++
				case "Pending":
					pendingPods++
				}
				for _, cs := range p.Status.ContainerStatuses {
					if cs.State.Waiting != nil && cs.State.Waiting.Reason == "CrashLoopBackOff" {
						crashLoop++
					}
				}
			}
		}

		result["namespaces"] = len(nsList.Items)
		result["pods"] = map[string]int{
			"total":     totalPods,
			"ready":     readyPods,
			"pending":   pendingPods,
			"crashLoop": crashLoop,
		}
	}

	// Cert counts
	certData, err := k8sGet("/apis/cert-manager.io/v1/namespaces")
	if err == nil {
		var certList struct {
			Items []struct {
				Status struct {
					Conditions []struct {
						Type    string `json:"type"`
						Status  string `json:"status"`
					} `json:"conditions"`
				} `json:"status"`
			} `json:"items"`
		}
		json.Unmarshal(certData, &certList)

		certReady := 0
		for _, c := range certList.Items {
			for _, cond := range c.Status.Conditions {
				if cond.Type == "Ready" && cond.Status == "True" {
					certReady++
				}
			}
		}
		result["certs"] = map[string]int{
			"ready": certReady,
			"total": len(certList.Items),
		}
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(result)
}

func handleHealthPods(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		w.WriteHeader(405)
		return
	}

	nsData, err := k8sGet("/api/v1/namespaces")
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(500)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}

	var nsList struct {
		Items []struct {
			Metadata struct {
				Name string `json:"name"`
			} `json:"metadata"`
		} `json:"items"`
	}
	json.Unmarshal(nsData, &nsList)

	var services []map[string]interface{}
	for _, ns := range nsList.Items {
		podsData, err := k8sGet("/api/v1/namespaces/" + ns.Metadata.Name + "/pods")
		if err != nil {
			continue
		}
		var pods struct {
			Items []struct {
				Metadata struct {
					Name        string            `json:"name"`
					Labels      map[string]string `json:"labels"`
					OwnerRefs   []struct {
						Kind string `json:"kind"`
						Name string `json:"name"`
					} `json:"ownerReferences"`
				} `json:"metadata"`
				Status struct {
					Phase string `json:"phase"`
				} `json:"status"`
			} `json:"items"`
		}
		json.Unmarshal(podsData, &pods)

		groups := map[string]*struct {
			Running int
			Total   int
		}{}

		for _, p := range pods.Items {
			owner := "standalone"
			for _, ref := range p.Metadata.OwnerRefs {
				if ref.Kind == "ReplicaSet" || ref.Kind == "Deployment" || ref.Kind == "StatefulSet" {
					owner = ref.Name
					break
				}
			}
			if groups[owner] == nil {
				groups[owner] = &struct {
					Running int
					Total   int
				}{}
			}
			groups[owner].Total++
			if p.Status.Phase == "Running" {
				groups[owner].Running++
			}
		}

		for name, g := range groups {
			healthy := g.Running == g.Total && g.Total > 0
			services = append(services, map[string]interface{}{
				"namespace": ns.Metadata.Name,
				"name":      name,
				"ready":     g.Running,
				"total":     g.Total,
				"healthy":   healthy,
				"phase":     func() string {
					if g.Total == 0 {
						return "no-pods"
					}
					if g.Running == g.Total {
						return "healthy"
					}
					return "degraded"
				}(),
			})
		}
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(services)
}

func handleUsersList(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		w.WriteHeader(405)
		return
	}

	path := "/admin/collections/bc_users/items?fields=*,keycloak_uuid&meta=total_count&page=1&limit=100"
	data, err := directusGet(path)
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(500)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}

	var result struct {
		Data []map[string]interface{} `json:"data"`
		Meta  struct {
			TotalCount int `json:"total_count"`
		} `json:"meta"`
	}
	json.Unmarshal(data, &result)

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"data":     result.Data,
		"total":    result.Meta.TotalCount,
	})
}

func handleUsersCreate(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" {
		w.WriteHeader(405)
		return
	}
	_, body := readBody(w, r)
	if body == nil {
		return
	}

	data, err := directusPost("/admin/collections/bc_users/items", body)
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(500)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}

	// Log to audit
	logAudit(w, "user", "created", body.(map[string]interface{})["email"].(string))

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(201)
	w.Write(data)
}

func handleUserUpdate(w http.ResponseWriter, r *http.Request) {
	if r.Method != "PATCH" {
		w.WriteHeader(405)
		return
	}
	pathParts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	itemID := pathParts[len(pathParts)-1]

	_, body := readBody(w, r)
	if body == nil {
		return
	}

	data, err := directusPatch("/admin/collections/bc_users/items/"+itemID, body)
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(500)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}

	logAudit(w, "user", "updated", itemID)

	w.Header().Set("Content-Type", "application/json")
	w.Write(data)
}

func handleUserDelete(w http.ResponseWriter, r *http.Request) {
	if r.Method != "DELETE" {
		w.WriteHeader(405)
		return
	}
	pathParts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	itemID := pathParts[len(pathParts)-1]

	data, err := directusDelete("/admin/collections/bc_users/items/" + itemID)
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(500)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}

	logAudit(w, "user", "deleted", itemID)

	w.Header().Set("Content-Type", "application/json")
	w.Write(data)
}

func handleTicketsList(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		w.WriteHeader(405)
		return
	}

	path := "/admin/collections/bc_tickets/items?fields=*,user_email,service&sort=-created_at&page=1&limit=100"
	if filter := r.URL.Query().Get("status"); filter != "" {
		path = fmt.Sprintf("/admin/collections/bc_tickets/items?filter[status][_eq]=%s&fields=*,user_email,service&sort=-created_at&page=1&limit=100", filter)
	}

	data, err := directusGet(path)
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(500)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.Write(data)
}

func handleTicketsCreate(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" {
		w.WriteHeader(405)
		return
	}
	_, body := readBody(w, r)
	if body == nil {
		return
	}

	data, err := directusPost("/admin/collections/bc_tickets/items", body)
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(500)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}

	logAudit(w, "ticket", "created", body.(map[string]interface{})["title"])

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(201)
	w.Write(data)
}

func handleTicketUpdate(w http.ResponseWriter, r *http.Request) {
	if r.Method != "PATCH" {
		w.WriteHeader(405)
		return
	}
	pathParts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	itemID := pathParts[len(pathParts)-1]

	_, body := readBody(w, r)
	if body == nil {
		return
	}

	data, err := directusPatch("/admin/collections/bc_tickets/items/"+itemID, body)
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(500)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}

	logAudit(w, "ticket", "updated", itemID)

	w.Header().Set("Content-Type", "application/json")
	w.Write(data)
}

func handleTicketDelete(w http.ResponseWriter, r *http.Request) {
	if r.Method != "DELETE" {
		w.WriteHeader(405)
		return
	}
	pathParts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	itemID := pathParts[len(pathParts)-1]

	data, err := directusDelete("/admin/collections/bc_tickets/items/" + itemID)
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(500)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}

	logAudit(w, "ticket", "deleted", itemID)

	w.Header().Set("Content-Type", "application/json")
	w.Write(data)
}

func handleAuditLogList(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		w.WriteHeader(405)
		return
	}

	path := "/admin/collections/bc_audit_log/items?fields=*&sort=-timestamp&page=1&limit=100"
	if filter := r.URL.Query().Get("type"); filter != "" && filter != "all" {
		path = fmt.Sprintf("/admin/collections/bc_audit_log/items?filter[type][_eq]=%s&fields=*&sort=-timestamp&page=1&limit=100", filter)
	}

	data, err := directusGet(path)
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(500)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.Write(data)
}

func logAudit(w http.ResponseWriter, entryType, action, target interface{}) {
	payload := map[string]interface{}{
		"type":      entryType,
		"action":    action,
		"target":    target,
		"ip":        "127.0.0.1",
		"timestamp": time.Now().UTC().Format(time.RFC3339Nano),
	}

	// Audit loss must be loud: a swallowed error here hid broken auth for
	// every mutation in the panel for over a week (card 8f4e9bdd).
	if _, err := directusPost("/admin/collections/bc_audit_log/items", payload); err != nil {
		log.Printf("AUDIT WRITE FAILED (entry=%v action=%v target=%v): %v", entryType, action, target, err)
	}
}

func handleBackupStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		w.WriteHeader(405)
		return
	}

	data, err := k8sGet("/apis/velero.io/v1/namespaces/velero/backups")
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(500)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}

	var result struct {
		Items []struct {
			Metadata struct {
				Name        string    `json:"name"`
				CreationTimestamp time.Time `json:"creationTimestamp"`
				Labels      map[string]string `json:"labels"`
			} `json:"metadata"`
			Status struct {
				Phase string `json:"phase"`
			} `json:"status"`
			Spec struct {
				TTLMinutes          int      `json:"ttlMinutes"`
				IncludedNamespaces  []string `json:"includedNamespaces"`
			} `json:"spec"`
		} `json:"items"`
	}
	json.Unmarshal(data, &result)

	// Sort by creation time descending
	sorted := result.Items
	for i := 0; i < len(sorted); i++ {
		for j := i + 1; j < len(sorted); j++ {
			if sorted[j].Metadata.CreationTimestamp.After(sorted[i].Metadata.CreationTimestamp) {
				sorted[i], sorted[j] = sorted[j], sorted[i]
			}
		}
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(sorted[:min(len(sorted), 20)])
}

func handleBackupRun(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" {
		w.WriteHeader(405)
		return
	}

	backupName := "manual-" + time.Now().Format("20060102-150405")
	backup := map[string]interface{}{
		"apiVersion": "velero.io/v1",
		"kind":       "Backup",
		"metadata": map[string]interface{}{
			"name":      backupName,
			"namespace": "velero",
			"labels": map[string]string{
				"admin-panel": "manual-backup",
			},
		},
		"spec": map[string]interface{}{
			"includedNamespaces":  []string{"*"},
			"storageLocation":     "default",
			"ttlMinutes":          float64(720 * 24), // 30 days
		},
	}

	data, err := k8sPost("/apis/velero.io/v1/namespaces/velero/backups", backup)
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(500)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}

	logAudit(w, "system", "backup", backupName)

	w.Header().Set("Content-Type", "application/json")
	w.Write(data)
}

func k8sPost(path string, body interface{}) ([]byte, error) {
	caCert := os.Getenv("K8S_CA_CERT")
	token := os.Getenv("K8S_TOKEN")
	if caCert == "" {
		if data, err := os.ReadFile("/var/run/secrets/kubernetes.io/serviceaccount/ca.crt"); err == nil {
			caCert = string(data)
		}
	}
	if token == "" {
		if data, err := os.ReadFile("/var/run/secrets/kubernetes.io/serviceaccount/token"); err == nil {
			token = strings.TrimSpace(string(data))
		}
	}

	if caCert == "" || token == "" {
		return nil, fmt.Errorf("K8s credentials not available")
	}

	data, _ := json.Marshal(body)
	url := cfg.k8sAPI + path

	req, err := http.NewRequest("POST", url, strings.NewReader(string(data)))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	tr := &http.Transport{
		TLSClientConfig: &tls.Config{InsecureSkipVerify: true},
	}
	client := &http.Client{Transport: tr, Timeout: 30 * time.Second}

	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		body, _ := io.ReadAll(resp.Body)
		return nil, fmt.Errorf("k8s %d: %s", resp.StatusCode, string(body))
	}

	return io.ReadAll(resp.Body)
}

func handleRedisFlush(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" {
		w.WriteHeader(405)
		return
	}

	_, err := redisCmd("FLUSHDB")
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(500)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}

	logAudit(w, "system", "redis-flush", "")

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"ok": "redis flushed"})
}

func handleCerts(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		w.WriteHeader(405)
		return
	}

	nsData, err := k8sGet("/api/v1/namespaces")
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(500)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}

	var nsList struct {
		Items []struct {
			Metadata struct {
				Name string `json:"name"`
			} `json:"metadata"`
		} `json:"items"`
	}
	json.Unmarshal(nsData, &nsList)

	var certs []map[string]interface{}
	for _, ns := range nsList.Items {
		if ns.Metadata.Name == "kube-system" || ns.Metadata.Name == "kube-public" {
			continue
		}
		certData, err := k8sGet("/apis/cert-manager.io/v1/namespaces/" + ns.Metadata.Name + "/certificates")
		if err != nil {
			continue
		}
		var certList struct {
			Items []struct {
				Metadata struct {
					Name string `json:"name"`
				} `json:"metadata"`
				Spec struct {
					DNSNames []string `json:"dnsNames"`
					SecretName string `json:"secretName"`
				} `json:"spec"`
				Status struct {
					Conditions []struct {
						Type   string `json:"type"`
						Status string `json:"status"`
					} `json:"conditions"`
				} `json:"status"`
			} `json:"items"`
		}
		json.Unmarshal(certData, &certList)

		for _, c := range certList.Items {
			ready := false
			for _, cond := range c.Status.Conditions {
				if cond.Type == "Ready" && cond.Status == "True" {
					ready = true
				}
			}
			certs = append(certs, map[string]interface{}{
				"name":      c.Metadata.Name,
				"namespace": ns.Metadata.Name,
				"domains":   c.Spec.DNSNames,
				"secret":    c.Spec.SecretName,
				"ready":     ready,
			})
		}
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(certs)
}

// handleKeycloakUsers returns the full homelab-realm user list via the
// Keycloak Admin API. It used to auth with client_credentials, but the
// nova-monitoring client is not enabled for service accounts, so every call
// answered 401; it now uses the same master-realm admin-cli password grant
// the landing-page backend uses (see getKeycloakAdminToken there).
func handleKeycloakUsers(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		w.WriteHeader(405)
		return
	}

	body, err := kcAdminGet(fmt.Sprintf("/admin/realms/%s/users?max=200", kcRealmName))
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(502)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.Write(body)
}

// ---- Keycloak Admin API (master realm admin-cli password grant) ----

const kcRealmName = "homelab"

// kcAdminToken fetches a fresh master-realm admin token. Keycloak access
// tokens are short-lived (5 min in the homelab realm), so we fetch per call
// like the landing-page backend instead of caching.
// KC_ADMIN_PASSWORD must come from the admin-panel-secrets Secret; there is
// deliberately no hardcoded fallback (card 7cf9973c: no plaintext secrets).
func kcAdminToken() (string, error) {
	adminPass := getEnv("KC_ADMIN_PASSWORD", "")
	if adminPass == "" {
		return "", fmt.Errorf("keycloak admin auth: KC_ADMIN_PASSWORD not configured")
	}
	form := url.Values{
		"grant_type": {"password"},
		"client_id":  {getEnv("KC_ADMIN_CLIENT_ID", "admin-cli")},
		"username":   {getEnv("KC_ADMIN_USERNAME", "admin")},
		"password":   {adminPass},
	}

	tokenURL := cfg.keycloakURL + "/realms/master/protocol/openid-connect/token"
	resp, err := http.PostForm(tokenURL, form)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	body, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("keycloak admin auth: %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}

	var tok struct {
		AccessToken string `json:"access_token"`
	}
	if err := json.Unmarshal(body, &tok); err != nil || tok.AccessToken == "" {
		return "", fmt.Errorf("keycloak admin auth: no access_token in response")
	}
	return tok.AccessToken, nil
}

func kcAdminGet(path string) ([]byte, error) {
	return kcAdminSend("GET", path, nil)
}

// kcAdminSend performs an authenticated Keycloak Admin API call. payload is
// nil for bodyless requests; otherwise it must be JSON bytes (Content-Type
// is set). Returns the raw response body for 2xx.
//
// KC 26.0.8 gotchas (verified live 2026-12-07, card 8201fe97):
//   - execute-actions-email is PUT, not POST (older docs say POST; resteasy-
//     reactive 404s method mismatches under /users/{id}/ instead of 405)
//   - the user resource only accepts PUT (full representation) — PATCH 405s
//   - PUT /users/{id}/reset-password takes {type,value,temporary}, 204 on ok
func kcAdminSend(method, path string, payload []byte) ([]byte, error) {
	token, err := kcAdminToken()
	if err != nil {
		return nil, err
	}

	var reqBody io.Reader
	if payload != nil {
		reqBody = bytes.NewReader(payload)
	}
	req, err := http.NewRequest(method, cfg.keycloakURL+path, reqBody)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	body, _ := io.ReadAll(resp.Body)
	if resp.StatusCode >= 400 {
		msg := strings.TrimSpace(string(body))
		// KC error bodies are {"errorMessage":...} or {"error":...}; unwrap so
		// the panel shows the reason, not raw JSON.
		var e struct {
			ErrorMessage string `json:"errorMessage"`
			Error        string `json:"error"`
		}
		if json.Unmarshal(body, &e) == nil {
			if e.ErrorMessage != "" {
				msg = e.ErrorMessage
			} else if e.Error != "" {
				msg = e.Error
			}
		}
		return nil, fmt.Errorf("keycloak admin %d: %s", resp.StatusCode, msg)
	}
	return body, nil
}

// kcUserActionID splits users/keycloak/<id>/<action> into its parts.
// Empty strings mean the path did not match the shape.
func kcUserActionID(apiPath string) (string, string) {
	rest := strings.TrimPrefix(apiPath, "users/keycloak/")
	idx := strings.LastIndex(rest, "/")
	if idx <= 0 || idx == len(rest)-1 {
		return "", ""
	}
	if strings.Contains(rest[:idx], "/") {
		return "", ""
	}
	return rest[:idx], rest[idx+1:]
}

// handleKCUserPassword POST /api/users/keycloak/<id>/password {password, temporary}
// Sets a direct (admin-chosen) password. With temporary:true the user is
// forced through KEYCLOAK_UPDATE_PASSWORD on next login. The password itself
// is never logged or audited.
func handleKCUserPassword(w http.ResponseWriter, r *http.Request, userID string) {
	var body struct {
		Password  string `json:"password"`
		Temporary bool   `json:"temporary"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 16*1024)).Decode(&body); err != nil {
		writeKcError(w, 400, "invalid JSON body: "+err.Error())
		return
	}
	if len(body.Password) < 8 {
		writeKcError(w, 400, "password must be at least 8 characters")
		return
	}
	payload, _ := json.Marshal(map[string]interface{}{
		"type": "password", "value": body.Password, "temporary": body.Temporary,
	})
	_, err := kcAdminSend("PUT", fmt.Sprintf("/admin/realms/%s/users/%s/reset-password", kcRealmName, url.PathEscape(userID)), payload)
	if err != nil {
		writeKcError(w, 502, err.Error())
		return
	}
	logAudit(w, "kc-user", "password-set", userID)
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{"ok": true, "id": userID, "temporary": body.Temporary})
}

// handleKCUserResetEmail POST /api/users/keycloak/<id>/reset-email {redirect}
// Sends the Keycloak UPDATE_PASSWORD email (reset link with action token).
// Requires an email on the user; the send goes through the realm SMTP relay
// (postfix-relay in identity -> Mailgun). Remember: KC26 wants PUT here.
func handleKCUserResetEmail(w http.ResponseWriter, r *http.Request, userID string) {
	var body struct {
		Redirect string `json:"redirect"`
	}
	// Empty body is fine; only a broken body errors.
	if err := json.NewDecoder(io.LimitReader(r.Body, 16*1024)).Decode(&body); err != nil && err != io.EOF {
		writeKcError(w, 400, "invalid JSON body: "+err.Error())
		return
	}
	kcPath := fmt.Sprintf("/admin/realms/%s/users/%s/execute-actions-email", kcRealmName, url.PathEscape(userID))
	if strings.TrimSpace(body.Redirect) != "" {
		kcPath += "?redirect_uri=" + url.QueryEscape(strings.TrimSpace(body.Redirect))
	}
	_, err := kcAdminSend("PUT", kcPath, []byte(`["UPDATE_PASSWORD"]`))
	if err != nil {
		writeKcError(w, 502, err.Error())
		return
	}
	logAudit(w, "kc-user", "reset-email", userID)
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{"ok": true, "id": userID})
}

// handleKCUserEnabled PATCH /api/users/keycloak/<id>/enabled {enabled}
// Activates/deactivates the account. KC26 has no PATCH on the user resource
// and PUT replaces the whole representation, so this is fetch-modify-write
// (keeps requiredActions, attributes, group-fed metadata intact).
func handleKCUserEnabled(w http.ResponseWriter, r *http.Request, userID string) {
	var body struct {
		Enabled *bool `json:"enabled"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 16*1024)).Decode(&body); err != nil {
		writeKcError(w, 400, "invalid JSON body: "+err.Error())
		return
	}
	if body.Enabled == nil {
		writeKcError(w, 400, "enabled (boolean) is required")
		return
	}

	kcPath := fmt.Sprintf("/admin/realms/%s/users/%s", kcRealmName, url.PathEscape(userID))
	rep, err := kcAdminSend("GET", kcPath, nil)
	if err != nil {
		writeKcError(w, 502, err.Error())
		return
	}
	var uMap map[string]interface{}
	if err := json.Unmarshal(rep, &uMap); err != nil {
		writeKcError(w, 502, "failed to parse keycloak user representation")
		return
	}
	uMap["enabled"] = *body.Enabled
	out, _ := json.Marshal(uMap)
	if _, err := kcAdminSend("PUT", kcPath, out); err != nil {
		writeKcError(w, 502, err.Error())
		return
	}
	action := "disabled"
	if *body.Enabled {
		action = "enabled"
	}
	logAudit(w, "kc-user", action, userID)
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{"ok": true, "id": userID, "enabled": *body.Enabled})
}

func writeKcError(w http.ResponseWriter, code int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

// bulkResult is one entry of a bulk operation's per-target report.
type bulkResult struct {
	ID     string `json:"id"`
	UserID string `json:"userId,omitempty"`
	OK     bool   `json:"ok"`
	Error  string `json:"error,omitempty"`
}

const bulkUserLimit = 100

// handleBulkUserAction POST /api/users/bulk (card ecfdfc5b)
// {action, ids, password?, temporary?, redirect?} with action in
// {"reset-email","set-password"}. Bulk counterpart of the single-user
// password/reset-email endpoints; each id may be a Keycloak UUID, a username,
// or an email. Ids resolve against one full user-list fetch (the same
// known-good read handleKeycloakUsers uses — KC's search params are flaky on
// this realm's LLDAP federation), then mutations run sequentially so one bad
// user can't abort the batch. Partial failure returns HTTP 200 with per-id
// results; only request-level problems are 4xx/5xx. Passwords are never
// logged or audited, same rule as the single-user endpoint.
func handleBulkUserAction(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Action    string   `json:"action"`
		Ids       []string `json:"ids"`
		Password  string   `json:"password"`
		Temporary bool     `json:"temporary"`
		Redirect  string   `json:"redirect"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 64*1024)).Decode(&body); err != nil {
		writeKcError(w, 400, "invalid JSON body: "+err.Error())
		return
	}
	if body.Action != "reset-email" && body.Action != "set-password" {
		writeKcError(w, 400, `action must be "reset-email" or "set-password"`)
		return
	}
	if len(body.Ids) == 0 {
		writeKcError(w, 400, "ids (array of keycloak user ids / usernames / emails) required")
		return
	}
	if len(body.Ids) > bulkUserLimit {
		writeKcError(w, 400, fmt.Sprintf("bulk limit is %d users per request", bulkUserLimit))
		return
	}
	if body.Action == "set-password" && len(body.Password) < 8 {
		writeKcError(w, 400, "password must be at least 8 characters")
		return
	}

	// Dedupe case-insensitively, preserving request order.
	seen := map[string]bool{}
	ids := make([]string, 0, len(body.Ids))
	for _, raw := range body.Ids {
		id := strings.TrimSpace(raw)
		if id == "" || seen[strings.ToLower(id)] {
			continue
		}
		seen[strings.ToLower(id)] = true
		ids = append(ids, id)
	}
	if len(ids) == 0 {
		writeKcError(w, 400, "no usable ids after validation")
		return
	}

	listBody, err := kcAdminGet(fmt.Sprintf("/admin/realms/%s/users?max=1000", kcRealmName))
	if err != nil {
		writeKcError(w, 502, "resolving users: "+err.Error())
		return
	}
	var all []kcUserBrief
	if err := json.Unmarshal(listBody, &all); err != nil {
		writeKcError(w, 502, "parsing keycloak user list: "+err.Error())
		return
	}
	byID := make(map[string]string, len(all))
	byName := make(map[string]string, len(all))
	byEmail := make(map[string]string, len(all))
	for _, u := range all {
		byID[u.ID] = u.ID
		if u.Username != "" {
			byName[strings.ToLower(u.Username)] = u.ID
		}
		if u.Email != "" {
			byEmail[strings.ToLower(u.Email)] = u.ID
		}
	}

	redirect := strings.TrimSpace(body.Redirect)
	results := make([]bulkResult, 0, len(ids))
	succeeded := 0
	for _, raw := range ids {
		res := bulkResult{ID: raw}
		kcID, found := byID[raw]
		if !found {
			kcID, found = byName[strings.ToLower(raw)]
		}
		if !found {
			kcID, found = byEmail[strings.ToLower(raw)]
		}
		if !found {
			res.Error = "no keycloak user matches that id, username, or email"
			results = append(results, res)
			continue
		}
		res.UserID = kcID
		if body.Action == "set-password" {
			payload, _ := json.Marshal(map[string]interface{}{
				"type": "password", "value": body.Password, "temporary": body.Temporary,
			})
			_, err = kcAdminSend("PUT", fmt.Sprintf("/admin/realms/%s/users/%s/reset-password", kcRealmName, url.PathEscape(kcID)), payload)
		} else {
			kcPath := fmt.Sprintf("/admin/realms/%s/users/%s/execute-actions-email", kcRealmName, url.PathEscape(kcID))
			if redirect != "" {
				kcPath += "?redirect_uri=" + url.QueryEscape(redirect)
			}
			_, err = kcAdminSend("PUT", kcPath, []byte(`["UPDATE_PASSWORD"]`))
		}
		if err != nil {
			res.Error = err.Error()
		} else {
			res.OK = true
			succeeded++
		}
		results = append(results, res)
	}

	// Audit carries ids + counts, never the password.
	logAudit(w, "kc-user", "bulk-"+body.Action, fmt.Sprintf("%d/%d ok: %s", succeeded, len(ids), strings.Join(ids, ",")))
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"ok":        succeeded == len(ids),
		"action":    body.Action,
		"total":     len(ids),
		"succeeded": succeeded,
		"failed":    len(ids) - succeeded,
		"results":   results,
	})
}

type kcUserBrief struct {
	ID               string              `json:"id"`
	Username         string              `json:"username"`
	FirstName        string              `json:"firstName"`
	LastName         string              `json:"lastName"`
	Email            string              `json:"email"`
	Enabled          bool                `json:"enabled"`
	CreatedTimestamp int64               `json:"createdTimestamp"`
	EmailVerified    bool                `json:"emailVerified"`
	FederationLink   string              `json:"federationLink"`
	Origin           string              `json:"origin"`
	Attributes       map[string][]string `json:"attributes"`
}

// Group-gated service catalog. Kept in sync with ACCESS_SERVICE_CATALOG in
// apps-source/apps/landing-page/server.js: a user "has" a service when a
// catalog entry's SSO group appears in the user's Keycloak groups. Services
// with a null group (manual provisioning) are intentionally absent.
type kcService struct {
	Key   string `json:"key"`
	Label string `json:"label"`
	URL   string `json:"url,omitempty"`
	Group string `json:"group"`
}

var serviceCatalog = []kcService{
	{"jellyfin", "Jellyfin", "https://services.becklab.cloud", "media"},
	{"jellyseerr", "Requests (Jellyseerr)", "", "media"},
	{"swiparr", "Swiparr", "", "media"},
	{"calibre", "Books (Calibre-Web)", "", "media"},
	{"audiobooks", "Audio Books", "", "media"},
	{"homebox", "Homebox", "https://services.becklab.cloud", "media"},
	{"qbittorrent", "qBittorrent", "", "download"},
	{"spotweb", "Spotweb", "", "download"},
	{"crafty", "Crafty (Minecraft)", "https://crafty.becklab.cloud", "gaming"},
	{"grafana", "Grafana", "https://grafana.becklab.cloud", "admins"},
	{"hubble", "Hubble UI", "https://hubble.becklab.cloud", "admins"},
	{"traefik", "Traefik Dashboard", "https://traefik.becklab.cloud", "admins"},
	{"affine", "Affine Wiki", "https://affine.becklab.cloud", "admins"},
	{"one", "OpenNebula", "https://one.becklab.cloud", "oneadmin"},
}

func servicesForGroups(groupNames []string) []kcService {
	member := map[string]bool{}
	for _, g := range groupNames {
		member[strings.ToLower(g)] = true
	}
	out := []kcService{}
	for _, s := range serviceCatalog {
		if member[s.Group] {
			out = append(out, s)
		}
	}
	return out
}

// handleUserSearch GET /api/users/search?q=<term>
// Matches username, email, first name, last name, and group membership
// (e.g. "media" lists everyone in the media group). Keycloak's own search
// query parameter is broken with this realm's LLDAP federation (HTTP 400
// "Cannot parse the JSON", verified live 2026-12-07), so we pull the full
// list and filter here; the user base is small enough to stay cheap.
func handleUserSearch(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		w.WriteHeader(405)
		return
	}

	q := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	if q == "" {
		writeKcError(w, 400, "q parameter required")
		return
	}

	type searchHit struct {
		ID               string `json:"id"`
		Username         string `json:"username"`
		Email            string `json:"email"`
		FirstName        string `json:"firstName"`
		LastName         string `json:"lastName"`
		Enabled          bool   `json:"enabled"`
		CreatedTimestamp int64  `json:"createdTimestamp"`
		MatchedBy        string `json:"matchedBy"`
	}

	hits := []searchHit{}
	seen := map[string]bool{}

	add := func(u kcUserBrief, matchedBy string) {
		if seen[u.ID] {
			return
		}
		seen[u.ID] = true
		hits = append(hits, searchHit{
			ID:               u.ID,
			Username:         u.Username,
			Email:            u.Email,
			FirstName:        u.FirstName,
			LastName:         u.LastName,
			Enabled:          u.Enabled,
			CreatedTimestamp: u.CreatedTimestamp,
			MatchedBy:        matchedBy,
		})
	}

	usersBody, err := kcAdminGet(fmt.Sprintf("/admin/realms/%s/users?max=500", kcRealmName))
	if err != nil {
		writeKcError(w, 502, err.Error())
		return
	}
	var all []kcUserBrief
	if err := json.Unmarshal(usersBody, &all); err != nil {
		writeKcError(w, 502, "failed to parse keycloak user list: "+err.Error())
		return
	}
	for _, u := range all {
		fields := strings.ToLower(strings.Join([]string{u.Username, u.Email, u.FirstName, u.LastName}, " "))
		if strings.Contains(fields, q) {
			add(u, "profile")
		}
	}

	// Group-name matches: a hit on the group name pulls in its members.
	groupsBody, err := kcAdminGet(fmt.Sprintf("/admin/realms/%s/groups?max=200", kcRealmName))
	if err == nil {
		var gs []struct {
			ID   string `json:"id"`
			Name string `json:"name"`
		}
		json.Unmarshal(groupsBody, &gs)
		for _, g := range gs {
			if !strings.Contains(strings.ToLower(g.Name), q) {
				continue
			}
			membersBody, err := kcAdminGet(fmt.Sprintf("/admin/realms/%s/groups/%s/members?max=200", kcRealmName, g.ID))
			if err != nil {
				continue
			}
			var members []kcUserBrief
			json.Unmarshal(membersBody, &members)
			for _, u := range members {
				add(u, "group:"+g.Name)
			}
			if len(hits) >= 100 {
				break
			}
		}
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"query":   q,
		"count":   len(hits),
		"results": hits,
	})
}

// handleUserDetail GET /api/users/detail/<kcUserId> or
// GET /api/users/detail?id=... | ?email=... | ?username=...
// Full detail via Keycloak Admin API: created date, last login (active
// sessions, falling back to the LOGIN event stream), groups, and the
// group-derived service catalog entries.
func handleUserDetail(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		w.WriteHeader(405)
		return
	}

	id := strings.TrimSpace(r.URL.Query().Get("id"))
	if id == "" {
		if rest := strings.TrimPrefix(r.URL.Path, "/api/users/detail/"); rest != r.URL.Path {
			id = strings.TrimSpace(rest)
		}
	}

	if id == "" {
		email := strings.TrimSpace(r.URL.Query().Get("email"))
		username := strings.TrimSpace(r.URL.Query().Get("username"))
		var lookup string
		switch {
		case email != "":
			lookup = "email=" + url.QueryEscape(email) + "&exact=true"
		case username != "":
			lookup = "username=" + url.QueryEscape(username) + "&exact=true"
		default:
			writeKcError(w, 400, "id, email, or username parameter required")
			return
		}
		foundBody, err := kcAdminGet(fmt.Sprintf("/admin/realms/%s/users?%s&max=1", kcRealmName, lookup))
		if err != nil {
			writeKcError(w, 502, err.Error())
			return
		}
		var found []kcUserBrief
		json.Unmarshal(foundBody, &found)
		if len(found) == 0 {
			writeKcError(w, 404, "no keycloak user matches that email or username")
			return
		}
		id = found[0].ID
	}

	userBody, err := kcAdminGet(fmt.Sprintf("/admin/realms/%s/users/%s", kcRealmName, url.PathEscape(id)))
	if err != nil {
		if strings.Contains(err.Error(), "404") {
			writeKcError(w, 404, "user not found")
		} else {
			writeKcError(w, 502, err.Error())
		}
		return
	}
	var user kcUserBrief
	if err := json.Unmarshal(userBody, &user); err != nil {
		writeKcError(w, 502, "failed to parse keycloak user: "+err.Error())
		return
	}

	groups := []string{}
	if groupsBody, err := kcAdminGet(fmt.Sprintf("/admin/realms/%s/users/%s/groups?max=200", kcRealmName, url.PathEscape(id))); err == nil {
		var gs []struct {
			Name string `json:"name"`
		}
		json.Unmarshal(groupsBody, &gs)
		for _, g := range gs {
			groups = append(groups, g.Name)
		}
	}

	// Last login: active sessions carry lastAccess (seconds). Users with no
	// active session fall back to the most recent LOGIN event; when events
	// are expired or disabled the frontend shows "unknown".
	var lastLoginMs int64
	lastLoginSource := "none"
	if sessBody, err := kcAdminGet(fmt.Sprintf("/admin/realms/%s/users/%s/sessions?max=100", kcRealmName, url.PathEscape(id))); err == nil {
		var sess []struct {
			LastAccess int64 `json:"lastAccess"`
		}
		json.Unmarshal(sessBody, &sess)
		for _, s := range sess {
			if s.LastAccess*1000 > lastLoginMs {
				lastLoginMs = s.LastAccess * 1000
				lastLoginSource = "session"
			}
		}
	}
	if lastLoginMs == 0 {
		if evBody, err := kcAdminGet(fmt.Sprintf("/admin/realms/%s/events?type=LOGIN&user=%s&max=1", kcRealmName, url.QueryEscape(id))); err == nil {
			var ev []struct {
				Time int64 `json:"time"`
			}
			json.Unmarshal(evBody, &ev)
			if len(ev) > 0 && ev[0].Time > 0 {
				lastLoginMs = ev[0].Time
				lastLoginSource = "login-event"
			}
		}
	}

	source := "keycloak"
	if user.FederationLink != "" || strings.EqualFold(user.Origin, "ldap") {
		source = "ldap"
	}

	detail := struct {
		kcUserBrief
		Source          string      `json:"source"`
		LastLoginMs     int64       `json:"lastLoginMs"`
		LastLoginSource string      `json:"lastLoginSource"`
		Groups          []string    `json:"groups"`
		Services        []kcService `json:"services"`
	}{
		kcUserBrief:     user,
		Source:          source,
		LastLoginMs:     lastLoginMs,
		LastLoginSource: lastLoginSource,
		Groups:          groups,
		Services:        servicesForGroups(groups),
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(detail)
}

// ---- Router ----

func router(w http.ResponseWriter, r *http.Request) {
	path := strings.Trim(r.URL.Path, "/")

	// Health check
	if path == "health" {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"status": "ok"})
		return
	}

	// API routes
	if strings.HasPrefix(path, "api/") {
		apiPath := strings.TrimPrefix(path, "api/")

		switch {
		// Dashboard
		case apiPath == "dashboard/summary":
			handleDashboardSummary(w, r)
			return

		// Health
		case apiPath == "health/pods":
			handleHealthPods(w, r)
			return
		case apiPath == "certs":
			handleCerts(w, r)
			return

		// Users
		case apiPath == "users/directus":
			handleUsersList(w, r)
			return
		case strings.HasPrefix(apiPath, "users/directus/") && strings.HasSuffix(apiPath, "/items"):
			_ = strings.TrimPrefix(apiPath, "users/directus/")
			if r.Method == "POST" {
				handleUsersCreate(w, r)
				return
			}
			if r.Method == "PATCH" {
				handleUserUpdate(w, r)
				return
			}
			if r.Method == "DELETE" {
				handleUserDelete(w, r)
				return
			}

		// Keycloak users
		case apiPath == "users/keycloak":
			handleKeycloakUsers(w, r)
			return

		// User search + full detail (Keycloak Admin API)
		case apiPath == "users/search" && r.Method == "GET":
			handleUserSearch(w, r)
			return
		// Bulk user mutations (card ecfdfc5b): send reset emails or set one
		// temporary password across many users. Guarded upstream by
		// sso-admin-chain on the /api/ edge route, like the per-user routes.
		case apiPath == "users/bulk" && r.Method == "POST":
			handleBulkUserAction(w, r)
			return
		// Keycloak user mutations: set password / send reset email /
		// enable-disable (card 8201fe97). Guarded upstream by sso-admin-chain
		// on the /api/ edge route — these are admin-only operations.
		case strings.HasPrefix(apiPath, "users/keycloak/") && (r.Method == "POST" || r.Method == "PATCH"):
			userID, action := kcUserActionID(apiPath)
			if userID == "" {
				writeKcError(w, 400, "expected /api/users/keycloak/<id>/<action>")
				return
			}
			switch {
				case action == "password" && r.Method == "POST":
					handleKCUserPassword(w, r, userID)
				case action == "reset-email" && r.Method == "POST":
					handleKCUserResetEmail(w, r, userID)
				case action == "enabled" && r.Method == "PATCH":
					handleKCUserEnabled(w, r, userID)
				default:
					writeKcError(w, 404, "unknown keycloak user action: "+action)
				}
			return

		case strings.HasPrefix(apiPath, "users/detail") && r.Method == "GET":
			handleUserDetail(w, r)
			return

		// Tickets
		case apiPath == "tickets":
			handleTicketsList(w, r)
			return
		case apiPath == "tickets" && r.Method == "POST":
			handleTicketsCreate(w, r)
			return
		case strings.HasPrefix(apiPath, "tickets/") && strings.HasSuffix(apiPath, "/items"):
			if r.Method == "PATCH" {
				handleTicketUpdate(w, r)
				return
			}
			if r.Method == "DELETE" {
				handleTicketDelete(w, r)
				return
			}

		// Audit log
		case apiPath == "audit":
			handleAuditLogList(w, r)
			return

		// Backups
		case apiPath == "backup/status":
			handleBackupStatus(w, r)
			return
		case apiPath == "backup/run":
			handleBackupRun(w, r)
			return

		// Redis
		case apiPath == "redis/flush":
			handleRedisFlush(w, r)
			return

		// LLDAP users
		case apiPath == "users/lldap" && (r.Method == "GET" || r.Method == "POST"):
			if r.Method == "GET" {
				handleLLDAPUsersList(w, r)
			} else {
				handleLLDAPUsersCreate(w, r)
			}
			return
		case strings.HasPrefix(apiPath, "users/lldap/") && (r.Method == "PATCH" || r.Method == "DELETE"):
			if r.Method == "PATCH" {
				handleLLDAPUserUpdate(w, r)
			} else {
				handleLLDAPUserDelete(w, r)
			}
			return

		// LLDAP groups
		case apiPath == "groups/lldap" && (r.Method == "GET" || r.Method == "POST"):
			if r.Method == "GET" {
				handleLLDAPGroupsList(w, r)
			} else {
				handleLLDAPGroupsCreate(w, r)
			}
			return
		// Bulk "add this group to many users" (card ecfdfc5b). Exact match,
		// listed before the membership and generic group routes so the
		// prefix cases can never swallow it.
		case apiPath == "groups/lldap/bulk-add" && r.Method == "POST":
			handleLLDAPBulkAddToGroup(w, r)
			return
		// Group membership has to be matched BEFORE the generic
		// /groups/lldap/<id> case below. It used to sit after it, so
		// DELETE /groups/lldap/<gid>/users/<uid> was swallowed by
		// handleLLDAPGroupDelete, which read the trailing path segment as a
		// group id and never reached removeUserFromGroup: removing a member
		// from the admin panel was a silent no-op (verified live 2026-12-07).
		case strings.HasPrefix(apiPath, "groups/lldap/") && isGroupMembersPath(apiPath):
			switch r.Method {
			case "POST":
				handleLLDAPAddUserToGroup(w, r)
			case "DELETE":
				handleLLDAPRemoveUserFromGroup(w, r)
			case "GET":
				handleLLDAPGroupMembers(w, r)
			default:
				writeAPIMethodNotAllowed(w)
			}
			return
		case strings.HasPrefix(apiPath, "groups/lldap/") && (r.Method == "PATCH" || r.Method == "DELETE"):
			if r.Method == "PATCH" {
				handleLLDAPGroupUpdate(w, r)
			} else {
				handleLLDAPGroupDelete(w, r)
			}
			return
		}

		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(404)
		json.NewEncoder(w).Encode(map[string]string{"error": "route not found", "path": apiPath})
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(404)
	json.NewEncoder(w).Encode(map[string]string{"error": "not found"})
}

// ---- LLDAP Helpers ----

// LLDAP GraphQL auth
func lldapAuth() (string, error) {
	url := cfg.lldapURL + "/auth/simple/login"
	reqBody, _ := json.Marshal(map[string]string{
		"username": cfg.lldapAdminUser,
		"password": cfg.lldapAdminPass,
	})
	req, err := http.NewRequest("POST", url, bytes.NewReader(reqBody))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)

	if resp.StatusCode == 403 {
		return "", fmt.Errorf("lldap auth failed: invalid credentials")
	}
	if resp.StatusCode >= 400 {
		return "", fmt.Errorf("lldap auth %d: %s", resp.StatusCode, string(body))
	}

	var authResp map[string]interface{}
	if err := json.Unmarshal(body, &authResp); err != nil {
		return "", fmt.Errorf("lldap auth parse: %v", err)
	}
	token, ok := authResp["token"].(string)
	if !ok || token == "" {
		return "", fmt.Errorf("lldap auth: no token in response")
	}
	log.Printf("LLDAP auth succeeded (token len=%d)", len(token))
	return token, nil
}

// GraphQL query helper with auth header
func lldapGraphQL(query string, variables map[string]interface{}) ([]byte, error) {
	url := cfg.lldapURL + "/api/graphql"
	reqBody, err := json.Marshal(map[string]interface{}{
		"query":     query,
		"variables": variables,
	})
	if err != nil {
		return nil, err
	}

	req, err := http.NewRequest("POST", url, bytes.NewReader(reqBody))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	if cfg.lldapToken != "" {
		req.Header.Set("Authorization", "Bearer "+cfg.lldapToken)
	}

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)

	// Refresh token on 401
	if resp.StatusCode == 401 && cfg.lldapToken != "" {
		newToken, err := lldapAuth()
		if err != nil {
			return nil, fmt.Errorf("lldap token refresh failed: %v", err)
		}
		cfg.lldapToken = newToken
		req.Header.Set("Authorization", "Bearer "+cfg.lldapToken)
		resp, err = http.DefaultClient.Do(req)
		if err != nil {
			return nil, err
		}
		defer resp.Body.Close()
		body, _ = io.ReadAll(resp.Body)
	}

	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("lldap graphql %d: %s", resp.StatusCode, string(body))
	}

	return body, nil
}

// GraphQL mutation helper returning true/false + errors
func lldapMutate(query string, variables map[string]interface{}) (bool, error) {
	body, err := lldapGraphQL(query, variables)
	if err != nil {
		return false, err
	}

	var result map[string]interface{}
	if err := json.Unmarshal(body, &result); err != nil {
		return false, fmt.Errorf("lldap parse: %v", err)
	}
	if errs, ok := result["errors"].([]interface{}); ok && len(errs) > 0 {
		return false, fmt.Errorf("lldap graphql error: %v", errs[0])
	}
	return true, nil
}

// ---- LLDAP Handlers ----

func handleLLDAPUsersList(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		w.WriteHeader(405)
		return
	}

	query := `query { users { id email displayName firstName lastName groups { id displayName } } }`
	data, err := lldapGraphQL(query, nil)
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(500)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.Write(data)
}

func handleLLDAPUsersCreate(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" {
		w.WriteHeader(405)
		return
	}
	_, body := readBody(w, r)
	if body == nil {
		return
	}

	query := `mutation CreateUser($user: CreateUserInput!) { createUser(user: $user) { id email displayName } }`

	// Filter request body to only CreateUserInput fields
	// (groups/password must be managed via separate mutations)
	userInput := map[string]interface{}{}
	if upd, ok := body.(map[string]interface{}); ok {
		allowed := map[string]bool{"id": true, "email": true, "displayName": true,
			"firstName": true, "lastName": true, "avatar": true, "attributes": true}
		for k, v := range upd {
			if allowed[k] {
				userInput[k] = v
			}
		}
	}
	// LLDAP CreateUserInput requires id to be non-null
	if _, ok := userInput["id"]; !ok || userInput["id"] == nil || userInput["id"] == "" {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(400)
		json.NewEncoder(w).Encode(map[string]string{"error": "id is required for user creation"})
		return
	}
	vars := map[string]interface{}{"user": userInput}

	data, err := lldapGraphQL(query, vars)
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(500)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}

	logAudit(w, "lldap-user", "created", body)
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(201)
	w.Write(data)
}

func handleLLDAPUserUpdate(w http.ResponseWriter, r *http.Request) {
	if r.Method != "PATCH" {
		w.WriteHeader(405)
		return
	}
	pathParts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	userID := pathParts[len(pathParts)-1]

	_, body := readBody(w, r)
	if body == nil {
		return
	}

	query := `mutation UpdateUser($user: UpdateUserInput!) { updateUser(user: $user) { ok } }`
	// Filter request body to only UpdateUserInput fields
	// (groups must be managed via addUserToGroup/removeUserFromGroup mutations)
	userInput := map[string]interface{}{"id": userID}
	allowed := map[string]bool{"email": true, "displayName": true, "firstName": true,
		"lastName": true, "avatar": true, "removeAttributes": true, "insertAttributes": true}
	if upd, ok := body.(map[string]interface{}); ok {
		for k, v := range upd {
			if allowed[k] {
				userInput[k] = v
			}
		}
	}
	vars := map[string]interface{}{"user": userInput}

	data, err := lldapGraphQL(query, vars)
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(500)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}

	logAudit(w, "lldap-user", "updated", userID)
	w.Header().Set("Content-Type", "application/json")
	w.Write(data)
}

func handleLLDAPUserDelete(w http.ResponseWriter, r *http.Request) {
	if r.Method != "DELETE" {
		w.WriteHeader(405)
		return
	}
	pathParts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	userID := pathParts[len(pathParts)-1]

	query := `mutation DeleteUser($userId: String!) { deleteUser(userId: $userId) { ok } }`
	data, err := lldapGraphQL(query, map[string]interface{}{"userId": userID})
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(500)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}

	logAudit(w, "lldap-user", "deleted", userID)
	w.Header().Set("Content-Type", "application/json")
	w.Write(data)
}

func handleLLDAPGroupsList(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		w.WriteHeader(405)
		return
	}

	query := `query { groups { id displayName users { id email displayName } } }`
	data, err := lldapGraphQL(query, nil)
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(500)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.Write(data)
}

func handleLLDAPGroupsCreate(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" {
		w.WriteHeader(405)
		return
	}
	_, body := readBody(w, r)
	if body == nil {
		return
	}

	query := `mutation CreateGroup($name: String!) { createGroup(name: $name) { id displayName } }`
	name := ""
	if grp, ok := body.(map[string]interface{}); ok {
		if n, ok := grp["name"].(string); ok {
			name = n
		}
		if n, ok := grp["displayName"].(string); ok && name == "" {
			name = n
		}
	}
	if name == "" {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(400)
		json.NewEncoder(w).Encode(map[string]string{"error": "name or displayName required"})
		return
	}

	data, err := lldapGraphQL(query, map[string]interface{}{"name": name})
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(500)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}

	logAudit(w, "lldap-group", "created", body)
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(201)
	w.Write(data)
}

func handleLLDAPGroupUpdate(w http.ResponseWriter, r *http.Request) {
	if r.Method != "PATCH" {
		w.WriteHeader(405)
		return
	}
	pathParts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	groupID := pathParts[len(pathParts)-1]

	_, body := readBody(w, r)
	if body == nil {
		return
	}

	query := `mutation UpdateGroup($group: UpdateGroupInput!) { updateGroup(group: $group) { ok } }`
	gid := 0
	if f, ok := parseFloat(groupID); ok {
		gid = int(f)
	}

	vars := map[string]interface{}{
		"group": map[string]interface{}{"id": gid},
	}
	if upd, ok := body.(map[string]interface{}); ok {
		for k, v := range upd {
			vars["group"].(map[string]interface{})[k] = v
		}
	}

	data, err := lldapGraphQL(query, vars)
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(500)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}

	logAudit(w, "lldap-group", "updated", groupID)
	w.Header().Set("Content-Type", "application/json")
	w.Write(data)
}

func handleLLDAPGroupDelete(w http.ResponseWriter, r *http.Request) {
	if r.Method != "DELETE" {
		w.WriteHeader(405)
		return
	}
	pathParts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	groupID := pathParts[len(pathParts)-1]

	query := `mutation DeleteGroup($groupId: Int!) { deleteGroup(groupId: $groupId) { ok } }`
	gid := 0
	if f, ok := parseFloat(groupID); ok {
		gid = int(f)
	}
	data, err := lldapGraphQL(query, map[string]interface{}{"groupId": gid})
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(500)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}

	logAudit(w, "lldap-group", "deleted", groupID)
	w.Header().Set("Content-Type", "application/json")
	w.Write(data)
}

// writeAPIError is the membership handlers' common failure shape: the frontend
// apiFetch() returns the parsed body, so every error path here must be a JSON
// object with an "error" key or the panel shows a green toast for a failed call.
func writeAPIError(w http.ResponseWriter, code int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

func writeAPIMethodNotAllowed(w http.ResponseWriter) {
	writeAPIError(w, 405, "method not allowed")
}

// isGroupMembersPath matches /groups/lldap/<groupId>/users and the
// /users/<userId> form. The trailing-slash test alone missed the collection
// path, which has no trailing "/" once the router trims it.
func isGroupMembersPath(apiPath string) bool {
	return strings.Contains(apiPath, "/users/") || strings.HasSuffix(apiPath, "/users")
}

// groupMemberIDs parses api/groups/lldap/<groupId>/users[/<userId>].
// Returns the numeric group id and the user id (empty for the collection path).
// A non-numeric group id is an error: the previous hand-rolled parsing quietly
// defaulted it to 0 and mutated groupId 0 instead of failing.
func groupMemberIDs(urlPath string) (int, string, error) {
	parts := strings.Split(strings.Trim(urlPath, "/"), "/")
	// ["api","groups","lldap","<groupId>","users"] or the same + "<userId>"
	if len(parts) < 5 || len(parts) > 6 {
		return 0, "", fmt.Errorf("expected api/groups/lldap/<groupId>/users[/<userId>], got %q", urlPath)
	}
	if parts[1] != "groups" || parts[2] != "lldap" || parts[4] != "users" {
		return 0, "", fmt.Errorf("expected api/groups/lldap/<groupId>/users[/<userId>], got %q", urlPath)
	}
	f, ok := parseFloat(parts[3])
	if !ok {
		return 0, "", fmt.Errorf("group id must be a number, got %q", parts[3])
	}
	userID := ""
	if len(parts) == 6 {
		userID = parts[5]
	}
	return int(f), userID, nil
}

// handleLLDAPGroupMembers GET /api/groups/lldap/<groupId>/users
// Reads through the same groups query the group table uses (known-good shape)
// and filters locally, rather than guessing at a single-group GraphQL query.
func handleLLDAPGroupMembers(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		writeAPIMethodNotAllowed(w)
		return
	}
	groupID, _, err := groupMemberIDs(r.URL.Path)
	if err != nil {
		writeAPIError(w, 400, err.Error())
		return
	}

	data, err := lldapGraphQL(`query { groups { id displayName users { id email displayName } } }`, nil)
	if err != nil {
		writeAPIError(w, 500, err.Error())
		return
	}

	var payload struct {
		Data struct {
			Groups []struct {
				ID          int               `json:"id"`
				DisplayName string            `json:"displayName"`
				Users       []json.RawMessage `json:"users"`
			} `json:"groups"`
		} `json:"data"`
	}
	if err := json.Unmarshal(data, &payload); err != nil {
		writeAPIError(w, 500, "lldap response parse: "+err.Error())
		return
	}
	for _, g := range payload.Data.Groups {
		if g.ID == groupID {
			w.Header().Set("Content-Type", "application/json")
			json.NewEncoder(w).Encode(map[string]interface{}{
				"groupId":     g.ID,
				"displayName": g.DisplayName,
				"users":       g.Users,
			})
			return
		}
	}
	writeAPIError(w, 404, fmt.Sprintf("group %d not found", groupID))
}

func handleLLDAPAddUserToGroup(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" {
		writeAPIMethodNotAllowed(w)
		return
	}
	groupID, userID, err := groupMemberIDs(r.URL.Path)
	if err != nil {
		writeAPIError(w, 400, err.Error())
		return
	}
	if userID == "" {
		writeAPIError(w, 400, "user id required")
		return
	}

	// lldapMutate (not lldapGraphQL) so a GraphQL-level rejection becomes an
	// HTTP 500 instead of an HTTP 200 with a silent errors array.
	mutation := `mutation AddUserToGroup($userId: String!, $groupId: Int!) { addUserToGroup(userId: $userId, groupId: $groupId) { ok } }`
	if _, err := lldapMutate(mutation, map[string]interface{}{"userId": userID, "groupId": groupID}); err != nil {
		writeAPIError(w, 500, err.Error())
		return
	}

	logAudit(w, "lldap-group", "user_added", fmt.Sprintf("%d/%s", groupID, userID))
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{"ok": true, "groupId": groupID, "userId": userID})
}

func handleLLDAPRemoveUserFromGroup(w http.ResponseWriter, r *http.Request) {
	if r.Method != "DELETE" {
		writeAPIMethodNotAllowed(w)
		return
	}
	groupID, userID, err := groupMemberIDs(r.URL.Path)
	if err != nil {
		writeAPIError(w, 400, err.Error())
		return
	}
	if userID == "" {
		writeAPIError(w, 400, "user id required")
		return
	}

	mutation := `mutation RemoveUserFromGroup($userId: String!, $groupId: Int!) { removeUserFromGroup(userId: $userId, groupId: $groupId) { ok } }`
	if _, err := lldapMutate(mutation, map[string]interface{}{"userId": userID, "groupId": groupID}); err != nil {
		writeAPIError(w, 500, err.Error())
		return
	}

	logAudit(w, "lldap-group", "user_removed", fmt.Sprintf("%d/%s", groupID, userID))
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{"ok": true, "groupId": groupID, "userId": userID})
}

// handleLLDAPBulkAddToGroup POST /api/groups/lldap/bulk-add (card ecfdfc5b)
// {groupId, userIds}. Bulk counterpart of POST /groups/lldap/<id>/users/<uid>:
// adds one LLDAP group to many users with per-user results, partial failure
// reported 200-style like the Keycloak bulk actions. lldapMutate (not
// lldapGraphQL) so GraphQL rejections surface, same as the single-user route.
func handleLLDAPBulkAddToGroup(w http.ResponseWriter, r *http.Request) {
	var body struct {
		GroupID int      `json:"groupId"`
		UserIDs []string `json:"userIds"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 64*1024)).Decode(&body); err != nil {
		writeAPIError(w, 400, "invalid JSON body: "+err.Error())
		return
	}
	if body.GroupID <= 0 {
		writeAPIError(w, 400, "groupId (positive number) required")
		return
	}
	if len(body.UserIDs) == 0 {
		writeAPIError(w, 400, "userIds (array of lldap user ids) required")
		return
	}
	if len(body.UserIDs) > bulkUserLimit {
		writeAPIError(w, 400, fmt.Sprintf("bulk limit is %d users per request", bulkUserLimit))
		return
	}

	mutation := `mutation AddUserToGroup($userId: String!, $groupId: Int!) { addUserToGroup(userId: $userId, groupId: $groupId) { ok } }`
	seen := map[string]bool{}
	results := make([]bulkResult, 0, len(body.UserIDs))
	succeeded := 0
	for _, raw := range body.UserIDs {
		userID := strings.TrimSpace(raw)
		if userID == "" || seen[userID] {
			continue
		}
		seen[userID] = true
		res := bulkResult{ID: userID}
		if _, err := lldapMutate(mutation, map[string]interface{}{"userId": userID, "groupId": body.GroupID}); err != nil {
			res.Error = err.Error()
		} else {
			res.OK = true
			succeeded++
		}
		results = append(results, res)
	}
	total := len(results)
	if total == 0 {
		writeAPIError(w, 400, "no usable userIds after validation")
		return
	}

	logAudit(w, "lldap-group", "bulk_add", fmt.Sprintf("group %d: %d/%d ok: %s", body.GroupID, succeeded, total, strings.Join(keysOfResults(results), ",")))
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"ok":        succeeded == total,
		"groupId":   body.GroupID,
		"total":     total,
		"succeeded": succeeded,
		"failed":    total - succeeded,
		"results":   results,
	})
}

func keysOfResults(rs []bulkResult) []string {
	out := make([]string, len(rs))
	for i, r := range rs {
		out[i] = r.ID
	}
	return out
}

func parseFloat(s string) (float64, bool) {
	var f float64
	_, err := fmt.Sscanf(s, "%f", &f)
	return f, err == nil
}

// ---- CORS Middleware ----

func corsMiddleware(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")

		if r.Method == "OPTIONS" {
			w.WriteHeader(http.StatusOK)
			return
		}
		next(w, r)
	}
}

// ---- Main ----

func main() {
	cfg = config{
		directusURL:   getEnv("DIRECTUS_URL", "http://directus.webapps:8055"),
		directusEmail: getEnv("DIRECTUS_EMAIL", "admin-panel@becklab.cloud"),
		directusPass:  getEnv("DIRECTUS_PASSWORD", ""),
		keycloakURL:   getEnv("KEYCLOAK_URL", "http://keycloak.identity:8080"),
		k8sAPI:        getEnv("K8S_API", "https://172.16.0.20:6443"),
		redisHost:     getEnv("REDIS_HOST", "10.43.139.161"),
		redisPort:     6379,
		redisPass:     getEnv("REDIS_PASSWORD", ""),
		port:          getEnv("PORT", "8080"),
		lldapURL:       getEnv("LLDAP_URL", "http://lldap.identity:17170"),
		lldapAdminUser: getEnv("LLDAP_ADMIN_USER", "admin"),
		lldapAdminPass: getEnv("LLDAP_ADMIN_PASSWORD", ""),
		lldapTokenTTL:  getIntEnv("LLDAP_TOKEN_TTL", 3600),
	}

	log.Printf("Admin Panel API starting on port %s", cfg.port)
	log.Printf("Directus: %s", cfg.directusURL)
	log.Printf("Keycloak: %s", cfg.keycloakURL)
	log.Printf("LLDAP: %s", cfg.lldapURL)

	// Pre-auth with Directus: fail fast and visibly instead of no-oping audits
	if _, err := getDirectusToken(); err != nil {
		log.Printf("Directus auth failed on startup: %v", err)
	} else {
		log.Printf("Directus token cached (expires %s)", tokenExpiry.Format(time.RFC3339))
	}

	// Pre-auth with LLDAP
	if cfg.lldapAdminUser != "" && cfg.lldapAdminPass != "" {
		if token, err := lldapAuth(); err != nil {
			log.Printf("LLDAP auth failed on startup: %v", err)
		} else {
			cfg.lldapToken = token
			log.Printf("LLDAP token cached (TTL=%ds)", cfg.lldapTokenTTL)
		}
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/", corsMiddleware(router))

	srv := &http.Server{
		Addr:         ":" + cfg.port,
		Handler:      mux,
		ReadTimeout:  15 * time.Second,
		WriteTimeout: 30 * time.Second,
		IdleTimeout:  60 * time.Second,
	}

	log.Fatal(srv.ListenAndServe())
}

func getEnv(key, fallback string) string {
	if val := os.Getenv(key); val != "" {
		return val
	}
	return fallback
}

func getIntEnv(key string, fallback int) int {
	if val := os.Getenv(key); val != "" {
		if n, err := strconv.Atoi(val); err == nil {
			return n
		}
	}
	return fallback
}
