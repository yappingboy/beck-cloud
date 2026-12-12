/* tools-hub-v2-card132db512 — CSP-safe rebuild of the tools hub.
 * Edge CSP is `script-src 'self'`, so nothing here may be inlined: no inline
 * handlers, no inline scripts (this file is what makes the page work again).
 * All tool calls go to same-origin /api/proxy/* routes on this host (see
 * flux/infrastructure/micro/micro-app/tools-hub.yaml) — the backend APIs have
 * no CORS headers and the page CSP sets connect-src 'self', so same-origin
 * proxying is what makes fetches actually reach the backends.
 * Results are rendered with textContent only: no innerHTML with API data,
 * which also closes the old XSS hole. */
'use strict';

const TOOLS = {
  hash: {
    endpoint: '/api/proxy/hash',
    fields: ['algo', 'key', 'input'],
    numbers: [],
  },
  converter: {
    endpoint: '/api/proxy/convert',
    fields: ['operation', 'input'],
    numbers: [],
  },
  short: {
    endpoint: '/api/proxy/shorten',
    fields: ['originalUrl', 'customCode', 'expireAfter'],
    numbers: ['expireAfter'],
  },
  qr: {
    endpoint: '/api/proxy/qr',
    fields: ['data', 'template', 'size', 'errorCorrection'],
    numbers: ['size'],
  },
  format: {
    endpoint: '/api/proxy/format',
    fields: ['operation', 'input'],
    numbers: [],
  },
};

const VALIDATORS = {
  hash(body) {
    if (!body.input) return 'Input is required.';
    if (body.algo === 'sha256-hmac' && !body.key) return 'HMAC key is required for SHA-256 HMAC.';
    return null;
  },
  converter(body) {
    const freeform = ['uuid_v4', 'random_string'];
    if (!body.input && !freeform.includes(body.operation)) return 'Input is required for this operation.';
    return null;
  },
  short(body) {
    if (!body.originalUrl) return 'Original URL is required.';
    if (!/^https?:\/\/\S+\.\S+/.test(body.originalUrl)) return 'URL must be absolute and start with http:// or https://';
    if (body.customCode && !/^[A-Za-z0-9_-]{1,64}$/.test(body.customCode)) return 'Custom code: letters, digits, dash, underscore only (max 64).';
    if (body.expireAfter !== undefined && (!Number.isInteger(body.expireAfter) || body.expireAfter < 1)) return 'Expire after must be a whole number of minutes (≥ 1).';
    return null;
  },
  qr(body) {
    if (!body.data) return 'Data is required.';
    if (body.size !== undefined && (body.size < 64 || body.size > 2000)) return 'Size must be between 64 and 2000 px.';
    return null;
  },
  format(body) {
    if (!body.input) return 'Input is required.';
    return null;
  },
};

/* ---------- payload ---------- */

function buildPayload(card, cfg) {
  const body = {};
  for (const f of cfg.fields) {
    const el = card.querySelector('[data-field="' + f + '"]');
    if (!el) continue;
    const v = el.value.trim();
    if (!v) continue;
    if (cfg.numbers.includes(f)) {
      const n = Number(v);
      if (Number.isFinite(n)) body[f] = n;
    } else {
      body[f] = v;
    }
  }
  return body;
}

/* ---------- result rendering (textContent only — XSS-safe) ---------- */

function clearResult(el) {
  el.textContent = '';
  el.classList.remove('visible', 'error', 'success');
}

function showError(el, msg) {
  clearResult(el);
  el.textContent = msg || 'Request failed.';
  el.classList.add('visible', 'error');
}

function makeAction(label, handler) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.addEventListener('click', (e) => { e.stopPropagation(); handler(b); });
  return b;
}

function flash(btn, label, restoreTo) {
  btn.textContent = label;
  setTimeout(() => { btn.textContent = restoreTo; }, 1200);
}

function copyText(btn, str) {
  const restoreTo = btn.dataset.label || 'copy';
  navigator.clipboard.writeText(str).then(
    () => flash(btn, '✓ copied', restoreTo),
    () => flash(btn, '✗ failed', restoreTo),
  );
}

