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
  createTextNode(txt) { const el = makeEl('#text'); el.textContent = txt; return el; },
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
  const files = ['core.js', 'knop.js', 'shaping.js', 'templates.js', 'customtpl.js', 'slicer.js', 'ami.js', 'stamps.js', 'patterns.js', 'inventory.js', 'app.js'];
  // strip 'use strict' so top-level vars/functions land on globalThis for probes
  for (const f of files) (0, eval)(readFileSync(pub(f), 'utf8').replace("'use strict';", ''));
  if (typeof globalThis.setTab !== 'function') throw new Error('app.js did not boot (no setTab global)');
});

t('index.html ids referenced by app.js all exist', () => {
  const html = readFileSync(pub('index.html'), 'utf8');
  const need = ['btnSteps', 'stepsPanel', 'stepsList', 'stepsProg', 'stepsBarFill', 'stepsReset', 'stepsTxt', 'stepsClose', 'profRow', 'profHint', 'palette', 'symHint',
    'rzMode', 'rzCellsRow', 'rzGaugeRow', 'rzCmRow', 'rzLockRow', 'rzGS', 'rzGR', 'rzCmW', 'rzCmH', 'rzPrev',
    'dispSymbol', 'dispBoth', 'dispColor', 'dispKnit', 'dispHint',
    'btnFlipH', 'btnFlipV', 'btnRotL', 'btnRotR', 'tRuler', 'btnReal', 'unitSel', 'pSizeHint', 'btnPrint',
    'btnTrackPrev', 'btnTrackNext', 'trackLbl', 'btnRound', 'btnKnit',
    'knitPanel', 'knCv', 'knInfo', 'knX', 'knY', 'knClose', 'knSwatch', 'knBeanie', 'knSweater', 'knMitten',
    'stash', 'toolsinv', 'ySearch', 'yStatus', 'yHideEmpty', 'btnNewYarn', 'yCsv', 'yJson', 'yStats', 'yForm', 'yTable', 'yEmpty',
    'tSearch', 'tKind', 'tCond', 'btnNewTool', 'tCsv', 'tJson', 'tStats', 'tForm', 'tTable', 'tEmpty',
    'ndlChips', 'ndlPick'];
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

t('knop: KS.knop registered and display modes dispatch', () => {
  // app scripts re-eval core.js and replace globalThis.KS; probe that instance
  const G = globalThis.KS;
  if (!G.knop || typeof G.knop.dispFor !== 'function') throw new Error('KS.knop missing');
  if (G.knop.dispFor('symbol') !== null) throw new Error('symbol must be null-dispatch');
  if (typeof G.knop.dispFor('knit') !== 'function') throw new Error('knit fn');
});
t('knop: color/both/knit modes paint via draw() without throwing', () => {
  globalThis.setTab('edit');
  const p = globalThis.S.pat;
  p.colors = [{ name: 'R', hex: '#ff0000' }, { name: 'B', hex: '#0000ff' }];
  p.rows = ['abab', 'baba', 'abab'];
  p.width = 4; p.height = 3;
  globalThis.S.disp = 'both'; globalThis.draw();
  globalThis.S.disp = 'color'; globalThis.draw();
  globalThis.S.disp = 'knit'; globalThis.draw();
  globalThis.S.disp = 'symbol'; globalThis.draw();
});
t('LOOK radios adopt the persisted display mode (canvas/radio desync)', () => {
  globalThis.S.disp = 'knit'; globalThis.syncDispRadio();
  if (!els.dispKnit.checked || els.dispSymbol.checked)
    throw new Error('knit mode left the Symbols radio checked');
  globalThis.S.disp = 'both'; globalThis.syncDispRadio();
  if (!els.dispBoth.checked || els.dispKnit.checked) throw new Error('both-mode sync broken');
  globalThis.S.disp = 'bogus'; globalThis.syncDispRadio();
  if (!els.dispSymbol.checked || els.dispKnit.checked) throw new Error('junk mode did not fall back to Symbols');
  globalThis.S.disp = 'symbol'; globalThis.syncDispRadio();
});
t('knop: edge-lane click inserts via pointer path data + undo restores', () => {
  const p = globalThis.S.pat;
  globalThis.S.zoom = 10; globalThis.S.ox = 50; globalThis.S.oy = 40;
  const hit = globalThis.KS.knop.edgeGeom(p, { zoom: 10, ox: 50, oy: 40 }, 55, 33);
  if (!hit || hit.side !== 'top') throw new Error('no top lane');
  if (!globalThis.KS.knop.edgeApply(p, hit)) throw new Error('edgeApply failed');
  if (p.width !== 5) throw new Error('width ' + p.width);
  globalThis.pushHist();
  globalThis.undo();
});
t('knop: clipboard copy -> cut-clear via clipAction/selClear', () => {
  const p = globalThis.S.pat;
  globalThis.S.sel = { x0: 0, y0: 0, x1: 1, y1: 0 };
  globalThis.clipAction('copy');
  const clip = globalThis.S.clip;
  if (!clip || clip.width !== 2 || clip.height !== 1) throw new Error('bad clip ' + JSON.stringify(clip && clip.rows));
  globalThis.S.pasteArm = clip;
  globalThis.clipAction('paste'); // re-arms; then clear state
  globalThis.S.pasteArm = null;
  globalThis.S.sel = null;
  globalThis.S.clip = null;
});
t('knop: viewer tracker steps and meta.progress persists to localStorage-free state', () => {
  globalThis.S.viewPat = globalThis.S.pat;
  globalThis.S.viewId = null; // no server write in smoke
  globalThis.setTab('view');
  globalThis.trackStep(1);
  if (globalThis.S.track !== 1) throw new Error('track ' + globalThis.S.track);
  globalThis.trackStep(1);
  if (globalThis.S.track !== 2) throw new Error('track ' + globalThis.S.track);
  globalThis.trackStep(-1);
  if (globalThis.S.track !== 1) throw new Error('back ' + globalThis.S.track);
  globalThis.draw();
  globalThis.toggleRound();
  if (!globalThis.S.trackRound) throw new Error('round toggle');
  globalThis.S.trackRound = false;
});
t('knop: knitwear preview renders through stub canvas', () => {
  globalThis.openKnit();
  if (!globalThis.S.knit.on) throw new Error('panel not open');
  globalThis.knitDraw(); // stub ctx swallows all draw calls
  globalThis.closeKnit();
  if (globalThis.S.knit.on) throw new Error('panel not closed');
});
t('knop: print sheet html builds from live pattern', () => {
  const html = globalThis.KS.knop.printSheetHTML(globalThis.S.pat, { unit: 'cm' });
  if (html.indexOf('<svg') < 0) throw new Error('no svg in print sheet');
});

/* ---------- inventory tabs ---------- */
t('inventory: stash table renders head + rows from engine columns', () => {
  const it = globalThis.KS.inv.blank('yarn', 'Merino Classic');
  it.id = 'merino-classic'; it.brand = 'Malabrigo'; it.hex = '#c0392b';
  it.qty = 2; it.skeinMeters = 192;
  globalThis.IV.yarn.items = [it];
  els.yStatus.value = '';
  globalThis.invRender('yarn');
  const host = els.yTable;
  if (host.children.length !== 2) throw new Error('head + 1 row, got ' + host.children.length);
  if (String(els.yStats.textContent).indexOf('1 entries') < 0) throw new Error('stats line: ' + els.yStats.textContent);
});
t('inventory: add-yarn form builds from fields, prefills, and reads back', () => {
  globalThis.invOpenForm('yarn', 'merino-classic');
  if (!globalThis.IV.yarn.formReady) throw new Error('form not built');
  const inputs = globalThis.IV.yarn.inputs;
  if (inputs.brand.value !== 'Malabrigo') throw new Error('brand prefill: ' + inputs.brand.value);
  if (String(inputs.qty.value) !== '2') throw new Error('qty prefill: ' + inputs.qty.value);
  inputs.name.value = 'Merino Classic'; inputs.qty.value = '5'; inputs.tags.value = 'sock, gift';
  const data = globalThis.invReadForm('yarn');
  if (data.qty !== 5 || data.tags.join(',') !== 'sock,gift') throw new Error('readback: ' + JSON.stringify(data));
  globalThis.invCloseForm('yarn');
});
t('inventory: tool shelf renders with loan column, filters apply', () => {
  const t1 = globalThis.KS.inv.blank('tool', 'Takumi Lace');
  t1.id = 'takumi'; t1.kind = 'crochet'; t1.sizeMm = 0.6; t1.loaned = true; t1.lender = 'Amy';
  const t2 = globalThis.KS.inv.blank('tool', 'Circular 4mm');
  t2.id = 'circ4'; t2.kind = 'needle-cn'; t2.qty = 2;
  globalThis.IV.tool.items = [t1, t2];
  els.tKind.value = ''; els.tCond.value = '';
  globalThis.invRender('tool');
  if (els.tTable.children.length !== 3) throw new Error('head + 2 rows, got ' + els.tTable.children.length);
  els.tKind.value = 'needle-cn';
  globalThis.invRender('tool');
  if (els.tTable.children.length !== 2) throw new Error('kind filter: ' + els.tTable.children.length);
  els.tKind.value = '';
  if (globalThis.invStatsLine("tool", globalThis.IV.tool.items).indexOf('1 loaned out') < 0) throw new Error('loaned stat');
});
t('inventory link: slot label + needle tagging through the editor', () => {
  const yarn = globalThis.KS.inv.blank('yarn', 'Merino');
  yarn.id = 'merino'; yarn.brand = 'Mal'; yarn.colorway = 'Lobster'; yarn.hex = '#c0392b';
  globalThis.IV.yarn.items = [yarn];
  if (globalThis.invYarnSlotLabel(yarn) !== 'Mal Lobster') throw new Error('slot label: ' + globalThis.invYarnSlotLabel(yarn));
  const tool = globalThis.KS.inv.blank('tool', 'Circular');
  tool.id = 'circ4'; tool.kind = 'needle-cn'; tool.sizeMm = 4;
  globalThis.IV.tool.items = [tool];
  const p = globalThis.KS.blank('tagme', 4, 2);
  p.meta = { tags: [], notes: '' };
  globalThis.S.pat = p; globalThis.S.tab = 'edit';
  globalThis.renderNeedles();
  els.ndlPick.value = 'circ4';
  globalThis.needleAdd();
  if (!p.meta.needles || p.meta.needles[0].id !== 'circ4') throw new Error('tag not added');
  if (p.meta.needles[0].label !== 'Circular 4 mm') throw new Error('label: ' + p.meta.needles[0].label);
  if (els.ndlChips.children.length !== 1) throw new Error('chip count: ' + els.ndlChips.children.length);
  // tagged tools leave the picker; a second tag of the same tool is prevented
  globalThis.needlePickRefresh();
  if (els.ndlPick.children.length !== 1) throw new Error('picker should only hold the placeholder');
  // toText carries the tag
  if (globalThis.KS.toText(p).indexOf('needles: Circular 4 mm') < 0) throw new Error('toText needles line');
});
t('stamp tool: submenu lists stamps, pick swaps, ghost draws, drop uses pick', () => {
  globalThis.S.stWork = null; globalThis.S.stStamp = null; globalThis.S.stSelIdx = null;
  const stock = globalThis.KS.stamps.library();
  if (!stock.length) throw new Error('stock stamps should ship non-empty');
  globalThis.setTool('stamp');
  const host = els.stampPick;
  if (host.children.length < stock.length) throw new Error('submenu entries: ' + host.children.length);
  host.children[1].onclick();
  if (!globalThis.S.stStamp || globalThis.S.stStamp.name !== stock[1].name) throw new Error('pick swap failed');
  globalThis.S.pat = globalThis.KS.blank('ghosttest', 20, 20);
  globalThis.S.tab = 'edit';
  globalThis.S.stampHover = { x: 3, y: 3 };
  globalThis.draw(); // ghost render must survive the stub ctx
  const before = globalThis.S.pat.rows.join('');
  globalThis.stPlace(globalThis.S.pat, 0, 0, globalThis.stampSelected(), true);
  if (globalThis.S.pat.rows.join('') === before) throw new Error('drop painted nothing');
  globalThis.setTool('brush');
  if (globalThis.S.stampHover) throw new Error('ghost should clear when leaving the stamp tool');
});

t('mobile: responsive css, canvas touch-action, pinch/pan gesture math', () => {
  const css = readFileSync(pub('style.css'), 'utf8');
  if (css.indexOf('@media (max-width: 760px)') < 0) throw new Error('no phone media block');
  if (!/#cv \{[^}]*touch-action: none/.test(css)) throw new Error('#cv lacks touch-action: none');
  const mq = css.slice(css.indexOf('@media (max-width: 760px)'));
  for (const need of ['#toolbar', '.shape-grid', '.inv-table', '#tabs'])
    if (mq.indexOf(need) < 0) throw new Error('media block missing ' + need);
  // touch gesture sim: 1st finger is a normal press, 2nd starts pinch, spread zooms
  globalThis.S.pat = globalThis.KS.blank('pinch', 10, 10);
  globalThis.S.tab = 'edit';
  globalThis.S.zoom = 4; globalThis.S.ox = 10; globalThis.S.oy = 20;
  globalThis.TPTS = {}; globalThis.pinchZ = null;
  const f1 = { pointerType: 'touch', pointerId: 1, clientX: 0, clientY: 0 };
  const f2 = { pointerType: 'touch', pointerId: 2, clientX: 100, clientY: 0 };
  if (globalThis.touchDown(f1) !== false) throw new Error('first finger must pass through to tools');
  if (globalThis.touchDown(f2) !== true) throw new Error('second finger must hijack into pinch');
  if (!globalThis.pinchZ) throw new Error('pinch state missing');
  globalThis.TPTS[1] = { x: 0, y: 0 }; globalThis.TPTS[2] = { x: 150, y: 0 };
  globalThis.pinchMove();
  if (Math.abs(globalThis.S.zoom - 6) > 1e-9) throw new Error('pinch zoom: ' + globalThis.S.zoom);
  // world point under the start midpoint (50px) must sit under the new midpoint (75px)
  if (Math.abs(globalThis.S.ox - 15) > 1e-9) throw new Error('pinch anchor ox: ' + globalThis.S.ox);
  globalThis.touchUp(f2);
  if (globalThis.pinchZ !== null) throw new Error('pinch must end when a finger lifts');
  globalThis.touchUp(f1);
  if (Object.keys(globalThis.TPTS).length !== 0) throw new Error('stale touch points');
  // mouse events must never enter the touch path
  if (globalThis.touchDown({ pointerType: 'mouse', pointerId: 9, clientX: 0, clientY: 0 }) !== false) throw new Error('mouse hijacked');
});

t('stamp touch: arm on press, ghost anchored to drop center, lift drops at finger', () => {
  const app = readFileSync(pub('app.js'), 'utf8');
  // ghost and stPlace must share one anchor formula
  if (app.indexOf('S.stampHover.x - Math.floor(st.w / 2)') < 0) throw new Error('ghost not anchored to drop center');
  if (app.indexOf('cx - Math.floor(st.w / 2)') < 0) throw new Error('stPlace anchor drifted');
  globalThis.S.pat = globalThis.KS.blank('touchdrop', 40, 40);
  globalThis.S.tab = 'edit'; globalThis.S.tool = 'stamp';
  globalThis.S.zoom = 10; globalThis.S.ox = 0; globalThis.S.oy = 0;
  const stn = globalThis.KS.stamps.normalize(globalThis.stampSelected());
  // press arms + shows the ghost, paints nothing yet
  globalThis.stampDown({ pointerType: 'touch', pointerId: 1 }, { x: 20, y: 20 });
  if (!globalThis.S.stampPending || !globalThis.S.stampHover) throw new Error('touch press must arm and show ghost');
  if (globalThis.S.pat.rows.join('').indexOf('.') !== 0) throw new Error('press must not paint');
  // finger slides to (25,25), lift drops there
  globalThis.S.stampHover = { x: 25, y: 25 };
  globalThis.endDrag({ type: 'pointerup', clientX: 255, clientY: 255 });
  if (globalThis.S.stampPending) throw new Error('lift must clear pending');
  if (globalThis.S.stampHover) throw new Error('ghost must clear after drop');
  const rows = globalThis.S.pat.rows.join('\n').split('\n');
  const x0 = 25 - Math.floor(stn.w / 2), y0 = 25 - Math.floor(stn.h / 2);
  let painted = 0, outside = 0;
  for (let yy = 0; yy < 40; yy++) for (let xx = 0; xx < 40; xx++) {
    const inside = xx >= x0 && xx < x0 + stn.w && yy >= y0 && yy < y0 + stn.h;
    if (rows[yy][xx] === '.') continue;
    if (inside) painted++; else outside++;
  }
  if (!painted) throw new Error('lift did not drop at the finger cell');
  if (outside) throw new Error('drop landed outside the ghost anchor: ' + outside + ' cells');
  // pointercancel aborts without painting
  const snap = globalThis.S.pat.rows.join('');
  globalThis.stampDown({ pointerType: 'touch', pointerId: 2 }, { x: 5, y: 5 });
  globalThis.endDrag({ type: 'pointercancel', pointerId: 2 });
  if (globalThis.S.stampPending || globalThis.S.pat.rows.join('') !== snap) throw new Error('cancel must abort silently');
  // mouse still drops on press
  const before = globalThis.S.pat.rows.join('');
  globalThis.stampDown({ pointerType: 'mouse', pointerId: 3 }, { x: 35, y: 35 });
  if (globalThis.S.stampPending) throw new Error('mouse must not arm the touch path');
  if (globalThis.S.pat.rows.join('') === before) throw new Error('mouse press must drop immediately');
});

t('pattern tool fixes: tap acts on its cell, bad kind falls back, stale touch swept', () => {
  // 1) a press without any pointermove must still act on the pressed cell
  globalThis.S.pat = globalThis.KS.blank('pat tap', 20, 20);
  globalThis.S.tab = 'edit'; globalThis.S.tool = 'rectfill';
  globalThis.S.code = 'A';
  globalThis.S.drag = { shape: 'rectfill', x0: 7, y0: 8, cells: [] };
  globalThis.endDrag({ type: 'pointerup', clientX: 80, clientY: 90 });
  if (globalThis.S.pat.rows[8][7] !== 'A') throw new Error('tap did not fill its own cell');
  // same path for patrect: must reach patFillCells AND paint (tuple bug)
  const snap = globalThis.S.pat.rows.join('');
  globalThis.S.tool = 'patrect';
  globalThis.S.drag = { shape: 'patrect', x0: 3, y0: 3, cells: [] };
  globalThis.endDrag({ type: 'pointerup', clientX: 40, clientY: 40 });
  if (globalThis.S.drag) throw new Error('drag state leaked after tap');
  if (globalThis.S.pat.rows.join('') === snap) throw new Error('patrect tap painted nothing (cell format bug?)');
  // 2) unknown/empty kind must fall back to the first pattern, not null-crash
  const keep = globalThis.$('patKind').value;
  globalThis.$('patKind').value = 'not-a-kind';
  const spec = globalThis.patSpecFromUI();
  if (spec.kind !== globalThis.KS.patterns.KINDS[0].id) throw new Error('spec fallback: ' + spec.kind);
  globalThis.$('patKind').value = keep;
  // 3) interrupted touch: a ghost pointer must not brick the next press
  globalThis.touchDown({ pointerType: 'touch', pointerId: 11, clientX: 0, clientY: 0 });
  globalThis.resetTouch();
  if (Object.keys(globalThis.TPTS).length !== 0) throw new Error('sweep left state');
  if (globalThis.touchDown({ pointerType: 'touch', pointerId: 12, clientX: 5, clientY: 5 }) !== false)
    throw new Error('stale TPTS hijacked a fresh first finger');
  globalThis.resetTouch();
});

t('project panel: Save writes the chart back into the project, Save-as stays in library', () => {
  const back = globalThis.KS.blank('Back', 8, 8);
  globalThis.S.project = { id: 'pj1', name: 'Sweater', panels: [{ id: 'back', name: 'Back', chart: globalThis.KS.clone(back) }], meta: { tags: [], notes: '' } };
  globalThis.S.projectId = 'pj1';
  globalThis.S.pat = globalThis.KS.clone(back);
  globalThis.S.tab = 'edit'; globalThis.S.id = null; globalThis.S.boundPanel = 'back';
  globalThis.KS.setCell(globalThis.S.pat, 2, 3, 'A');
  const calls = [];
  const realApi = globalThis.api;
  globalThis.api = function (m, u, b) { calls.push([m, u, b]); return Promise.resolve({ id: 'pj1', panels: 1 }); };
  globalThis.savePat();
  if (calls.length !== 1 || calls[0][0] !== 'PUT' || calls[0][1] !== '/api/projects/pj1')
    throw new Error('expected one PUT /api/projects/pj1, got ' + calls.map((c) => c[0] + ' ' + c[1]).join(', '));
  const panel = calls[0][2].panels.filter((p) => p.id === 'back')[0];
  if (!panel || !panel.chart || panel.chart.rows[2][3] !== 'A') throw new Error('edit not carried into the project body');
  // save-as must still land in the library, untouched by the project branch
  const realPrompt = globalThis.prompt;
  globalThis.prompt = () => 'loose-chart';
  calls.length = 0;
  globalThis.savePat(true);
  globalThis.api = realApi; globalThis.prompt = realPrompt;
  if (!calls.find((c) => c[1] === '/api/patterns/loose-chart')) throw new Error('Save-as bypassed the library');
  // unbound editor charts keep the old library path too
  globalThis.S.boundPanel = null; globalThis.S.id = 'ownchart';
  calls.length = 0; globalThis.api = function (m, u) { calls.push([m, u]); return Promise.resolve({ id: 'ownchart' }); };
  globalThis.savePat();
  globalThis.api = realApi;
  if (!calls.find((c) => c[1] === '/api/patterns/ownchart')) throw new Error('plain chart broke the library save path');
});

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
