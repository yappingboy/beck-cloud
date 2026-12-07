#!/usr/bin/env node
/**
 * BeckCloud Landing Page — Express API Gateway
 *
 * Serves the landing page, admin portal, user profile portal,
 * and provides the REST API backend that powers both portals.
 *
 * Architecture:
 *   Client (browser) → Express (this server) → [Keycloak | LLDAP | Directus | Prometheus]
 */

const express = require('express');
const session = require('express-session');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const nodemailer = require('nodemailer');

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const PORT = process.env.PORT || 8080;
const KEYCLOAK_URL = process.env.KEYCLOAK_URL || 'http://keycloak.identity.svc.cluster.local:8080';
const KEYCLOAK_REALM = process.env.KEYCLOAK_REALM || 'homelab';
const KEYCLOAK_ADMIN_CLIENT_ID = process.env.KEYCLOAK_ADMIN_CLIENT_ID || 'admin-cli';
const KEYCLOAK_ADMIN_USERNAME = process.env.KEYCLOAK_ADMIN_USERNAME || 'admin';
const KEYCLOAK_ADMIN_PASSWORD = process.env.KEYCLOAK_ADMIN_PASSWORD || 'suCNJ5CtDdHEdy3Zhy6azwgG';
// Browser-facing Keycloak origin (in-cluster KEYCLOAK_URL has no TLS/host for redirects)
const KEYCLOAK_PUBLIC_URL = process.env.KEYCLOAK_PUBLIC_URL || 'https://keycloak.becklab.cloud';
// Public origin of this gateway; used as base for OIDC redirect URIs. Falls
// back to the request origin (trust proxy is on), so dev/tests need no env.
const WEB_PUBLIC_ORIGIN = process.env.WEB_PUBLIC_ORIGIN || '';
const LLDAP_URL = process.env.LLDAP_URL || 'http://lldap.identity.svc.cluster.local:17170';
const LLDAP_ADMIN_USERNAME = process.env.LLDAP_ADMIN_USERNAME || 'admin';
const LLDAP_ADMIN_PASSWORD = process.env.LLDAP_ADMIN_PASSWORD || '0VFdWI9LXWugx8H0LpV5hePG';
// Directus ticket data store (directus lives in the webapps namespace; the old
// cms namespace default pointed at an empty namespace — Trouble Ticket card).
const DIRECTUS_URL = process.env.DIRECTUS_URL || 'http://directus.webapps.svc.cluster.local:8055';
const DIRECTUS_TOKEN = process.env.DIRECTUS_TOKEN || '';
// Directus 11.17+ removed static-token endpoints; the gateway service user
// logs in with email/password and reuses the short-lived session token.
const DIRECTUS_EMAIL = process.env.DIRECTUS_EMAIL || '';
const DIRECTUS_PASSWORD = process.env.DIRECTUS_PASSWORD || '';

// Ticket notifications (smtp-relay, same relay the user-invite app uses)
const SMTP_HOST = process.env.SMTP_HOST || 'smtp-relay.identity.svc.cluster.local';
const SMTP_PORT = parseInt(process.env.SMTP_PORT || '25', 10);
const SMTP_FROM = process.env.SMTP_FROM || 'tickets@becklab.cloud';
const TICKET_NOTIFY_EMAIL = process.env.TICKET_NOTIFY_EMAIL || 'stephen@becklab.cloud';

// Ticket attachment limits: 10 MiB total per ticket (card requirement)
const TICKET_MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const TICKET_MAX_ATTACHMENTS = 10;
const TICKET_JSON_LIMIT = process.env.TICKET_JSON_LIMIT || '15mb';
const PROMETHEUS_URL = process.env.PROMETHEUS_URL || 'http://prometheus.monitoring.svc.cluster.local:9090';
const REDIS_URL = process.env.REDIS_URL || 'redis://redis.identity.svc.cluster.local:6379';
const SESSION_SECRET = process.env.SESSION_SECRET || 'beckcloud-session-secret';
const JWT_SECRET = process.env.JWT_SECRET || 'beckcloud-jwt-secret';

const STATIC_ROOT = path.join(__dirname, '..', '..', 'docs', 'brand', 'website');

const app = express();

// ---------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Behind Traefik: TLS terminates at the proxy, so trust the forwarded proto
// (otherwise express-session silently drops the Secure session cookie).
app.set('trust proxy', 1);

// Session (stores in Redis in production, memory in dev; REDIS_URL=memory
// forces the memory store for local development and tests)
let sessionStore;
let RedisClient;
let redis;

try {
  if (REDIS_URL !== 'memory') {
    sessionStore = require('connect-redis').default;
    RedisClient = require('ioredis').default;
    redis = new RedisClient(REDIS_URL);
    redis.on('error', (err) => console.error('Redis connection error:', err.message));
  }
} catch (err) {
  console.warn('Redis not available, using memory store');
}

const sessionOptions = {
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: process.env.NODE_ENV === 'production' ? 'auto' : false,
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
  },
  name: 'beckcloud.sid',
};

if (sessionStore && redis) {
  sessionOptions.store = new sessionStore({ client: redis });
}

app.use(session(sessionOptions));

// ---------------------------------------------------------------------------
// Static Assets — serve from docs/brand/website/
// ---------------------------------------------------------------------------
app.use('/static', express.static(STATIC_ROOT));
app.use('/css', express.static(path.join(STATIC_ROOT, 'css')));
app.use('/js', express.static(path.join(STATIC_ROOT, 'js')));
app.use('/favicon.svg', express.static(path.join(STATIC_ROOT, 'favicon.svg')));
app.use('/robots.txt', express.static(path.join(STATIC_ROOT, 'robots.txt')));

// ---------------------------------------------------------------------------
// Serve Pages
// ---------------------------------------------------------------------------
app.get('/', (req, res) => {
  res.sendFile(path.join(STATIC_ROOT, 'index.html'));
});

app.get('/portal', (req, res) => {
  res.sendFile(path.join(STATIC_ROOT, 'portal.html'));
});

app.get('/portal.html', (req, res) => {
  res.sendFile(path.join(STATIC_ROOT, 'portal.html'));
});

app.get('/admin', (req, res) => {
  res.sendFile(path.join(STATIC_ROOT, 'admin', 'index.html'));
});

app.get('/admin/', (req, res) => {
  res.sendFile(path.join(STATIC_ROOT, 'admin', 'index.html'));
});

app.get('/profile', (req, res) => {
  res.sendFile(path.join(STATIC_ROOT, 'profile', 'profile.html'));
});

app.get('/profile/', (req, res) => {
  res.sendFile(path.join(STATIC_ROOT, 'profile', 'profile.html'));
});

// ---------------------------------------------------------------------------
// Keycloak Admin Auth Helper
// ---------------------------------------------------------------------------
async function getKeycloakAdminToken() {
  const resp = await fetch(`${KEYCLOAK_URL}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: KEYCLOAK_ADMIN_CLIENT_ID,
      username: KEYCLOAK_ADMIN_USERNAME,
      password: KEYCLOAK_ADMIN_PASSWORD,
    }),
  });

  if (!resp.ok) throw new Error(`Keycloak auth failed: ${resp.status}`);
  const data = await resp.json();
  return data.access_token;
}

async function keycloakAdminAPI(path, method = 'GET', json = null) {
  const token = await getKeycloakAdminToken();
  const resp = await fetch(`${KEYCLOAK_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: json ? JSON.stringify(json) : undefined,
  });

  if (!resp.ok) throw new Error(`Keycloak API ${method} ${path} failed: ${resp.status}`);
  if (resp.status === 204) return null;
  return resp.json();
}

// ---------------------------------------------------------------------------
// Keycloak LDAP-refresh helper (self-service profile writes, card 3a00ff0b)
//
// LLDAP is the identity source of truth; Keycloak federates from it over LDAP
// with scheduled sync disabled (fullSyncPeriod/changedSyncPeriod = -1). After
// an LLDAP write we trigger a Keycloak storage sync so the change is visible
// in Keycloak immediately ("changes reflect in Keycloak").
// Note: the legacy Keycloak *Account REST API* was removed in Keycloak 26; the
// supported server-side path is Admin REST + storage sync, which is what the
// endpoints below use.
// ---------------------------------------------------------------------------
let kcLdapProviderId = process.env.KEYCLOAK_LDAP_PROVIDER_ID || null;

async function keycloakRefreshFromLDAP() {
  if (!kcLdapProviderId) {
    const comps = await keycloakAdminAPI(`/admin/realms/${KEYCLOAK_REALM}/components?type=org.keycloak.storage.UserStorageProvider`);
    const ldap = (comps || []).find((c) => c.providerId === 'ldap');
    if (!ldap) throw new Error('No LDAP user storage provider found in Keycloak');
    kcLdapProviderId = ldap.id;
  }
  const token = await getKeycloakAdminToken();
  const resp = await fetch(`${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/user-storage/${kcLdapProviderId}/sync?action=triggerFullSync`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) throw new Error(`Keycloak LDAP sync failed: ${resp.status}`);
  return resp.json().catch(() => null);
}

// ---------------------------------------------------------------------------
// LLDAP Helper
// ---------------------------------------------------------------------------
async function getLLDAPToken() {
  const resp = await fetch(`${LLDAP_URL}/auth/simple/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: LLDAP_ADMIN_USERNAME,
      password: LLDAP_ADMIN_PASSWORD,
    }),
  });

  if (!resp.ok) throw new Error(`LLDAP auth failed: ${resp.status}`);
  const data = await resp.json();
  return data.token;
}

async function lldapGQL(query, variables = {}) {
  const token = await getLLDAPToken();
  const resp = await fetch(`${LLDAP_URL}/api/graphql`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query, variables }),
  });

  if (!resp.ok) throw new Error(`LLDAP GraphQL failed: ${resp.status}`);
  const data = await resp.json();
  if (data.errors) throw new Error(`LLDAP errors: ${JSON.stringify(data.errors)}`);
  return data.data;
}

// Deployed LLDAP exposes users(filters:) (not users(filter:)) and its
// mutations return a Success payload — helpers below match that schema.
async function lldapGetUser(username) {
  const data = await lldapGQL('{ users { id email displayName firstName lastName } }');
  return (data.users || []).find((u) => u.id === username) || null;
}

async function lldapUpdateUser(user) {
  return lldapGQL('mutation($u: UpdateUserInput!) { updateUser(user: $u) { ok } }', { u: user });
}

// Group helpers (access-request approvals operate on LLDAP, the source of truth)
async function lldapGroups() {
  const data = await lldapGQL('{ groups { id displayName } }');
  return data.groups || [];
}

async function lldapUserGroupNames(username) {
  const data = await lldapGQL('{ users { id groups { displayName } } }');
  const user = (data.users || []).find((u) => u.id === username);
  return (user?.groups || []).map((g) => g.displayName);
}

async function lldapAddUserToGroup(username, groupId) {
  return lldapGQL(
    'mutation($u: String!, $g: Int!) { addUserToGroup(userId: $u, groupId: $g) { ok } }',
    { u: username, g: groupId }
  );
}

// Resolve current Keycloak storage id for a username (used by password reset).
async function keycloakUserIdByUsername(username) {
  const users = await keycloakAdminAPI(`/admin/realms/${KEYCLOAK_REALM}/users?username=${encodeURIComponent(username)}`);
  if (!users || !users.length) throw new Error('User not found in Keycloak');
  return users[0].id;
}

// ---------------------------------------------------------------------------
// id_token verification (RS256 against realm JWKS) — used by the MFA step-up
// callback so a forged/forgotten code cannot mint a session.
// ---------------------------------------------------------------------------
let jwksCache = { at: 0, keys: null };
async function getKeycloakJwks() {
  if (jwksCache.keys && Date.now() - jwksCache.at < 300000) return jwksCache.keys;
  const resp = await fetch(`${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}/protocol/openid-connect/certs`);
  if (!resp.ok) throw new Error(`JWKS fetch failed: ${resp.status}`);
  const data = await resp.json();
  jwksCache = { at: Date.now(), keys: data.keys || [] };
  return jwksCache.keys;
}

function b64urlJson(part) {
  return JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
}

function verifyIdToken(idToken, jwks) {
  const [h64, p64, sig64] = String(idToken).split('.');
  if (!h64 || !p64 || !sig64) return null;
  const header = b64urlJson(h64);
  const jwk = (jwks || []).find((k) => k.kid === header.kid && k.kty === 'RSA');
  if (!jwk) return null;
  const pub = crypto.createPublicKey({ key: { kty: 'RSA', n: jwk.n, e: jwk.e }, format: 'jwk' });
  const sig = Buffer.from(sig64.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${h64}.${p64}`), pub, sig);
  if (!ok) return null;
  const claims = b64urlJson(p64);
  const now = Math.floor(Date.now() / 1000);
  if (claims.exp && claims.exp < now) return null;
  // Signature (realm JWKS) proves authenticity; iss only needs to be this
  // realm. The issuer host follows the exchange request (in-cluster URL in
  // production, public URL when proxied), so match the realm path only.
  if (typeof claims.iss !== 'string' || !claims.iss.endsWith(`/realms/${KEYCLOAK_REALM}`)) return null;
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes('beckcloud-web')) return null;
  return claims;
}

// ---------------------------------------------------------------------------
// MFA helpers (card 99ba8835 — self-service TOTP/WebAuthn via Keycloak)
//
// Keycloak 26 removed the legacy Account REST API (verified live: /realms/*/
// account/* 401s with a valid user token), so self-service factors go through
// Keycloak's *hosted* required-action screens (kc_action=CONFIGURE_TOTP /
// webauthn-register on the browser login) — QR display, code verification and
// WebAuthn ceremony are all Keycloak-native. Listing/removal uses the Admin
// REST credentials API, the supported server-side equivalent.
// The realm's browser flow (Browser - Conditional OTP → OTP Form REQUIRED)
// then prompts enrolled factors at login without further configuration.
// ---------------------------------------------------------------------------
const MFA_FACTOR_TYPES = ['otp', 'webauthn', 'webauthn-passwordless'];
const MFA_FACTOR_LABELS = { otp: 'Authenticator app (TOTP)', webauthn: 'Security key (WebAuthn)', 'webauthn-passwordless': 'Passkey' };

function appOrigin(req) {
  return WEB_PUBLIC_ORIGIN || `${req.protocol}://${req.get('host')}`;
}

// Keycloak credentials list may include secretData; never pass objects through
// to the browser — map to the allow-listed public fields only.
function publicFactor(c) {
  return {
    id: c.id,
    type: c.type,
    label: c.userLabel || MFA_FACTOR_LABELS[c.type] || c.type,
    createdAt: c.createdDate ? new Date(c.createdDate).toISOString() : null,
  };
}