function downloadBlob(btn, b64, filename) {
  try {
    const bin = atob(b64.replace(/\s+/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    flash(btn, '✓ saved', 'download PNG');
  } catch {
    flash(btn, '✗ failed', 'download PNG');
  }
}

function showTextResult(el, text) {
  clearResult(el);
  const actions = document.createElement('div');
  actions.className = 'result-actions';
  const copy = makeAction('copy', (btn) => copyText(btn, text));
  copy.dataset.label = 'copy';
  actions.appendChild(copy);
  const pre = document.createElement('pre');
  pre.className = 'result-body';
  pre.textContent = text;
  el.append(actions, pre);
  el.classList.add('visible', 'success');
}

function showQrResult(el, b64) {
  clearResult(el);
  const actions = document.createElement('div');
  actions.className = 'result-actions';
  const copy = makeAction('copy base64', (btn) => copyText(btn, b64));
  copy.dataset.label = 'copy base64';
  const dl = makeAction('download PNG', (btn) => downloadBlob(btn, b64, 'qr.png'));
  actions.append(copy, dl);
  const img = document.createElement('img');
  img.src = 'data:image/png;base64,' + b64;
  img.alt = 'Generated QR code';
  el.append(actions, img);
  el.classList.add('visible', 'success');
}

/* ---------- response unwrapping ---------- */

function unwrap(data) {
  if (data && typeof data === 'object') {
    if (data.result && typeof data.result === 'object' && 'result' in data.result) return String(data.result.result);
    if (typeof data.result === 'string') return data.result;
    if (typeof data.result === 'object' && data.result !== null && 'error' in data.result) return null;
  }
  if (typeof data === 'string') return data;
  return JSON.stringify(data, null, 2);
}

function extractError(data, fallback) {
  if (data && typeof data === 'object') {
    if (typeof data.error === 'string') return data.error;
    if (data.result && typeof data.result === 'object' && typeof data.result.error === 'string') return data.result.error;
    if (typeof data.message === 'string') return data.message;
  }
  return fallback;
}

/* ---------- call ---------- */

async function run(btn) {
  const card = btn.closest('.card');
  if (!card || btn.disabled) return;
  const tool = card.dataset.tool;
  const cfg = TOOLS[tool];
  const el = card.querySelector('.result');
  if (!cfg || !el) return;

  clearResult(el);
  const body = buildPayload(card, cfg);
  const invalid = VALIDATORS[tool] ? VALIDATORS[tool](body) : null;
  if (invalid) { showError(el, invalid); return; }

  const label = btn.dataset.label || btn.textContent;
  btn.dataset.label = label;
  btn.disabled = true;
  btn.textContent = '…';

  try {
    const res = await fetch(cfg.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const raw = await res.text();
    let data = null;
    try { data = JSON.parse(raw); } catch { /* keep raw */ }

    if (!res.ok) {
      const detail = extractError(data, '') || raw.slice(0, 300) || res.statusText;
      showError(el, 'HTTP ' + res.status + ' — ' + detail);
      return;
    }
    if (data && typeof data === 'object' && data.status && data.status !== 'success') {
      showError(el, extractError(data, 'Service reported an error.'));
      return;
    }

    const text = unwrap(data);
    if (text === null || text === '') { showError(el, extractError(data, 'Empty response from service.')); return; }

    if (tool === 'qr') {
      showQrResult(el, text.replace(/^data:image\/png;base64,/, ''));
    } else {
      showTextResult(el, text);
    }
  } catch (err) {
    showError(el, 'Network error: ' + (err && err.message ? err.message : String(err)));
  } finally {
    btn.disabled = false;
    btn.textContent = btn.dataset.label || label;
  }
}

/* ---------- panel toggle (event delegation, no stopPropagation games) ---------- */

function closeOpen() {
  document.querySelectorAll('.card.open').forEach((c) => c.classList.remove('open'));
}

function toggle(card) {
  const wasOpen = card.classList.contains('open');
  closeOpen();
  if (!wasOpen) card.classList.add('open');
}

document.addEventListener('click', (e) => {
  const runBtn = e.target.closest('button.run');
  if (runBtn) { e.preventDefault(); run(runBtn); return; }

  // Links (status page, link-out cards) keep native behavior.
  if (e.target.closest('a')) return;

  // Clicks anywhere inside an open panel must not collapse it — this covers
  // selects/options/inputs without per-input stopPropagation.
  if (e.target.closest('.panel')) return;

  const card = e.target.closest('.card');
  if (card && !card.classList.contains('linkout')) { toggle(card); return; }

  if (!card) closeOpen(); // outside click closes
});

/* Enter runs the tool; Shift+Enter stays a newline in textareas. */
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const t = e.target;
  if (!t.matches('.card input, .card textarea')) return;
  if (t.matches('textarea') && e.shiftKey) return;
  e.preventDefault();
  const btn = t.closest('.panel').querySelector('button.run');
  if (btn) run(btn);
});

/* ---------- search filter ---------- */

document.addEventListener('input', (e) => {
  if (e.target.id !== 'search') return;
  const q = e.target.value.toLowerCase();
  document.querySelectorAll('.card').forEach((c) => {
    const h = c.querySelector('h2');
    const p = c.querySelector('p');
    const hay = ((h ? h.textContent : '') + ' ' + (p ? p.textContent : '')).toLowerCase();
    c.style.display = hay.includes(q) ? '' : 'none';
  });
});
