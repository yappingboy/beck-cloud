// auth-micro — API key + JWT auth for beck-cloud micro paid tiers.
//
// Traefik ForwardAuth middleware (auth-micro-paid) calls /auth on EVERY
// request to paid-tier services (cron.*, dns.*). Credentials accepted:
//
//	X-API-Key: <api_key>            raw API key (bkl_…)
//	Authorization: Bearer <jwt>     JWT issued by POST /api/v1/validate
//
// Redis storage model (identity-namespace Redis; JWTs live in Redis so
// revocation/rotation is enforced on every request):
//
//	micro:apikeys:{sha256(rawKey)}  -> APIKey record JSON   (POST /api/v1/keys)
//	micro:apikeys:id:{keyId}        -> keyHash              (reverse index for revoke)
//	micro:users:{userId}:keys       -> set of keyHashes
//	micro:jwts:{keyId}              -> currently-valid JWT  (rotate = re-issue; last wins)
//	micro:quota:{keyId}:{YYYYMM}    -> monthly usage counter
//
// /auth response contract (docs/reference/security-audit-micro.md):
//
//	200: X-User-Id, X-User-Tier, X-Key-Id, X-Quota-Remaining (-1 = unlimited)
//	401: X-Auth-Error: missing_credentials|invalid_key|expired|revoked|invalid_token|quota_exceeded
//	503: X-Auth-Error: storage_unavailable  (see Redis-outage behavior below)
//
// Redis outage behavior — DEFINED: fail closed.
//   - /auth replies 503 with X-Auth-Error: storage_unavailable and
//     Retry-After: 5 for both API-key and JWT credentials. Revocation state
//     lives only in Redis, so serving without it could honor revoked keys;
//     paid routes prefer an honest 503 over unverifiable access.
//   - /healthz (liveness) is Redis-independent: pods are never restart-looped
//     by a Redis outage.
//   - /readyz (readiness) returns 503 while Redis is unreachable, removing
//     the pod from the Traefik endpoint list; paid routes then fail fast at
//     the edge instead of queueing on an unverifiable auth service.
//   - Recovery is automatic: go-redis reconnects, readiness flips back, no
//     operator action required.
//
// Admin endpoints (/api/v1/keys…, create/revoke) require
// Authorization: Bearer <ADMIN_TOKEN>; with no admin token configured they
// return 503 admin_disabled (safe default on the IP-allowlisted
// auth.tools.becklab.cloud route).
package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promauto"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"github.com/redis/go-redis/v9"
)

// ---------- config ----------

type Config struct {
	RedisHost     string
	RedisPort     string
	RedisDB       int
	RedisPassword string
	APIKeyPrefix  string // micro:apikeys:
	JWTPrefix     string // micro:jwts:
	QuotaPrefix   string // micro:quota:
	UserPrefix    string // micro:users:
	JWTSecret     []byte
	AdminToken    string
	JWTTTL        time.Duration
	CacheTTL      time.Duration
	Port          string
}

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

// secret reads a secret value from <..._FILE> path first, then the plain env var.
func secret(fileEnv, env string) (string, error) {
	if p := os.Getenv(fileEnv); p != "" {
		b, err := os.ReadFile(p)
		if err != nil {
			return "", fmt.Errorf("read %s: %w", fileEnv, err)
		}
		return strings.TrimSpace(string(b)), nil
	}
	return os.Getenv(env), nil
}