async function listMfaFactors(username) {
  const userId = await keycloakUserIdByUsername(username);
  const creds = await keycloakAdminAPI(`/admin/realms/${KEYCLOAK_REALM}/users/${userId}/credentials`);
  const factors = (Array.isArray(creds) ? creds : [])
    .filter((c) => MFA_FACTOR_TYPES.includes(c.type))
    .map(publicFactor);
  return { userId, factors };
}

// Browser-flow auth request that triggers a Keycloak required action
// (enrollment screens) and lands back at the profile page when done.
function mfaEnrollUrl(req, kind) {
  const kcAction = kind === 'webauthn' ? 'webauthn-register' : 'CONFIGURE_TOTP';
  const params = new URLSearchParams({
    client_id: 'beckcloud-web',
    redirect_uri: `${appOrigin(req)}/profile`,
    response_type: 'code',
    scope: 'openid',
    state: crypto.randomBytes(16).toString('hex'),
    kc_action: kcAction,
  });
  return `${KEYCLOAK_PUBLIC_URL}/realms/${KEYCLOAK_REALM}/protocol/openid-connect/auth?${params}`;
}

// Resolve the session user (shared by ROPC login and the MFA OIDC callback).
// Keycloak's user-list endpoint returns a brief representation with empty
// realm_access for LDAP-federated users, so resolve real roles explicitly.
async function resolveSessionUser(username) {
  const admTok = await getKeycloakAdminToken();
  const userResp = await fetch(`${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users?username=${encodeURIComponent(username)}`, {
    headers: { Authorization: `Bearer ${admTok}` },
  });
  if (!userResp.ok) {
    const body = await userResp.text().catch(() => '');
    console.error(`admin user lookup HTTP ${userResp.status}: ${body.slice(0, 160)}`);
    throw new Error('User lookup failed');
  }
  const users = await userResp.json();
  if (!Array.isArray(users) || !users.length) return null;
  const user = users[0];
  let realmRoles = (user.realm_access && user.realm_access.roles) || [];
  try {
    const rm = await fetch(`${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users/${user.id}/role-mappings/realm`, {
      headers: { Authorization: `Bearer ${admTok}` },
    });
    if (rm.ok) realmRoles = (await rm.json()).map((r) => r.name);
  } catch { /* fall back to brief rep roles */ }
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    realm_access: { ...(user.realm_access || {}), roles: realmRoles },
    resource_access: user.resource_access || {},
  };
}

// Verify a user's current password without changing anything: ROPC against the
// beckcloud-web client, same grant portal login uses.
async function verifyUserPassword(username, password) {
  const resp = await fetch(`${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: 'beckcloud-web',
      username,
      password,
    }),
  });
  return resp.ok;
}

// ---------------------------------------------------------------------------
// Directus Helper (ticket data store)
// ---------------------------------------------------------------------------
// Token resolution order: static DIRECTUS_TOKEN (legacy) > login session from
// DIRECTUS_EMAIL/DIRECTUS_PASSWORD, auto-refreshed on 401 / near expiry.
let directusSession = { token: null, expiresAt: 0 };
async function directusLogin() {
  if (!DIRECTUS_EMAIL || !DIRECTUS_PASSWORD) return null;
  if (directusSession.token && Date.now() < directusSession.expiresAt - 60000) {
    return directusSession.token;
  }
  const resp = await fetch(DIRECTUS_URL + '/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: DIRECTUS_EMAIL, password: DIRECTUS_PASSWORD }),
    signal: AbortSignal.timeout(10000),
  });
  if (!resp.ok) {
    const t = await resp.text().catch(() => '');
    throw new Error(`Directus login failed: ${resp.status} ${t.slice(0, 200)}`);
  }
  const data = await resp.json();
  directusSession = {
    token: data.data.access_token,
    expiresAt: Date.now() + (data.data.expires || 900000),
  };
  return directusSession.token;
}
async function directusRequestToken() {
  if (DIRECTUS_TOKEN) return DIRECTUS_TOKEN;
  return directusLogin();
}
async function directusFetch(directusPath, { method = 'GET', body, raw = false, timeoutMs = 15000 } = {}) {
  const run = async (token) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const opts = {
        method,
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
      };
      if (body !== undefined) {
        opts.headers['Content-Type'] = 'application/json';
        opts.body = JSON.stringify(body);
      }
      return await fetch(`${DIRECTUS_URL}${directusPath}`, opts);
    } finally {
      clearTimeout(timer);
    }
  };
  let resp = await run(await directusRequestToken());
  // Session expired: refresh once and replay the request.
  if (resp.status === 401 && !DIRECTUS_TOKEN) {
    directusSession = { token: null, expiresAt: 0 };
    resp = await run(await directusLogin());
  }
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    const err = new Error(`Directus ${method} ${directusPath} -> ${resp.status}: ${text.slice(0, 300)}`);
    err.status = resp.status;
    throw err;
  }
  if (raw) return Buffer.from(await resp.arrayBuffer());
  if (resp.status === 204) return null;
  return await resp.json();
}

// ---------------------------------------------------------------------------
// Ticket notifications (email → smtp-relay). Fire-and-forget from request path.
// ---------------------------------------------------------------------------
let mailer = null;
function getMailer() {
  if (!mailer) {
    mailer = nodemailer.createTransport({ host: SMTP_HOST, port: SMTP_PORT, secure: false, tls: { rejectUnauthorized: false } });
  }
  return mailer;
}

function notifyAdminNewTicket(ticket, user) {
  const subject = `[BeckCloud Ticket ${ticket.number || ticket.id}] ${ticket.category} — ${ticket.severity}`;
  const text = [
    `New trouble ticket submitted.`,
    ``,
    `Ticket:    ${ticket.number || ticket.id}`,
    `Category:  ${ticket.category}`,
    `Severity:  ${ticket.severity}`,
    `Status:    ${ticket.status}`,
    `User:      ${user ? `${user.username} <${user.email || 'no-email'}>` : 'unknown'}`,
    `Opened:    ${ticket.created_at}`,
    ``,
    `Description:`,
    (ticket.description || '').slice(0, 4000),
    ``,
    `Admin: https://becklab.cloud/admin/`,
  ].join('\n');
  getMailer().sendMail({ from: SMTP_FROM, to: TICKET_NOTIFY_EMAIL, subject, text }).then(() => {
    console.log(`ticket-notify: emailed ${TICKET_NOTIFY_EMAIL} about ${ticket.number || ticket.id}`);
  }).catch((err) => {
    console.error(`ticket-notify: email failed: ${err.message}`);
  });
}

// ---------------------------------------------------------------------------
// Prometheus Helper
// ---------------------------------------------------------------------------
async function prometheusQuery(query) {
  const resp = await fetch(`${PROMETHEUS_URL}/api/v1/query?query=${encodeURIComponent(query)}`);
  if (!resp.ok) throw new Error(`Prometheus query failed: ${resp.status}`);
  return resp.json();
}

// ---------------------------------------------------------------------------
// Auth Middleware
// ---------------------------------------------------------------------------
function requireAdmin(req, res, next) {
  if (!req.session || !req.session.user) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const roles = req.session.user.realm_access?.roles || [];
  if (!roles.includes('beckcloud.admin')) {
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
}

function requireAuth(req, res, next) {
  if (!req.session || !req.session.user) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

// ---------------------------------------------------------------------------
// API Routes — Auth
// ---------------------------------------------------------------------------
app.post('/api/auth/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'username and password required' });
    }

    // Authenticate against Keycloak
    const resp = await fetch(`${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}/protocol/openid-connect/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'password',
        client_id: 'beckcloud-web',
        username,
        password,
      }),
    });

    if (resp.ok) {
      // Password-only account: ROPC succeeds, because the realm's direct
      // grant flow prompts for OTP once a credential is enrolled (verified
      // live on KC 26: enrolling TOTP makes ROPC without otp return
      // invalid_grant). Session proceeds with no factor prompt needed.
      const data = await resp.json();
      const sessionUser = await resolveSessionUser(username);
      if (!sessionUser) {
        return res.status(401).json({ error: 'User not found' });
      }
      req.session.user = sessionUser;
      appendAuditLine(`auth.login user=${username} ip=${req.ip || 'unknown'} at=${new Date().toISOString()}`);

      return res.json({
        status: 'success',
        result: {
          token: data.access_token,
          refresh_token: data.refresh_token,
          expires_in: data.expires_in,
        },
      });
    }

    // ROPC failed. Either the password is wrong or a factor is enrolled and
    // was missing from the grant. Distinguish the two: enrolled users get
    // handed to Keycloak's hosted login (Browser - Conditional OTP /
    // WebAuthn prompts for the enrolled factor); the auth code returns to
    // /api/auth/callback. Wrong passwords keep failing — inside Keycloak,
    // where the attempt is validated.
    try {
      const { factors } = await listMfaFactors(username);
      if (factors.length > 0) {
        const state = crypto.randomBytes(16).toString('hex');
        req.session.mfaOidc = { state, redirectUri: `${appOrigin(req)}/api/auth/callback`, at: Date.now() };
        const params = new URLSearchParams({
          client_id: 'beckcloud-web',
          redirect_uri: req.session.mfaOidc.redirectUri,
          response_type: 'code',
          scope: 'openid',
          state,
        });
        appendAuditLine(`auth.mfa_stepup user=${username} at=${new Date().toISOString()}`);
        return res.status(401).json({
          error: 'mfa_required',
          mfa: true,
          loginUrl: `${KEYCLOAK_PUBLIC_URL}/realms/${KEYCLOAK_REALM}/protocol/openid-connect/auth?${params}`,
        });
      }
    } catch (err) {
      // Never lock anyone out over a factor-listing hiccup, but say so loudly.
      console.error(`MFA factor check failed for ${username}: ${err.message}`);
    }
    appendAuditLine(`auth.login_failed user=${username} ip=${req.ip || 'unknown'} at=${new Date().toISOString()}`);
    return res.status(401).json({ error: 'Invalid credentials' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


// ---------------------------------------------------------------------------
// OIDC callback for MFA step-up logins (card 99ba8835)
//
// beckcloud-web is a public client (no secret, PKCE not enforced — verified
// live on KC 26.0). Code exchange + userinfo validate the tokens server-side
// before the app session is created, so a forged callback cannot mint one.
// ---------------------------------------------------------------------------
app.get('/api/auth/callback', async (req, res) => {
  try {
    const pending = req.session && req.session.mfaOidc;
    if (!pending || !req.query.code || req.query.state !== pending.state) {
      return res.status(400).send('Sign-in session expired or state mismatch. <a href="/portal">Back to sign-in</a>');
    }
    delete req.session.mfaOidc;

    const tokResp = await fetch(`${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}/protocol/openid-connect/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: 'beckcloud-web',
        code: String(req.query.code),
        redirect_uri: pending.redirectUri,
      }),
    });
    if (!tokResp.ok) return res.status(401).send('Token exchange failed. <a href="/portal">Back to sign-in</a>');
    const tokens = await tokResp.json();

    // Verify the id_token properly: RS256 signature against realm JWKS,
    // plus iss/aud/exp. (The realm's userinfo endpoint 401s for this public
    // client, so signature verification is the validation path.)
    const idTok = tokens.id_token;
    if (!idTok) return res.status(401).send('No id_token. <a href="/portal">Back to sign-in</a>');
    let claims = null;
    try {
      claims = verifyIdToken(idTok, await getKeycloakJwks());
    } catch (err) {
      console.error(`id_token verification failed: ${err.message}`);
    }
    if (!claims) return res.status(401).send('Session validation failed. <a href="/portal">Back to sign-in</a>');
    const username = claims.preferred_username || null;
    if (!username) return res.status(401).send('No user in session. <a href="/portal">Back to sign-in</a>');

    const sessionUser = await resolveSessionUser(username);
    if (!sessionUser) return res.status(401).send('User not found. <a href="/portal">Back to sign-in</a>');
    req.session.user = sessionUser;
    appendAuditLine(`auth.mfa_login user=${username} at=${new Date().toISOString()}`);
    res.redirect('/portal?mfa=1');
  } catch (err) {
    res.status(500).send('Sign-in failed. <a href="/portal">Back to sign-in</a>');
  }
});

app.post('/api/auth/logout', requireAuth, (req, res) => {
  appendAuditLine(`auth.logout user=${req.session.user.username} ip=${req.ip || 'unknown'} at=${new Date().toISOString()}`);
  req.session.destroy((err) => {
    if (err) return res.status(500).json({ error: 'Logout failed' });
    res.json({ status: 'success' });
  });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ status: 'success', result: req.session.user });
});

