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

// Resolve current Keycloak storage id for a username (used by password reset).
async function keycloakUserIdByUsername(username) {
  const users = await keycloakAdminAPI(`/admin/realms/${KEYCLOAK_REALM}/users?username=${encodeURIComponent(username)}`);
  if (!users || !users.length) throw new Error('User not found in Keycloak');
  return users[0].id;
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

    if (!resp.ok) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const data = await resp.json();

    // Fetch user details and realm access
    const userResp = await fetch(`${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users?username=${encodeURIComponent(username)}`, {
      headers: { Authorization: `Bearer ${await getKeycloakAdminToken()}` },
    });
    const users = await userResp.json();

    if (users.length === 0) {
      return res.status(401).json({ error: 'User not found' });
    }

    const user = users[0];
    // Keycloak's user-list endpoint returns a brief representation with empty
    // realm_access for LDAP-federated users, so resolve real roles explicitly.
    let realmRoles = (user.realm_access && user.realm_access.roles) || [];
    try {
      const admTok = await getKeycloakAdminToken();
      const rm = await fetch(`${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users/${user.id}/role-mappings/realm`, {
        headers: { Authorization: `Bearer ${admTok}` },
      });
      if (rm.ok) realmRoles = (await rm.json()).map(r => r.name);
    } catch { /* fall back to brief rep roles */ }
    req.session.user = {
      id: user.id,
      username: user.username,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      realm_access: { ...(user.realm_access || {}), roles: realmRoles },
      resource_access: user.resource_access || {},
    };

    res.json({
      status: 'success',
      result: {
        token: data.access_token,
        refresh_token: data.refresh_token,
        expires_in: data.expires_in,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/auth/logout', requireAuth, (req, res) => {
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
// ---------------------------------------------------------------------------
app.get('/api/profile/security', requireAuth, async (req, res) => {
  try {
    const kcUsers = await keycloakAdminAPI(`/admin/realms/${KEYCLOAK_REALM}/users?username=${encodeURIComponent(req.session.user.username)}`);
    const kcUser = kcUsers[0];
    const totp = kcUser?.totp || false;

    res.json({
      status: 'success',
      result: {
        twoFactorEnabled: totp,
        passwordLastChanged: kcUser?.lastPasswordReset || null,
        loginFailureCount: kcUser?.failureCount || 0,
      },
    });
  } catch (err) {
    res.json({ status: 'success', result: { twoFactorEnabled: false, passwordLastChanged: null, loginFailureCount: 0 } });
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
