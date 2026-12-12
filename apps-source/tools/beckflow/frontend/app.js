// BeckFlow dashboard — vanilla JS replacement for the old React +
// Babel-standalone page (card 6ef2d12d, edge CSP follow-up of 5b9edc12).
//
// The previous index.html loaded react/react-dom/@babel/standalone from
// unpkg and carried a 9.7 kB inline `type=text/babel` block. Edge CSP is
// `script-src 'self'`: the CDN tags were refused, and even if vendored,
// in-browser Babel needs eval/blob: which the CSP also refuses. Same UX,
// no framework, same-origin only. Every server-supplied string is
// esc()'d because we build markup with innerHTML (React escaped for us).

'use strict';

const API = '/api/v1';

// ---------- helpers ----------
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

// ---------- app shell (static structure, mirrors the old JSX) ----------
const TOOL_LINKS = [
  { name: 'Hasher', url: 'https://hash.tools.becklab.cloud', icon: '#', desc: 'SHA-256/512, MD5, HMAC, base64, hex' },
  { name: 'URL Shortener', url: 'https://short.tools.becklab.cloud', icon: '🔗', desc: 'Custom short links, click tracking' },
  { name: 'Converter', url: 'https://convert.tools.becklab.cloud', icon: '🔄', desc: 'Base64, rot13, UUID, random strings' },
  { name: 'QR Generator', url: 'https://qr.tools.becklab.cloud', icon: '📱', desc: 'WiFi, vCard, email, SMS, geo' },
  { name: 'DNS Monitor', url: 'https://dns.tools.becklab.cloud', icon: '🌐', desc: 'A/AAAA/MX/TXT, TLS checker' },
  { name: 'Cron Jobs', url: 'https://cron.tools.becklab.cloud', icon: '⏰', desc: 'Schedule HTTP jobs' },
  { name: 'Webhook Relay', url: 'https://webhook.tools.becklab.cloud', icon: '📡', desc: 'Receive, store, replay webhooks' },
  { name: 'YAML/JSON Tool', url: 'https://fmt.tools.becklab.cloud', icon: '📝', desc: 'Format, validate, convert, diff' },
  { name: 'Image Editor', url: 'https://editor.tools.becklab.cloud', icon: '🎨', desc: 'Canvas editor, filters, resize' },
];

function shell() {
  return `
<div class="app">
  <header>
    <h1>Beck<span>Flow</span></h1>
    <div style="display:flex;align-items:center;gap:12px">
      <span id="healthyText" style="font-size:13px;color:#8b949e">Checking services...</span>
      <button class="refresh-btn" id="refreshBtn" type="button">↻ Refresh</button>
    </div>
  </header>

  <div class="section">
    <h2>⚡ Service Status</h2>
    <div class="loading" id="statusArea">Checking services...</div>
    <div id="lastRefresh" style="font-size:11px;color:#484f58;margin-top:8px"></div>
  </div>

  <div class="section">
    <h2>🛠 Quick Tools</h2>
    <div class="tools-grid">
      ${TOOL_LINKS.map((t) => `
        <a class="tool-card" href="${esc(t.url)}" target="_blank" rel="noopener">
          <div class="tool-icon">${esc(t.icon)}</div>
          <div class="tool-info">
            <h3>${esc(t.name)}</h3>
            <p>${esc(t.desc)}</p>
          </div>
        </a>`).join('')}
    </div>
  </div>

  <div class="section">
    <h2>🔀 Workflow Execution</h2>
    <div class="exec-section">
      <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center">
        <select id="workflowSelect">
          <option value="">Select a workflow...</option>
        </select>
        <button class="primary" id="execBtn" type="button" disabled>Execute</button>
      </div>
      <div id="execResult"></div>
    </div>
  </div>

  <div class="section">
    <h2>📋 Available Workflows</h2>
    <div class="workflow-list" id="workflowList"></div>
  </div>

  <div class="section">
    <h2>🎲 Random String Generator</h2>
    <div class="random-section">
      <div style="display:flex;gap:12px;align-items:center">
        <label style="font-size:13px" for="randomLen">Length:</label>
        <input type="number" min="8" max="128" value="32" id="randomLen">
        <button id="randomBtn" type="button">Generate</button>
      </div>
      <div id="randomResult"></div>
    </div>
  </div>

  <div class="section">
    <h2>🔑 API Key Manager</h2>
    <div class="key-section">
      <div style="display:flex;gap:12px;align-items:center">
        <input placeholder="Key name (optional)" id="keyName">
        <button id="keyBtn" type="button">Generate Key</button>
      </div>
      <div id="keyResult"></div>
    </div>
  </div>
</div>`;
}

// ---------- service status ----------
let services = [];

async function fetchStatus() {
  try {
    const r = await fetch(`${API}/status`);
    const j = await r.json();
    if (j.status === 'success') {
      services = j.result;
      renderStatus();
      $('#lastRefresh').textContent = `Last updated: ${new Date().toLocaleTimeString()}`;
    }
  } catch (e) { /* keep last known state, like the old code did */ }
}

