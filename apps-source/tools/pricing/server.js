'use strict';
// BeckCloud pricing page + founding-member discount mechanism (card a8f009c7).
// Stdlib-only Node service, port 8080. State (founding claims) persists under
// DATA_DIR (micro-storage PVC, subPath pricing) so "first 10 customers" is
// durable across restarts.
//
// Endpoints:
//   GET  /                      -> pricing page (public/index.html)
//   GET  /healthz, /api/health  -> probe (includes founding slot status)
//   GET  /api/pricing           -> plans + founding status (machine-readable)
//   GET  /api/founding          -> founding slot counts only (no PII)
//   POST /api/founding/claim    -> {email, plan} -> claim a founding slot
//   POST /api/founding/lookup   -> {email}       -> retrieve your own claim

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const SERVICE = process.env.SERVICE_NAME || 'pricing';
const PORT = parseInt(process.env.PORT || '8080', 10);
const DATA_DIR = process.env.DATA_DIR || '/data/pricing';
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

// Founding member program: 50% off for the first 10 customers (lifetime).
const FOUNDING_TOTAL = parseInt(process.env.FOUNDING_SLOTS || '10', 10);
const FOUNDING_DISCOUNT_PCT = 50;

// Prices in integer cents — 50% of whole dollars stays exact.
const PLANS = [
  {
    id: 'starter',
    name: 'Starter',
    priceCents: 300,
    tagline: 'For personal projects and tinkering.',
    features: [
      '10,000 API calls / month',
      'All core tools: hash, converter, QR, fmt…',
      '1 workspace',
      'Community support',
    ],
  },
  {
    id: 'builder',
    name: 'Builder',
    priceCents: 700,
    popular: true,
    tagline: 'For makers shipping real things.',
    features: [
      '100,000 API calls / month',
      'Webhooks & URL shortener custom domains',
      '5 workspaces',
      'Priority queue on image tools',
      'Email support',
    ],
  },
  {
    id: 'pro',
    name: 'Pro',
    priceCents: 1200,
    tagline: 'For teams that build on the platform.',
    features: [
      '1,000,000 API calls / month',
      'SSO + API key management',
      'Unlimited workspaces',
      '99.9% uptime target',
      'Priority support',
    ],
  },
];

const PLAN_BY_ID = new Map(PLANS.map((p) => [p.id, p]));

function fmtUsd(cents) {
  return (cents / 100).toFixed(2);
}

function planView(plan, foundingOpen) {
  const foundingCents = plan.priceCents / 2; // 50% off, exact for our prices
  return {
    id: plan.id,
    name: plan.name,
    tagline: plan.tagline,
    popular: !!plan.popular,
    priceCents: plan.priceCents,
    priceUsd: fmtUsd(plan.priceCents),
    features: plan.features,
    founding: {
      discountPct: FOUNDING_DISCOUNT_PCT,
      priceCents: foundingCents,
      priceUsd: fmtUsd(foundingCents),
      eligible: foundingOpen,
    },
  };
}

// ---------------------------------------------------------------------------
// State: append-only founding claims, atomic rewrite-on-change.
// ---------------------------------------------------------------------------

let state = { claims: [] }; // {email, plan, slot, code, monthlyCents, claimedAt}
let emailIndex = new Map(); // email -> claim

function loadState() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (Array.isArray(raw.claims)) {
      state = { claims: raw.claims };
      emailIndex = new Map(state.claims.map((c) => [c.email, c]));
    }
  } catch (err) {
    if (err.code !== 'ENOENT') {
      // Corrupt state must never crash boot; keep defaults and log loudly.
      console.error(`state read failed: ${err.message}`);
    }
  }
}