// ---------------------------------------------------------------------------
// API Routes — Users
// ---------------------------------------------------------------------------
app.get('/api/users', requireAdmin, async (req, res) => {
  try {
    // Fetch from LLDAP (source of truth)
    const data = await lldapGQL(
      '{ users { id email displayName firstName lastName groups { id displayName } createdAt } }'
    );
    res.json({ status: 'success', result: data.users || [] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/users', requireAdmin, async (req, res) => {
  try {
    const { username, email, firstName, lastName, password, groups } = req.body;

    // Create in LLDAP
    await lldapGQL(
      `mutation CreateUser($user: CreateUserInput!) {
        createUser(user: $user) { id email displayName }
      }`,
      { user: { id: username, email, displayName: `${firstName} ${lastName}`.trim(), firstName, lastName } }
    );

    // Set password in Keycloak
    const kcUsers = await keycloakAdminAPI(`/admin/realms/${KEYCLOAK_REALM}/users?username=${encodeURIComponent(username)}`);
    if (kcUsers && kcUsers.length === 0) {
      // Create in Keycloak
      await keycloakAdminAPI(
        `/admin/realms/${KEYCLOAK_REALM}/users`,
        'POST',
        { username, email, enabled: true, emailVerified: false, firstName, lastName, credentials: [{ type: 'password', value: password }] }
      );
    }

    // Add to groups
    if (groups) {
      const allGroups = await lldapGQL('{ groups { id displayName } }');
      for (const groupId of groups) {
        await lldapGQL(
          `mutation AddUserToGroup($userId: String!, $groupId: Int!) {
            addUserToGroup(userId: $userId, groupId: $groupId) { ok }
          }`,
          { userId: username, groupId: parseInt(groupId) }
        );
      }
    }

    res.status(201).json({ status: 'success', result: { username, email } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/users/:username', requireAdmin, async (req, res) => {
  try {
    const { firstName, lastName, email, groups, enabled } = req.body;
    // Update LLDAP user (deployed LLDAP returns Success for updateUser)
    await lldapUpdateUser({ id: req.params.username, email, firstName, lastName });
    if (groups) {
      const allGroups = await lldapGQL('{ groups { id displayName } }');
      for (const groupId of groups) {
        await lldapGQL(
          `mutation AddUserToGroup($userId: String!, $groupId: Int!) {
            addUserToGroup(userId: $userId, groupId: $groupId) { ok }
          }`,
          { userId: req.params.username, groupId: parseInt(groupId) }
        );
      }
    }
    // Reflect admin edits in Keycloak without waiting for the (disabled)
    // scheduled LDAP sync.
    await keycloakRefreshFromLDAP();
    res.json({ status: 'success', result: req.params.username });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/users/:username', requireAdmin, async (req, res) => {
  try {
    await keycloakAdminAPI(`/admin/realms/${KEYCLOAK_REALM}/users`, 'DELETE', { username: req.params.username });
    res.json({ status: 'success', result: req.params.username });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// API Routes — Keycloak Users (for admin panel)
// ---------------------------------------------------------------------------
app.get('/api/users/keycloak', requireAdmin, async (req, res) => {
  try {
    const kcUsers = await keycloakAdminAPI(`/admin/realms/${KEYCLOAK_REALM}/users`);
    // Enrich with Keycloak-specific data
    const enriched = [];
    for (const user of (kcUsers || [])) {
      const rolesResp = await keycloakAdminAPI(`/admin/realms/${KEYCLOAK_REALM}/users/${user.id}/role-mappings/realm`);
      const roles = (rolesResp || []).map(r => r.name);
      enriched.push({
        id: user.id,
        username: user.username,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        enabled: user.enabled,
        roles,
        lastLogin: user.lastLogin,
      });
    }
    res.json({ status: 'success', result: enriched });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// API Routes — Groups
// ---------------------------------------------------------------------------
app.get('/api/groups', requireAdmin, async (req, res) => {
  try {
    // Deployed LLDAP Group fields: id displayName creationDate users (no description/memberCount).
    const data = await lldapGQL('{ groups { id displayName creationDate users { id } } }');
    const groups = (data.groups || []).map((g) => ({
      id: g.id,
      displayName: g.displayName,
      description: '',
      memberCount: (g.users || []).length,
      createdAt: g.creationDate,
    }));
    res.json({ status: 'success', result: groups });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/groups', requireAdmin, async (req, res) => {
  try {
    const { name, description } = req.body;
    await lldapGQL(
      `mutation CreateGroup($group: CreateGroupInput!) {
        createGroup(group: $group) { id displayName }
      }`,
      { group: { id: name.toLowerCase().replace(/\s+/g, '-'), displayName: name, description } }
    );
    res.status(201).json({ status: 'success' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// API Routes — Service Health
// ---------------------------------------------------------------------------
app.get('/api/health/services', requireAdmin, async (req, res) => {
  try {
    const services = [
      { name: 'Keycloak', url: KEYCLOAK_URL, path: '/admin/realms/homelab' },
      { name: 'LLDAP', url: LLDAP_URL, path: '/api/users' },
      { name: 'Directus', url: DIRECTUS_URL, path: '/health' },
      { name: 'Prometheus', url: PROMETHEUS_URL, path: '/api/v1/status' },
      { name: 'Traefik', url: 'http://traefik.traefik.svc.cluster.local:8080', path: '/ping' },
      { name: 'Cilium', url: 'http://cilium-agent.cilium.svc.cluster.local:9876', path: '/healthz' },
      { name: 'Velero', url: 'http://velero-velero.svc.cluster.local:8085', path: '/api/v1' },
      { name: 'MinIO', url: 'http://minio.velero.svc.cluster.local:9000', path: '/minio/health/live' },
    ];

    const results = await Promise.all(
      services.map(async (svc) => {
        try {
          const resp = await fetch(`${svc.url}${svc.path}`, { timeout: 5000 });
          return { ...svc, healthy: resp.ok, statusCode: resp.status };
        } catch {
          return { ...svc, healthy: false };
        }
      })
    );

    res.json({ status: 'success', result: results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// API Routes — Certificates
// ---------------------------------------------------------------------------
app.get('/api/health/certs', requireAdmin, async (req, res) => {
  try {
    // Query cert-manager for cert statuses via Prometheus
    const certs = await prometheusQuery('cert_manager_certificate_not_after{status="ready"}');
    const results = (certs.data?.result || []).map(r => {
      const certName = r.metric.certificate || 'unknown';
      const epoch = parseFloat(r.value[1]);
      const expiry = new Date(epoch * 1000).toISOString();
      const daysLeft = Math.ceil((epoch * 1000 - Date.now()) / (1000 * 60 * 60 * 24));
      return {
        name: certName,
        expiry,
        daysRemaining: daysLeft,
        healthy: daysLeft > 30,
      };
    });
    res.json({ status: 'success', result: results });
  } catch (err) {
    res.json({ status: 'success', result: [] });
  }
});

// ---------------------------------------------------------------------------
// API Routes — Dashboard Summary
// ---------------------------------------------------------------------------
app.get('/api/dashboard/summary', requireAdmin, async (req, res) => {
  try {
    const [nodes, pods, services, backups] = await Promise.all([
      prometheusQuery('count(kube_node_status_condition{condition="Ready",status="true"})'),
      prometheusQuery('count(kube_pod_status_phase{phase="Running"})'),
      prometheusQuery('count(kube_deployment_status_replicas_available)') || { data: { result: [] } },
      prometheusQuery('velero_backup_status_phase{phase="Completed"}') || { data: { result: [] } },
    ]);

    res.json({
      status: 'success',
      result: {
        readyNodes: parseInt(nodes.data?.result?.[0]?.value?.[1] || 0),
        runningPods: parseInt(pods.data?.result?.[0]?.value?.[1] || 0),
        availableServices: parseInt(services.data?.result?.[0]?.value?.[1] || 0),
        completedBackups: (backups.data?.result || []).length,
      },
    });
  } catch (err) {
    res.json({ status: 'success', result: { readyNodes: 0, runningPods: 0, availableServices: 0, completedBackups: 0 } });
  }
});

// ---------------------------------------------------------------------------
// API Routes — Backup Status
// ---------------------------------------------------------------------------
app.get('/api/backup/status', requireAdmin, async (req, res) => {
  try {
    const backups = await prometheusQuery('velero_backup_info{status="Completed"}');
    const latest = await prometheusQuery('velero_backup_timestamp{status="Completed"}');

    const result = (backups.data?.result || []).map(r => {
      const name = r.label_name || r.backup || 'unknown';
      return { name, completed: true };
    });

    res.json({ status: 'success', result: { backups: result, total: result.length } });
  } catch (err) {
    res.json({ status: 'success', result: { backups: [], total: 0 } });
  }
});

// ---------------------------------------------------------------------------
// API Routes — Audit Log
// ---------------------------------------------------------------------------
app.get('/api/audit', requireAdmin, async (req, res) => {
  try {
    // Read audit log from mounted volume or generate from Keycloak events
    const logPath = '/var/log/beckcloud/audit.log';
    if (fs.existsSync(logPath)) {
      const entries = fs.readFileSync(logPath, 'utf8').split('\n').filter(Boolean).slice(-100);
      res.json({ status: 'success', result: entries.reverse() });
    } else {
      res.json({ status: 'success', result: [] });
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// API Routes — User Profile (self-service, card 3a00ff0b)
//
// Profile writes go to LLDAP (source of truth) and are then pushed into
// Keycloak via a storage sync; password changes go through Keycloak (current
// password verified with the portal's own ROPC grant, new password applied
// with the Admin API, which propagates over the WRITABLE LDAP federation).
// ---------------------------------------------------------------------------
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function profilePayload(user, lldapUser) {
  const src = lldapUser || {};
  const firstName = src.firstName ?? user.firstName ?? '';
  const lastName = src.lastName ?? user.lastName ?? '';
  const displayName = src.displayName || `${firstName} ${lastName}`.trim();
  return {
    id: user.id,
    username: user.username,
    email: src.email || user.email || '',
    firstName,
    lastName,
    displayName,
    avatarUrl: avatarExists(user.username) ? `/avatars/${encodeURIComponent(user.username)}` : null,
    roles: user.realm_access?.roles || [],
  };
}

app.get('/api/profile', requireAuth, async (req, res) => {
  try {
    const lldapUser = await lldapGetUser(req.session.user.username).catch(() => null);
    res.json({ status: 'success', result: profilePayload(req.session.user, lldapUser) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/profile', requireAuth, async (req, res) => {
  try {
    const username = req.session.user.username;
    const { firstName, lastName, email, displayName } = req.body || {};

    if (email !== undefined && !EMAIL_RE.test(String(email).trim())) {
      return res.status(400).json({ error: 'Invalid email address' });
    }
    for (const [field, value] of Object.entries({ firstName, lastName, displayName })) {
      if (value !== undefined && String(value).length > 100) {
        return res.status(400).json({ error: `${field} must be 100 characters or fewer` });
      }
    }

    const current = await lldapGetUser(username);
    if (!current) return res.status(404).json({ error: 'User not found in directory' });

    const update = { id: username };
    if (firstName !== undefined) update.firstName = String(firstName).trim();
    if (lastName !== undefined) update.lastName = String(lastName).trim();
    if (email !== undefined) update.email = String(email).trim().toLowerCase();

    // Display name: explicit value wins; otherwise keep it in sync when the
    // stored display name still mirrors "First Last".
    const nextFirst = update.firstName ?? current.firstName ?? '';
    const nextLast = update.lastName ?? current.lastName ?? '';
    const derivedOld = `${current.firstName || ''} ${current.lastName || ''}`.trim();
    if (displayName !== undefined) {
      const trimmed = String(displayName).trim();
      if (trimmed) update.displayName = trimmed;
    } else if ((update.firstName !== undefined || update.lastName !== undefined)
      && (!current.displayName || current.displayName === derivedOld || current.displayName === username)) {
      update.displayName = `${nextFirst} ${nextLast}`.trim();
    }

    await lldapUpdateUser(update);
    // Reflect the change in Keycloak now instead of on the next (disabled)
    // scheduled sync.
    await keycloakRefreshFromLDAP();

    // Keep the session representation fresh.
    if (update.firstName !== undefined) req.session.user.firstName = update.firstName;
    if (update.lastName !== undefined) req.session.user.lastName = update.lastName;
    if (update.email !== undefined) req.session.user.email = update.email;

    appendAuditLine(`profile.update user=${username} fields=${Object.keys(update).filter((k) => k !== 'id').join(',')}`);

    const refreshed = await lldapGetUser(username).catch(() => null);
    res.json({ status: 'success', result: profilePayload(req.session.user, refreshed) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Self-service password change (Keycloak-backed; card 3a00ff0b).
// Verifies the current password with the portal's ROPC grant, then applies
// the new one through the Keycloak Admin API (propagated to LLDAP through the
// WRITABLE LDAP federation, verified live on the homelab realm).
app.post('/api/profile/password', requireAuth, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'currentPassword and newPassword are required' });
    }
    if (String(newPassword).length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters' });
    }
    if (String(currentPassword) === String(newPassword)) {
      return res.status(400).json({ error: 'New password must differ from the current password' });
    }

    const username = req.session.user.username;
    const ok = await verifyUserPassword(username, String(currentPassword));
    if (!ok) return res.status(401).json({ error: 'Current password is incorrect' });

    const userId = await keycloakUserIdByUsername(username);
    await keycloakAdminAPI(`/admin/realms/${KEYCLOAK_REALM}/users/${userId}/reset-password`, 'PUT', {
      type: 'password',
      value: String(newPassword),
      temporary: false,
    });

    appendAuditLine(`profile.password user=${username} at=${new Date().toISOString()}`);
    res.json({ status: 'success', result: { changed: true } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// API Routes — User Groups (for profile page)
// ---------------------------------------------------------------------------
app.get('/api/profile/groups', requireAuth, async (req, res) => {
  try {
    // Deployed LLDAP rejects users(filter:) and Group has no description — list and match client-side.
    const data = await lldapGQL('{ users { id groups { id displayName } } }');
    const user = (data?.users || []).find((u) => u.id === req.session.user.username);
    const groups = user?.groups || [];

    res.json({ status: 'success', result: groups });
  } catch (err) {
    res.json({ status: 'success', result: [] });
  }
});

// ---------------------------------------------------------------------------
// API Routes — Self-service group membership + accessible-services view
// (card b04d2a26). READ-ONLY roll-up of:
//   * LLDAP groups — source of truth for membership,
//   * Keycloak groups — what the SSO chain actually enforces after LDAP sync,
//   * the services each group unlocks — derived from the access-request
//     catalog so this view and the request forms can never disagree.
// ---------------------------------------------------------------------------
function servicesByGroupFromCatalog() {
  const map = {};
  for (const svc of ACCESS_SERVICE_CATALOG) {
    if (!svc.group) continue; // manual-provisioning services are not group-granted
    (map[svc.group] = map[svc.group] || []).push(svc);
  }
  return map;
}

app.get('/api/profile/access', requireAuth, async (req, res) => {
  try {
    const username = req.session.user.username;
    const sources = { lldap: 'ok', keycloak: 'ok' };

    // LLDAP: deployed fork has no users(filter:) arg — list users, match
    // client-side (same approach as /profile/groups above).
    let lldapNames = [];
    try {
      const data = await lldapGQL('{ users { id groups { id displayName } } }');
      const user = (data?.users || []).find((u) => u.id === username);
      lldapNames = [...new Set((user?.groups || []).map((g) => g.displayName).filter(Boolean))];
    } catch (err) {
      sources.lldap = `error: ${err.message}`;
    }

    // Keycloak: federated LDAP groups appear here once the LDAP group mapper
    // has synced; KC-only manual groups are included too.
    let kcNames = [];
    try {
      const userId = await keycloakUserIdByUsername(username);
      const rows = await keycloakAdminAPI(`/admin/realms/${KEYCLOAK_REALM}/users/${userId}/groups?first=0&max=500`);
      kcNames = [...new Set((Array.isArray(rows) ? rows : []).map((g) => g.name).filter(Boolean))];
    } catch (err) {
      sources.keycloak = `error: ${err.message}`;
    }

    if (sources.lldap !== 'ok' && sources.keycloak !== 'ok') {
      return res.status(502).json({ error: 'Group directory unavailable', sources });
    }

    const byGroup = servicesByGroupFromCatalog();
    const lldapSet = new Set(lldapNames);
    const kcSet = new Set(kcNames);
    const names = [...new Set([...lldapNames, ...kcNames])].sort((a, b) => a.localeCompare(b));

    const viaGroups = {};
    const groups = names.map((name) => {
      const services = (byGroup[name] || []).map((svc) => {
        (viaGroups[svc.key] = viaGroups[svc.key] || []).push(name);
        return { key: svc.key, label: svc.label, url: svc.url || null, description: svc.description || '' };
      });
      return {
        name,
        description: ACCESS_GROUP_DESCRIPTIONS[name] || null,
        inLldap: lldapSet.has(name),
        inKeycloak: kcSet.has(name),
        services,
      };
    });

    const services = Object.keys(viaGroups)
      .map((key) => {
        const svc = ACCESS_SERVICE_CATALOG.find((s) => s.key === key);
        return { key, label: svc.label, url: svc.url || null, description: svc.description || '', viaGroups: viaGroups[key] };
      })
      .sort((a, b) => a.label.localeCompare(b.label));

    res.json({ status: 'success', result: { username, groups, services, sources } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// Ticket Engine — Directus-backed (Trouble Ticket System, card 27045f44)
// ---------------------------------------------------------------------------
const TK = 'beckcloud_tickets';
const TK_COMMENTS = 'beckcloud_ticket_comments';
const TK_ATTACHMENTS = 'beckcloud_ticket_attachments';
const TICKET_ROLE_NAME = 'beckcloud-gateway';

const TICKET_STATUSES = ['open', 'in_progress', 'resolved', 'closed'];
// Admin-allowed transitions (card: open → in progress → resolved → closed, plus reopens)
const TICKET_TRANSITIONS = {
  open: ['in_progress'],
  in_progress: ['resolved'],
  resolved: ['closed', 'in_progress'],
  closed: ['in_progress'],
};
const TICKET_SEVERITIES = ['low', 'medium', 'high'];
const TICKET_CATEGORIES = {
  service_outage: 'Service Outage',
  account_access: 'Account / Access',
  billing: 'Billing',
  hardware: 'Hardware',
  network: 'Network',
  software: 'Software Issue',
  feature_request: 'Feature Request',
  other: 'Other',
};

function ticketPublicShape(row) {
  return {
    id: row.id,
    number: row.number,
    category: row.category,
    category_label: TICKET_CATEGORIES[row.category] || row.category,
    description: row.description,
    severity: row.severity,
    status: row.status,
    assignee: row.assignee || null,
    user_id: row.user_id,
    user_email: row.user_email,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function appendAuditLine(line) {
  try {
    const logPath = '/var/log/beckcloud/audit.log';
    if (fs.existsSync(path.dirname(logPath))) {
      fs.appendFileSync(logPath, `${new Date().toISOString()} ${line}\n`);
    }
  } catch { /* audit is best-effort */ }
}

// -- Schema bootstrap (idempotent; runs at startup and lazily on first use) --
const ticketSchema = {
  ready: false,
  lastAttempt: 0,
  async ensure() {
    if (this.ready) return true;
    if (Date.now() - this.lastAttempt < 30000) return false; // back off after failures
    this.lastAttempt = Date.now();
    if (!DIRECTUS_TOKEN && !(DIRECTUS_EMAIL && DIRECTUS_PASSWORD)) {
      console.warn('ticket-schema: DIRECTUS_TOKEN not configured, ticket API disabled');
      return false;
    }
    try {
      // Probe with a cheap read on an existing platform collection.
      await directusFetch('/server/info', { timeoutMs: 8000 });

      // Fast path: a DBA (or earlier bootstrap) already created the ticket
      // collections. The gateway role has data-plane grants only, so probing
      // /collections would 403 — verify readability of the data instead.
      try {
        await directusFetch(`/items/${TK}?limit=1`, { timeoutMs: 8000 });
        await directusFetch(`/items/${TK_COMMENTS}?limit=1`, { timeoutMs: 8000 });
        await directusFetch(`/items/${TK_ATTACHMENTS}?limit=1`, { timeoutMs: 8000 });
        this.ready = true;
        console.log('ticket-schema: existing Directus collections verified');
        return true;
      } catch (err) {
        if (err.status !== 404 && err.status !== 403) throw err;
        // else: fall through to creation (needs admin token)
      }

      // 1. Collections (create-if-missing)
      const defs = [
        {
          collection: TK,
          meta: { icon: 'support_agent', note: 'Trouble tickets (becklab.cloud support portal)', hidden: false },
          fields: [
            { field: 'id', type: 'uuid', meta: { interface: 'text', hidden: true, special: 'uuid' }, schema: { is_primary_key: true, default_value: '$GENERATE_UUID' } },
            { field: 'number', type: 'integer', meta: { interface: 'text', note: 'Human ticket number', sort: 1 }, schema: { unique: true } },
            { field: 'user_id', type: 'string', meta: { interface: 'text', note: 'Submitting username', sort: 2 }, schema: {} },
            { field: 'user_email', type: 'string', meta: { interface: 'text', hidden: true }, schema: {} },
            { field: 'category', type: 'string', meta: { interface: 'select_dropdown', options: TICKET_CATEGORIES, sort: 3 }, schema: {} },
            { field: 'description', type: 'text', meta: { interface: 'textarea', sort: 4 }, schema: {} },
            { field: 'severity', type: 'string', meta: { interface: 'select_dropdown', options: { low: 'Low', medium: 'Medium', high: 'High' }, default: 'medium', sort: 5 }, schema: { default_value: 'medium' } },
            { field: 'status', type: 'string', meta: { interface: 'select_status', options: TICKET_STATUSES, default: 'open', sort: 6 }, schema: { default_value: 'open' } },
            { field: 'assignee', type: 'string', meta: { interface: 'text', note: 'Assigned admin username', sort: 7 }, schema: {} },
            { field: 'created_at', type: 'timestamp', meta: { interface: 'datetime', sort: 8 }, schema: {} },
            { field: 'updated_at', type: 'timestamp', meta: { interface: 'datetime', sort: 9 }, schema: {} },
          ],
        },
        {
          collection: TK_COMMENTS,
          meta: { icon: 'forum', note: 'Ticket comments', hidden: true },
          fields: [
            { field: 'id', type: 'uuid', meta: { interface: 'text', hidden: true, special: 'uuid' }, schema: { is_primary_key: true, default_value: '$GENERATE_UUID' } },
            { field: 'ticket', type: 'uuid', meta: { interface: 'select-dropdown-m2o', sort: 1 }, schema: {} },
            { field: 'author', type: 'string', meta: { interface: 'text', sort: 2 }, schema: {} },
            { field: 'author_role', type: 'string', meta: { interface: 'text', sort: 3 }, schema: {} },
            { field: 'body', type: 'text', meta: { interface: 'textarea', sort: 4 }, schema: {} },
            { field: 'created_at', type: 'timestamp', meta: { interface: 'datetime', sort: 5 }, schema: {} },
          ],
        },
        {
          collection: TK_ATTACHMENTS,
          meta: { icon: 'attach_file', note: 'Ticket file attachments (files in directus_files)', hidden: true },
          fields: [
            { field: 'id', type: 'uuid', meta: { interface: 'text', hidden: true, special: 'uuid' }, schema: { is_primary_key: true, default_value: '$GENERATE_UUID' } },
            { field: 'ticket', type: 'uuid', meta: { interface: 'select-dropdown-m2o', sort: 1 }, schema: {} },
            { field: 'file', type: 'uuid', meta: { interface: 'file', sort: 2 }, schema: {} },
            { field: 'filename', type: 'string', meta: { interface: 'text', sort: 3 }, schema: {} },
            { field: 'size_bytes', type: 'integer', meta: { interface: 'text', sort: 4 }, schema: {} },
            { field: 'uploaded_by', type: 'string', meta: { interface: 'text', sort: 5 }, schema: {} },
            { field: 'created_at', type: 'timestamp', meta: { interface: 'datetime', sort: 6 }, schema: {} },
          ],
        },
      ];

      const existing = await directusFetch('/collections', { timeoutMs: 8000 });
      const existingNames = new Set((existing.data || []).map(c => c.collection));
      for (const def of defs) {
        if (!existingNames.has(def.collection)) {
          // Directus 10.1+ creates the table + fields atomically when `fields` is included.
          await directusFetch('/collections', { method: 'POST', body: { collection: def.collection, meta: def.meta, schema: {}, fields: def.fields } });
          console.log(`ticket-schema: created collection ${def.collection}`);
        }
      }
      // Relations for the M2O columns
      const existingRels = await directusFetch('/relations', { timeoutMs: 8000 });
      const relKeys = new Set((existingRels.data || []).map(r => `${r.collection}.${r.field}`));
      for (const rel of [
        { collection: TK_COMMENTS, field: 'ticket', related: TK },
        { collection: TK_ATTACHMENTS, field: 'ticket', related: TK },
        { collection: TK_ATTACHMENTS, field: 'file', related: 'directus_files' },
      ]) {
        if (!relKeys.has(`${rel.collection}.${rel.field}`)) {
          await directusFetch('/relations', {
            method: 'POST',
            body: { collection: rel.collection, field: rel.field, related_collection: rel.related, meta: { one_field: null }, schema: { on_delete: 'SET NULL' } },
          });
          console.log(`ticket-schema: relation ${rel.collection}.${rel.field} -> ${rel.related}`);
        }
      }

      // 2. Scoped role for this gateway app
      const roles = await directusFetch('/roles', { timeoutMs: 8000 });
      let role = (roles.data || []).find(r => r.name === TICKET_ROLE_NAME);
      if (!role) {
        const created = await directusFetch('/roles', { method: 'POST', body: { name: TICKET_ROLE_NAME, icon: 'api', admin_app: false } });
        role = created.data;
        console.log(`ticket-schema: created role ${TICKET_ROLE_NAME}`);
      }
      const perms = await directusFetch(`/permissions?filter[role][_eq]=${role.id}&limit=-1`, { timeoutMs: 8000 });
      const permKeys = new Set((perms.data || []).map(p => `${p.collection}|${p.action}`));
      const wanted = [
        ...['create', 'read', 'update'].map(a => [TK, a]),
        ...['create', 'read', 'update'].map(a => [TK_COMMENTS, a]),
        ...['create', 'read', 'update'].map(a => [TK_ATTACHMENTS, a]),
        ...['create', 'read', 'update', 'delete'].map(a => ['directus_files', a]),
      ];
      for (const [collection, action] of wanted) {
        if (!permKeys.has(`${collection}|${action}`)) {
          await directusFetch('/permissions', { method: 'POST', body: { role: role.id, collection, action, permissions: {} } });
        }
      }

      // 3. Migrate legacy tickets.json once (best-effort)
      await this.migrateLegacy();

      this.ready = true;
      console.log('ticket-schema: Directus ticket store ready');
      return true;
    } catch (err) {
      console.error(`ticket-schema: bootstrap failed: ${err.message}`);
      return false;
    }
  },

  async migrateLegacy() {
    try {
      const legacyPath = '/var/lib/beckcloud/tickets.json';
      if (!fs.existsSync(legacyPath)) return;
      const legacy = JSON.parse(fs.readFileSync(legacyPath, 'utf8'));
      if (!Array.isArray(legacy) || legacy.length === 0) return;
      const existing = await directusFetch(`/items/${TK}?fields=id&limit=-1`);
      if ((existing.data || []).length > 0) return; // only migrate into an empty store
      let moved = 0;
      for (const t of legacy) {
        const sev = t.priority === 'urgent' ? 'high' : (t.priority === 'low' ? 'low' : 'medium');
        const st = t.status === 'new' ? 'open' : (TICKET_STATUSES.includes(t.status) ? t.status : 'closed');
        await directusFetch(`/items/${TK}`, {
          method: 'POST',
          body: [{
            user_id: t.userId || 'migrated',
            user_email: '',
            category: 'other',
            description: [t.title, t.description].filter(Boolean).join(' — '),
            severity: sev,
            status: st,
            created_at: t.createdAt || new Date().toISOString(),
            updated_at: t.updatedAt || t.createdAt || new Date().toISOString(),
          }],
        });
        moved++;
      }
      if (moved) {
        fs.renameSync(legacyPath, `${legacyPath}.migrated`);
        console.log(`ticket-schema: migrated ${moved} legacy tickets.json rows into Directus`);
      }
    } catch (err) {
      console.error(`ticket-schema: legacy migration skipped: ${err.message}`);
    }
  },
};

async function ticketNumber() {
  // Human-readable number starting at 1001; unique constraint + retry covers races.
  for (let attempt = 0; attempt < 5; attempt++) {
    const top = await directusFetch(`/items/${TK}?fields=number&sort=-number&limit=1`);
    const max = (top.data && top.data[0] && top.data[0].number) || 1000;
    return max + 1;
  }
  throw new Error('could not allocate ticket number');
}

async function createTicket(user, { category, description, severity, attachments = [] }) {
  const now = new Date().toISOString();
  const row = {
    user_id: user.username,
    user_email: user.email || '',
    category: TICKET_CATEGORIES[category] ? category : 'other',
    description: String(description).slice(0, 20000),
    severity: TICKET_SEVERITIES.includes(severity) ? severity : 'medium',
    status: 'open',
    created_at: now,
    updated_at: now,
  };
  // Allocate number and insert; retry if the unique constraint races.
  for (let attempt = 0; attempt < 3; attempt++) {
    row.number = await ticketNumber();
    try {
      const created = await directusFetch(`/items/${TK}`, { method: 'POST', body: [row] });
      const ticket = created.data[0];
      // Attachments: [{name, type, data(base64)}]
      for (const att of attachments) {
        const buf = Buffer.from(att.data, 'base64');
        const fd = new FormData();
        fd.append('title', att.name || 'attachment');
        fd.append('filename', att.name || 'attachment');
        fd.append('content', new Blob([buf], { type: att.type || 'application/octet-stream' }), att.name || 'attachment');
        const gwTok = await directusRequestToken();
        const resp = await fetch(`${DIRECTUS_URL}/files`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${gwTok}` },
          body: fd,
          signal: AbortSignal.timeout(30000),
        });
        if (!resp.ok) throw new Error(`Directus file upload failed: ${resp.status} ${(await resp.text()).slice(0, 200)}`);
        const fileRec = (await resp.json()).data;
        await directusFetch(`/items/${TK_ATTACHMENTS}`, {
          method: 'POST',
          body: [{ ticket: ticket.id, file: fileRec.id, filename: att.name || 'attachment', size_bytes: buf.length, uploaded_by: user.username, created_at: new Date().toISOString() }],
        });
      }
      return ticket;
    } catch (err) {
      if (err.status === 400 && /unique|violat/i.test(err.message) && attempt < 2) continue;
      throw err;
    }
  }
}

async function getTicketForUser(ticketId, user, { isAdmin = false } = {}) {
  const resp = await directusFetch(`/items/${TK}/${encodeURIComponent(ticketId)}`);
  const ticket = resp.data;
  if (!ticket) throw Object.assign(new Error('Not found'), { status: 404 });
  if (!isAdmin && ticket.user_id !== user.username) throw Object.assign(new Error('Forbidden'), { status: 403 });
  return ticket;
}

// ---------------------------------------------------------------------------
// API Routes — User Tickets (for profile page)
// ---------------------------------------------------------------------------
const ticketBodyParser = express.json({ limit: TICKET_JSON_LIMIT });

app.get('/api/profile/tickets', requireAuth, async (req, res) => {
  try {
    if (!(await ticketSchema.ensure())) return res.status(503).json({ error: 'Ticket store unavailable' });
    const q = new URLSearchParams({
      'filter[user_id][_eq]': req.session.user.username,
      'fields': 'id,number,category,severity,status,assignee,created_at,updated_at',
      'sort': '-created_at',
      'limit': '-1',
    });
    const resp = await directusFetch(`/items/${TK}?${q}`);
    res.json({ status: 'success', result: (resp.data || []).map(r => ({ ...ticketPublicShape(r), description: undefined })) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/profile/tickets/:id', requireAuth, async (req, res) => {
  try {
    if (!(await ticketSchema.ensure())) return res.status(503).json({ error: 'Ticket store unavailable' });
    const ticket = await getTicketForUser(req.params.id, req.session.user);
    const [comments, attachments] = await Promise.all([
      directusFetch(`/items/${TK_COMMENTS}?filter[ticket][_eq]=${encodeURIComponent(ticket.id)}&sort=created_at&limit=-1`),
      directusFetch(`/items/${TK_ATTACHMENTS}?filter[ticket][_eq]=${encodeURIComponent(ticket.id)}&fields=id,filename,size_bytes,created_at&sort=created_at&limit=-1`),
    ]);
    res.json({
      status: 'success',
      result: {
        ...ticketPublicShape(ticket),
        comments: comments.data || [],
        attachments: (attachments.data || []).map(a => ({ ...a, url: `/api/profile/tickets/${ticket.id}/attachments/${a.id}` })),
      },
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

app.post('/api/profile/ticket', requireAuth, ticketBodyParser, async (req, res) => {
  try {
    if (!(await ticketSchema.ensure())) return res.status(503).json({ error: 'Ticket store unavailable' });
    const { category, description, severity, attachments } = req.body || {};
    if (!description || !String(description).trim()) {
      return res.status(400).json({ error: 'description is required' });
    }
    if (!category || !TICKET_CATEGORIES[category]) {
      return res.status(400).json({ error: `category must be one of: ${Object.keys(TICKET_CATEGORIES).join(', ')}` });
    }
    if (!TICKET_SEVERITIES.includes(severity)) {
      return res.status(400).json({ error: `severity must be one of: ${TICKET_SEVERITIES.join(', ')}` });
    }
    let atts = Array.isArray(attachments) ? attachments.slice(0, TICKET_MAX_ATTACHMENTS) : [];
    let total = 0;
    for (const a of atts) {
      const size = Math.floor(((a.data || '').length * 3) / 4);
      total += size;
      if (total > TICKET_MAX_ATTACHMENT_BYTES) {
        return res.status(413).json({ error: 'Total attachment size exceeds the 10 MiB limit' });
      }
    }
    const ticket = await createTicket(req.session.user, { category, description, severity, attachments: atts });
    appendAuditLine(`ticket.create user=${req.session.user.username} id=${ticket.id} number=${ticket.number} attachments=${atts.length}`);
    notifyAdminNewTicket(ticket, req.session.user); // async; never blocks the response
    res.status(201).json({ status: 'success', result: ticketPublicShape(ticket) });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

app.post('/api/profile/tickets/:id/comments', requireAuth, async (req, res) => {
  try {
    if (!(await ticketSchema.ensure())) return res.status(503).json({ error: 'Ticket store unavailable' });
    const ticket = await getTicketForUser(req.params.id, req.session.user);
    const body = String((req.body || {}).body || '').trim();
    if (!body) return res.status(400).json({ error: 'body is required' });
    const now = new Date().toISOString();
    const created = await directusFetch(`/items/${TK_COMMENTS}`, {
      method: 'POST',
      body: [{ ticket: ticket.id, author: req.session.user.username, author_role: 'user', body: body.slice(0, 10000), created_at: now }],
    });
    await directusFetch(`/items/${TK}/${ticket.id}`, { method: 'PATCH', body: { updated_at: now } });
    res.status(201).json({ status: 'success', result: created.data[0] });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

async function serveTicketAttachment(req, res, { isAdmin }) {
  try {
    const ticket = await getTicketForUser(req.params.id, req.session.user, { isAdmin });
    const attResp = await directusFetch(`/items/${TK_ATTACHMENTS}/${encodeURIComponent(req.params.attId)}?fields=id,ticket,file,filename,size_bytes`);
    const att = attResp.data;
    if (!att || att.ticket !== ticket.id) return res.status(404).json({ error: 'Attachment not found' });
    const buf = await directusFetch(`/assets/${encodeURIComponent(att.file)}`, { raw: true, timeoutMs: 60000 });
    const safe = String(att.filename || 'attachment').replace(/["\\\r\n]/g, '_');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', buf.length);
    res.setHeader('Content-Disposition', `attachment; filename="${safe}"`);
    res.send(buf);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
}

app.get('/api/profile/tickets/:id/attachments/:attId', requireAuth, (req, res) => serveTicketAttachment(req, res, { isAdmin: false }));


// ---------------------------------------------------------------------------
// API Routes — User Sessions (for profile page)
// ---------------------------------------------------------------------------
app.get('/api/profile/sessions', requireAuth, (req, res) => {
  // Return session info
  res.json({
    status: 'success',
    result: {
      current: {
        id: req.sessionID,
        createdAt: req.session.createdAt ? new Date(req.session.createdAt).toISOString() : new Date().toISOString(),
        ip: req.ip,
        userAgent: req.headers['user-agent'] || 'unknown',
      },
    },
  });
});

// ---------------------------------------------------------------------------
// API Routes — Security (for profile page)
//
// twoFactorEnabled comes from the credential list (KC26); the user-list `totp`
// flag is never set for federated users and silently reported false.
// ---------------------------------------------------------------------------
app.get('/api/profile/security', requireAuth, async (req, res) => {
  try {
    const kcUsers = await keycloakAdminAPI(`/admin/realms/${KEYCLOAK_REALM}/users?username=${encodeURIComponent(req.session.user.username)}`);
    const kcUser = kcUsers[0];
    const { factors } = await listMfaFactors(req.session.user.username);

    res.json({
      status: 'success',
      result: {
        twoFactorEnabled: factors.length > 0,
        passwordLastChanged: kcUser?.lastPasswordReset || null,
        loginFailureCount: kcUser?.failureCount || 0,
      },
    });
  } catch (err) {
    res.json({ status: 'success', result: { twoFactorEnabled: false, passwordLastChanged: null, loginFailureCount: 0 } });
  }
});

// ---------------------------------------------------------------------------
// API Routes — MFA factors (card 99ba8835)
//
// Enroll = redirect the browser to Keycloak's hosted required-action screens
// (QR + verified code / WebAuthn ceremony, all Keycloak-native). List/remove
// = Admin REST credentials API. Keycloak 26 has no Account REST API.
// ---------------------------------------------------------------------------
app.get('/api/profile/mfa', requireAuth, async (req, res) => {
  try {
    const { factors } = await listMfaFactors(req.session.user.username);
    res.json({ status: 'success', result: { factors } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Start enrollment: respond with the Keycloak login URL carrying kc_action.
// The browser navigates there; the user re-authenticates (identity step-up)
// and Keycloak handles the entire ceremony, then returns to /profile.
app.post('/api/profile/mfa/enroll', requireAuth, (req, res) => {
  const kind = String((req.body || {}).kind || 'totp');
  if (!['totp', 'webauthn'].includes(kind)) {
    return res.status(400).json({ error: "kind must be 'totp' or 'webauthn'" });
  }
  appendAuditLine(`profile.mfa_enroll_start user=${req.session.user.username} kind=${kind} at=${new Date().toISOString()}`);
  res.json({ status: 'success', result: { url: mfaEnrollUrl(req, kind) } });
});

app.delete('/api/profile/mfa/:credentialId', requireAuth, async (req, res) => {
  try {
    const cid = String(req.params.credentialId || '');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cid)) {
      return res.status(400).json({ error: 'Invalid credential id' });
    }
    const username = req.session.user.username;
    const { userId, factors } = await listMfaFactors(username);
    // Ownership + type check: users may only remove their own MFA factors.
    if (!factors.some((f) => f.id === cid)) {
      return res.status(404).json({ error: 'Factor not found' });
    }
    await keycloakAdminAPI(`/admin/realms/${KEYCLOAK_REALM}/users/${userId}/credentials/${cid}`, 'DELETE');
    appendAuditLine(`profile.mfa_remove user=${username} credential=${cid} at=${new Date().toISOString()}`);
    res.json({ status: 'success', result: { removed: true } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// API Routes — Linked accounts + activity log (card fc6903fa)
//
// Linked accounts: external identities attached to the Keycloak user —
//   * identity-provider links: GET admin users/{id}/federated-identity
//     (live-proven on KC 26.0: the SINGULAR path answers; the documented
//     plural one 404s on this build),
//   * configured external providers: GET admin identity-provider/instances
//     (26.x instance path; /identity-providers 404s here too),
//   * the LDAP federation (LLDAP) backing every homelab account: the user's
//     federationLink resolved against the realm's UserStorageProvider.
// Activity log: the Keycloak event store,
//   * user events   GET admin/realms/{r}/events?user={id}&type=…
//     (LOGIN / LOGIN_ERROR / LOGOUT / …; verified live: ROPC sign-ins DO emit
//     LOGIN, failed ones LOGIN_ERROR with an `error` field),
//   * admin events  GET admin/realms/{r}/admin-events?resource={id}
//     (UPDATE on users/{id}; ACTION on users/{id}/reset-password → password
//     changes; representation carries resourceType "USER", not a URN).
// The homelab realm ships with events DISABLED, so a one-time, idempotent
// realm PUT enables them with a 90-day retention before the first read.
// ---------------------------------------------------------------------------
let kcEventsEnabledCache = false;

async function ensureRealmEventsEnabled() {
  if (kcEventsEnabledCache) return;
  const realm = await keycloakAdminAPI(`/admin/realms/${KEYCLOAK_REALM}`);
  if (!realm) return;
  if (realm.eventsEnabled && realm.adminEventsEnabled && realm.adminEventsDetailsEnabled) {
    kcEventsEnabledCache = true;
    return;
  }
  await keycloakAdminAPI(`/admin/realms/${KEYCLOAK_REALM}`, 'PUT', {
    ...realm,
    eventsEnabled: true,
    adminEventsEnabled: true,
    adminEventsDetailsEnabled: true,
    eventsExpiration: realm.eventsExpiration && realm.eventsExpiration > 0 ? realm.eventsExpiration : 90 * 86400,
  });
  kcEventsEnabledCache = true;
  appendAuditLine(`events.enabled realm=${KEYCLOAK_REALM} at=${new Date().toISOString()}`);
}

// clientId → display name (for showing "signed in to <app>"); 60s cache.
let kcClientNames = { at: 0, map: {} };
async function clientDisplayName(clientId) {
  if (!clientId) return null;
  if (!Object.keys(kcClientNames.map).length || Date.now() - kcClientNames.at > 60000) {
    try {
      const clients = await keycloakAdminAPI(`/admin/realms/${KEYCLOAK_REALM}/clients?first=0&max=1000`);
      const map = {};
      for (const c of clients || []) map[c.clientId] = c.name || c.clientId;
      kcClientNames = { at: Date.now(), map };
    } catch { /* fall back to raw client ids */ }
  }
  return kcClientNames.map[clientId] || clientId;
}

// --- Activity log -----------------------------------------------------------
// Whitelisted user-event types (raw store also carries CODE_TO_TOKEN /
// REFRESH_TOKEN / identity-broker noise nobody wants on a personal log).
// Verified live: repeated type= params filter server-side; every type here
// must be a real EventType enum in KC 26.0 or the endpoint 500s (proven).
const ACTIVITY_USER_EVENT_TYPES = [
  'LOGIN', 'LOGIN_ERROR', 'LOGOUT', 'REGISTER',
  'RESET_PASSWORD', 'UPDATE_PASSWORD',
  'UPDATE_EMAIL', 'VERIFY_EMAIL',
  'REMOVE_TOTP', 'UPDATE_TOTP',
  'GRANT_CONSENT', 'REVOKE_GRANT',
  'SEND_RESET_PASSWORD', 'UPDATE_CONSENT',
];
const USER_EVENT_LABELS = {
  LOGIN: { label: 'Signed in', kind: 'login' },
  LOGOUT: { label: 'Signed out', kind: 'login' },
  LOGIN_ERROR: { label: 'Failed sign-in attempt', kind: 'error' },
  REGISTER: { label: 'Account registered', kind: 'account' },
  RESET_PASSWORD: { label: 'Password reset', kind: 'security' },
  UPDATE_PASSWORD: { label: 'Password changed', kind: 'security' },
  UPDATE_EMAIL: { label: 'Email address changed', kind: 'security' },
  VERIFY_EMAIL: { label: 'Email address verified', kind: 'security' },
  REMOVE_TOTP: { label: 'MFA credential removed', kind: 'security' },
  UPDATE_TOTP: { label: 'MFA credential updated', kind: 'security' },
  GRANT_CONSENT: { label: 'App access granted', kind: 'security' },
  REVOKE_GRANT: { label: 'App access revoked', kind: 'security' },
  SEND_RESET_PASSWORD: { label: 'Password reset email sent', kind: 'security' },
  UPDATE_CONSENT: { label: 'App access updated', kind: 'security' },
};
const KC_ERROR_REASONS = {
  invalid_user_credentials: 'invalid username or password',
  invalid_grant: 'sign-in attempt expired or was already used',
  invalid_code: 'invalid sign-in code',
  invalid_client: 'untrusted app credentials',
  revoked: 'session revoked',
};

function describeAdminEvent(e) {
  const path = String(e.resourcePath || '');
  const op = String(e.operationType || '');
  if (/\/reset-password$/.test(path)) return { label: 'Password changed', kind: 'security' };
  if (/\/credentials/.test(path)) return { label: 'Credential change (MFA / password)', kind: 'security' };
  if (e.resourceType === 'GROUP' || /\/groups/.test(path)) return { label: 'Group membership changed', kind: 'account' };
  if (e.resourceType === 'USER') {
    if (op === 'DELETE') return { label: 'Account deleted by administrator', kind: 'security' };
    if (op === 'CREATE') return { label: 'Account created by administrator', kind: 'account' };
    if (op === 'UPDATE') return { label: 'Account updated by administrator', kind: 'security' };
    return { label: `Administrator action (${op})`, kind: 'security' };
  }
  return { label: `${op} ${String(e.resourceType || 'resource').toLowerCase()} (administrator)`, kind: 'account' };
}

async function userActivityEvents(userId, limit) {
  const q = [`user=${encodeURIComponent(userId)}`]
    .concat(ACTIVITY_USER_EVENT_TYPES.map((t) => `type=${encodeURIComponent(t)}`))
    .concat([`first=0`, `max=${limit}`]).join('&');
  const rows = await keycloakAdminAPI(`/admin/realms/${KEYCLOAK_REALM}/events?${q}`);
  const out = [];
  for (const e of Array.isArray(rows) ? rows : []) {
    const meta = USER_EVENT_LABELS[e.type] || { label: String(e.type || 'Event').replace(/_/g, ' ').toLowerCase(), kind: 'account' };
    out.push({
      at: e.time ? new Date(e.time).toISOString() : null,
      label: meta.label,
      kind: meta.kind,
      client: await clientDisplayName(e.clientId),
      ip: e.ipAddress || null,
      reason: e.error ? (KC_ERROR_REASONS[e.error] || e.error) : null,
      source: 'keycloak-events',
    });
  }
  return out;
}

async function adminActivityEvents(userId, limit) {
  // resource= matches USER events exactly (users/{id}[/reset-password]).
  // Group-membership admin events land under the GROUP resource id and are
  // out of scope — in this deployment memberships change in LLDAP, not via
  // the Keycloak admin API.
  const rows = await keycloakAdminAPI(`/admin/realms/${KEYCLOAK_REALM}/admin-events?resource=${encodeURIComponent(userId)}&first=0&max=${limit}`);
  const out = [];
  for (const e of Array.isArray(rows) ? rows : []) {
    const meta = describeAdminEvent(e);
    out.push({
      at: e.time ? new Date(e.time).toISOString() : null,
      label: meta.label,
      kind: meta.kind,
      client: null,
      ip: (e.authDetails && e.authDetails.ipAddress) || null,
      reason: e.error || null,
      source: 'keycloak-admin-events',
    });
  }
  return out;
}

app.get('/api/profile/activity', requireAuth, async (req, res) => {
  try {
    const limit = Math.min(50, Math.max(5, parseInt(req.query.limit || '25', 10) || 25));
    const username = req.session.user.username;

    // Self-heal the realm setting once per process; failures must not block
    // reads of whatever is already stored.
    try { await ensureRealmEventsEnabled(); } catch (err) { console.error(`event-store enable failed: ${err.message}`); }

    const userId = await keycloakUserIdByUsername(username);
    const sources = { events: 'ok', adminEvents: 'ok' };
    let events = [];
    try { events = events.concat(await userActivityEvents(userId, limit)); } catch (err) { sources.events = `error: ${err.message}`; }
    try { events = events.concat(await adminActivityEvents(userId, limit)); } catch (err) { sources.adminEvents = `error: ${err.message}`; }
    if (sources.events !== 'ok' && sources.adminEvents !== 'ok') {
      return res.status(502).json({ error: 'Event store unavailable', sources });
    }
    events.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
    res.json({
      status: 'success',
      result: {
        username,
        events: events.slice(0, limit),
        sources,
        retentionDays: 90,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Linked accounts ---------------------------------------------------------
const IDP_PROVIDER_LABELS = {
  google: 'Google', github: 'GitHub', gitlab: 'GitLab', bitbucket: 'Bitbucket',
  microsoft: 'Microsoft', apple: 'Apple', facebook: 'Facebook', linkedin: 'LinkedIn',
  paypal: 'PayPal', amazon: 'Amazon', stackoverflow: 'Stack Overflow',
  oidc: 'External OIDC provider', saml: 'SAML 2.0',
  keycloak_oidc: 'External Keycloak (OIDC)', keycloak_saml: 'External Keycloak (SAML)',
};

function idpConnectUrl(req, alias) {
  // First browser sign-in through the provider links it to the account
  // (Keycloak creates the federated identity on the brokered login).
  const params = new URLSearchParams({
    client_id: 'beckcloud-web',
    redirect_uri: `${appOrigin(req)}/profile`,
    response_type: 'code',
    scope: 'openid',
    state: crypto.randomBytes(16).toString('hex'),
    kc_idp_hint: alias,
  });
  return `${KEYCLOAK_PUBLIC_URL}/realms/${KEYCLOAK_REALM}/protocol/openid-connect/auth?${params}`;
}

app.get('/api/profile/linked-accounts', requireAuth, async (req, res) => {
  try {
    const username = req.session.user.username;
    const userId = await keycloakUserIdByUsername(username);
    const sources = { keycloak: 'ok', federation: 'ok' };

    let links = [];
    let instances = [];
    try {
      links = await keycloakAdminAPI(`/admin/realms/${KEYCLOAK_REALM}/users/${userId}/federated-identity`);
      instances = await keycloakAdminAPI(`/admin/realms/${KEYCLOAK_REALM}/identity-provider/instances`);
    } catch (err) {
      sources.keycloak = `error: ${err.message}`;
    }

    let directory = { linked: false };
    try {
      const full = await keycloakAdminAPI(`/admin/realms/${KEYCLOAK_REALM}/users/${userId}`);
      if (full && full.federationLink) {
        const comps = await keycloakAdminAPI(`/admin/realms/${KEYCLOAK_REALM}/components?type=org.keycloak.storage.UserStorageProvider`);
        const provider = (comps || []).find((c) => c.id === full.federationLink) || null;
        const attrs = full.attributes || {};
        directory = {
          linked: true,
          kind: 'directory',
          source: 'LDAP federation',
          name: provider && provider.name === 'ldap' ? 'LLDAP directory' : (provider ? provider.name : 'External directory'),
          providerId: provider ? provider.providerId : 'unknown',
          externalId: (attrs.LDAP_ID && attrs.LDAP_ID[0]) || null,
          externalUsername: username,
          description: 'Primary account directory — your username, name, email and password live here and sync into SSO over LDAP.',
        };
      }
    } catch (err) {
      sources.federation = `error: ${err.message}`;
    }

    if (sources.keycloak !== 'ok') {
      return res.status(502).json({ error: 'Identity provider service unavailable', sources });
    }

    const linkedByAlias = {};
    for (const l of Array.isArray(links) ? links : []) linkedByAlias[l.identityProvider] = l;
    const providers = (Array.isArray(instances) ? instances : [])
      .filter((i) => i.enabled !== false || linkedByAlias[i.alias])
      .map((i) => ({
        alias: i.alias,
        name: i.displayName || IDP_PROVIDER_LABELS[i.providerId] || i.alias,
        providerId: i.providerId,
        linked: Boolean(linkedByAlias[i.alias]),
        externalUsername: linkedByAlias[i.alias] ? (linkedByAlias[i.alias].userName || linkedByAlias[i.alias].userId || null) : null,
        connectUrl: i.enabled !== false ? idpConnectUrl(req, i.alias) : null,
      }));
    // Links whose provider instance was removed/disabled: still real links.
    for (const alias of Object.keys(linkedByAlias)) {
      if (!providers.some((p) => p.alias === alias)) {
        providers.push({
          alias,
          name: IDP_PROVIDER_LABELS[alias] || alias,
          providerId: 'unknown',
          linked: true,
          externalUsername: linkedByAlias[alias].userName || linkedByAlias[alias].userId || null,
          connectUrl: null,
        });
      }
    }
    providers.sort((a, b) => String(a.name).localeCompare(String(b.name)));

    res.json({ status: 'success', result: { username, directory, providers, sources } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Unlink an external identity from the signed-in user only (ownership check:
// the alias must appear in this user's own federated-identity list).
app.delete('/api/profile/linked-accounts/:alias', requireAuth, async (req, res) => {
  try {
    const alias = String(req.params.alias || '').slice(0, 255);
    const username = req.session.user.username;
    const userId = await keycloakUserIdByUsername(username);
    const links = await keycloakAdminAPI(`/admin/realms/${KEYCLOAK_REALM}/users/${userId}/federated-identity`);
    if (!(Array.isArray(links) ? links : []).some((l) => l.identityProvider === alias)) {
      return res.status(404).json({ error: 'Link not found' });
    }
    await keycloakAdminAPI(`/admin/realms/${KEYCLOAK_REALM}/users/${userId}/federated-identity/${encodeURIComponent(alias)}`, 'DELETE');
    appendAuditLine(`profile.unlink user=${username} provider=${alias} at=${new Date().toISOString()}`);
    res.json({ status: 'success', result: { unlinked: true } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// API Routes — Avatar (for profile page)
//
// Stored on the tickets-data PVC under AVATAR_DIR so uploads survive pod
// restarts; served through this gateway (requireAuth) at /avatars/:username.
// ---------------------------------------------------------------------------
const AVATAR_DIR = process.env.AVATAR_DIR || '/var/lib/beckcloud/avatars';
const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
const AVATAR_EXT_BY_MIME = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
const AVATAR_MIME_BY_EXT = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };

function safeAvatarUsername(username) {
  const u = String(username || '');
  return /^[A-Za-z0-9._-]{1,64}$/.test(u) ? u : null;
}

function avatarFileFor(username) {
  const u = safeAvatarUsername(username);
  if (!u) return null;
  for (const ext of Object.keys(AVATAR_MIME_BY_EXT)) {
    const p = path.join(AVATAR_DIR, `${u}.${ext}`);
    if (fs.existsSync(p)) return { file: p, contentType: AVATAR_MIME_BY_EXT[ext] };
  }
  return null;
}

function avatarExists(username) {
  return avatarFileFor(username) !== null;
}

function removeAvatarFiles(username) {
  const u = safeAvatarUsername(username);
  if (!u) return false;
  let removed = false;
  for (const ext of Object.keys(AVATAR_MIME_BY_EXT)) {
    const p = path.join(AVATAR_DIR, `${u}.${ext}`);
    if (fs.existsSync(p)) {
      fs.unlinkSync(p);
      removed = true;
    }
  }
  return removed;
}

app.get('/avatars/:username', requireAuth, (req, res) => {
  const avatar = avatarFileFor(req.params.username);
  if (!avatar) return res.status(404).json({ error: 'No avatar' });
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.type(avatar.contentType);
  fs.createReadStream(avatar.file).pipe(res);
});

// 4 MB JSON limit: base64 data URLs exceed the global 100 kb default.
const avatarBodyParser = express.json({ limit: process.env.AVATAR_JSON_LIMIT || '4mb' });

app.post('/api/profile/avatar', requireAuth, avatarBodyParser, async (req, res) => {
  try {
    const { imageData } = req.body || {};
    // imageData is a data URL, e.g. data:image/png;base64,....
    if (!imageData) {
      return res.status(400).json({ error: 'No image data' });
    }
    const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/.exec(String(imageData));
    if (!match) {
      return res.status(400).json({ error: 'imageData must be a base64 data URL of a png/jpeg/webp/gif image' });
    }
    const ext = AVATAR_EXT_BY_MIME[match[1]];
    const base64Data = match[2];
    if (Math.floor(base64Data.length * 3 / 4) > AVATAR_MAX_BYTES) {
      return res.status(413).json({ error: 'Avatar too large (max 2 MB)' });
    }
    const u = safeAvatarUsername(req.session.user.username);
    if (!u) return res.status(400).json({ error: 'Invalid username for avatar storage' });

    if (!fs.existsSync(AVATAR_DIR)) {
      fs.mkdirSync(AVATAR_DIR, { recursive: true });
    }
    removeAvatarFiles(u);
    fs.writeFileSync(path.join(AVATAR_DIR, `${u}.${ext}`), base64Data, 'base64');

    res.json({ status: 'success', result: { url: `/avatars/${encodeURIComponent(u)}` } });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.type === 'entity.too.large' ? 'Avatar too large (max 2 MB)' : err.message });
  }
});

app.delete('/api/profile/avatar', requireAuth, (req, res) => {
  try {
    const removed = removeAvatarFiles(req.session.user.username);
    res.json({ status: 'success', result: { removed } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// API Routes — Tickets (admin tools: list, assign, comment, status, escalate)
// ---------------------------------------------------------------------------
app.get('/api/tickets', requireAdmin, async (req, res) => {
  try {
    if (!(await ticketSchema.ensure())) return res.status(503).json({ error: 'Ticket store unavailable' });
    const params = new URLSearchParams({
      'fields': 'id,number,user_id,user_email,category,severity,status,assignee,created_at,updated_at',
      'sort': '-updated_at',
      'limit': '-1',
    });
    if (req.query.status && TICKET_STATUSES.includes(req.query.status)) {
      params.set('filter[status][_eq]', req.query.status);
    }
    const resp = await directusFetch(`/items/${TK}?${params}`);
    res.json({ status: 'success', result: (resp.data || []).map(ticketPublicShape) });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

app.get('/api/tickets/:id', requireAdmin, async (req, res) => {
  try {
    if (!(await ticketSchema.ensure())) return res.status(503).json({ error: 'Ticket store unavailable' });
    const ticket = await getTicketForUser(req.params.id, req.session.user, { isAdmin: true });
    const [comments, attachments] = await Promise.all([
      directusFetch(`/items/${TK_COMMENTS}?filter[ticket][_eq]=${encodeURIComponent(ticket.id)}&sort=created_at&limit=-1`),
      directusFetch(`/items/${TK_ATTACHMENTS}?filter[ticket][_eq]=${encodeURIComponent(ticket.id)}&fields=id,filename,size_bytes,created_at&sort=created_at&limit=-1`),
    ]);
    res.json({
      status: 'success',
      result: {
        ...ticketPublicShape(ticket),
        comments: comments.data || [],
        attachments: (attachments.data || []).map(a => ({ ...a, url: `/api/tickets/${ticket.id}/attachments/${a.id}` })),
      },
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// PATCH = admin tooling: change status (workflow), escalate severity, assign.
app.patch('/api/tickets/:id', requireAdmin, async (req, res) => {
  try {
    if (!(await ticketSchema.ensure())) return res.status(503).json({ error: 'Ticket store unavailable' });
    const ticket = await getTicketForUser(req.params.id, req.session.user, { isAdmin: true });
    const { status, severity, assignee } = req.body || {};
    const patch = {};
    if (status !== undefined) {
      if (!TICKET_STATUSES.includes(status)) return res.status(400).json({ error: `status must be one of: ${TICKET_STATUSES.join(', ')}` });
      const allowed = TICKET_TRANSITIONS[ticket.status] || [];
      if (status !== ticket.status && !allowed.includes(status)) {
        return res.status(422).json({ error: `Invalid transition ${ticket.status} → ${status}. Allowed: ${allowed.join(', ') || 'none'}` });
      }
      patch.status = status;
    }
    if (severity !== undefined) {
      if (!TICKET_SEVERITIES.includes(severity)) return res.status(400).json({ error: `severity must be one of: ${TICKET_SEVERITIES.join(', ')}` });
      patch.severity = severity;
    }
    if (assignee !== undefined) {
      patch.assignee = String(assignee).slice(0, 100);
    }
    if (Object.keys(patch).length === 0) return res.status(400).json({ error: 'nothing to update' });
    patch.updated_at = new Date().toISOString();
    const resp = await directusFetch(`/items/${TK}/${ticket.id}`, { method: 'PATCH', body: patch });
    appendAuditLine(`ticket.update admin=${req.session.user.username} id=${ticket.id} ${Object.entries(patch).filter(([k]) => k !== 'updated_at').map(([k, v]) => `${k}=${v}`).join(' ')}`);
    res.json({ status: 'success', result: ticketPublicShape(resp.data) });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

app.post('/api/tickets/:id/comments', requireAdmin, async (req, res) => {
  try {
    if (!(await ticketSchema.ensure())) return res.status(503).json({ error: 'Ticket store unavailable' });
    const ticket = await getTicketForUser(req.params.id, req.session.user, { isAdmin: true });
    const body = String((req.body || {}).body || '').trim();
    if (!body) return res.status(400).json({ error: 'body is required' });
    const now = new Date().toISOString();
    const created = await directusFetch(`/items/${TK_COMMENTS}`, {
      method: 'POST',
      body: [{ ticket: ticket.id, author: req.session.user.username, author_role: 'admin', body: body.slice(0, 10000), created_at: now }],
    });
    await directusFetch(`/items/${TK}/${ticket.id}`, { method: 'PATCH', body: { updated_at: now } });
    res.status(201).json({ status: 'success', result: created.data[0] });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

app.get('/api/tickets/:id/attachments/:attId', requireAdmin, (req, res) => serveTicketAttachment(req, res, { isAdmin: true }));

// Ticket metadata for UI dropdowns (users + admins)
app.get('/api/tickets/meta/categories', requireAuth, (req, res) => {
  res.json({ status: 'success', result: TICKET_CATEGORIES });
});
app.get('/api/tickets/meta/severities', requireAuth, (req, res) => {
  res.json({ status: 'success', result: TICKET_SEVERITIES });
});

// ---------------------------------------------------------------------------
// Access Request Engine — self-service group + service access requests
// (card 31740ee9: submit → Directus row + Stephen notified → admin approves →
//  LLDAP group membership added → Keycloak re-synced so SSO chains pick it up)
// ---------------------------------------------------------------------------
const AR = 'beckcloud_access_requests';
const ACCESS_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'];
const ACCESS_NOTIFY_EMAIL = process.env.ACCESS_NOTIFY_EMAIL || TICKET_NOTIFY_EMAIL;
const ACCESS_NOTIFY_WEBHOOK = process.env.ACCESS_NOTIFY_WEBHOOK || '';

// Curated requestable LLDAP groups (must exist in LLDAP; catalog filters by
// live group list). /admins stays here deliberately — approval is manual.
const ACCESS_REQUESTABLE_GROUPS = (process.env.ACCESS_REQUESTABLE_GROUPS || 'media,admins,3dp,download,gaming,dev,oneadmin,auditors')
  .split(',').map((s) => s.trim()).filter(Boolean);

const ACCESS_GROUP_DESCRIPTIONS = {
  media: 'Media stack SSO (\"/media\"): Jellyfin, Sonarr/Radarr, Jellyseerr, Swiparr, Calibre-Web, Homebox',
  admins: 'Admin SSO tier (\"/admins\"): Grafana, Traefik, Hubble, Affine, Uptime Kuma — approve carefully',
  '3dp': '3D printing services: Manyfold, FDM Monster, Gridspace, Spoolman',
  download: 'Downloaders: qBittorrent (VPN), SABnzbd, nzbget, Spotweb',
  gaming: 'Game servers (Crafty Controller, Minecraft)',
  dev: 'Development tools tier',
  oneadmin: 'OpenNebula login (one.becklab.cloud) via ldap_auth',
  auditors: 'Read-only audit dashboards',
};

// Service requests map onto an SSO group when one controls access; otherwise
// approval records the decision for manual provisioning and emails the user.
const ACCESS_SERVICE_CATALOG = [
  { key: 'jellyfin', label: 'Jellyfin', group: 'media', url: 'https://services.becklab.cloud', description: 'Media streaming server (SSO group /media)' },
  { key: 'jellyseerr', label: 'Requests (Jellyseerr)', group: 'media', description: 'Media request tracker (SSO group /media)' },
  { key: 'swiparr', label: 'Swiparr', group: 'media', description: 'Swipe-style media browsing (SSO group /media)' },
  { key: 'calibre', label: 'Books (Calibre-Web)', group: 'media', description: 'E-book library (SSO group /media)' },
  { key: 'audiobooks', label: 'Audio Books', group: 'media', description: 'Audiobook server (SSO group /media)' },
  { key: 'homebox', label: 'Homebox', group: 'media', url: 'https://services.becklab.cloud', description: 'Inventory / asset management (SSO group /media)' },
  { key: 'qbittorrent', label: 'qBittorrent', group: 'download', description: 'Torrent downloads via Gluetun VPN (internal service)' },
  { key: 'spotweb', label: 'Spotweb', group: 'download', description: 'Usenet indexer/reader (internal service)' },
  { key: 'crafty', label: 'Crafty (Minecraft)', group: 'gaming', url: 'https://crafty.becklab.cloud', description: 'Minecraft server management (SSO group /gaming)' },
  { key: 'grafana', label: 'Grafana', group: 'admins', url: 'https://grafana.becklab.cloud', description: 'Monitoring dashboards (SSO group /admins)' },
  { key: 'hubble', label: 'Hubble UI', group: 'admins', url: 'https://hubble.becklab.cloud', description: 'Cluster network observability (SSO group /admins)' },
  { key: 'traefik', label: 'Traefik Dashboard', group: 'admins', url: 'https://traefik.becklab.cloud', description: 'Ingress dashboard (SSO group /admins)' },
  { key: 'affine', label: 'Affine Wiki', group: 'admins', url: 'https://affine.becklab.cloud', description: 'Collaborative wiki (SSO group /admins)' },
  { key: 'one', label: 'OpenNebula', group: 'oneadmin', url: 'https://one.becklab.cloud', description: 'VM hosting platform (admins group)' },
  { key: 'openwebui', label: 'Open WebUI', group: null, url: 'https://open-webui.becklab.cloud', description: 'Chat UI (manual provisioning on approval)' },
  { key: 'huggingface', label: 'Hugging Face', group: null, url: 'https://huggingface.becklab.cloud', description: 'LLM playground (manual provisioning on approval)' },
  { key: 'ollama', label: 'Ollama', group: null, url: 'https://ollama.becklab.cloud', description: 'LLM endpoint (manual provisioning on approval)' },
  { key: 'uptimekuma', label: 'Uptime Kuma', group: null, url: 'https://uptime-kuma.becklab.cloud', description: 'Status monitors (manual provisioning on approval)' },
  { key: 'wazuh', label: 'Wazuh SIEM', group: null, url: 'https://wazuh.becklab.cloud', description: 'Security dashboard (manual provisioning on approval)' },
  { key: 'nova', label: 'Nova Console', group: null, description: 'OpenClaw admin console (manual provisioning on approval)' },
];

function resolveAccessTarget(kind, key) {
  if (kind === 'group') {
    return ACCESS_REQUESTABLE_GROUPS.includes(key)
      ? { kind: 'group', key, group: key, label: key, description: ACCESS_GROUP_DESCRIPTIONS[key] || '' }
      : null;
  }
  if (kind === 'service') {
    const svc = ACCESS_SERVICE_CATALOG.find((s) => s.key === key);
    return svc ? { kind: 'service', ...svc } : null;
  }
  return null;
}

// --- notifications (email → smtp-relay; optional generic JSON webhook) ------
function postAccessWebhook(payload) {
  if (!ACCESS_NOTIFY_WEBHOOK) return Promise.resolve(false);
  return fetch(ACCESS_NOTIFY_WEBHOOK, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000),
  }).then((r) => {
    if (!r.ok) console.error(`access-notify: webhook responded ${r.status}`);
    return r.ok;
  }).catch((err) => {
    console.error(`access-notify: webhook failed: ${err.message}`);
    return false;
  });
}

function notifyAdminNewRequests(rows, user) {
  const lines = rows.map((r, i) => `${i + 1}. ${r.kind}: ${r.item_label}${r.group ? ` (group ${r.group})` : ' (manual provisioning)'}`);
  const subject = `[BeckCloud Access] ${rows.length} new request${rows.length === 1 ? '' : 's'} from ${user.username}`;
  const text = [
    'New access request(s) submitted.',
    '',
    `User:    ${user.username} <${user.email || 'no-email'}>`,
    '',
    'Requested:',
    ...lines,
    '',
    'Reason:',
    (rows[0].reason || '').slice(0, 4000),
    '',
    `Approve/reject at: https://becklab.cloud/admin/ (Access Requests) — approving a group adds the LLDAP membership automatically.`,
  ].join('\n');
  getMailer().sendMail({ from: SMTP_FROM, to: ACCESS_NOTIFY_EMAIL, subject, text }).then(() => {
    console.log(`access-notify: emailed ${ACCESS_NOTIFY_EMAIL} (${rows.length} request(s) by ${user.username})`);
  }).catch((err) => {
    console.error(`access-notify: admin email failed: ${err.message}`);
  });
  postAccessWebhook({
    event: 'access_request.created',
    user: { username: user.username, email: user.email || null },
    requests: rows.map((r) => ({ id: r.id, kind: r.kind, item: r.item, label: r.item_label, group: r.group || null })),
    reason: rows[0].reason || null,
    created_at: rows[0].created_at,
  });
}

function notifyRequestDecision(row) {
  const label = `${row.kind === 'group' ? 'Group' : 'Service'} access: ${row.item_label}`;
  const subject = `[BeckCloud Access] Your request ${row.status} — ${row.item_label}`;
  const text = [
    `Your access request was ${row.status}.`,
    '',
    `Requested: ${label}`,
    row.reason ? `Reason:    ${row.reason}` : null,
    `Decided:   ${row.decided_at} by ${row.decided_by}`,
    row.decision_note ? `Notes:     ${row.decision_note}` : null,
    '',
    row.status === 'approved'
      ? 'Sign out and back in at https://becklab.cloud/portal for SSO-protected services to pick up the new group.'
      : 'If you have questions, reply to this email or ask an admin.',
  ].filter((l) => l !== null).join('\n');
  if (row.user_email) {
    getMailer().sendMail({ from: SMTP_FROM, to: row.user_email, subject, text }).then(() => {
      console.log(`access-notify: emailed requester ${row.user_email} (${row.status})`);
    }).catch((err) => {
      console.error(`access-notify: requester email failed: ${err.message}`);
    });
  }
  postAccessWebhook({
    event: `access_request.${row.status}`,
    id: row.id,
    user: { username: row.user_id, email: row.user_email },
    kind: row.kind,
    item: row.item,
    decided_by: row.decided_by,
    decision_note: row.decision_note || null,
  });
}

// -- schema bootstrap (same pattern as ticketSchema) --
const accessSchema = {
  ready: false,
  lastAttempt: 0,
  async ensure() {
    if (this.ready) return true;
    if (Date.now() - this.lastAttempt < 30000) return false;
    this.lastAttempt = Date.now();
    if (!DIRECTUS_TOKEN && !(DIRECTUS_EMAIL && DIRECTUS_PASSWORD)) {
      console.warn('access-schema: Directus not configured, access request API disabled');
      return false;
    }
    try {
      try {
        await directusFetch(`/items/${AR}?limit=1`, { timeoutMs: 8000 });
        this.ready = true;
        console.log('access-schema: existing Directus collection verified');
        return true;
      } catch (err) {
        if (err.status !== 404 && err.status !== 403) throw err;
        // fall through to creation (needs admin-ish token, like tickets)
      }
      const def = {
        collection: AR,
        meta: { icon: 'vpn_key', note: 'Self-service access requests (becklab.cloud portal)', hidden: false },
        fields: [
          { field: 'id', type: 'uuid', meta: { interface: 'text', hidden: true, special: 'uuid' }, schema: { is_primary_key: true, default_value: '$GENERATE_UUID' } },
          { field: 'user_id', type: 'string', meta: { interface: 'text', note: 'Requesting username', sort: 1 }, schema: {} },
          { field: 'user_email', type: 'string', meta: { interface: 'text', hidden: true }, schema: {} },
          { field: 'kind', type: 'string', meta: { interface: 'select_dropdown', options: { group: 'Group', service: 'Service' }, sort: 2 }, schema: {} },
          { field: 'item', type: 'string', meta: { interface: 'text', note: 'Catalog key (group id or service key)', sort: 3 }, schema: {} },
          { field: 'item_label', type: 'string', meta: { interface: 'text', sort: 4 }, schema: {} },
          { field: 'reason', type: 'text', meta: { interface: 'textarea', sort: 5 }, schema: {} },
          { field: 'status', type: 'string', meta: { interface: 'select_status', options: ['pending', 'approved', 'rejected', 'cancelled'], default: 'pending', sort: 6 }, schema: { default_value: 'pending' } },
          { field: 'decided_by', type: 'string', meta: { interface: 'text', sort: 7 }, schema: {} },
          { field: 'decided_at', type: 'timestamp', meta: { interface: 'datetime', sort: 8 }, schema: {} },
          { field: 'decision_note', type: 'text', meta: { interface: 'textarea', sort: 9 }, schema: {} },
          { field: 'created_at', type: 'timestamp', meta: { interface: 'datetime', sort: 10 }, schema: {} },
          { field: 'updated_at', type: 'timestamp', meta: { interface: 'datetime', sort: 11 }, schema: {} },
        ],
      };
      const created = await directusFetch('/collections', { method: 'POST', body: { collection: def.collection, meta: def.meta, schema: {}, fields: def.fields } });
      if (!created) throw new Error('collection creation returned nothing');
      // Grant data-plane permissions to the scoped gateway role if it exists
      try {
        const roles = await directusFetch('/roles', { timeoutMs: 8000 });
        const role = (roles.data || []).find((r) => r.name === TICKET_ROLE_NAME);
        if (role) {
          const perms = await directusFetch(`/permissions?filter[role][_eq]=${role.id}&filter[collection][_eq]=${AR}&limit=-1`, { timeoutMs: 8000 });
          const have = new Set((perms.data || []).map((p) => p.action));
          for (const action of ['create', 'read', 'update']) {
            if (!have.has(action)) {
              await directusFetch('/permissions', { method: 'POST', body: { role: role.id, collection: AR, action, permissions: {} } });
            }
          }
        }
      } catch (err) {
        console.warn(`access-schema: permission grant skipped: ${err.message}`);
      }
      console.log(`access-schema: created collection ${AR}`);
      this.ready = true;
      return true;
    } catch (err) {
      console.error(`access-schema: bootstrap failed: ${err.message}`);
      return false;
    }
  },
};

function accessPublicShape(row) {
  const target = resolveAccessTarget(row.kind, row.item) || {};
  return {
    id: row.id,
    user_id: row.user_id,
    kind: row.kind,
    item: row.item,
    item_label: row.item_label,
    group: target.group || null,
    url: target.url || null,
    reason: row.reason,
    status: row.status,
    decided_by: row.decided_by || null,
    decided_at: row.decided_at || null,
    decision_note: row.decision_note || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

async function getAccessRequest(id) {
  const resp = await directusFetch(`/items/${AR}/${encodeURIComponent(id)}?limit=1`, { timeoutMs: 15000 });
  return (resp && resp.data) || null;
}

// -- catalog -----------------------------------------------------------------
app.get('/api/access/catalog', requireAuth, async (req, res) => {
  try {
    // Live-filter groups so the UI only offers groups that exist in LLDAP.
    let existing = null;
    try { existing = (await lldapGroups()).map((g) => g.displayName); } catch { existing = null; }
    const groups = accessGroupCatalog(existing);
    res.json({ status: 'success', result: { groups, services: ACCESS_SERVICE_CATALOG } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function accessGroupCatalog(existingNames) {
  const descs = ACCESS_GROUP_DESCRIPTIONS;
  return ACCESS_REQUESTABLE_GROUPS
    .filter((id) => !existingNames || existingNames.includes(id))
    .map((id) => ({ id, label: id, description: descs[id] || '' }));
}

// -- user endpoints ------------------------------------------------------------
app.get('/api/access/requests', requireAuth, async (req, res) => {
  try {
    if (!(await accessSchema.ensure())) return res.status(503).json({ error: 'Access request store unavailable' });
    const resp = await directusFetch(`/items/${AR}?fields=id,user_id,kind,item,item_label,reason,status,decided_by,decided_at,decision_note,created_at,updated_at&filter[user_id][_eq]=${encodeURIComponent(req.session.user.username)}&sort=-created_at&limit=-1`);
    res.json({ status: 'success', result: (resp.data || []).map(accessPublicShape) });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

app.post('/api/access/requests', requireAuth, async (req, res) => {
  try {
    if (!(await accessSchema.ensure())) return res.status(503).json({ error: 'Access request store unavailable' });
    const user = req.session.user;
    const items = Array.isArray((req.body || {}).items) ? req.body.items : [];
    const reason = String((req.body || {}).reason || '').trim();
    if (items.length === 0) return res.status(400).json({ error: 'items[] is required (each {kind, key})' });
    if (items.length > 25) return res.status(400).json({ error: 'too many items in one request (max 25)' });
    if (reason.length < 3) return res.status(400).json({ error: 'reason is required (min 3 chars)' });

    const seen = new Set();
    const targets = [];
    for (const it of items) {
      const t = resolveAccessTarget(it.kind, it.key);
      if (!t) return res.status(400).json({ error: `unknown ${it.kind || 'item'}: ${it.key}` });
      const k = `${t.kind}:${t.key !== undefined ? t.key : it.key}`;
      if (seen.has(k)) continue;
      seen.add(k);
      targets.push(t);
    }

    // Skip already-satisfied targets: existing group membership or pending row.
    let memberOf = [];
    try { memberOf = await lldapUserGroupNames(user.username); } catch { /* best-effort */ }
    const pend = await directusFetch(`/items/${AR}?fields=item,kind&filter[user_id][_eq]=${encodeURIComponent(user.username)}&filter[status][_eq]=pending&limit=-1`);
    const pendingKeys = new Set((pend.data || []).map((r) => `${r.kind}:${r.item}`));

    const skipped = [];
    const now = new Date().toISOString();
    const rows = [];
    for (const t of targets) {
      if (t.group && memberOf.includes(t.group)) { skipped.push({ kind: t.kind, key: t.key, why: `already a member of ${t.group}` }); continue; }
      if (pendingKeys.has(`${t.kind}:${t.key}`)) { skipped.push({ kind: t.kind, key: t.key, why: 'already pending' }); continue; }
      rows.push({
        user_id: user.username,
        user_email: user.email || '',
        kind: t.kind,
        item: t.key,
        item_label: t.label,
        reason: reason.slice(0, 5000),
        status: 'pending',
        created_at: now,
        updated_at: now,
      });
    }
    if (rows.length === 0) {
      return res.status(409).json({ error: 'nothing to create', skipped });
    }

    const created = await directusFetch(`/items/${AR}`, { method: 'POST', body: rows });
    const createdRows = (created.data || []).map((r) => ({ ...accessPublicShape(r), group: (resolveAccessTarget(r.kind, r.item) || {}).group || null }));
    appendAuditLine(`access-request created by=${user.username} ids=${createdRows.map((r) => `${r.kind}:${r.item}`).join(',')} reason="${reason.slice(0, 120)}"`);
    notifyAdminNewRequests(createdRows, user);
    res.status(201).json({ status: 'success', result: { created: createdRows, skipped } });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

app.delete('/api/access/requests/:id', requireAuth, async (req, res) => {
  try {
    if (!(await accessSchema.ensure())) return res.status(503).json({ error: 'Access request store unavailable' });
    const row = await getAccessRequest(req.params.id);
    if (!row || row.user_id !== req.session.user.username) return res.status(404).json({ error: 'not found' });
    if (row.status !== 'pending') return res.status(422).json({ error: `only pending requests can be cancelled (status: ${row.status})` });
    const resp = await directusFetch(`/items/${AR}/${row.id}`, { method: 'PATCH', body: { status: 'cancelled', updated_at: new Date().toISOString() } });
    appendAuditLine(`access-request cancelled by=${req.session.user.username} id=${row.id}`);
    res.json({ status: 'success', result: accessPublicShape(resp.data) });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// -- admin endpoints -------------------------------------------------------------
app.get('/api/access/admin/requests', requireAdmin, async (req, res) => {
  try {
    if (!(await accessSchema.ensure())) return res.status(503).json({ error: 'Access request store unavailable' });
    const params = new URLSearchParams({ fields: 'id,user_id,user_email,kind,item,item_label,reason,status,decided_by,decided_at,decision_note,created_at,updated_at', sort: '-created_at', limit: '-1' });
    if (req.query.status && ACCESS_STATUSES.includes(req.query.status)) {
      params.set('filter[status][_eq]', req.query.status);
    }
    const resp = await directusFetch(`/items/${AR}?${params}`);
    res.json({ status: 'success', result: (resp.data || []).map(accessPublicShape) });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

app.post('/api/access/admin/requests/:id/approve', requireAdmin, async (req, res) => {
  try {
    if (!(await accessSchema.ensure())) return res.status(503).json({ error: 'Access request store unavailable' });
    const row = await getAccessRequest(req.params.id);
    if (!row) return res.status(404).json({ error: 'not found' });
    if (row.status !== 'pending') return res.status(422).json({ error: `only pending requests can be approved (status: ${row.status})` });
    const admin = req.session.user.username;
    const extraNote = String((req.body || {}).note || '').trim().slice(0, 2000);

    const target = resolveAccessTarget(row.kind, row.item) || {};
    let notes = [];
    if (target.group) {
      // Group-backed request: add LLDAP membership (source of truth), then
      // trigger the Keycloak LDAP sync so the SSO group chains see it.
      const groups = await lldapGroups();
      let g = groups.find((x) => x.displayName === target.group);
      if (!g) {
        const made = await lldapGQL(
          'mutation($g: CreateGroupInput!) { createGroup(group: $g) { id displayName } }',
          { g: { id: target.group, displayName: target.group, description: `Created by access-request approval (${row.id})` } }
        );
        g = made.createGroup;
        notes.push(`created LLDAP group ${target.group}`);
      }
      const memberOf = await lldapUserGroupNames(row.user_id).catch(() => []);
      if (memberOf.includes(target.group)) {
        notes.push(`${row.user_id} was already a member of ${target.group}`);
      } else {
        await lldapAddUserToGroup(row.user_id, g.id);
        notes.push(`added ${row.user_id} to LLDAP group ${target.group}`);
      }
      try {
        await keycloakRefreshFromLDAP();
        notes.push('Keycloak LDAP sync triggered');
      } catch (err) {
        notes.push(`WARNING Keycloak sync failed: ${err.message}`);
      }
    } else {
      notes.push('service has no SSO group — approved for manual provisioning');
    }

    const now = new Date().toISOString();
    const note = [`approved by ${admin}`, ...notes, extraNote && `[admin note] ${extraNote}`].filter(Boolean).join('; ');
    const resp = await directusFetch(`/items/${AR}/${row.id}`, {
      method: 'PATCH',
      body: { status: 'approved', decided_by: admin, decided_at: now, decision_note: note.slice(0, 4000), updated_at: now },
    });
    const approved = { ...accessPublicShape(resp.data), user_email: row.user_email };
    appendAuditLine(`access-request approved by=${admin} id=${row.id} user=${row.user_id} ${row.kind}:${row.item} :: ${note}`);
    notifyRequestDecision({ ...approved, user_email: row.user_email });
    res.json({ status: 'success', result: { request: approved, notes } });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

app.post('/api/access/admin/requests/:id/reject', requireAdmin, async (req, res) => {
  try {
    if (!(await accessSchema.ensure())) return res.status(503).json({ error: 'Access request store unavailable' });
    const row = await getAccessRequest(req.params.id);
    if (!row) return res.status(404).json({ error: 'not found' });
    if (row.status !== 'pending') return res.status(422).json({ error: `only pending requests can be rejected (status: ${row.status})` });
    const admin = req.session.user.username;
    const extraNote = String((req.body || {}).note || '').trim().slice(0, 2000);
    const now = new Date().toISOString();
    const note = [`rejected by ${admin}`, extraNote].filter(Boolean).join(' — ');
    const resp = await directusFetch(`/items/${AR}/${row.id}`, {
      method: 'PATCH',
      body: { status: 'rejected', decided_by: admin, decided_at: now, decision_note: note.slice(0, 4000), updated_at: now },
    });
    const rejected = { ...accessPublicShape(resp.data), user_email: row.user_email };
    appendAuditLine(`access-request rejected by=${admin} id=${row.id} user=${row.user_id} ${row.kind}:${row.item}`);
    notifyRequestDecision({ ...rejected, user_email: row.user_email });
    res.json({ status: 'success', result: rejected });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

app.delete('/api/access/admin/requests/:id', requireAdmin, async (req, res) => {
  // Operational cleanup (e.g. test rows); decisions stay in the audit log.
  try {
    if (!(await accessSchema.ensure())) return res.status(503).json({ error: 'Access request store unavailable' });
    const row = await getAccessRequest(req.params.id);
    if (!row) return res.status(404).json({ error: 'not found' });
    await directusFetch(`/items/${AR}/${row.id}`, { method: 'DELETE' });
    appendAuditLine(`access-request deleted by=${req.session.user.username} id=${row.id} user=${row.user_id} ${row.kind}:${row.item}`);
    res.json({ status: 'success' });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

app.get('/api/access/admin/catalog', requireAdmin, async (req, res) => {
  try {
    res.json({ status: 'success', result: { groups: accessGroupCatalog(null), services: ACCESS_SERVICE_CATALOG } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


// ---------------------------------------------------------------------------
// API Routes — Cluster Stats
// ---------------------------------------------------------------------------
app.get('/api/cluster/stats', requireAdmin, async (req, res) => {
  try {
    const [nodes, pods, storage] = await Promise.all([
      prometheusQuery('count(kube_node_status_condition{condition="Ready",status="true"})'),
      prometheusQuery('count(kube_pod_status_phase{phase="Running"})'),
      prometheusQuery('sum(kube_node_status_allocatable{resource="memory",unit="byte"}) / 1024 / 1024 / 1024'),
    ]);

    res.json({
      status: 'success',
      result: {
        readyNodes: parseInt(nodes.data?.result?.[0]?.value?.[1] || 0),
        runningPods: parseInt(pods.data?.result?.[0]?.value?.[1] || 0),
        totalMemoryGB: parseFloat(storage.data?.result?.[0]?.value?.[1] || 0),
      },
    });
  } catch (err) {
    res.json({ status: 'success', result: { readyNodes: 0, runningPods: 0, totalMemoryGB: 0 } });
  }
});

// ---------------------------------------------------------------------------
// Health Check
// ---------------------------------------------------------------------------
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ---------------------------------------------------------------------------
// 404
// ---------------------------------------------------------------------------
app.use('*', (req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'Not found' });
  }
  res.status(404).sendFile(path.join(STATIC_ROOT, 'index.html'));
});

// ---------------------------------------------------------------------------
// Error Handler
// ---------------------------------------------------------------------------
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
app.listen(PORT, () => {
  console.log(`BeckCloud API Gateway listening on :${PORT}`);
  console.log(`  Keycloak:      ${KEYCLOAK_URL}`);
  console.log(`  LLDAP:         ${LLDAP_URL}`);
  console.log(`  Directus:      ${DIRECTUS_URL}`);
  console.log(`  Prometheus:    ${PROMETHEUS_URL}`);
  console.log(`  Redis:         ${REDIS_URL ? REDIS_URL.replace(/:[^:@/]*@/, ':***@') : '(memory store)'}`);
  console.log(`  SMTP:          ${SMTP_HOST}:${SMTP_PORT} -> ${TICKET_NOTIFY_EMAIL}`);
  // Warm the ticket schema; retry in the background without blocking startup.
  ticketSchema.ensure().catch(() => {});
});

module.exports = app;
