/* knit-studio inventory selftest: yarn + tool engine, and live CRUD against
 * a spawned server. node scripts/selftest-inventory.mjs */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
const require = createRequire(import.meta.url);
const INV = require('../public/inventory.js');
const KS = require('../public/core.js');
const dir = path.dirname(fileURLToPath(import.meta.url));

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fail++; console.log('FAIL ' + name + ': ' + e.message); }
}
function eq(a, b, msg) {
  const ja = JSON.stringify(a), jb = JSON.stringify(b);
  if (ja !== jb) throw new Error((msg || '') + ' got ' + ja + ' want ' + jb);
}

/* ---------- engine: yarn ---------- */

t('yarn blank validates with sane defaults', () => {
  const it = INV.validate('yarn', INV.blank('yarn', 'test skein'));
  eq(it.format, 'knit-studio-yarn/1');
  eq([it.unit, it.status, it.currency, it.qty], ['skein', 'stash', 'USD', 1]);
});

t('yarn validate rejects wrong format', () => {
  let threw = false;
  try { INV.validate('yarn', { format: 'knit-studio/1' }); } catch (e) { threw = true; }
  if (!threw) throw new Error('pattern body should not pass as yarn');
  threw = false;
  try { INV.validate('yarn', null); } catch (e) { threw = true; }
  if (!threw) throw new Error('null body');
});