func loadConfig() (*Config, error) {
	db, _ := strconv.Atoi(envOr("REDIS_DB", "0"))
	ttlH, _ := strconv.Atoi(envOr("JWT_TTL_HOURS", "720"))
	if ttlH <= 0 {
		ttlH = 720
	}
	cacheTTL, _ := strconv.Atoi(envOr("AUTH_CACHE_TTL_SECONDS", "3"))

	redisPass, err := secret("REDIS_PASSWORD_FILE", "REDIS_PASSWORD")
	if err != nil {
		return nil, err
	}
	jwtSecret, err := secret("JWT_SECRET_FILE", "JWT_SECRET")
	if err != nil {
		return nil, err
	}
	if jwtSecret == "" {
		return nil, errors.New("JWT_SECRET_FILE or JWT_SECRET must be set")
	}
	adminToken, err := secret("ADMIN_TOKEN_FILE", "ADMIN_TOKEN")
	if err != nil {
		return nil, err
	}

	return &Config{
		RedisHost:     envOr("REDIS_HOST", "localhost"),
		RedisPort:     envOr("REDIS_PORT", "6379"),
		RedisDB:       db,
		RedisPassword: redisPass,
		APIKeyPrefix:  envOr("API_KEY_PREFIX", "micro:apikeys:"),
		JWTPrefix:     envOr("JWT_PREFIX", "micro:jwts:"),
		QuotaPrefix:   envOr("QUOTA_PREFIX", "micro:quota:"),
		UserPrefix:    envOr("USER_PREFIX", "micro:users:"),
		JWTSecret:     []byte(jwtSecret),
		AdminToken:    adminToken,
		JWTTTL:        time.Duration(ttlH) * time.Hour,
		CacheTTL:      time.Duration(cacheTTL) * time.Second,
		Port:          envOr("PORT", "8080"),
	}, nil
}

// ---------- domain ----------

type Tier string

const (
	TierFree    Tier = "free"
	TierStarter Tier = "starter" // $3/mo
	TierBuilder Tier = "builder" // $7/mo
	TierPro     Tier = "pro"     // $12/mo
)

// APIKey is the record stored at micro:apikeys:{hash}. The raw key is never
// stored — only its SHA-256 hash and a display hint.
type APIKey struct {
	KeyID     string `json:"keyId"`
	KeyHash   string `json:"-"`
	KeyHint   string `json:"keyHint,omitempty"`
	RawKey    string `json:"apiKey,omitempty"` // returned once on creation only
	UserID    string `json:"userId"`
	Tier      Tier   `json:"tier"`
	CreatedAt string `json:"createdAt"`
	ExpiresAt string `json:"expiresAt,omitempty"`
	Active    bool   `json:"active"`
	// Rate limits (per minute) applied by tier; informational here —
	// enforcement lives in Traefik rateLimit middlewares.
	RateLimit    int `json:"rateLimit"`
	MonthlyQuota int `json:"monthlyQuota"`
}

type JWTClaims struct {
	KeyID   string `json:"keyId"`
	KeyHash string `json:"kh"`
	UserID  string `json:"userId"`
	Tier    string `json:"tier"`
	RateLim int    `json:"rateLim"`
	jwt.RegisteredClaims
}

// tierLimits returns (rate limit req/min, monthly quota) per tier.
func tierLimits(t Tier) (int, int) {
	switch t {
	case TierStarter:
		return 60, 10000
	case TierBuilder:
		return 120, 50000
	case TierPro:
		return 300, 200000
	default:
		return 10, 1000
	}
}

func hashAPIKey(rawKey string) string {
	h := sha256.Sum256([]byte(rawKey))
	return hex.EncodeToString(h[:])
}

func generateAPIKey() (string, error) {
	b := make([]byte, 20)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return "bkl_" + hex.EncodeToString(b), nil
}

// ---------- auth outcomes ----------

const (
	outcomeOK             = "ok"
	outcomeMissingCreds   = "missing_credentials"
	outcomeInvalidKey     = "invalid_key"
	outcomeExpired        = "expired"
	outcomeRevoked        = "revoked"
	outcomeInvalidToken   = "invalid_token"
	outcomeQuotaExceeded  = "quota_exceeded"
	outcomeStorageUnavail = "storage_unavailable"
	outcomeInternal       = "internal"
)

// identity is the resolved caller; positive lookups are cached for CacheTTL
// to bound Redis load while keeping revocation staleness ≤ CacheTTL.
type identity struct {
	UserID       string
	Tier         string
	KeyID        string
	RateLim      int
	MonthlyQuota int
}

type denyError struct {
	code  int    // HTTP status
	errID string // X-Auth-Error value
}

func (d *denyError) Error() string { return d.errID }

// ---------- server ----------

type Server struct {
	cfg *Config
	rdb *redis.Client

	mu    sync.Mutex
	cache map[string]cacheEntry
}

type cacheEntry struct {
	id      identity
	quota   int // remaining snapshot for cache stats only; live quota always counted
	expires time.Time
}

