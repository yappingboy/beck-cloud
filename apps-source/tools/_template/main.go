// Minimal stdlib-only HTTP service for beck-cloud micro namespace.
// Endpoints:
//
//	GET /healthz, GET /api/health -> {"status":"ok"}  (probe targets)
//	GET /                          -> service info
//	*                              -> JSON echo of the request
package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

// defaultService is the name reported by the service; rename it when copying
// the template, or override with the SERVICE_NAME env var in the Deployment.
const defaultService = "template-service"

// maxEchoBody caps how much of the request body is echoed back.
const maxEchoBody = 8192

func getenv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func main() {
	service := getenv("SERVICE_NAME", defaultService)
	port := getenv("PORT", "8080")
	started := time.Now().UTC()

	mux := http.NewServeMux()

	health := func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "service": service})
	}
	mux.HandleFunc("GET /healthz", health)
	mux.HandleFunc("GET /api/health", health)

	info := func(w http.ResponseWriter) {
		writeJSON(w, http.StatusOK, map[string]any{
			"service": service,
			"started": started.Format(time.RFC3339),
			"endpoints": []string{
				"GET /healthz", "GET /api/health", "GET /", "* /echo and any other path (request echo)",
			},
		})
	}

	echo := func(w http.ResponseWriter, r *http.Request) {
		body, truncated := readCapped(r.Body)
		resp := map[string]any{
			"service":    service,
			"method":     r.Method,
			"path":       r.URL.Path,
			"query":      r.URL.Query(),
			"host":       r.Host,
			"proto":      r.Proto,
			"remoteAddr": r.RemoteAddr,
			"headers":    r.Header,
			"timestamp":  time.Now().UTC().Format(time.RFC3339),
		}
		if body != nil {
			resp["body"] = body
			resp["bodyTruncated"] = truncated
		}
		writeJSON(w, http.StatusOK, resp)
	}
	mux.HandleFunc("/echo", echo)
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/" && r.Method == http.MethodGet {
			info(w)
			return
		}
		echo(w, r) // any other path also echoes
	})

	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	defer stop()

	go func() {
		log.Printf("%s listening on :%s", service, port)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("listen: %v", err)
		}
	}()

	<-ctx.Done()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdownCtx)
}

// readCapped reads up to maxEchoBody bytes of the body. Returns
// (string, false) for valid UTF-8, ("base64:...", false) for binary, and
// truncated=true when the body exceeded the cap. nil body when empty.
func readCapped(r io.Reader) (any, bool) {
	data, err := io.ReadAll(io.LimitReader(r, maxEchoBody+1))
	if err != nil && len(data) == 0 {
		return "", false
	}
	truncated := len(data) > maxEchoBody
	if truncated {
		data = data[:maxEchoBody]
	}
	if len(data) == 0 {
		return nil, false
	}
	for _, b := range data {
		if b == 0 { // treat embedded NULs as binary
			return "base64:" + base64.StdEncoding.EncodeToString(data), truncated
		}
	}
	return string(data), truncated
}
