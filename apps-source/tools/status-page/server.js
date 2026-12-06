'use strict';
// BeckCloud service status page (card 272885be).
// Stdlib-only Node service, port 8080. Polls every micro service's health
// endpoint in-cluster (Service DNS), keeps a rolling 1h window of checks, and
// serves a live status page + machine-readable API:
//
//   GET /status          -> status page (also / and /index.html for pod-local)
//   GET /status/api      -> live status JSON (also /api)
//   GET /healthz         -> own liveness/readiness probe (fast, no polling dep)
//
// Served behind Traefik at Host(tools.becklab.cloud) && PathPrefix(`/status`)
// so the request path arrives unstripped; we normalize the prefix internally.
// No PVC needed: state is live health, rebuilt from polling within one cycle,
// so it deliberately does NOT persist history across restarts.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const SERVICE = process.env.SERVICE_NAME || 'status-page';
const PORT = parseInt(process.env.PORT || '8080', 10);
const POLL_MS = Math.max(5, parseInt(process.env.POLL_SECONDS || '15', 10)) * 1000;
const CHECK_TIMEOUT_MS = parseInt(process.env.CHECK_TIMEOUT_MS || '4000', 10);
const RING_LEN = 120; // 120 x 15s = 1h of check history per service
const STARTED_AT = new Date().toISOString();
const PUBLIC_DIR = path.join(__dirname, 'public');

// Health path tried when a service doesn't pin one. Manifest probes use
// /healthz (most), /api/health (knit-studio); frontends answer at / only.
const DEFAULT_PATHS = ['/healthz', '/health', '/api/health', '/'];

// Every micro service exposed by the platform, in display order.
// url = in-cluster Service DNS (same namespace), site = public URL for humans.
const SERVICES = [
  { id: 'hub',        name: 'Tools Hub',        url: 'http://tools-hub-service:80',            paths: ['/'],            site: 'https://tools.becklab.cloud',           kind: 'web' },
  { id: 'auth',       name: 'Auth (micro)',      url: 'http://auth-micro:8080',                 paths: ['/healthz'],      site: 'https://auth.tools.becklab.cloud',      kind: 'api' },
  { id: 'hash',       name: 'Hash',              url: 'http://hash-service:8080',                site: 'https://hash.tools.becklab.cloud',        kind: 'api' },
  { id: 'short',      name: 'URL Shortener',     url: 'http://short-service:8080',               site: 'https://short.tools.becklab.cloud',       kind: 'api' },
  { id: 'base64',     name: 'Base64',            url: 'http://base64-service:8080',              site: 'https://base64.tools.becklab.cloud',      kind: 'api' },
  { id: 'markdown',   name: 'Markdown',          url: 'http://markdown-service:8080',            site: 'https://markdown.tools.becklab.cloud',    kind: 'api' },
  { id: 'resize',     name: 'Image Resize',      url: 'http://resize-service:8080',              site: 'https://resize.tools.becklab.cloud',      kind: 'api' },
  { id: 'cron',       name: 'Cron Jobs',         url: 'http://cron-service:8080',                site: 'https://cron.tools.becklab.cloud',        kind: 'api' },
  { id: 'dns',        name: 'DNS Monitor',       url: 'http://dns-service:8080',                 site: 'https://dns.tools.becklab.cloud',         kind: 'api' },
  { id: 'webhook',    name: 'Webhook Relay',     url: 'http://webhook-service:8080',             site: 'https://webhook.tools.becklab.cloud',     kind: 'api' },
  { id: 'fmt',        name: 'YAML/JSON Format',  url: 'http://fmt-service:8080',                 site: 'https://fmt.tools.becklab.cloud',         kind: 'api' },
  { id: 'qr',         name: 'QR Generator',      url: 'http://qr-service:8080',                  site: 'https://qr.tools.becklab.cloud',          kind: 'api' },
  { id: 'editor',     name: 'Image Editor API',  url: 'http://editor-service:8080',              site: 'https://editor.tools.becklab.cloud',      kind: 'api' },
  { id: 'editor-ui',  name: 'Image Editor UI',   url: 'http://editor-frontend-service:8080',    paths: ['/'],            site: 'https://editor.tools.becklab.cloud',    kind: 'web' },
  { id: 'beckflow',   name: 'Beckflow API',      url: 'http://beckflow-service:8080',            site: 'https://beckflow.tools.becklab.cloud',    kind: 'api' },
  { id: 'beckflow-ui',name: 'Beckflow UI',       url: 'http://beckflow-frontend-service:80',    paths: ['/'],            site: 'https://beckflow.tools.becklab.cloud',  kind: 'web' },
  { id: 'knit',       name: 'Knitting Slicer',   url: 'http://knitting-slicer-service:8080',     site: 'https://knit.tools.becklab.cloud',        kind: 'api' },
  { id: 'knit-studio',name: 'Knit Studio',       url: 'http://knit-studio-service:8080',         paths: ['/api/health'],  site: 'https://knit-studio.tools.becklab.cloud', kind: 'api' },
  { id: 'echo',       name: 'Echo',              url: 'http://echo-service:8080',                site: 'https://echo.tools.becklab.cloud',        kind: 'api' },
  { id: 'pricing',    name: 'Pricing',           url: 'http://pricing-service:8080',             site: 'https://pricing.tools.becklab.cloud',     kind: 'web' },
];

const state = new Map(
  SERVICES.map((s) => [
    s.id,
    {
      status: 'pending', // 'pending' | 'up' | 'down'
      since: STARTED_AT, // last status change (ISO)
      lastChecked: null,
      httpCode: null,
      latencyMs: null,
      via: null, // health path that answered
      error: null, // transport error when down
      consecutiveDown: 0,
      checks: [], // ring of 1 | 0 (oldest first), length <= RING_LEN
    },
  ]),
);