var (
	authRequests = promauto.NewCounterVec(prometheus.CounterOpts{
		Namespace: "micro", Subsystem: "auth_service", Name: "http_requests_total", Help: "Total HTTP requests.",
	}, []string{"method", "status"})
	authDuration = promauto.NewHistogramVec(prometheus.HistogramOpts{
		Namespace: "micro", Subsystem: "auth_service", Name: "http_request_duration_seconds", Help: "Request duration.",
		Buckets: []float64{0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0},
	}, []string{"method", "endpoint"})
	authActive = promauto.NewGauge(prometheus.GaugeOpts{
		Namespace: "micro", Subsystem: "auth_service", Name: "http_active_requests", Help: "Active requests.",
	})
	authCheckTotal = promauto.NewCounterVec(prometheus.CounterOpts{
		Namespace: "micro", Subsystem: "auth_service", Name: "auth_checks_total", Help: "Per-request /auth validation outcomes.",
	}, []string{"result"})
	authRedisUp = promauto.NewGauge(prometheus.GaugeOpts{
		Namespace: "micro", Subsystem: "auth_service", Name: "redis_up", Help: "1 when Redis answered the last probe.",
	})
)

func newServer(cfg *Config, rdb *redis.Client) *Server {
	return &Server{
		cfg:   cfg,
		rdb:   rdb,
		cache: map[string]cacheEntry{},
	}
}

// redisKey helpers
func (s *Server) recordKey(hash string) string { return s.cfg.APIKeyPrefix + hash }
func (s *Server) idKey(keyID string) string    { return s.cfg.APIKeyPrefix + "id:" + keyID }
func (s *Server) userKey(uid string) string    { return s.cfg.UserPrefix + uid + ":keys" }
func (s *Server) jwtKey(keyID string) string   { return s.cfg.JWTPrefix + keyID }
func (s *Server) quotaKey(keyID string) string {
	return s.cfg.QuotaPrefix + keyID + ":" + time.Now().UTC().Format("200601")
}

func (s *Server) cacheGet(k string) (identity, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	e, ok := s.cache[k]
	if !ok || time.Now().After(e.expires) {
		return identity{}, false
	}
	return e.id, true
}

func (s *Server) cacheSet(k string, id identity) {
	s.mu.Lock()
	defer s.mu.Unlock()
	// crude size guard; entries are tiny and expire quickly
	if len(s.cache) > 16384 {
		s.cache = map[string]cacheEntry{}
	}
	s.cache[k] = cacheEntry{id: id, expires: time.Now().Add(s.cfg.CacheTTL)}
}

// resolveAPIKey validates a raw API key against Redis and returns its identity.
func (s *Server) resolveAPIKey(ctx context.Context, rawKey string) (identity, *APIKey, error) {
	hash := hashAPIKey(rawKey)
	ck := "k:" + hash
	if id, ok := s.cacheGet(ck); ok {
		return id, s.identityRecord(id), nil
	}
	val, err := s.rdb.Get(ctx, s.recordKey(hash)).Result()
	if err == redis.Nil {
		return identity{}, nil, &denyError{401, outcomeInvalidKey}
	}
	if err != nil {
		return identity{}, nil, &denyError{503, outcomeStorageUnavail}
	}
	var rec APIKey
	if err := json.Unmarshal([]byte(val), &rec); err != nil {
		return identity{}, nil, &denyError{503, outcomeStorageUnavail}
	}
	if !rec.Active {
		return identity{}, nil, &denyError{401, outcomeRevoked}
	}
	if rec.ExpiresAt != "" {
		if t, err := time.Parse(time.RFC3339, rec.ExpiresAt); err == nil && time.Now().After(t) {
			return identity{}, nil, &denyError{401, outcomeExpired}
		}
	}
	id := identity{UserID: rec.UserID, Tier: string(rec.Tier), KeyID: rec.KeyID,
		RateLim: rec.RateLimit, MonthlyQuota: rec.MonthlyQuota}
	s.cacheSet(ck, id)
	return id, &rec, nil
}

func (s *Server) identityRecord(id identity) *APIKey {
	return &APIKey{KeyID: id.KeyID, UserID: id.UserID, Tier: Tier(id.Tier),
		RateLimit: id.RateLim, MonthlyQuota: id.MonthlyQuota}
}

