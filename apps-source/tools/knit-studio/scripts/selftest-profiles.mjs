/* knit-studio selftest: stitch profiles + step checklist.
 * node scripts/selftest-profiles.mjs */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const KS = require('../public/core.js');

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fail++; console.log('FAIL ' + name + ': ' + e.message); }
}
function eq(a, b, msg) {
  const ja = JSON.stringify(a), jb = JSON.stringify(b);
  if (ja !== jb) throw new Error((msg || '') + ' got ' + ja + ' want ' + jb);
}
function has(hay, needle, msg) {
  if (String(hay).indexOf(needle) < 0) throw new Error((msg || '') + ' missing ' + JSON.stringify(needle) + ' in ' + JSON.stringify(String(hay).slice(0, 240)));
}
function nhas(hay, needle, msg) {
  if (String(hay).indexOf(needle) >= 0) throw new Error((msg || '') + ' should not contain ' + JSON.stringify(needle));
}

/* ---------- profiles ---------- */

t('profiles API surface', () => {
  const list = KS.profiles.list();
  eq(list.map(p => p.id), ['machine', 'hand']);
  if (KS.profiles.of('machine').label !== 'Machine') throw new Error('label');
  if (KS.profiles.of('hand').label !== 'Hand') throw new Error('label');
  // unknown / missing falls back to machine
  if (KS.profiles.of('bogus') !== KS.profiles.machine) throw new Error('bogus -> machine');
  if (KS.profiles.of({}) !== KS.profiles.machine) throw new Error('no meta -> machine');
  if (KS.profiles.of({ meta: { profile: 'hand' } }) !== KS.profiles.hand) throw new Error('pattern ref');
});

t('hand profile vocabulary', () => {
  const hand = KS.profiles.of('hand');
  if (KS.profiles.name(hand, 'x') !== 'Purl') throw new Error('x name');
  if (KS.profiles.name(hand, 'i') !== 'Yarn Over') throw new Error('i name');
  if (KS.profiles.name(hand, 'h') !== 'Wrap & Turn') throw new Error('h name');
  has(KS.profiles.hint(hand, 'x'), 'purl', 'hint');
  // machine keeps historic labels
  if (KS.profiles.name(KS.profiles.machine, 'x') !== KS.CODES['x'].label) throw new Error('machine name falls back to CODES');
  // hand palette drops transfers, machine keeps them
  const hp = hand.palette, mp = KS.profiles.machine.palette;
  if (hp.indexOf('>') >= 0) throw new Error('hand palette should drop >');
  if (mp.indexOf('<') < 0 || mp.indexOf('>') < 0) throw new Error('machine palette unchanged');
  if (hp.indexOf('k') < 0 || hp.indexOf('x') < 0 || hp.indexOf('i') < 0) throw new Error('hand palette has knit/purl/yo');
});

t('validate keeps meta.profile hand, strips garbage', () => {
  const p = KS.blank('p', 2, 1);
  p.meta.profile = 'hand';
  KS.validate(p);
  if (p.meta.profile !== 'hand') throw new Error('hand must survive validate');
  const q = KS.blank('q', 2, 1);
  q.meta.profile = 'nonsense';
  KS.validate(q);
  if ('profile' in q.meta) throw new Error('garbage profile must be stripped');
});

t('rle tokens per profile', () => {
  const hand = KS.profiles.of('hand');
  if (KS.rle('kkxxx..', null) !== 'k2 x3') throw new Error('machine default unchanged');
  if (KS.rle('kkxxx..', hand) !== 'k2 p3') throw new Error('x -> p');
  if (KS.rle('kktttt..', hand) !== 'k2 (k2tog)x4') throw new Error('multi-char token count format');
  if (KS.rle('kkii..', hand) !== 'k2 (yo)x2') throw new Error('yo count format');
  if (KS.rle('ki.k', hand) !== 'k1 yo k1') throw new Error('count 1 has no number');
});

t('toText machine output stays byte-identical', () => {
  const p = KS.blank('t', 6, 4);
  p.rows = ['kkkkk.', 'kkxkk.', 'kikkk.', 'kkkkkk'];
  const txt = KS.toText(p);
  has(txt, 't \u2014 6 st x 4 rows\n');
  has(txt, 'Row 2 (WS): k1 i1 k3');
  has(txt, 'Row 3 (RS): k2 x1 k2');
  nhas(txt, 'hand-stitch');
  nhas(txt, 'yarn over');
});