function renderStatus() {
  const healthy = services.filter((s) => s.healthy).length;
  $('#healthyText').textContent = `${healthy}/${services.length} services healthy`;

  const area = $('#statusArea');
  if (!services.length) {
    area.className = 'loading';
    area.textContent = 'Checking services...';
    return;
  }
  area.className = 'status-grid';
  area.innerHTML = services.map((s) => `
    <div class="status-card">
      <div class="name">${esc(s.service)}</div>
      <div class="state">
        <div class="dot ${s.healthy ? 'green' : 'red'}"></div>
        <span>${s.healthy ? 'Online' : 'Offline'}</span>
      </div>
      ${s.latency ? `<div class="latency">${esc(s.latency)}</div>` : ''}
    </div>`).join('');
}

// ---------- workflows ----------
let workflows = [];

async function fetchWorkflows() {
  try {
    const r = await fetch(`${API}/workflows`);
    const j = await r.json();
    if (j.status === 'success') {
      workflows = j.result;
      renderWorkflows();
    }
  } catch (e) { /* ignore, same as before */ }
}

function renderWorkflows() {
  $('#workflowSelect').innerHTML =
    '<option value="">Select a workflow...</option>' +
    workflows.map((w) => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('');

  $('#workflowList').innerHTML = workflows.map((w) => `
    <div class="workflow-card">
      <h3>${esc(w.name)}</h3>
      <p>Workflow ID: ${esc(w.id)}</p>
      <div class="workflow-steps">
        ${w.steps.map((s, i) => `${i > 0 ? '<span class="arrow">→</span>' : ''}${esc(s.service)}`).join('')}
      </div>
    </div>`).join('');
}

async function executeWorkflow() {
  const btn = $('#execBtn');
  btn.disabled = true;
  btn.textContent = 'Running...';
  $('#execResult').innerHTML = '';
  try {
    const r = await fetch(`${API}/workflow`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workflowId: $('#workflowSelect').value }),
    });
    const j = await r.json();
    if (j.status === 'success') {
      renderExecResult(j.result);
    }
  } catch (e) {
    $('#execResult').innerHTML = '<div class="error">Workflow execution failed</div>';
  }
  btn.textContent = 'Execute';
  btn.disabled = !$('#workflowSelect').value;
}

function renderExecResult(result) {
  const ok = result.status === 'success';
  $('#execResult').innerHTML = `
    <div class="exec-result">
      <div style="color:${ok ? '#3fb950' : '#f85149'};margin-bottom:8px;font-weight:bold">
        Status: ${esc(result.status)}
      </div>
      <div>Workflow: ${esc(result.workflowId)}</div>
      <div>Started: ${esc(result.startedAt)}</div>
      <div>Finished: ${esc(result.finishedAt)}</div>
      ${(result.steps || []).map((step) => `
        <div style="color:${step.status === 'success' ? '#3fb950' : '#f85149'};margin-bottom:4px;margin-top:8px;border-top:1px solid #21262d;padding-top:8px">
          Step ${esc(step.step)}: ${esc(step.service)} → ${esc(step.action)} (${esc(step.duration)})${step.error ? ` — <span style="color:#f85149">${esc(step.error)}</span>` : ''}
        </div>`).join('')}
    </div>`;
}

// ---------- random string ----------
async function generateRandom() {
  try {
    const r = await fetch(`${API}/random?length=${encodeURIComponent($('#randomLen').value || '32')}`);
    const j = await r.json();
    if (j.status === 'success') {
      $('#randomResult').innerHTML = `
        <div class="random-result">
          <div><strong>String:</strong> ${esc(j.result.string)}</div>
          <div><strong>Base64:</strong> ${esc(j.result.base64)}</div>
          <div><strong>SHA256:</strong> ${esc(j.result.sha256)}</div>
        </div>`;
    }
  } catch (e) { /* ignore */ }
}

// ---------- api key ----------
async function createApiKey() {
  try {
    const r = await fetch(`${API}/apikeys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: $('#keyName').value || 'unnamed' }),
    });
    const j = await r.json();
    if (j.status === 'success') {
      $('#keyResult').innerHTML = `
        <div class="api-key-display">
          <div style="color:#8b949e;font-size:11px;margin-bottom:4px">Key: ${esc(j.result.key)}</div>
          <div style="color:#8b949e;font-size:11px">Name: ${esc(j.result.name)}</div>
          <div style="color:#8b949e;font-size:11px">Created: ${esc(j.result.created)}</div>
        </div>`;
    }
  } catch (e) { /* ignore */ }
}

// ---------- boot ----------
$('#root').innerHTML = shell();

$('#refreshBtn').addEventListener('click', fetchStatus);
$('#execBtn').addEventListener('click', executeWorkflow);
$('#workflowSelect').addEventListener('change', (e) => {
  $('#execBtn').disabled = !e.target.value;
});
$('#randomBtn').addEventListener('click', generateRandom);
$('#keyBtn').addEventListener('click', createApiKey);

fetchStatus();
setInterval(fetchStatus, 30000);
fetchWorkflows();
