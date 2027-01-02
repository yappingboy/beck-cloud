/* knop selftest: transforms, edge ops, clipboard/wand, edge-lane geometry,
 * units, color usage, print sheet, display dispatch. Pure parts only;
 * canvas renderers are exercised by the uismoke harness. */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const KS = require(path.join(__dirname, '../public/core.js'));
globalThis.KS = KS;
const N = require(path.join(__dirname, '../public/knop.js'));

let doneCount = 0, failCount = 0;
function t(name, fn) {
  try { fn(); console.log('ok   ' + name); doneCount++; }
  catch (e) { console.log('FAIL ' + name + ': ' + e.message); failCount++; }
}
function eq(a, b, what) {
  if (a !== b) throw new Error((what || 'eq') + ': ' + JSON.stringify(a) + ' != ' + JSON.stringify(b));
}

/* ---------- transforms ---------- */
t('knit preview (hand): each stitch type gets a distinct fabric shape', () => {
  const knit = N.dispFor('knit', 'hand');
  if (typeof knit !== 'function') throw new Error('no knit painter');
  const trace = (code) => {
    const log = [];
    const ctx = new Proxy({}, {
      get(o, k) { return k in o ? o[k] : function () { log.push(k + ':' + [].slice.call(arguments).map(a => typeof a === 'number' ? Math.round(a * 100) / 100 : a).join(',')); }; },
      set(o, k, v) { log.push(k + '=' + v); return true; }
    });
    knit(ctx, code, 0, 0, 20, null, 0, 0);
    if (!log.length) throw new Error(code + ' paints nothing');
    return log.join('|');
  };
  const shapes = {};
  ['k', 'x', 'i', '<', '>', 'l', 'r', 'h', 'm', 'd', 'z', 'e'].forEach((code) => { shapes[code] = trace(code); });
  // fabric realism: cast-on, bind-off and held stitches are invisible in
  // real fabric - they must paint exactly like a plain knit stitch
  ['c', 'f', 's'].forEach((code) => {
    if (trace(code) !== shapes.k) throw new Error(code + ' must look like a plain stitch in knit preview');
  });
  if (shapes.x === shapes.k) throw new Error('purl looks like a knit');
  if (shapes.i === shapes.k) throw new Error('yo looks like a knit');
  if (shapes['<'] === shapes['>']) throw new Error('decrease leans do not differ');
  if (shapes.l === shapes.r) throw new Error('m1L/m1R fabric shapes identical');
  const seen = new Map();
  Object.keys(shapes).forEach((code) => {
    if (seen.has(shapes[code])) throw new Error(code + ' identical to ' + seen.get(shapes[code]));
    seen.set(shapes[code], code);
  });
});
t('knit preview (hand): simulator yarn - curved strands, twist striations, per-cell wobble', () => {
  const knit = N.dispFor('knit', 'hand');
  const trace = (code, c, x, y) => {
    const log = [];
    const ctx = new Proxy({}, {
      get(o, k) { return k in o ? o[k] : function () { log.push(k + ':' + [].slice.call(arguments).map(a => typeof a === 'number' ? Math.round(a * 100) / 100 : a).join(',')); }; },
      set(o, k, v) { log.push(k + '=' + v); return true; }
    });
    knit(ctx, code, 0, 0, c, null, x, y);
    return log.join('|');
  };
  const big = trace('k', 40, 3, 5);
  if (!/quadraticCurveTo/.test(big)) throw new Error('knit legs are not curved yarn strands');
  const moves = (big.match(/moveTo:/g) || []).length;
  if (moves < 12) throw new Error('too few yarn strokes/striations for a big stitch: ' + moves);
  if (trace('k', 40, 3, 5) === trace('k', 40, 4, 5)) throw new Error('tension wobble missing - identical cells look machine-made');
  if (trace('k', 40, 3, 5) !== trace('k', 40, 3, 5)) throw new Error('wobble not deterministic');
  if (!/quadraticCurveTo/.test(trace('x', 40, 3, 5))) throw new Error('purl bump is not a rolled strand');
  if (!/quadraticCurveTo/.test(trace('z', 40, 3, 5))) throw new Error('cable strands are not twisted curves');
});
t('knit preview (machine): behavior unchanged (uniform V + dark x cell)', () => {
  const knit = N.dispFor('knit', 'machine');
  const trace = (code) => {
    const log = [];
    const ctx = new Proxy({}, {
      get(o, k) { return k in o ? o[k] : function () { log.push(k); }; },
      set(o, k, v) { log.push(k); return true; }
    });
    knit(ctx, code, 0, 0, 20, null, 0, 0);
    return log.join(',');
  };
  if (!/fillRect/.test(trace('x'))) throw new Error('machine x lost its dark cell');
  if (/strokeRect/.test(trace('k'))) throw new Error('machine knit should stay a plain V at small size');
});