// resolveJWT validates a signed JWT: signature/expiry locally, then revocation
// (stored JWT match + record active/expiry) in Redis.
func (s *Server) resolveJWT(ctx context.Context, tokenStr string) (identity, *APIKey, error) {
	ck := "j:" + hashAPIKey(tokenStr)
	tok, err := jwt.ParseWithClaims(tokenStr, &JWTClaims{}, func(t *jwt.Token) (interface{}, error) {
		return s.cfg.JWTSecret, nil
	}, jwt.WithValidMethods([]string{"HS256"}))
	if err != nil {
		if errors.Is(err, jwt.ErrTokenExpired) {
			return identity{}, nil, &denyError{401, outcomeExpired}
		}
		return identity{}, nil, &denyError{401, outcomeInvalidToken}
	}
	claims, ok := tok.Claims.(*JWTClaims)
	if !ok || !tok.Valid || claims.KeyID == "" || claims.KeyHash == "" {
		return identity{}, nil, &denyError{401, outcomeInvalidToken}
	}

	if id, ok := s.cacheGet(ck); ok {
		return id, s.identityRecord(id), nil
	}

	// Revocation check 1: the presented JWT must still equal the stored one
	// (revoke and re-issue/rotate delete or overwrite micro:jwts:{keyId}).
	stored, err := s.rdb.Get(ctx, s.jwtKey(claims.KeyID)).Result()
	if err == redis.Nil || (err == nil && stored != tokenStr) {
		return identity{}, nil, &denyError{401, outcomeInvalidToken}
	}
	if err != nil {
		return identity{}, nil, &denyError{503, outcomeStorageUnavail}
	}

	// Revocation check 2: underlying record must exist, be active, and unexpired.
	val, err := s.rdb.Get(ctx, s.recordKey(claims.KeyHash)).Result()
	if err == redis.Nil {
		return identity{}, nil, &denyError{401, outcomeRevoked}
	}
	if err != nil {
		return identity{}, nil, &denyError{503, outcomeStorageUnavail}
	}
	var rec APIKey
	if err := json.Unmarshal([]byte(val), &rec); err != nil {
		return identity{}, nil, &denyError{503, outcomeStorageUnavail}
	}
	if !rec.Active {
		return identity{}, nil, &denyError{401, outcomeRevoked}
	}
	if rec.ExpiresAt != "" {
		if t, err := time.Parse(time.RFC3339, rec.ExpiresAt); err == nil && time.Now().After(t) {
			return identity{}, nil, &denyError{401, outcomeExpired}
		}
	}
	id := identity{UserID: rec.UserID, Tier: string(rec.Tier), KeyID: rec.KeyID,
		RateLim: rec.RateLimit, MonthlyQuota: rec.MonthlyQuota}
	s.cacheSet(ck, id)
	return id, &rec, nil
}

// countQuota increments and checks the monthly usage counter.
// Fail-closed: a Redis error here surfaces as storage_unavailable.
func (s *Server) countQuota(ctx context.Context, rec *APIKey) (int, error) {
	if rec.MonthlyQuota <= 0 {
		return -1, nil
	}
	qk := s.quotaKey(rec.KeyID)
	pipe := s.rdb.TxPipeline()
	incr := pipe.Incr(ctx, qk)
	pipe.ExpireNX(ctx, qk, 40*24*time.Hour)
	if _, err := pipe.Exec(ctx); err != nil {
		return 0, &denyError{503, outcomeStorageUnavail}
	}
	used := incr.Val()
	if err := incr.Err(); err != nil {
		return 0, &denyError{503, outcomeStorageUnavail}
	}
	if used > int64(rec.MonthlyQuota) {
		return 0, &denyError{401, outcomeQuotaExceeded}
	}
	return int(int64(rec.MonthlyQuota) - used), nil
}

// ---------- middleware ----------

func (s *Server) wrap(endpoint string, h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		authActive.Inc()
		defer authActive.Dec()
		sw := &statusWriter{ResponseWriter: w, c: http.StatusOK}
		h(sw, r)
		authRequests.WithLabelValues(r.Method, fmt.Sprintf("%d", sw.c)).Inc()
		authDuration.WithLabelValues(r.Method, endpoint).Observe(time.Since(start).Seconds())
	}
}