t('toText hand profile speaks hand', () => {
  const p = KS.blank('t', 6, 4);
  p.rows = ['kkkkk.', 'kkxkk.', 'kikkk.', 'kkkkkk'];
  p.meta.profile = 'hand';
  const txt = KS.toText(p);
  has(txt, '(hand-stitch chart)');
  has(txt, 'Row 2 (WS): k1 yo k3  \u2014  1 yarn over');
  has(txt, 'Row 3 (RS): k2 p1 k2');
  nhas(txt, 'x1');
});

t('SVG export uses hand symbols for hand charts', () => {
  const p = KS.blank('t', 4, 2);
  p.rows = ['kxi.', 'xx<<'];
  const m = KS.toSvg(p, 10);
  nhas(m, '<circle', 'machine svg has no purl dot');
  p.meta.profile = 'hand';
  const h = KS.toSvg(p, 10);
  has(h, '<circle', 'purl dot + yo circle');
});

/* ---------- buildSteps ---------- */

function demo(name) {
  const p = KS.blank(name || 'demo', 6, 7);
  p.rows = [
    'kkkkk.',  // top    = row 7
    'kkkkkk',  // row 6
    'kkkkkk',  // row 5
    'kkkkkk',  // row 4
    'kddkkk',  // row 3  (two decreases)
    'kkkkkk',  // row 2
    'kkkkkk',  // bottom = row 1
  ];
  return p;
}

t('steps bracket chart with cast-on + bind-off', () => {
  const res = KS.buildSteps(demo());
  eq(res.total, 6);
  eq(res.steps[0].kind, 'cast-on');
  has(res.steps[0].text, 'Cast on 6 sts');
  const last = res.steps[res.steps.length - 1];
  eq(last.kind, 'bind-off');
  has(last.text, 'Bind off all 6 sts');
  // opts can drop them
  const mid = KS.buildSteps(demo(), { castOn: false, bindOff: false });
  eq(mid.steps[0].kind, 'work');
  eq(mid.total, 4);
});

t('steps group identical plain rows', () => {
  const res = KS.buildSteps(demo(), { castOn: false, bindOff: false });
  // bottom two rows identical -> grouped; row 3 shaping alone; rows 4-6 identical
  eq(res.steps.map(s => [s.kind, s.r0, s.r1]), [['work', 1, 2], ['shape', 3, 3], ['work', 4, 6], ['work', 7, 7]]);
  has(res.steps[0].text, 'Rows 1\u20132: work 2 rows even');
  has(res.steps[1].text, 'Row 3 (RS)');
  has(res.steps[1].text, '2 decreases');
  has(res.steps[2].text, 'Rows 4\u20136: work 3 rows even');
});

t('steps repeat colorwork block', () => {
  const p = KS.blank('fairisle', 4, 10);
  // 5 repeating 2-row bands, rows[0] is top (row 10)
  for (let y = 0; y < 10; y++) p.rows[y] = y % 2 ? 'aakk' : 'kkaa';
  const res = KS.buildSteps(p, { castOn: false, bindOff: false });
  eq(res.total, 1);
  eq(res.steps[0].kind, 'color');
  eq(res.steps[0].r0, 1); eq(res.steps[0].r1, 10);
  has(res.steps[0].text, 'repeat block of 2 rows 5\u00d7');
  eq(res.steps[0].unit.length, 2);
});

t('steps repeat identical color rows', () => {
  const p = KS.blank('stripes', 4, 6);
  for (let y = 0; y < 6; y++) p.rows[y] = 'aakk';
  const res = KS.buildSteps(p, { castOn: false, bindOff: false });
  eq(res.total, 1);
  has(res.steps[0].text, 'Rows 1\u20136: repeat "a4" 6\u00d7'.replace('a4', KS.rle('aakk', KS.profiles.machine)));
});

t('steps word shaping per profile and side', () => {
  const p = KS.blank('sr', 4, 3);
  p.rows = ['kkkk', 'hkkk', 'kk>k'];
  const m = KS.buildSteps(p);
  const holdStep = m.steps.find(s => s.kind === 'shape' && s.text.indexOf('Row 2') === 0);
  has(holdStep.text, 'holding');
  const decStep = m.steps.find(s => s.text.indexOf('Row 1') === 0);
  has(decStep.text, 'transfer right');
  has(decStep.text, '(RS)');
  const h = KS.buildSteps(p, { profile: 'hand' });
  const hHold = h.steps.find(s => s.text.indexOf('Row 2') === 0);
  has(hHold.text, 'wrap & turn');
  const hDec = h.steps.find(s => s.text.indexOf('Row 1') === 0);
  has(hDec.text, 'k2tog');
});