t('flipH / flipV mirror rows', () => {
  const p = KS.blank('t', 3, 2);
  p.rows = ['ab.', '..c'];
  eq(N.flipH(p).rows.join('|'), '.ba|c..', 'flipH');
  eq(N.flipV(p).rows.join('|'), '..c|ab.', 'flipV');
  eq(N.flipH(p).width, 3);
});
t('rot90 cw/cw2 is 180, dims swap', () => {
  const p = KS.blank('t', 3, 2);
  p.rows = ['ab.', '..c'];
  const r1 = N.rot90(p, true);
  eq(r1.width, 2, 'w'); eq(r1.height, 3, 'h');
  eq(r1.rows.join('|'), '..|ab|..'.replace('..|ab|..', '.a|.b|c.'), 'cells');
  const r2 = N.rot90(N.rot90(p, true), true);
  eq(r2.rows.join('|'), p.rows.map((r, i) => r.split('').reverse().join('')).reverse().join('|'), '180');
  const ccw = N.rot90(p, false);
  const back = N.rot90(ccw, true);
  eq(back.rows.join('|'), p.rows.join('|'), 'ccw then cw = identity');
});
t('rot90 swaps gauge axes', () => {
  const p = KS.blank('t', 4, 2);
  p.gauge = { stsPer10cm: 20, rowsPer10cm: 28 };
  const r = N.rot90(p, true);
  eq(r.gauge.stsPer10cm, 28, 'sts'); eq(r.gauge.rowsPer10cm, 20, 'rows');
});
t('transforms keep colors/meta, output validates', () => {
  const p = KS.blank('t', 2, 2);
  p.rows = ['ab', 'ba'];
  p.colors = [{ name: 'R', hex: '#ff0000' }, { name: 'B', hex: '#0000ff' }];
  p.meta = { tags: ['x'], notes: 'n' };
  const r = N.rot90(p, true);
  KS.validate(r);
  eq(r.colors.length, 2, 'colors kept');
  eq(r.meta.notes, 'n', 'meta kept');
});

/* ---------- edge insert/delete ---------- */
t('insertRow/deleteRow full-width rows', () => {
  const p = KS.blank('q', 2, 2); p.rows = ['kk', 'kk'];
  if (!N.insertRow(p, 1)) throw new Error('insert failed');
  eq(p.rows.join('|'), 'kk|..|kk', 'blank row full width');
  eq(p.height, 3, 'height tracked');
  if (!N.insertRow(p, 0, 'x')) throw new Error('insert with code failed');
  eq(p.rows[0], 'xx', 'code row');
  if (!N.deleteRow(p, 2)) throw new Error('delete failed');
  eq(p.rows.join('|'), 'xx|kk|kk', 'delete by index');
});
t('insertCol/deleteCol per-row, guarded at 1', () => {
  const p = KS.blank('q', 2, 2); p.rows = ['kk', 'kk'];
  if (!N.insertCol(p, 1, 'a')) throw new Error('insertCol failed');
  eq(p.rows.join('|'), 'kak|kak', 'col of code');
  eq(p.width, 3, 'width tracked');
  if (!N.deleteCol(p, 0)) throw new Error('deleteCol failed');
  eq(p.rows.join('|'), 'ak|ak', 'del left');
  const one = KS.blank('one', 1, 3);
  if (N.deleteCol(one, 0)) throw new Error('last col delete must refuse');
  const one2 = KS.blank('one2', 3, 1);
  if (N.deleteRow(one2, 0)) throw new Error('last row delete must refuse');
});