type statusWriter struct {
	http.ResponseWriter
	c int
}

func (w *statusWriter) WriteHeader(code int) { w.c = code; w.ResponseWriter.WriteHeader(code) }

func writeJSON(w http.ResponseWriter, code int, body interface{}) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(body)
}

type meta struct {
	RequestID string `json:"requestId"`
}

func genMeta() meta { return meta{RequestID: uuid.New().String()} }

func (s *Server) requireAdmin(w http.ResponseWriter, r *http.Request) bool {
	if s.cfg.AdminToken == "" {
		writeJSON(w, http.StatusServiceUnavailable, map[string]interface{}{
			"status": "error", "error": "admin_disabled",
			"meta": genMeta(),
		})
		return false
	}
	got := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if subtle.ConstantTimeCompare([]byte(got), []byte(s.cfg.AdminToken)) != 1 {
		writeJSON(w, http.StatusUnauthorized, map[string]interface{}{
			"status": "error", "error": "unauthorized",
			"meta": genMeta(),
		})
		return false
	}
	return true
}

// ---------- /auth — per-request validation (Traefik ForwardAuth) ----------

func (s *Server) authHandler(w http.ResponseWriter, r *http.Request) {
	// Traefik forwards the original method and body; drain a little so the
	// upstream request body never stalls the auth subrequest.
	_, _ = io.Copy(io.Discard, io.LimitReader(r.Body, 4096))

	cred := r.Header.Get("X-API-Key")
	if cred == "" {
		authz := r.Header.Get("Authorization")
		if strings.HasPrefix(strings.ToLower(authz), "bearer ") {
			cred = strings.TrimSpace(authz[len("bearer "):])
		}
	}

	deny := func(d *denyError) {
		authCheckTotal.WithLabelValues(d.errID).Inc()
		w.Header().Set("X-Auth-Error", d.errID)
		if d.code == http.StatusServiceUnavailable {
			w.Header().Set("Retry-After", "5")
		}
		w.WriteHeader(d.code)
	}

	if cred == "" {
		deny(&denyError{http.StatusUnauthorized, outcomeMissingCreds})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()

	var (
		id  identity
		rec *APIKey
		err error
	)
	if looksLikeJWT(cred) {
		id, rec, err = s.resolveJWT(ctx, cred)
	} else {
		id, rec, err = s.resolveAPIKey(ctx, cred)
	}
	if err != nil {
		var d *denyError
		if errors.As(err, &d) {
			deny(d)
		} else {
			deny(&denyError{http.StatusServiceUnavailable, outcomeStorageUnavail})
		}
		return
	}

	remaining, err := s.countQuota(ctx, rec)
	if err != nil {
		var d *denyError
		if errors.As(err, &d) {
			deny(d)
		} else {
			deny(&denyError{http.StatusServiceUnavailable, outcomeStorageUnavail})
		}
		return
	}

	authCheckTotal.WithLabelValues(outcomeOK).Inc()
	w.Header().Set("X-User-Id", id.UserID)
	w.Header().Set("X-User-Tier", id.Tier)
	w.Header().Set("X-Key-Id", id.KeyID)
	w.Header().Set("X-Quota-Remaining", strconv.Itoa(remaining))
	w.WriteHeader(http.StatusOK)
}

func looksLikeJWT(cred string) bool {
	return strings.Count(cred, ".") == 2
}

// ---------- admin: key management ----------

type createKeyRequest struct {
	UserID       string `json:"userId"`
	Tier         string `json:"tier"`
	Note         string `json:"note,omitempty"`
	Expiry       string `json:"expiry,omitempty"` // RFC3339; empty = no expiry
	MonthlyQuota int    `json:"monthlyQuota,omitempty"`
}

func (s *Server) createKeyHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, 405, map[string]string{"status": "error", "error": "method not allowed"})
		return
	}
	if !s.requireAdmin(w, r) {
		return
	}
	var req createKeyRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
		writeJSON(w, 400, map[string]string{"status": "error", "error": "invalid JSON"})
		return
	}
	if req.UserID == "" {
		writeJSON(w, 400, map[string]string{"status": "error", "error": "userId required"})
		return
	}
	var tier Tier
	switch req.Tier {
	case "starter":
		tier = TierStarter
	case "builder":
		tier = TierBuilder
	case "pro":
		tier = TierPro
	case "", "free":
		tier = TierFree
	default:
		writeJSON(w, 400, map[string]string{"status": "error", "error": "unknown tier"})
		return
	}
	if req.Expiry != "" {
		if _, err := time.Parse(time.RFC3339, req.Expiry); err != nil {
			writeJSON(w, 400, map[string]string{"status": "error", "error": "expiry must be RFC3339"})
			return
		}
	}

	rawKey, err := generateAPIKey()
	if err != nil {
		writeJSON(w, 500, map[string]string{"status": "error", "error": "keygen failed"})
		return
	}
	hash := hashAPIKey(rawKey)
	rate, quota := tierLimits(tier)
	if req.MonthlyQuota > 0 {
		quota = req.MonthlyQuota
	}
	rec := APIKey{
		KeyID:        uuid.New().String(),
		KeyHash:      hash,
		KeyHint:      rawKey[:12] + "…",
		UserID:       req.UserID,
		Tier:         tier,
		CreatedAt:    time.Now().UTC().Format(time.RFC3339),
		ExpiresAt:    req.Expiry,
		Active:       true,
		RateLimit:    rate,
		MonthlyQuota: quota,
	}
	keyJSON, _ := json.Marshal(rec)

	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	pipe := s.rdb.TxPipeline()
	pipe.Set(ctx, s.recordKey(hash), keyJSON, 0)
	pipe.Set(ctx, s.idKey(rec.KeyID), hash, 0)
	pipe.SAdd(ctx, s.userKey(req.UserID), hash)
	if _, err := pipe.Exec(ctx); err != nil {
		writeJSON(w, 503, map[string]string{"status": "error", "error": outcomeStorageUnavail})
		return
	}

	rec.RawKey = rawKey // returned exactly once, never stored
	writeJSON(w, 201, map[string]interface{}{"status": "success", "result": rec, "meta": genMeta()})
}