t('steps cast-on carries gauge width', () => {
  const p = demo('gaugey');
  p.gauge = { stsPer10cm: 20, rowsPer10cm: 26 };
  const res = KS.buildSteps(p);
  has(res.steps[0].text, '\u2248 3 cm at your gauge');
  has(res.gaugeText, '20 sts x 26 rows / 10cm');
});

t('stepsToText ticks and profile line', () => {
  const res = KS.buildSteps(demo());
  const txt = KS.stepsToText(res, { 1: true, 2: true });
  has(txt, 'step checklist (machine-chart)');
  has(txt, '[x] 1. Cast on');
  has(txt, '[x] 2. Row');
  has(txt, '[ ] ' + res.total + '. Bind off');
  const h = KS.stepsToText(KS.buildSteps(demo(), { profile: 'hand' }));
  has(h, '(hand-knit stitches)');
});

t('buildSteps reads pattern profile by default', () => {
  const p = demo('handy');
  p.meta.profile = 'hand';
  const res = KS.buildSteps(p);
  eq(res.profile, 'hand');
  const dec = res.steps.find(s => s.kind === 'shape');
  has(dec.text, 'decreases');
});


t('hand profile: m1L/m1R/markers codes, words, paper symbols', () => {
  const p = KS.blank('sym', 8, 2); p.meta.profile = 'hand';
  p.rows = ['kkllrrmk', 'kxikd<tk'];
  KS.validate(p); // must accept l r m
  if (KS.CODES.l.label !== 'M1L' || KS.CODES.r.label !== 'M1R' || KS.CODES.m.label !== 'Marker') throw new Error('CODES labels');
  if (!KS.PALETTE.includes('m')) throw new Error('machine palette missing marker');
  const hp = KS.profiles.of('hand');
  for (const c of ['l', 'r', 'm'])
    if (!hp.palette.includes(c)) throw new Error('hand palette missing ' + c);
  const txt = KS.toText(p);
  if (!/M1Ls?/.test(txt) || !/M1Rs?/.test(txt)) throw new Error('toText missing m1 words');
  if (!/marker/.test(txt)) throw new Error('toText missing marker count');
  // steps: a row with m1 reads as shaping
  const st = KS.buildSteps(p);
  if (!st.steps.some((s) => /M1L|M1R/.test(s.text))) throw new Error('steps miss m1');
});
t('renderChart: stitch numbers sit on the stitch they count, every 10th', () => {
  const p = KS.blank('nums', 35, 3);
  const texts = [];
  const ctx = new Proxy({ fillText: (s, x, y) => texts.push([String(s), x, y]) }, {
    get(o, k) { return k in o ? o[k] : (typeof k === 'string' ? function () {} : undefined); },
    set() { return true; }
  });
  KS.renderChart(ctx, p, { zoom: 10, ox: 0, oy: 20, showGrid: false, showNumbers: true, w: 1000, h: 300 });
  const lab = texts.filter((t) => /^\d+$/.test(t[0]) && t[2] < 20); // above the chart = top ruler
  const got = Object.fromEntries(lab.map(([s, x]) => [s, Math.round(x)]));
  if (!('10' in got) || got['10'] !== 95) throw new Error('label 10 at ' + got['10'] + ', expected 95 (stitch 10 center)');
  if (got['20'] !== 195 || got['30'] !== 295) throw new Error('labels drift: ' + JSON.stringify(got));
  if ('0' in got) throw new Error('ghost zero label back');
});
t('toSvg: hand m1 glyphs + marker diamond; machine marker', () => {
  const p = KS.blank('svgh', 4, 1); p.meta.profile = 'hand'; p.rows = ['llrm'];
  let s = KS.toSvg(p, 10);
  const polys = (s.match(/<polyline/g) || []).length;
  if (polys < 2) throw new Error('m1 polylines: ' + polys);
  if (!/polygon[^>]*stroke="#111"/.test(s)) throw new Error('marker diamond missing (hand)');
  const q = KS.blank('svgm', 2, 1); q.rows = ['mk'];
  const t2 = KS.toSvg(q, 10);
  if (!/polygon[^>]*stroke="#b06f00"/.test(t2)) throw new Error('marker diamond missing (machine)');
});
t('drawCell: new codes draw through the canvas stub without throwing', () => {
  const c = new Proxy({}, { get(o, k) { return k in o ? o[k] : function () {}; }, set(o, k, v) { o[k] = v; return true; } });
  const hp = KS.blank('dc', 2, 1); hp.meta.profile = 'hand'; hp.rows = ['ll'];
  for (const code of ['l', 'r', 'm', 'x', 'i', '<', '>', 't', 'd', 'h', 'k']) {
    KS.drawCell(c, code, 0, 0, 20, hp);
    KS.drawCell(c, code, 0, 0, 20, null, 'machine');
  }
});