/* ---------- clipboard + wand ---------- */
t('copyRegion normalizes bounds and clips to grid', () => {
  const p = KS.blank('m', 4, 3);
  p.rows = ['k..k', '.aa.', 'k..k'];
  const c = N.copyRegion(p, 3, 2, 0, 0); // reversed corners
  eq(c.width, 4, 'w'); eq(c.height, 3, 'h');
  eq(c.rows.join('|'), p.rows.join('|'), 'whole grid');
});
t('pasteRegion transparent vs opaque', () => {
  const p = KS.blank('m', 4, 3);
  p.rows = ['k..k', '.aa.', 'k..k'];
  const clip = N.copyRegion(p, 0, 0, 1, 1); // ['k.', '.a']
  const n = N.pasteRegion(p, 1, 2, clip, true);
  eq(p.rows[2], 'kk.k', 'transparent: dots skip');
  eq(n, 1, 'change count');
  const p2 = KS.blank('m2', 4, 3);
  p2.rows = ['k..k', '.aa.', 'aaaa'];
  N.pasteRegion(p2, 0, 2, clip, false);
  eq(p2.rows[2], 'k.aa', 'opaque: dots overwrite');
});
t('move semantics: copy -> clear -> paste', () => {
  const p = KS.blank('m', 4, 3);
  p.rows = ['k..k', '.aa.', 'k..k'];
  const clip = N.copyRegion(p, 1, 1, 2, 1); // 'aa'
  N.clearRegion(p, 1, 1, 2, 1);
  N.pasteRegion(p, 2, 2, clip, false);
  eq(p.rows.join('|'), 'k..k|....|k.aa', 'moved');
});
t('wandRegion: 4-connected blob, mask, null on blank', () => {
  const p = KS.blank('w', 4, 3);
  p.rows = ['k.k.', '.aa.', 'k.a.'];
  const wand = N.wandRegion(p, 1, 1);
  eq(wand.x0, 1, 'x0'); eq(wand.x1, 2, 'x1'); eq(wand.y0, 1, 'y0'); eq(wand.y1, 2, 'y1');
  eq(wand.mask.join('|'), '11|.1', 'diagonal-adjacent only via path');
  if (N.wandRegion(p, 0, 1) !== null) throw new Error('blank cell must give null');
  const one = N.wandRegion(p, 3, 0); // '.' at rows[0][3]... that's blank too
  if (one !== null) throw new Error('blank again');
  const single = N.wandRegion(KS.blank('s', 1, 1).rows && (() => { const q = KS.blank('s', 2, 1); q.rows = ['k.']; return q; })(), 0, 0);
  eq(single.mask.join('|'), '1', 'single-cell blob ok');
});
t('wand blob is 8-connected? -> 4-connected check', () => {
  const p = KS.blank('w', 3, 3);
  p.rows = ['aa.', '.aa', '...'];
  const wand = N.wandRegion(p, 0, 0);
  // (0,0)-(0,1) connected; (1,1) touches (0,1) below -> included; (1,2) touches (1,1)
  eq(wand.mask.join('|'), '11.|.11', '4-connected walk');
});
t('masked clear leaves mask-out cells alone', () => {
  const p = KS.blank('w', 4, 3);
  p.rows = ['k..k', '.aa.', 'k..k'];
  const wand = N.wandRegion(p, 1, 1);
  const n = N.clearRegion(p, wand.x0, wand.y0, wand.x1, wand.y1, wand.mask);
  eq(n, 2, 'cleared two');
  eq(p.rows.join('|'), 'k..k|....|k..k', 'only blob cleared');
});

/* ---------- edge-lane geometry ---------- */
t('edgeGeom: lanes pick line + side, add/del by mode', () => {
  const p = KS.blank('e', 3, 2);
  const view = { zoom: 10, ox: 50, oy: 40 };
  const top = N.edgeGeom(p, view, 55, 40 - 7);
  eq(top.side, 'top', 'side'); eq(top.idx, 0, 'col idx'); eq(top.btn, 'add', 'default add');
  const alt = N.edgeGeom(p, view, 65, 40 - 7, 14, true);
  eq(alt.idx, 1, 'col idx 1'); eq(alt.btn, 'del', 'alt = del');
  const bot = N.edgeGeom(p, view, 55, 40 + 20 + 7);
  eq(bot.side, 'bottom', 'bottom lane');
  const left = N.edgeGeom(p, view, 50 - 7, 45);
  eq(left.side, 'left', 'left lane'); eq(left.idx, 0, 'row idx');
  const right = N.edgeGeom(p, view, 50 + 30 + 7, 55);
  eq(right.side, 'right', 'right lane'); eq(right.idx, 1, 'row idx 1');
  if (N.edgeGeom(p, view, 10, 10) !== null) throw new Error('far away must be null');
  if (N.edgeGeom(p, view, 55, 40 + 5) !== null) throw new Error('inside grid must be null');
});
t('edgeApply: top=insert before, bottom=insert after, del=remove', () => {
  const p = KS.blank('e', 2, 2); p.rows = ['kk', 'kk'];
  const view = { zoom: 10, ox: 50, oy: 40 };
  if (!N.edgeApply(p, N.edgeGeom(p, view, 55, 40 - 7))) throw new Error('top add');
  eq(p.width, 3, 'col added'); eq(p.rows[0][0], '.', 'inserted before idx0');
  if (!N.edgeApply(p, N.edgeGeom(p, view, 65, 40 + 20 + 7))) throw new Error('bottom add');
  eq(p.width, 4, 'col after idx1 lands right'); eq(p.rows[0][2], '.', 'inserted at idx2');
  if (!N.edgeApply(p, N.edgeGeom(p, view, 50 - 7, 45))) throw new Error('left row add');
  eq(p.height, 3, 'row added before top'); eq(p.rows[0], '....', 'blank top row');
  if (!N.edgeApply(p, N.edgeGeom(p, view, 50 + 40 + 7, 55, 14, true))) throw new Error('right row del');
  eq(p.height, 2, 'middle row removed');
  if (!N.edgeApply(p, N.edgeGeom(p, view, 55, 40 - 7, 14, true))) throw new Error('col del');
  eq(p.width, 3, 'col removed');
});

