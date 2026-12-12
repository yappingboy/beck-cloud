/* tools-hub-v2-card132db512 — CSP-safe rebuild of the tools hub.
 * Edge CSP is `script-src 'self'`, so nothing here may be inlined: no inline
 * handlers, no inline scripts (this file is what makes the page work again).
 * Tool calls go to same-origin /api/proxy/* routes on this host (see
 * flux/infrastructure/micro/micro-app/tools-hub.yaml); Traefik rewrites them
 * onto the backends. The old code fetched the per-tool hosts cross-origin:
 * no ACAO headers + connect-src 'self' meant every call was dead.
 * Result rendering is textContent/blob only: no innerHTML with API data.
 * API contracts verified against backend sources on 2026-12-12:
 *   hash       POST /api/v1/hash   {algo,key,input}       -> result.hash
 *   converter  POST /api/v1/convert{operation,input}      -> result.result
 *   shortener  POST /api/v1/links  {originalUrl,customCode,expiresIn(sec)} -> result.url
 *   qr         POST /api/v1/qr     {data,size,ec=LOW|MEDIUM|QUARTILE|HIGH} -> PNG binary
 *   format     POST /api/v1/fmt    {operation,input}      -> result.result
 */
'use strict';

const TOOLS = {
  hash: {
    endpoint: '/api/proxy/hash',
    fields: ['algo', 'key', 'input'],
    numbers: [],
    resultKey: 'hash',
  },
  converter: {
    endpoint: '/api/proxy/convert',
    fields: ['operation', 'input'],
    numbers: [],
    resultKey: 'result',
  },
  short: {
    endpoint: '/api/proxy/shorten',
    fields: ['originalUrl', 'customCode', 'expireAfter'],
    numbers: ['expireAfter'],
    resultKey: 'url',
    // UI speaks minutes; the API speaks seconds.
    transform(body) {
      const out = { ...body };
      if (out.expireAfter) out.expiresIn = Math.trunc(out.expireAfter) * 60;
      delete out.expireAfter;
      return out;
    },
  },
  qr: {
    endpoint: '/api/proxy/qr',
    fields: ['data', 'size', 'errorCorrection'],
    numbers: ['size'],
    binary: true,
  },
  format: {
    endpoint: '/api/proxy/format',
    fields: ['operation', 'input'],
    numbers: [],
    resultKey: 'result',
  },
};

const VALIDATORS = {
  hash(body) {
    if (!body.input) return 'Input is required.';
    if (body.algo === 'sha256-hmac' && !body.key) return 'HMAC key is required for SHA-256 HMAC.';
    return null;
  },
  converter(body) {
    // The backend requires input for every operation, UUID included.
    if (!body.input) return 'Input is required (ignored for UUID / random, but must not be empty).';
    return null;
  },
  short(body) {
    if (!body.originalUrl) return 'Original URL is required.';
    if (!/^https?:\/\/\S+\.\S+/.test(body.originalUrl)) return 'URL must be absolute and start with http:// or https://';
    if (body.customCode && !/^[A-Za-z0-9_-]{3,20}$/.test(body.customCode)) return 'Custom code: 3-20 letters, digits, dash or underscore.';
    if (body.expireAfter !== undefined && (!Number.isInteger(body.expireAfter) || body.expireAfter < 1)) return 'Expire after must be a whole number of minutes (≥ 1).';
    return null;
  },
  qr(body) {
    if (!body.data) return 'Data is required.';
    if (body.size !== undefined && (body.size < 64 || body.size > 4000)) return 'Size must be between 64 and 4000 px.';
    return null;
  },
  format(body) {
    if (!body.input) return 'Input is required.';
    return null;
  },
};

/* ---------- payload ---------- */

function buildPayload(card, cfg) {
  let body = {};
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
  if (cfg.transform) body = cfg.transform(body);
  return body;
}

/* ---------- result rendering (textContent/blob only — XSS-safe) ---------- */

function clearResult(el) {
  el.textContent = '';
  el.classList.remove('visible', 'error', 'success');
  if (el._objectUrl) { URL.revokeObjectURL(el._objectUrl); el._objectUrl = null; }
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

function showQrResult(el, blob, ext) {
  clearResult(el);
  const url = URL.createObjectURL(blob);
  el._objectUrl = url;
  const actions = document.createElement('div');
  actions.className = 'result-actions';
  const dl = makeAction('download', (btn) => {
    const a = document.createElement('a');
    a.href = url;
    a.download = 'qr.' + ext;
    document.body.appendChild(a);
    a.click();
    a.remove();
    flash(btn, '✓ saved', 'download');
  });
  actions.appendChild(dl);
  const img = document.createElement('img');
  img.src = url;
  img.alt = 'Generated QR code';
  el.append(actions, img);
  el.classList.add('visible', 'success');
}

/* ---------- response helpers ---------- */

function extractError(data, fallback) {
  if (data && typeof data === 'object') {
    if (typeof data.error === 'string') return data.error;
    if (data.result && typeof data.result === 'object' && typeof data.result.error === 'string') return data.result.error;
    if (typeof data.message === 'string') return data.message;
  }
  return fallback;
}

function unwrap(data, cfg) {
  if (data && typeof data === 'object') {
    const r = data.result;
    if (r && typeof r === 'object') {
      if (cfg.resultKey && typeof r[cfg.resultKey] === 'string') return r[cfg.resultKey];
      if (typeof r.result === 'string') return r.result;
    }
    if (typeof r === 'string') return r;
  }
  if (typeof data === 'string') return data;
  return JSON.stringify(data, null, 2);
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

    if (cfg.binary) {
      // qr-generator answers PNG/SVG binary on success, JSON only on errors.
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok || !ct.startsWith('image/')) {
        let data = null;
        try { data = JSON.parse(await res.text()); } catch { /* not json */ }
        showError(el, extractError(data, '') || 'HTTP ' + res.status + ' — unexpected response from service.');
        return;
      }
      const blob = await res.blob();
      showQrResult(el, blob, ct.includes('svg') ? 'svg' : 'png');
      return;
    }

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

    const text = data === null && raw ? raw : unwrap(data, cfg);
    if (text === null || text === undefined || text === '') {
      showError(el, extractError(data, 'Empty response from service.'));
      return;
    }
    showTextResult(el, text);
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