function saveState() {
  const tmp = `${STATE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n');
  fs.renameSync(tmp, STATE_FILE); // atomic on same filesystem
}

function foundingStatus() {
  const claimed = state.claims.length;
  return {
    total: FOUNDING_TOTAL,
    claimed,
    remaining: Math.max(0, FOUNDING_TOTAL - claimed),
    discountPct: FOUNDING_DISCOUNT_PCT,
    open: claimed < FOUNDING_TOTAL,
  };
}

function makeCode(slot) {
  // Short unguessable suffix; the slot number is part of the code so owners
  // can see they were e.g. founding member #3.
  return `FOUNDER-${slot}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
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

function readBody(req, limit = 4096) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on('data', (c) => {
      n += c.length;
      if (n > limit) {
        reject(Object.assign(new Error('body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function parseJSONBody(req) {
  const raw = await readBody(req);
  try {
    const v = JSON.parse(raw || '{}');
    if (v === null || typeof v !== 'object' || Array.isArray(v)) {
      throw new Error('expected a JSON object');
    }
    return v;
  } catch (err) {
    throw Object.assign(new Error('invalid JSON body'), { status: 400 });
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function claimFounding(body) {
  const email = String(body.email || '').trim().toLowerCase();
  const planId = String(body.plan || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 254) {
    return { status: 400, body: { error: 'a valid email is required' } };
  }
  const plan = PLAN_BY_ID.get(planId);
  if (!plan) {
    return {
      status: 400,
      body: { error: `plan must be one of: ${PLANS.map((p) => p.id).join(', ')}` },
    };
  }
  const existing = emailIndex.get(email);
  if (existing) {
    return { status: 200, body: { already: true, claim: existing } };
  }
  const f = foundingStatus();
  if (!f.open) {
    return { status: 409, body: { error: 'founding member slots are full' } };
  }
  const slot = state.claims.length + 1; // <= FOUNDING_TOTAL, enforced above
  const claim = {
    email,
    plan: plan.id,
    slot,
    code: makeCode(slot),
    discountPct: FOUNDING_DISCOUNT_PCT,
    regularMonthlyCents: plan.priceCents,
    monthlyCents: plan.priceCents / 2,
    monthlyUsd: fmtUsd(plan.priceCents / 2),
    claimedAt: new Date().toISOString(),
  };
  state.claims.push(claim);
  emailIndex.set(email, claim);
  try {
    saveState();
  } catch (err) {
    state.claims.pop();
    emailIndex.delete(email);
    console.error(`state write failed: ${err.message}`);
    return { status: 500, body: { error: 'could not persist claim, try again' } };
  }
  console.log(`founding slot ${slot}/${FOUNDING_TOTAL} claimed for plan ${plan.id}`);
  return { status: 201, body: { already: false, claim } };
}

async function handle(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;
  const m = req.method;

  if (m === 'GET' && (p === '/healthz' || p === '/api/health')) {
    return writeJSON(res, 200, { status: 'ok', service: SERVICE, founding: foundingStatus() });
  }
  if (m === 'GET' && p === '/api/pricing') {
    const f = foundingStatus();
    return writeJSON(res, 200, {
      service: SERVICE,
      billing: 'monthly',
      plans: PLANS.map((pl) => planView(pl, f.open)),
      founding: f,
    });
  }
  if (m === 'GET' && p === '/api/founding') {
    return writeJSON(res, 200, foundingStatus());
  }
  if (m === 'POST' && p === '/api/founding/claim') {
    const body = await parseJSONBody(req);
    const r = claimFounding(body);
    return writeJSON(res, r.status, r.body);
  }
  if (m === 'POST' && p === '/api/founding/lookup') {
    const body = await parseJSONBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const claim = emailIndex.get(email);
    if (!claim) return writeJSON(res, 404, { error: 'no founding claim for that email' });
    return writeJSON(res, 200, { claim });
  }
  // Same-origin script: the edge CSP is `script-src 'self'` (traefik security-headers),
  // which refuses an inline <script>, so the page's JS has to be served as a file
  // (card 5b9edc12). The pattern is an allowlist, so no path traversal.
  const asset = /^\/([a-z0-9-]+\.js)$/.exec(p);
  if (m === 'GET' && asset) {
    const file = path.join(PUBLIC_DIR, asset[1]);
    fs.readFile(file, (err, buf) => {
      if (err) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.end(buf);
    });
    return;
  }
  if (m === 'GET' && (p === '/' || p === '/index.html')) {
    const file = path.join(PUBLIC_DIR, 'index.html');
    fs.readFile(file, (err, buf) => {
      if (err) {
        res.writeHead(500);
        res.end('index.html missing');
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(buf);
    });
    return;
  }
  return writeJSON(res, 404, { error: 'not found' });
}

loadState();
const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    const status = err.status || 500;
    if (status >= 500) console.error(err.stack || String(err));
    try {
      writeJSON(res, status, { error: status === 413 ? 'request body too large' : 'invalid request' });
    } catch (_) { /* response already started */ }
  });
});
server.listen(PORT, () => {
  const f = foundingStatus();
  console.log(`${SERVICE} listening on :${PORT} — founding ${f.claimed}/${f.total} claimed`);
});