/* ---------- units + real-size zoom ---------- */
t('fmtLen cm/in rounding', () => {
  eq(N.fmtLen(25.4, 'cm'), '25.4 cm', 'cm');
  eq(N.fmtLen(25.4, 'in'), '10 in', 'in');
  eq(N.fmtLen(0, 'cm'), '0 cm', 'zero');
  eq(N.fmtLen(null, 'cm'), '', 'null');
});
t('realSizeZoom: 96dpi px per cell, clamped', () => {
  eq(N.realSizeZoom({ stsPer10cm: 25 }), 15, '2mm stitch = 7.56px? no: 0.4cm=15.1px');
  const z = N.realSizeZoom({ stsPer10cm: 1 });
  if (z !== 64) throw new Error('clamp hi: ' + z);
  if (N.realSizeZoom(null) !== null) throw new Error('no gauge null');
});

/* ---------- color usage + print sheet ---------- */
t('colorUsage counts used slots in slot order', () => {
  const p = KS.blank('c', 3, 2);
  p.rows = ['aba', 'b.b'];
  p.colors = [{ name: 'R', hex: '#ff0000' }, { name: 'B', hex: '#0000ff' }];
  const u = N.colorUsage(p);
  eq(u.length, 2, 'two colors');
  eq(u[0].code, 'a', 'slot a first');
  eq(u[0].count, 2, 'a x2');
  eq(u[1].name, 'B', 'named');
});
t('printSheetHTML: svg, name, bits, legend, notes', () => {
  const p = KS.blank('fairisle-band', 4, 2);
  p.rows = ['abab', 'baba'];
  p.gauge = { stsPer10cm: 20, rowsPer10cm: 25 };
  p.colors = [{ name: 'Rose', hex: '#d33682' }, { name: 'Sea', hex: '#268bd2' }];
  p.meta = { tags: [], notes: 'swatch first' };
  const h = N.printSheetHTML(p, { unit: 'in' });
  if (h.indexOf('<svg') < 0) throw new Error('missing svg');
  if (h.indexOf('fairisle-band') < 0) throw new Error('missing title');
  if (h.indexOf('2 st') < 0 && h.indexOf('4 st') < 0) throw new Error('missing stitch count');
  if (h.indexOf('Rose') < 0) throw new Error('missing legend');
  if (h.indexOf('swatch first') < 0) throw new Error('missing notes');
  if (h.indexOf('Print / Save as PDF') < 0) throw new Error('missing print button');
  const h2 = N.printSheetHTML(p, { knitDataUrl: 'data:image/png;base64,x' });
  if (h2.indexOf('fabric preview') < 0) throw new Error('missing knit img');
});

/* ---------- display dispatch ---------- */
t('dispFor: null for symbol, function otherwise', () => {
  if (N.dispFor('symbol') !== null) throw new Error('symbol must return null');
  if (N.dispFor(null) !== null) throw new Error('default null');
  if (typeof N.dispFor('color') !== 'function') throw new Error('color fn');
  if (typeof N.dispFor('both') !== 'function') throw new Error('both fn');
  if (typeof N.dispFor('knit') !== 'function') throw new Error('knit fn');
  if (N.dispFor('nonsense') !== null) throw new Error('unknown -> null');
});
t('cellColor + shade', () => {
  const p = KS.blank('c', 1, 1);
  p.colors = [{ name: '', hex: '#808080' }];
  eq(N.cellColor(p, 'a', false), '#808080', 'slot color');
  eq(N.cellColor(p, '.', false), null, 'blank none');
  eq(N.cellColor(p, 'k', false), '#f2efe6', 'knit fill');
  if (N.shade('#808080', 0.5) !== '#404040') throw new Error('shade dark: ' + N.shade('#808080', 0.5));
});
t('knitwearPath draws all four kinds on stub ctx', () => {
  let calls = 0;
  const ctx = {
    beginPath() { calls++; }, moveTo() {}, lineTo() {},
    bezierCurveTo() {}, arcTo() {}, closePath() {}
  };
  ['swatch', 'beanie', 'sweater', 'mitten'].forEach((k) => N.knitwearPath(ctx, k, 100, 100));
  eq(calls, 4, '4 paths started');
});

console.log('\n' + doneCount + ' passed, ' + failCount + ' failed');
process.exit(failCount ? 1 : 0);