t('construction: knit-in-the-round toggle rewires wording; flat unchanged', () => {
  const mk = () => { const p = KS.blank('rnd', 4, 4); p.rows = ['k>k<', 'kkkk', 'kkkk', 'kkkk']; return p; };
  const flat = mk();
  if (KS.isRound(flat)) throw new Error('default must be flat');
  const ftxt = KS.toText(flat);
  if (!/Row 1 \(RS\)|Row 2 \(WS\)/.test(ftxt) || !/4 rows/.test(ftxt)) throw new Error('flat toText changed');
  const fres = KS.buildSteps(flat);
  if (fres.round) throw new Error('flat res.round truthy');
  const ftx = fres.steps.map((s) => s.text).join('\n');
  if (!/Rows 1\u20133: work 3 rows even/.test(ftx)) throw new Error('flat even-run gone: ' + ftx);
  if (!/Row 4 \(WS\)/.test(ftx)) throw new Error('flat single-row WS gone');
  const rnd = mk(); rnd.meta.round = true;
  if (!KS.isRound(rnd)) throw new Error('isRound false with meta.round');
  const rtxt = KS.toText(rnd);
  if (!/Round 1:/.test(rtxt) || /\(WS\)|Row /.test(rtxt) || !/4 rounds/.test(rtxt))
    throw new Error('round toText: ' + rtxt.split('\n')[0] + ' / ' + rtxt.split('\n')[2]);
  const rres = KS.buildSteps(rnd);
  if (rres.round !== true) throw new Error('res.round not true');
  const rtx = rres.steps.map((s) => s.text).join('\n');
  if (!/Rounds 1\u20133: work 3 rounds even/.test(rtx)) throw new Error('round even-run: ' + rtx);
  if (!/Round 4:/.test(rtx) || /\(RS\)|\(WS\)/.test(rtx)) throw new Error('round singles tag sides');
  if (!/in the round/.test(KS.stepsToText(rres, {}))) throw new Error('steps header missing round');
  if (/in the round/.test(KS.stepsToText(fres, {}))) throw new Error('flat header says round');
  // persistence: validate keeps strict true, strips everything else
  const ok = KS.validate(JSON.parse(JSON.stringify(rnd)));
  if (ok.meta.round !== true) throw new Error('validate dropped round:true');
  const bad = JSON.parse(JSON.stringify(rnd)); bad.meta.round = 'yes';
  if ('round' in KS.validate(bad).meta) throw new Error('validate kept string round');
  // project panels carry it: chart inside a panel survives validateProject
  const proj = KS.blankProject('pj'); proj.panels = [{ id: 'front', name: 'Front', role: 'body', chart: rnd }];
  KS.validateProject(proj);
  if (!KS.isRound(proj.panels[0].chart)) throw new Error('panel lost round');
});


t('hand knit tick: k visible on canvas, blank on paper export', () => {
  const styles = [];
  const calls = { n: 0 };
  const ctx = new Proxy({}, {
    get(o, k) { return k in o ? o[k] : function () { calls.n++; }; },
    set(o, k, v) { o[k] = v; if (k === 'strokeStyle') styles.push(String(v)); return true; }
  });
  const p = KS.blank('tick', 1, 1); p.meta.profile = 'hand'; p.rows = ['k'];
  KS.drawCell(ctx, 'k', 0, 0, 20, p);
  if (!styles.length || !calls.n) throw new Error('hand k draws nothing on canvas');
  const svg = KS.toSvg(p, 10);
  if ((svg.match(/stroke="#111"/g) || []).length) throw new Error('paper export should keep knit blank');
});

