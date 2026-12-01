/* knit-studio UI smoke harness (dev check, not part of npm test):
 * boots the real browser scripts in Node with a stub DOM to catch boot
 * errors, missing element ids, and the profile/steps wiring paths.
 * node scripts/uismoke.mjs */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const require = createRequire(import.meta.url);
const dir = path.dirname(fileURLToPath(import.meta.url));
const pub = (f) => path.join(dir, '..', 'public', f);

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fail++; console.log('FAIL ' + name + ': ' + e.message); }
}

/* ---------- stub DOM ---------- */
const fnCache = {};
function makeCtx() {
  return new Proxy({}, {
    get(o, k) { return k in o ? o[k] : (fnCache['ctx:' + String(k)] || (fnCache['ctx:' + String(k)] = function () {})); },
    set(o, k, v) { o[k] = v; return true; }
  });
}
function makeEl(tag) {
  const store = {
    tagName: tag, style: {}, dataset: {}, children: [], value: '', textContent: '',
    innerHTML: '', checked: false, disabled: false, readOnly: false, title: '',
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } }
  };
  const el = new Proxy(store, {
    get(o, k) {
      if (k === 'getContext') return () => makeCtx();
      if (k === 'clientWidth' || k === 'clientHeight') return 800;
      if (k === 'getBoundingClientRect') return () => ({ left: 0, top: 0, width: 800, height: 600 });
      if (k === 'childElementCount') return o.children.length;
      if (k === 'appendChild') return (c) => {
        o.children.push(c);
        // stubs have no real select semantics: mirror the first option value,
        // including options that arrive inside an <optgroup>
        if (o.value === '' && c && !Array.isArray(c)) {
          var first = c.value || (c.children && c.children.length ? c.children[0].value : '');
          if (first) o.value = first;
        }
        return c;
      };
      if (k === 'insertBefore') return (c) => { o.children.unshift(c); return c; };
      if (k === 'removeChild') return (c) => c;
      if (k === 'remove') return () => {};
      if (k === 'querySelectorAll') return () => [];
      if (k === 'querySelector') return () => null;
      if (k === 'addEventListener' || k === 'setAttribute' || k === 'focus' || k === 'click') return () => {};
      if (k in o) return o[k];
      return fnCache[String(k)] || (fnCache[String(k)] = function () {});
    },
    set(o, k, v) {
      if (k === 'innerHTML' && v === '') o.children = [];
      o[k] = v;
      return true;
    }
  });
  return el;
}
const els = {};
const doc = {
  title: '',
  getElementById(id) { return els[id] || (els[id] = makeEl('div')); },
  createElement(tag) { return makeEl(tag); },
  querySelectorAll() { return []; },
  addEventListener() {},
  body: makeEl('body')
};
const store = {};
const win = {
  devicePixelRatio: 1,
  innerWidth: 1200, innerHeight: 800,
  addEventListener() {},
  matchMedia: () => ({ matches: false, addEventListener() {} })
};
Object.assign(globalThis, {
  window: win,
  document: doc,
  innerWidth: win.innerWidth,
  innerHeight: win.innerHeight,
  devicePixelRatio: 1,
  requestAnimationFrame: (fn) => setTimeout(fn, 0),
  localStorage: {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; }
  },
  fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ patterns: [], projects: [] }) }),
  alert() {}, confirm: () => true, prompt: () => null,
  Image: function () {}, FileReader: function () {},
  ResizeObserver: function () { return { observe() {}, unobserve() {}, disconnect() {} }; },
  IntersectionObserver: function () { return { observe() {}, unobserve() {}, disconnect() {} }; },
  MutationObserver: function () { return { observe() {}, disconnect() {}, takeRecords() { return []; } }; },
  URL: Object.assign(globalThis.URL || function(){}, { createObjectURL: () => 'blob:x' }),
  Blob: function () {}
});

/* ---------- boot real scripts in HTML order ---------- */
const KS = require(pub('core.js'));
globalThis.KS = KS; // UMD would set this in browsers; keep identical for siblings
t('boot browser scripts with no pattern (null-guard path)', () => {
  const files = ['core.js', 'shaping.js', 'templates.js', 'customtpl.js', 'slicer.js', 'ami.js', 'stamps.js', 'patterns.js', 'app.js'];
  // strip 'use strict' so top-level vars/functions land on globalThis for probes
  for (const f of files) (0, eval)(readFileSync(pub(f), 'utf8').replace("'use strict';", ''));
  if (typeof globalThis.setTab !== 'function') throw new Error('app.js did not boot (no setTab global)');
});

t('index.html ids referenced by app.js all exist', () => {
  const html = readFileSync(pub('index.html'), 'utf8');
  const need = ['btnSteps', 'stepsPanel', 'stepsList', 'stepsProg', 'stepsBarFill', 'stepsReset', 'stepsTxt', 'stepsClose', 'profRow', 'profHint', 'palette', 'symHint',
    'rzMode', 'rzCellsRow', 'rzGaugeRow', 'rzCmRow', 'rzLockRow', 'rzGS', 'rzGR', 'rzCmW', 'rzCmH', 'rzPrev'];
  for (const id of need) if (!html.includes('id="' + id + '"')) throw new Error('missing #' + id);
});