// revokeKeyHandler: POST /api/v1/keys/{keyId}/revoke
func (s *Server) revokeKeyHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, 405, map[string]string{"status": "error", "error": "method not allowed"})
		return
	}
	if !s.requireAdmin(w, r) {
		return
	}
	keyID := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/api/v1/keys/"), "/revoke")
	if keyID == "" || strings.Contains(keyID, "/") {
		writeJSON(w, 400, map[string]string{"status": "error", "error": "bad keyId"})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()

	hash, err := s.rdb.Get(ctx, s.idKey(keyID)).Result()
	if err == redis.Nil {
		writeJSON(w, 404, map[string]string{"status": "error", "error": "not found"})
		return
	}
	if err != nil {
		writeJSON(w, 503, map[string]string{"status": "error", "error": outcomeStorageUnavail})
		return
	}
	val, err := s.rdb.Get(ctx, s.recordKey(hash)).Result()
	if err != nil {
		writeJSON(w, 404, map[string]string{"status": "error", "error": "not found"})
		return
	}
	var rec APIKey
	if err := json.Unmarshal([]byte(val), &rec); err != nil {
		writeJSON(w, 503, map[string]string{"status": "error", "error": outcomeStorageUnavail})
		return
	}
	rec.Active = false
	keyJSON, _ := json.Marshal(rec)

	// Atomic: deactivate record + drop stored JWT so both credential forms
	// stop validating within ≤ CacheTTL (JWT lookup also checks active).
	pipe := s.rdb.TxPipeline()
	pipe.Set(ctx, s.recordKey(hash), keyJSON, 0)
	pipe.Del(ctx, s.jwtKey(rec.KeyID))
	if _, err := pipe.Exec(ctx); err != nil {
		writeJSON(w, 503, map[string]string{"status": "error", "error": outcomeStorageUnavail})
		return
	}
	// cache entries expire on their own (≤ CacheTTL)
	writeJSON(w, 200, map[string]interface{}{"status": "success", "result": map[string]string{"keyId": keyID, "active": "false"}, "meta": genMeta()})
}