t('yarn normalization: enums, hex, tags, dates, qty', () => {
  const it = INV.validate('yarn', {
    format: 'knit-studio-yarn/1', name: '  Roving ', brand: 'X',
    hex: '#C0392B', weight: 'BOGUS', unit: 'CONe', status: 'Project',
    tags: ['Gift', 'gift', ' sock ', '', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o', 'p', 'q', 'r', 's'],
    qty: 3.7, skeinMeters: -4, price: '12.55', purchaseDate: '2026-13-45',
    notes: 'line1\r\nline2'
  });
  eq(it.name, 'Roving');
  eq(it.hex, '#c0392b');
  eq(it.weight, ''); // unknown enum -> unknown, not a wrong guess
  eq(it.unit, 'cone');
  eq(it.status, 'project');
  eq(it.qty, 4);
  eq(it.skeinMeters, null); // negatives are not lengths
  eq(it.price, 12.55);
  eq(it.purchaseDate, ''); // 13th month does not exist here
  eq(it.notes, 'line1 line2');
  eq(it.tags.slice(0, 3), ['gift', 'sock', 'a']);
  if (it.tags.length !== 20) throw new Error('tags capped at 20, got ' + it.tags.length); // 21 candidates in, 20 out
});

t('yarn: zero quantity on stash flips to depleted, gifted stays', () => {
  eq(INV.validate('yarn', { format: 'knit-studio-yarn/1', name: 'x', qty: 0 }).status, 'depleted');
  eq(INV.validate('yarn', { format: 'knit-studio-yarn/1', name: 'x', qty: 0, status: 'gifted' }).status, 'gifted');
});

t('yarn stats: meters/grams/value/depleted', () => {
  const mk = (qty, m, g, p, status) => ({
    ...INV.blank('yarn', 'y' + qty), qty,
    skeinMeters: m, skeinGrams: g, price: p, status: status || 'stash'
  });
  const s = INV.stats('yarn', [mk(3, 100, 50, 5), mk(0, 100, 50, 5, 'depleted'), mk(2, null, null, null)]);
  eq(s, { entries: 3, skeins: 5, meters: 300, grams: 150, value: 15, depleted: 1 });
});

/* ---------- engine: tools ---------- */

t('tool blank + kind vocabulary', () => {
  const it = INV.validate('tool', INV.blank('tool', 'clover 4mm'));
  eq(it.format, 'knit-studio-tool/1');
  eq([it.condition, it.qty], ['good', 1]);
  if (INV.TOOL_KINDS.indexOf('needle-cn') < 0) throw new Error('circular needles missing');
});

t('tool: lender only lives while loaned', () => {
  const off = INV.validate('tool', { format: 'knit-studio-tool/1', name: 'x', loaned: false, lender: 'Amy' });
  eq(off.lender, '');
  const on = INV.validate('tool', { format: 'knit-studio-tool/1', name: 'x', loaned: true, lender: 'Amy' });
  eq([on.loaned, on.lender], [true, 'Amy']);
});

t('tool stats: units, loaned, repair, retired', () => {
  const mk = (qty, cond, loaned) => ({ ...INV.blank('tool', 't'), qty, condition: cond, loaned: !!loaned });
  const s = INV.stats('tool', [mk(2, 'good', true), mk(1, 'repair'), mk(1, 'retired')]);
  eq(s, { entries: 3, units: 4, loaned: 1, repair: 1, retired: 1 });
});

/* ---------- engine: query + csv + ids ---------- */

t('visible: search, filters, sort', () => {
  const a = { ...INV.blank('yarn', 'Merino Classic'), brand: 'Malabrigo', colorway: 'Lobster', tags: ['gift'], status: 'stash', qty: 2, dyeLot: '611A' };
  const b = { ...INV.blank('yarn', 'Cotton Pima'), brand: 'Pima', colorway: 'sand', status: 'depleted', qty: 0 };
  const items = [b, a];
  eq(INV.visible('yarn', items, {}).map((x) => x.name), ['Cotton Pima', 'Merino Classic']);
  eq(INV.visible('yarn', items, { q: 'lobster' }).map((x) => x.name), ['Merino Classic']);
  eq(INV.visible('yarn', items, { q: '611a' }).map((x) => x.name), ['Merino Classic']);
  eq(INV.visible('yarn', items, { q: 'gift' }).map((x) => x.name), ['Merino Classic']);
  eq(INV.visible('yarn', items, { status: 'depleted' }).map((x) => x.name), ['Cotton Pima']);
  eq(INV.visible('yarn', items, { hideEmpty: true }).map((x) => x.name), ['Merino Classic']);
  const tools = [
    { ...INV.blank('tool', 'clover'), kind: 'crochet', sizeLabel: '2 mm', condition: 'good' },
    { ...INV.blank('tool', 'addi'), kind: 'needle-cn', sizeLabel: '4 mm', condition: 'repair' }
  ];
  eq(INV.visible('tool', tools, { kind: 'needle-cn' }).map((x) => x.name), ['addi']);
  eq(INV.visible('tool', tools, { q: 'circular' }).map((x) => x.name), ['addi']);
  eq(INV.visible('tool', tools, { condition: 'repair' }).map((x) => x.name), ['addi']);
});

t('csv: headers, quoting, arrays, nulls', () => {
  const it = INV.blank('yarn', 'soft "squishy" thing');
  it.brand = 'Brand, Inc';
  it.tags = ['a', 'b'];
  it.id = 'x1';
  const csv = INV.toCsv('yarn', [it]);
  const lines = csv.trim().split('\r\n');
  if (lines[0].startsWith('id,name,brand')) { /* ok */ } else throw new Error('header: ' + lines[0]);
  if (!lines[1].includes('"soft ""squishy"" thing"')) throw new Error('name quoting: ' + lines[1]);
  if (!lines[1].includes('"Brand, Inc"')) throw new Error('brand quoting');
  if (!lines[1].includes('a b')) throw new Error('tags should join with a space');
  if (!/,,$/.test(lines[1]) && !lines[1].endsWith(',')) throw new Error('null tail');
});

t('uniqueId: slugs and de-collides', () => {
  const items = [{ id: 'addi-creli' }, { id: 'addi-creli-2' }];
  eq(INV.uniqueId(items, 'Addi  Creli!!'), 'addi-creli-3');
  eq(INV.uniqueId([], 'Déjà Vu'), 'd-j-vu'); // same slug as core: accents are separators
});

t('unknown kind throws on every entry point', () => {
  ['blank', 'stats'].forEach((fn) => {
    let threw = false;
    try { INV[fn]('velcro'); } catch (e) { threw = true; }
    if (!threw) throw new Error(fn + ' should reject velcro');
  });
});

/* ---------- editor links: colors[].yarnId + meta.needles ---------- */

t('core: color slots keep a valid yarnId, drop a malformed one', () => {
  const p = KS.blank('linked', 2, 1);
  p.rows = ['ab'];
  p.colors = [
    { name: 'Malabrigo Lobster', hex: '#C0392B', yarnId: 'merino-lobster' },
    { name: 'Sneaky', hex: '#0000ff', yarnId: '../evil path' }
  ];
  KS.validate(p);
  eq(p.colors[0].yarnId, 'merino-lobster');
  if (p.colors[1].yarnId) throw new Error('malformed yarnId must be stripped');
  const back = KS.validate(JSON.parse(JSON.stringify(p)));
  eq(back.colors[0].yarnId, 'merino-lobster'); // survives JSON round-trip + re-validate
});

t('core: toText lists tagged needles, absent when none', () => {
  const p = KS.blank('tagme', 2, 1);
  p.rows = ['kk'];
  let txt = KS.toText(p);
  if (txt.includes('needles:')) throw new Error('no needles, no line');
  p.meta.needles = [{ id: 'circ4', label: 'Addi 4 mm' }, { id: 'dpn', label: 'DPNs US6' }];
  txt = KS.toText(p);
  if (!txt.includes('needles: Addi 4 mm \u00b7 DPNs US6')) throw new Error('line: ' + txt.split('\n')[1]);
});

/* ---------- live server: spawn with a temp library ---------- */

const PORT = 8931 + Math.floor(Math.random() * 60);
const BASE = 'http://127.0.0.1:' + PORT;
const libDir = mkdtempSync(path.join(tmpdir(), 'ksinv-'));

function req(method, p, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const r = http.request(BASE + p, {
      method,
      headers: data ? { 'content-type': 'application/json', 'content-length': data.length } : {}
    }, (res) => {
      let buf = '';
      res.on('data', (c) => { buf += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(buf); } catch (e) { /* empty */ }
        resolve({ status: res.statusCode, json });
      });
    });
    r.on('error', reject);
    if (data) r.end(data); else r.end();
  });
}