/* ---------- editor: gauge-driven resize ---------- */
t('gauge-targeted resize through doResize: dims + gauge follow, preview updates', () => {
  const p = KS.blank('rz', 40, 52);
  p.gauge = { stsPer10cm: 20, rowsPer10cm: 26 };
  globalThis.S.pat = p;
  globalThis.setTab('edit'); // syncForm prefills target gauge from pattern
  if (String(els.rzGS.value) !== '20' || String(els.rzGR.value) !== '26') {
    throw new Error('target gauge not prefilled: ' + els.rzGS.value + '/' + els.rzGR.value);
  }
  els.rzMode.value = 'gauge';
  globalThis.rzModeUI();
  els.rzGS.value = '30'; els.rzGR.value = '39';
  globalThis.rzPreview();
  const prev = String(els.rzPrev.textContent || '');
  if (prev.indexOf('60') < 0 || prev.indexOf('78') < 0) throw new Error('preview missing 60x78: ' + prev);
  globalThis.doResize();
  const q = globalThis.S.pat;
  if (q.width !== 60 || q.height !== 78) throw new Error('dims ' + q.width + 'x' + q.height);
  if (q.gauge.stsPer10cm !== 30 || q.gauge.rowsPer10cm !== 39) throw new Error('gauge: ' + JSON.stringify(q.gauge));
  KS.validate(q);
});

t('cm-targeted resize through doResize: cells from gauge, gauge kept', () => {
  els.rzMode.value = 'cm';
  globalThis.rzModeUI();
  els.rzCmW.value = '20'; els.rzCmH.value = '20';
  globalThis.doResize();
  const q = globalThis.S.pat; // 20cm @ 30/10cm = 60; @ 39/10cm = 78 -> already that size: refused
  if (q.width !== 60 || q.height !== 78) throw new Error('should refuse same size, got ' + q.width + 'x' + q.height);
  els.rzCmW.value = '10'; els.rzCmH.value = '10';
  globalThis.doResize();
  if (globalThis.S.pat.width !== 30 || globalThis.S.pat.height !== 39) throw new Error('cm dims ' + globalThis.S.pat.width + 'x' + globalThis.S.pat.height);
  if (globalThis.S.pat.gauge.stsPer10cm !== 30) throw new Error('gauge must be kept');
  // back to default mode for any later probes
  els.rzMode.value = 'cells';
  globalThis.rzModeUI();
});

/* ---------- editor: profile switch ---------- */
t('profile row builds 2 buttons; hand switch tags meta + hints follow profile', () => {
  globalThis.setTab('edit');
  const p = KS.blank('smoke', 6, 3);
  p.rows = ['kkkkkk', 'kkxkk.', 'kikkk.'];
  globalThis.S.pat = p;
  globalThis.setTab('edit');
  if (!els.profRow || els.profRow.children.length !== 2) throw new Error('expected 2 profile buttons, got ' + (els.profRow && els.profRow.children.length));
  globalThis.setProfile('hand');
  if (p.meta.profile !== 'hand') throw new Error('meta.profile not set');
  const hint = els.symHint.textContent || '';
  if (hint.indexOf('Knit') !== 0) throw new Error('symHint not hand-worded: ' + hint);
  globalThis.setProfile('machine');
  if ('profile' in p.meta) throw new Error('machine should delete meta.profile');
  globalThis.setProfile('hand');
});

t('hand chart renders (draw with pattern + hand profile, ctx stubs)', () => {
  globalThis.S.zoom = 10; S.ox = 5; S.oy = 5;
  globalThis.draw(); // throws if render path breaks; null-guards already exercised at boot
});

/* ---------- viewer: steps checklist ---------- */
t('openSteps renders checklist rows + persisted progress', () => {
  const p = globalThis.S.pat;
  globalThis.S.viewPat = p;
  globalThis.setTab('view');
  globalThis.openSteps();
  const res = globalThis.stepsState.res;
  if (!res || !res.steps.length) throw new Error('no steps built');
  if (res.profile !== 'hand') throw new Error('pattern profile not honored: ' + res.profile);
  if (els.stepsList.children.length !== res.total) throw new Error('rendered ' + els.stepsList.children.length + ' of ' + res.total);
  // tick step 2 and check persistence
  globalThis.stepsState.done[2] = 1;
  globalThis.stepsSetDone(globalThis.stepsState.key, globalThis.stepsState.done);
  const raw = store[globalThis.stepsState.key];
  if (!raw || !JSON.parse(raw)[2]) throw new Error('progress not persisted to localStorage');
  if (String(els.stepsProg.textContent).indexOf('/ ' + res.total) < 0) throw new Error('progress header not updated: ' + els.stepsProg.textContent);
  globalThis.closeSteps();
  if (globalThis.S.viewMode !== 'chart') throw new Error('closeSteps did not restore chart mode');
});

t('steps .txt export text builds for profiled pattern', () => {
  const res = KS.buildSteps(globalThis.S.viewPat);
  const txt = KS.stepsToText(res, { 1: true });
  if (txt.indexOf('[x] 1.') < 0 || txt.indexOf('hand-knit') < 0) throw new Error('bad export:\n' + txt.split('\n').slice(0, 3).join('\n'));
});

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