// listKeysHandler: GET /api/v1/keys?userId=<id>
func (s *Server) listKeysHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, 405, map[string]string{"status": "error", "error": "method not allowed"})
		return
	}
	if !s.requireAdmin(w, r) {
		return
	}
	uid := r.URL.Query().Get("userId")
	if uid == "" {
		writeJSON(w, 400, map[string]string{"status": "error", "error": "userId required"})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	hashes, err := s.rdb.SMembers(ctx, s.userKey(uid)).Result()
	if err != nil {
		writeJSON(w, 503, map[string]string{"status": "error", "error": outcomeStorageUnavail})
		return
	}
	out := []APIKey{}
	for _, h := range hashes {
		val, err := s.rdb.Get(ctx, s.recordKey(h)).Result()
		if err != nil {
			continue
		}
		var rec APIKey
		if json.Unmarshal([]byte(val), &rec) == nil {
			out = append(out, rec)
		}
	}
	writeJSON(w, 200, map[string]interface{}{"status": "success", "result": out, "meta": genMeta()})
}

// ---------- JWT issuance & direct token check (service-to-service) ----------

// validateHandler: POST /api/v1/validate {"apiKey": "<raw key>"} → issues JWT and
// stores it in Redis at micro:jwts:{keyId} (TTL = token expiry).
func (s *Server) validateHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, 405, map[string]string{"status": "error", "error": "method not allowed"})
		return
	}
	var body struct {
		APIKey string `json:"apiKey"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil || body.APIKey == "" {
		writeJSON(w, 400, map[string]string{"status": "error", "error": "apiKey required"})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()

	id, rec, err := s.resolveAPIKey(ctx, body.APIKey)
	if err != nil {
		var d *denyError
		if errors.As(err, &d) {
			writeJSON(w, d.code, map[string]string{"status": "error", "error": d.errID})
		} else {
			writeJSON(w, 503, map[string]string{"status": "error", "error": outcomeStorageUnavail})
		}
		return
	}

	now := time.Now()
	exp := now.Add(s.cfg.JWTTTL)
	claims := JWTClaims{
		KeyID:   id.KeyID,
		KeyHash: hashAPIKey(body.APIKey),
		UserID:  id.UserID,
		Tier:    id.Tier,
		RateLim: rec.RateLimit,
		RegisteredClaims: jwt.RegisteredClaims{
			ExpiresAt: jwt.NewNumericDate(exp),
			IssuedAt:  jwt.NewNumericDate(now),
			Issuer:    "becklab-auth",
			Subject:   id.KeyID,
		},
	}
	signed, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(s.cfg.JWTSecret)
	if err != nil {
		writeJSON(w, 500, map[string]string{"status": "error", "error": "signing failed"})
		return
	}
	// JWTs in Redis: enables immediate revocation/rotation for bearer tokens.
	if err := s.rdb.Set(ctx, s.jwtKey(id.KeyID), signed, time.Until(exp)).Err(); err != nil {
		writeJSON(w, 503, map[string]string{"status": "error", "error": outcomeStorageUnavail})
		return
	}
	writeJSON(w, 200, map[string]interface{}{
		"status": "success",
		"result": map[string]interface{}{
			"token":     signed,
			"expiresAt": exp.UTC().Format(time.RFC3339),
			"tier":      id.Tier,
			"keyId":     id.KeyID,
		},
		"meta": genMeta(),
	})
}

// tokenCheckHandler: GET/POST /api/v1/token with Authorization: Bearer <jwt>
// JSON twin of the /auth JWT path for in-cluster callers.
func (s *Server) tokenCheckHandler(w http.ResponseWriter, r *http.Request) {
	cred := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if cred == "" {
		writeJSON(w, 401, map[string]string{"status": "error", "error": outcomeMissingCreds})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	id, rec, err := s.resolveJWT(ctx, cred)
	if err != nil {
		var d *denyError
		if errors.As(err, &d) {
			writeJSON(w, d.code, map[string]string{"status": "error", "error": d.errID})
		} else {
			writeJSON(w, 503, map[string]string{"status": "error", "error": outcomeStorageUnavail})
		}
		return
	}
	remaining, err := s.countQuota(ctx, rec)
	if err != nil {
		var d *denyError
		if errors.As(err, &d) {
			writeJSON(w, d.code, map[string]string{"status": "error", "error": d.errID})
		} else {
			writeJSON(w, 503, map[string]string{"status": "error", "error": outcomeStorageUnavail})
		}
		return
	}
	writeJSON(w, 200, map[string]interface{}{
		"status": "valid",
		"result": map[string]interface{}{
			"keyId": id.KeyID, "userId": id.UserID, "tier": id.Tier,
			"rateLim": rec.RateLimit, "quotaRemaining": remaining,
		},
	})
}

// ---------- health ----------

func (s *Server) redisOK(ctx context.Context) bool {
	return s.rdb.Ping(ctx).Err() == nil
}

func (s *Server) healthzHandler(w http.ResponseWriter, _ *http.Request) {
	// Liveness: process-only. A Redis outage must NOT restart pods
	// (fail-closed 503s + readiness removal handle it).
	w.Header().Set("Content-Type", "text/plain")
	fmt.Fprintln(w, "ok")
}

func (s *Server) readyzHandler(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 1*time.Second)
	defer cancel()
	if s.redisOK(ctx) {
		w.Header().Set("Content-Type", "text/plain")
		fmt.Fprintln(w, "ok")
		return
	}
	w.Header().Set("Content-Type", "text/plain")
	w.WriteHeader(http.StatusServiceUnavailable)
	fmt.Fprintln(w, "redis unavailable")
}

// redisProber keeps micro_auth_service_redis_up fresh and logs transitions.
func (s *Server) redisProber(ctx context.Context) {
	up := -1
	tick := time.NewTicker(5 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			pctx, cancel := context.WithTimeout(ctx, time.Second)
			ok := s.redisOK(pctx)
			cancel()
			v := 0
			if ok {
				v = 1
			}
			authRedisUp.Set(float64(v))
			if v != up {
				if v == 1 {
					log.Printf("redis: connection UP")
				} else {
					log.Printf("redis: connection DOWN — /auth will fail closed (503 storage_unavailable)")
				}
				up = v
			}
		}
	}
}

// ---------- main ----------

func (s *Server) handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/auth", s.wrap("/auth", s.authHandler))
	mux.HandleFunc("/api/v1/keys", s.wrap("/api/v1/keys", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			s.listKeysHandler(w, r)
			return
		}
		s.createKeyHandler(w, r)
	}))
	mux.HandleFunc("/api/v1/keys/", s.wrap("/api/v1/keys/revoke", s.revokeKeyHandler))
	mux.HandleFunc("/api/v1/validate", s.wrap("/api/v1/validate", s.validateHandler))
	mux.HandleFunc("/api/v1/token", s.wrap("/api/v1/token", s.tokenCheckHandler))
	mux.HandleFunc("/healthz", s.wrap("/healthz", s.healthzHandler))
	mux.HandleFunc("/readyz", s.wrap("/readyz", s.readyzHandler))
	mux.Handle("/metrics", promhttp.Handler())
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 404, map[string]string{"status": "error", "error": "not found"})
	})
	return mux
}

func main() {
	cfg, err := loadConfig()
	if err != nil {
		log.Fatalf("config: %v", err)
	}
	rdb := redis.NewClient(&redis.Options{
		Addr:     cfg.RedisHost + ":" + cfg.RedisPort,
		Password: cfg.RedisPassword,
		DB:       cfg.RedisDB,
	})
	s := newServer(cfg, rdb)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	// Non-fatal ping: startup must not crash-loop while Redis is briefly
	// away; readiness (503) keeps the pod unserved until Redis returns.
	pctx, pcancel := context.WithTimeout(ctx, 5*time.Second)
	if err := rdb.Ping(pctx).Err(); err != nil {
		log.Printf("redis: initial ping failed (%v) — starting unready, retrying in background", err)
	} else {
		authRedisUp.Set(1)
		log.Printf("redis: connected at %s:%s db=%d", cfg.RedisHost, cfg.RedisPort, cfg.RedisDB)
	}
	pcancel()
	go s.redisProber(ctx)

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           s.handler(),
		ReadHeaderTimeout: 5 * time.Second,
	}
	log.Printf("auth-micro v2 listening on :%s (jwt ttl %v, cache ttl %v, admin %v)",
		cfg.Port, cfg.JWTTTL, cfg.CacheTTL, cfg.AdminToken != "")
	log.Fatal(srv.ListenAndServe())
}