let lastPollAt = null;
let polling = false;

// ---------------------------------------------------------------------------
// Probing
// ---------------------------------------------------------------------------

function probe(base, p) {
  return new Promise((resolve) => {
    const req = http.get(base + p, { timeout: CHECK_TIMEOUT_MS }, (res) => {
      const code = res.statusCode || 0;
      res.resume(); // drain so the socket closes promptly
      resolve({ ok: code < 400, code, error: null });
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    req.on('error', (err) => resolve({ ok: false, code: null, error: err.code || err.message }));
  });
}

async function pollService(svc) {
  const st = state.get(svc.id);
  const paths = svc.paths || DEFAULT_PATHS;
  const t0 = Date.now();
  let result = null;
  let via = paths[0];
  for (const p of paths) {
    via = p;
    result = await probe(svc.url, p);
    if (result.ok) break;
  }
  const latencyMs = Date.now() - t0;
  const now = new Date().toISOString();
  const up = !!result.ok;

  if (st.status !== (up ? 'up' : 'down')) st.since = now; // status (re)flipped
  st.status = up ? 'up' : 'down';
  st.lastChecked = now;
  st.httpCode = result.code;
  st.latencyMs = latencyMs;
  st.via = up ? via : null;
  st.error = up ? null : result.error || `HTTP ${result.code}`;
  st.consecutiveDown = up ? 0 : st.consecutiveDown + 1;

  st.checks.push(up ? 1 : 0);
  if (st.checks.length > RING_LEN) st.checks.shift();
}

async function pollAll() {
  if (polling) return; // never overlap cycles
  polling = true;
  try {
    await Promise.all(SERVICES.map(pollService));
  } finally {
    lastPollAt = new Date().toISOString();
    polling = false;
  }
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

function serviceView(svc) {
  const st = state.get(svc.id);
  const known = st.checks.filter((c) => c === 0 || c === 1).length;
  const ups = st.checks.filter((c) => c === 1).length;
  return {
    id: svc.id,
    name: svc.name,
    kind: svc.kind,
    site: svc.site,
    endpoint: svc.url,
    status: st.status,
    since: st.since,
    lastChecked: st.lastChecked,
    httpCode: st.httpCode,
    latencyMs: st.latencyMs,
    via: st.via,
    error: st.error,
    consecutiveDown: st.consecutiveDown,
    uptimePct: known ? Math.round((ups / known) * 1000) / 10 : null,
    checks: st.checks,
  };
}

function apiView() {
  const services = SERVICES.map(serviceView);
  const down = services.filter((s) => s.status === 'down').map((s) => s.name);
  const pending = services.filter((s) => s.status === 'pending').length;
  return {
    service: SERVICE,
    page: 'BeckCloud service status',
    generatedAt: new Date().toISOString(),
    startedAt: STARTED_AT,
    lastPollAt,
    pollIntervalMs: POLL_MS,
    checkTimeoutMs: CHECK_TIMEOUT_MS,
    summary: {
      overall: pending === services.length ? 'pending' : down.length ? 'down' : 'up',
      total: services.length,
      up: services.filter((s) => s.status === 'up').length,
      down: down.length,
      pending,
      downNames: down,
    },
    services,
  };
}

// ---------------------------------------------------------------------------
// HTTP plumbing
// ---------------------------------------------------------------------------

function writeJSON(w, code, v) {
  w.setHeader('Cache-Control', 'no-store');
  w.setHeader('Content-Type', 'application/json');
  w.writeHead(code);
  w.end(JSON.stringify(v));
}

function serveIndex(res) {
  fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (err, buf) => {
    if (err) {
      res.writeHead(500);
      res.end('index.html missing');
      return;
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(buf);
  });
}

function handle(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  let p = url.pathname;
  // The edge route passes /status/* unstripped; normalize so the same code
  // works pod-local (/, /api) and through the ingress (/status, /status/api).
  if (p === '/status') p = '/';
  else if (p.startsWith('/status/')) p = p.slice('/status'.length) || '/';

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return writeJSON(res, 405, { error: 'method not allowed' });
  }
  if (p === '/healthz') {
    // Own probe must not depend on poll state (would flap liveness on slow deps).
    return writeJSON(res, 200, { status: 'ok', service: SERVICE, pollIntervalMs: POLL_MS, services: SERVICES.length, startedAt: STARTED_AT });
  }
  if (p === '/api' || p === '/api/' || p === '/api/status') return writeJSON(res, 200, apiView());
  if (p === '/' || p === '/index.html') return serveIndex(res);
  return writeJSON(res, 404, { error: 'not found', endpoints: ['/healthz', '/api', '/'] });
}

const server = http.createServer((req, res) => {
  try {
    handle(req, res);
  } catch (err) {
    console.error(err.stack || String(err));
    try {
      writeJSON(res, 500, { error: 'internal error' });
    } catch (_) { /* response already started */ }
  }
});

pollAll(); // first cycle immediately at boot
setInterval(pollAll, POLL_MS);

server.listen(PORT, () => {
  console.log(`${SERVICE} listening on :${PORT} — polling ${SERVICES.length} services every ${POLL_MS / 1000}s`);
});

// Exit on unhandled rejections so k8s restarts us into a clean poller loop
// instead of a silently wedged interval.
process.on('unhandledRejection', (err) => {
  console.error('unhandled rejection:', err);
  process.exit(1);
});