t('hand palette: cast on, bind off, hold sts, cable RC/LC; machine untouched', () => {
  const hand = KS.profiles.of('hand');
  ['c', 'f', 's', 'z', 'e'].forEach((code) => {
    if (hand.palette.indexOf(code) < 0) throw new Error(code + ' missing from hand palette');
    if (!KS.profiles.name(hand, code) || !KS.profiles.hint(hand, code)) throw new Error(code + ' lacks name/hint');
  });
  if (KS.profiles.of('machine').palette.some((code) => 'cfsez'.indexOf(code) >= 0)) throw new Error('machine palette gained hand-only tools');
});

t('new codes survive validate and speak in text/checklist', () => {
  const p = KS.blank('ops', 8, 2); p.meta.profile = 'hand';
  p.rows = ['kckkkks.', 'kkzekkzf'];
  KS.validate(p);
  if (p.rows[0].indexOf('c') < 0 || p.rows[1].indexOf('z') < 0) throw new Error('validate stripped the new codes');
  const txt = KS.toText(p);
  has(txt, 'RC cable', 'text');
  has(txt, 'LC cable', 'text');
  has(txt, 'bind off', 'text');
  has(txt, 'held st', 'text');
});

t('cable/edge rows do not collapse into "work even"', () => {
  const p = KS.blank('cbl', 5, 3); p.meta.profile = 'hand';
  p.rows = ['kkzkk', 'kkzkk', 'kkzkk'];
  const txt = KS.toText(p);
  nhas(txt, 'work 3 rows even', 'identical cable rows collapsed');
  has(txt, 'RC cable', 'cable named every row');
});

t('new codes draw distinct glyphs: canvas + paper', () => {
  const trace = (code) => {
    const log = [];
    const ctx = new Proxy({}, {
      get(o, k) { return k in o ? o[k] : function () { log.push(k + ':' + [].slice.call(arguments).map((a) => typeof a === 'number' ? Math.round(a * 100) / 100 : a).join(',')); }; },
      set(o, k, v) { log.push(k + '=' + v); return true; }
    });
    KS.drawCell(ctx, code, 0, 0, 24, { meta: { profile: 'hand' } });
    if (!log.length) throw new Error(code + ' draws nothing on canvas');
    return log.join('|');
  };
  const seen = new Map();
  ['c', 'f', 's', 'z', 'e', 'k', 'm'].forEach((code) => {
    const tr = trace(code);
    if (seen.has(tr)) throw new Error(code + ' identical to ' + seen.get(tr));
    seen.set(tr, code);
  });
  const one = (code) => { const q = KS.blank('s', 1, 1); q.meta.profile = 'hand'; q.rows = [code]; return KS.toSvg(q, 16); };
  const svgs = {};
  ['c', 'f', 's', 'z', 'e', '.'].forEach((code) => { svgs[code] = one(code); });
  if (svgs.c === svgs['.'] || svgs.z === svgs['.']) throw new Error('new code blank on paper export');
  if (svgs.c === svgs.f || svgs.z === svgs.e || svgs.s === svgs.f) throw new Error('paper symbols not distinct');
});

t('editor is dark: no paper ground on canvas, hand symbols in light ink', () => {
  const styles = [];
  const mkCtx = () => new Proxy({}, {
    get(o, k) { return k in o ? o[k] : (typeof k === 'string' ? function () {} : undefined); },
    set(o, k, v) { o[k] = v; if (k === 'fillStyle' || k === 'strokeStyle') styles.push(String(v)); return true; }
  });
  const p = KS.blank('dark', 12, 2); p.meta.profile = 'hand';
  p.rows = ['xikmlrkkkkkk', 'k>k<tkhkddkk'];
  KS.renderChart(mkCtx(), p, { zoom: 10, ox: 0, oy: 0, showGrid: true, showNumbers: true, w: 400, h: 100 });
  if (styles.includes('#e8e5dc')) throw new Error('paper ground painted in the editor');
  if (!styles.includes('#2e2e2e')) throw new Error('dark chart ground missing');
  styles.length = 0;
  KS.drawCell(mkCtx(), 'x', 0, 0, 20, p);
  if (styles.includes('#111')) throw new Error('black ink would vanish on dark ground');
  if (!styles.includes('#e0e0e0')) throw new Error('hand symbols not drawn in light ink');
  // printable SVG export stays paper (black symbols on white)
  const svg = KS.toSvg(p, 10);
  if (!/fill="white"/.test(svg) || !/stroke="#111"/.test(svg)) throw new Error('SVG export lost paper style');
});

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