const srv = spawn(process.execPath, [path.join(dir, '..', 'server.js')], {
  env: { ...process.env, PORT: String(PORT), LIBRARY_DIR: libDir },
  stdio: ['ignore', 'pipe', 'pipe']
});

async function waitUp() {
  for (let i = 0; i < 60; i++) {
    try { const r = await req('GET', '/api/health'); if (r.status === 200) return; } catch (e) { /* not yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server never came up');
}

async function serverTests() {
  await waitUp();

  let r = await req('GET', '/api/yarns');
  eq(r.status, 200); eq(r.json, { yarns: [] });
  r = await req('GET', '/api/tools');
  eq(r.status, 200); eq(r.json, { tools: [] });

  const skein = {
    format: 'knit-studio-yarn/1', name: 'Merino Classic', brand: 'Malabrigo',
    colorway: 'Lobster', hex: '#C0392B', weight: 'worsted', qty: 3,
    skeinMeters: 192, skeinGrams: 100, dyeLot: '611A', price: 12.5, status: 'stash',
    tags: ['sock']
  };
  r = await req('PUT', '/api/yarns/merino-lobster', skein);
  eq(r.status, 200);
  eq(r.json.id, 'merino-lobster');
  eq(r.json.hex, '#c0392b');
  if (!r.json.updatedAt) throw new Error('updatedAt missing');
  if (!existsSync(path.join(libDir, 'yarns', 'merino-lobster.json'))) throw new Error('yarn file not under library dir');

  r = await req('GET', '/api/yarns');
  eq(r.json.yarns.length, 1);
  eq(r.json.yarns[0].id, 'merino-lobster');
  eq(r.json.yarns[0].qty, 3);

  r = await req('PUT', '/api/yarns/merino-lobster', { ...skein, qty: 2 });
  eq([r.status, r.json.qty], [200, 2]);

  r = await req('PUT', '/api/yarns/bad-body', { format: 'knit-studio-tool/1', name: 'nope' });
  eq(r.status, 400);
  if (!/knit-studio-yarn/.test(r.json.error)) throw new Error('error should name the format: ' + r.json.error);

  r = await req('PUT', '/api/yarns/' + encodeURIComponent('../evil'), skein);
  eq(r.status, 400);
  r = await req('GET', '/api/yarns/nope-not-here');
  eq(r.status, 404);
  r = await req('DELETE', '/api/yarns/nope-not-here');
  eq(r.status, 404);

  // stash emptied to zero becomes a memory without the UI asking twice
  r = await req('PUT', '/api/yarns/merino-lobster', { ...skein, qty: 0 });
  eq([r.status, r.json.status], [200, 'depleted']);

  // tools side
  const tool = {
    format: 'knit-studio-tool/1', name: 'Takumi Lace', kind: 'crochet',
    sizeMm: 0.6, qty: 1, condition: 'BOGUS', loaned: true, lender: 'Amy',
    location: 'pouch'
  };
  r = await req('PUT', '/api/tools/takumi-06', tool);
  eq(r.status, 200);
  eq(r.json.condition, 'good'); // unknown condition lands on the safe default
  if (!existsSync(path.join(libDir, 'tools', 'takumi-06.json'))) throw new Error('tool file not under library dir');

  r = await req('PUT', '/api/tools/takumi-06', { ...tool, loaned: false });
  eq([r.status, r.json.lender], [200, '']);

  r = await req('DELETE', '/api/tools/takumi-06');
  eq(r.status, 200);
  r = await req('GET', '/api/tools');
  eq(r.json.tools, []);

  // patterns carry inventory links untouched
  const linked = {
    format: 'knit-studio/1', name: 'linked', width: 2, height: 1, rows: ['ab'],
    colors: [{ name: 'Lobster', hex: '#c0392b', yarnId: 'merino-lobster' }],
    meta: { tags: [], notes: '', needles: [{ id: 'takumi-06', label: 'Takumi 0.6 mm' }] }
  };
  r = await req('PUT', '/api/patterns/linked-chart', linked);
  eq(r.status, 200);
  r = await req('GET', '/api/patterns/linked-chart');
  eq(r.json.colors[0].yarnId, 'merino-lobster');
  eq(r.json.meta.needles[0].label, 'Takumi 0.6 mm');

  // patterns/projects untouched
  r = await req('GET', '/api/patterns');
  eq(r.status, 200);
  eq(r.json.patterns.length, 1);
  r = await req('GET', '/api/projects');
  eq(r.status, 200);
}

serverTests()
  .then(() => { pass += 0; console.log('ok   server: inventory CRUD suite'); })
  .catch((e) => { fail++; console.log('FAIL server: ' + e.message); })
  .finally(() => {
    srv.kill();
    try { rmSync(libDir, { recursive: true, force: true }); } catch (e) { /* tempdir cleanup is best-effort */ }
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  });
