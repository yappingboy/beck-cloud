/* knit-studio inventory (pure): yarn stash + tool shelf.
 * Two item kinds share one machinery: field descriptors drive the edit form,
 * the table columns, CSV export and validation, so a field is defined once.
 * Formats: knit-studio-yarn/1 (server dir yarns/, /api/yarns) and
 * knit-studio-tool/1 (dir tools/, /api/tools). Items are one JSON file per
 * entry under the library volume, same storage idiom as patterns/projects.
 * UMD like stamps.js; no DOM, no core needed (usable from server.js). */
(function (root, factory) {
  var mod = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = mod;
  else { root.KS = root.KS || {}; root.KS.inv = mod; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ---------- vocabularies ---------- */
  var WEIGHTS = ['lace', 'fingering', 'sport', 'dk', 'worsted', 'aran',
    'bulky', 'super-bulky', 'jumbo'];
  var YARN_UNITS = ['skein', 'hank', 'ball', 'cone', 'bobbin', 'set'];
  var YARN_STATUSES = ['stash', 'project', 'depleted', 'gifted', 'swapped'];
  var TOOL_KINDS = ['needle-cn', 'needle-dpn', 'needle-sp', 'crochet', 'tips',
    'machine', 'notion', 'needle-darn', 'scissors', 'gauge', 'blocking',
    'row-counter', 'wheel', 'other'];
  var TOOL_CONDITIONS = ['new', 'good', 'fair', 'repair', 'retired'];
  var TOOL_KIND_LABELS = {
    'needle-cn': 'circular needles', 'needle-dpn': 'dpns', 'needle-sp': 'straight needles',
    crochet: 'crochet hooks', tips: 'interchangeable tips', machine: 'knitting machine',
    notion: 'notions (markers, holders)', 'needle-darn': 'darning needles',
    scissors: 'scissors / snips', gauge: 'gauge tools', blocking: 'blocking',
    'row-counter': 'row counters', wheel: 'wheel / spindle', other: 'other'
  };

  function slug(name) {
    var s = String(name || 'item').toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').substring(0, 48);
    return s || 'item';
  }

  /* ---------- normalization helpers (lenient in, canonical out) ---------- */
  function str(v, max) {
    if (v === null || v === undefined) return '';
    return String(v).replace(/[\r\n]+/g, ' ').trim().substring(0, max || 80);
  }
  function numOrNull(v, max) {
    if (v === '' || v === null || v === undefined) return null;
    var n = Number(v);
    if (!isFinite(n) || n < 0) return null;
    return n > (max || 1e7) ? max || 1e7 : Math.round(n * 100) / 100;
  }
  function intOrNull(v, max) {
    var n = numOrNull(v, max);
    return n === null ? null : Math.round(n);
  }
  function hexOrNull(v) {
    var s = String(v || '').trim().toLowerCase();
    return /^#[0-9a-f]{6}$/.test(s) ? s : null;
  }
  function dateStr(v) {
    var s = String(v || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
    var p = s.split('-'), m = Number(p[1]), d = Number(p[2]);
    return (m >= 1 && m <= 12 && d >= 1 && d <= 31) ? s : '';
  }
  function tagList(v) {
    var arr = Array.isArray(v) ? v : String(v || '').split(',');
    var out = [], seen = {};
    for (var i = 0; i < arr.length && out.length < 20; i++) {
      var t = str(arr[i], 30).toLowerCase();
      if (t && !seen[t]) { seen[t] = 1; out.push(t); }
    }
    return out;
  }
  function choose(v, list) {
    var s = String(v || '').trim().toLowerCase();
    return list.indexOf(s) >= 0 ? s : '';
  }
  function boolean(v) { return !!v; }

  /* ---------- field descriptors (form + CSV + validation all read these) ---------- */
  var YARN_FIELDS = [
    { key: 'name', label: 'Yarn name', type: 'text', max: 80 },
    { key: 'brand', label: 'Brand', type: 'text', max: 80 },
    { key: 'line', label: 'Line', type: 'text', max: 80 },
    { key: 'colorway', label: 'Colorway', type: 'text', max: 80 },
    { key: 'hex', label: 'Color', type: 'color' },
    { key: 'fiber', label: 'Fiber content', type: 'text', max: 120, ph: '100% merino' },
    { key: 'weight', label: 'Weight', type: 'select', options: WEIGHTS },
    { key: 'unit', label: 'Sold as', type: 'select', options: YARN_UNITS },
    { key: 'qty', label: 'Quantity on hand', type: 'number', min: 0, max: 99999, step: 1, def: 1 },
    { key: 'skeinGrams', label: 'Grams each', type: 'number', min: 0, max: 100000, step: 1 },
    { key: 'skeinMeters', label: 'Meters each', type: 'number', min: 0, max: 100000, step: 1 },
    { key: 'needleMm', label: 'Needle mm', type: 'number', min: 0, max: 50, step: 0.25 },
    { key: 'dyeLot', label: 'Dye lot', type: 'text', max: 40 },
    { key: 'location', label: 'Storage spot', type: 'text', max: 80 },
    { key: 'status', label: 'Status', type: 'select', options: YARN_STATUSES },
    { key: 'project', label: 'On the needles for', type: 'text', max: 80 },
    { key: 'source', label: 'Where from', type: 'text', max: 80 },
    { key: 'price', label: 'Price each', type: 'number', min: 0, max: 100000, step: 0.01 },
    { key: 'currency', label: 'Currency', type: 'text', max: 8 },
    { key: 'purchaseDate', label: 'Bought', type: 'date' },
    { key: 'tags', label: 'Tags', type: 'tags' },
    { key: 'notes', label: 'Notes', type: 'area', max: 2000 }
  ];
  var TOOL_FIELDS = [
    { key: 'name', label: 'Tool name', type: 'text', max: 80 },
    { key: 'kind', label: 'Kind', type: 'select', options: TOOL_KINDS, labels: TOOL_KIND_LABELS },
    { key: 'sizeMm', label: 'Size mm', type: 'number', min: 0, max: 50, step: 0.25 },
    { key: 'sizeLabel', label: 'Size label', type: 'text', max: 40, ph: 'US 4 / E-4' },
    { key: 'lengthCm', label: 'Length cm', type: 'number', min: 0, max: 500, step: 0.5 },
    { key: 'material', label: 'Material', type: 'text', max: 120 },
    { key: 'qty', label: 'How many', type: 'number', min: 0, max: 9999, step: 1, def: 1 },
    { key: 'condition', label: 'Condition', type: 'select', options: TOOL_CONDITIONS },
    { key: 'location', label: 'Storage spot', type: 'text', max: 80 },
    { key: 'loaned', label: 'Loaned out', type: 'check' },
    { key: 'lender', label: 'With whom', type: 'text', max: 80 },
    { key: 'source', label: 'Where from', type: 'text', max: 80 },
    { key: 'price', label: 'Paid', type: 'number', min: 0, max: 100000, step: 0.01 },
    { key: 'currency', label: 'Currency', type: 'text', max: 8 },
    { key: 'purchaseDate', label: 'Bought', type: 'date' },
    { key: 'tags', label: 'Tags', type: 'tags' },
    { key: 'notes', label: 'Notes', type: 'area', max: 2000 }
  ];

  /* ---------- kind objects ---------- */
  function makeItem(fields, raw, defaults) {
    var it = {};
    for (var k in defaults) it[k] = defaults[k];
    for (var i = 0; i < fields.length; i++) {
      var f = fields[i], v = raw[f.key];
      if (v === undefined && defaults[f.key] !== undefined) continue;
      if (f.key === 'qty') {
        var qn = Number(v);
        it.qty = isFinite(qn) ? Math.max(0, Math.min(99999, Math.round(qn)))
          : (defaults[f.key] === undefined ? 1 : defaults[f.key]);
      } else if (f.type === 'number') it[f.key] = numOrNull(v, f.max);
      else if (f.type === 'check') it[f.key] = boolean(v);
      else if (f.type === 'tags') it[f.key] = tagList(v);
      else if (f.type === 'color') it[f.key] = hexOrNull(v);
      else if (f.type === 'date') it[f.key] = dateStr(v);
      else if (f.type === 'select') it[f.key] = choose(v, f.options);
      else if (f.type === 'area') it[f.key] = str(v, f.max || 2000);
      else it[f.key] = str(v, f.max || 80);
    }
    if (it.qty === null || it.qty === undefined) it.qty = 1;
    if (typeof it.qty === 'number') it.qty = Math.max(0, Math.min(99999, Math.round(it.qty)));
    return it;
  }

  var YARN = {
    key: 'yarn', label: 'Yarn stash', noun: 'yarn',
    format: 'knit-studio-yarn/1',
    endpoint: '/api/yarns',
    fields: YARN_FIELDS,
    blank: function (name) {
      return {
        format: this.format, name: str(name, 80) || 'new yarn',
        brand: '', line: '', colorway: '', hex: null, fiber: '',
        weight: '', unit: 'skein', qty: 1,
        skeinGrams: null, skeinMeters: null, needleMm: null,
        dyeLot: '', location: '', status: 'stash', project: '',
        source: '', price: null, currency: 'USD', purchaseDate: '',
        tags: [], notes: ''
      };
    },
    validate: function (raw) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('body must be a ' + this.format + ' object');
      if (raw.format !== this.format) throw new Error('body must be a ' + this.format + ' item');
      var it = makeItem(this.fields, raw, this.blank(''));
      if (!it.name) it.name = 'untitled yarn';
      if (!it.unit) it.unit = 'skein';
      if (!it.status) it.status = 'stash';
      if (!it.currency) it.currency = 'USD';
      if (it.qty === 0 && it.status === 'stash') it.status = 'depleted'; // empty stash is a memory
      return it;
    },
    summarize: function (id, it) {
      return {
        id: id,
        name: it.name || id,
        brand: it.brand || '',
        colorway: it.colorway || '',
        hex: it.hex || null,
        weight: it.weight || '',
        qty: it.qty || 0,
        meters: (it.qty && it.skeinMeters) ? Math.round(it.qty * it.skeinMeters) : null,
        status: it.status || 'stash',
        location: it.location || '',
        tags: it.tags || [],
        updatedAt: it.updatedAt || null
      };
    },
    stats: function (items) {
      var s = { entries: 0, skeins: 0, meters: 0, grams: 0, value: 0, depleted: 0 };
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        s.entries++;
        s.skeins += it.qty || 0;
        if (it.qty && it.skeinMeters) s.meters += it.qty * it.skeinMeters;
        if (it.qty && it.skeinGrams) s.grams += it.qty * it.skeinGrams;
        if (it.qty && it.price) s.value += it.qty * it.price;
        if ((it.status || 'stash') === 'depleted') s.depleted++;
      }
      s.meters = Math.round(s.meters);
      s.grams = Math.round(s.grams);
      s.value = Math.round(s.value * 100) / 100;
      return s;
    },
    columns: [
      { key: 'hex', label: '', render: 'swatch' },
      { key: 'brand', label: 'Brand', get: function (it) { return it.brand; } },
      { key: 'name', label: 'Name', get: function (it) { return it.name; } },
      { key: 'colorway', label: 'Colorway', get: function (it) { return it.colorway; } },
      { key: 'weight', label: 'Weight', get: function (it) { return it.weight; } },
      { key: 'qty', label: 'Qty', render: 'qty' },
      { key: 'meters', label: 'Meters on hand', get: function (it) {
        return (it.qty && it.skeinMeters) ? Math.round(it.qty * it.skeinMeters) + ' m' : ''; } },
      { key: 'dyeLot', label: 'Dye lot', get: function (it) { return it.dyeLot; } },
      { key: 'location', label: 'Where', get: function (it) { return it.location; } },
      { key: 'status', label: 'Status', render: 'select', options: YARN_STATUSES }
    ]
  };

  var TOOL = {
    key: 'tool', label: 'Tool shelf', noun: 'tool',
    format: 'knit-studio-tool/1',
    endpoint: '/api/tools',
    fields: TOOL_FIELDS,
    blank: function (name) {
      return {
        format: this.format, name: str(name, 80) || 'new tool',
        kind: '', sizeMm: null, sizeLabel: '', lengthCm: null, material: '',
        qty: 1, condition: 'good', location: '',
        loaned: false, lender: '',
        source: '', price: null, currency: 'USD', purchaseDate: '',
        tags: [], notes: ''
      };
    },
    validate: function (raw) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('body must be a ' + this.format + ' object');
      if (raw.format !== this.format) throw new Error('body must be a ' + this.format + ' item');
      var it = makeItem(this.fields, raw, this.blank(''));
      if (!it.name) it.name = 'untitled tool';
      if (!it.condition) it.condition = 'good';
      if (!it.currency) it.currency = 'USD';
      if (!it.loaned) it.lender = '';       // lender only means something while loaned
      return it;
    },
    summarize: function (id, it) {
      return {
        id: id,
        name: it.name || id,
        kind: it.kind || '',
        kindLabel: TOOL_KIND_LABELS[it.kind] || '',
        sizeLabel: it.sizeLabel || (it.sizeMm ? it.sizeMm + ' mm' : ''),
        qty: it.qty || 0,
        condition: it.condition || 'good',
        loaned: !!it.loaned,
        lender: it.lender || '',
        location: it.location || '',
        tags: it.tags || [],
        updatedAt: it.updatedAt || null
      };
    },
    stats: function (items) {
      var s = { entries: 0, units: 0, loaned: 0, repair: 0, retired: 0 };
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        s.entries++;
        s.units += it.qty || 0;
        if (it.loaned) s.loaned++;
        if (it.condition === 'repair') s.repair++;
        if (it.condition === 'retired') s.retired++;
      }
      return s;
    },
    columns: [
      { key: 'name', label: 'Tool', get: function (it) { return it.name; } },
      { key: 'kind', label: 'Kind', get: function (it) { return TOOL_KIND_LABELS[it.kind] || ''; } },
      { key: 'sizeLabel', label: 'Size', get: function (it) {
        return it.sizeLabel || (it.sizeMm ? it.sizeMm + ' mm' : ''); } },
      { key: 'lengthCm', label: 'Length', get: function (it) {
        return it.lengthCm ? it.lengthCm + ' cm' : ''; } },
      { key: 'qty', label: 'Qty', render: 'qty' },
      { key: 'condition', label: 'Condition', render: 'select', options: TOOL_CONDITIONS },
      { key: 'location', label: 'Where', get: function (it) { return it.location; } },
      { key: 'loaned', label: 'Loaned', render: 'loan' }
    ]
  };

  var KINDS = { yarn: YARN, tool: TOOL };
  function kind(k) {
    var o = KINDS[k];
    if (!o) throw new Error('unknown inventory kind: ' + k);
    return o;
  }

  /* ---------- query helpers ---------- */
  function haystack(k, it) {
    var parts = [it.name, it.brand, it.line, it.colorway, it.fiber, it.location,
      it.project, it.source, it.dyeLot, it.lender, it.sizeLabel, it.material,
      TOOL_KIND_LABELS[it.kind] || '', it.kind];
    (it.tags || []).forEach(function (t) { parts.push(t); });
    return parts.filter(Boolean).join(' ').toLowerCase();
  }
  // filter: { q, status, kind, condition, hideEmpty }
  function visible(k, items, filter) {
    filter = filter || {};
    var q = String(filter.q || '').trim().toLowerCase();
    var out = items.filter(function (it) {
      if (q && haystack(k, it).indexOf(q) < 0) return false;
      if (filter.status && (it.status || 'stash') !== filter.status) return false;
      if (filter.condition && (it.condition || 'good') !== filter.condition) return false;
      if (filter.kind && (it.kind || '') !== filter.kind) return false;
      if (filter.hideEmpty && (it.qty || 0) === 0) return false;
      return true;
    });
    out.sort(function (a, b) {
      var an = String(a.name || '').toLowerCase(), bn = String(b.name || '').toLowerCase();
      var c = an.localeCompare(bn);
      if (c) return c;
      return String(a.colorway || '').localeCompare(String(b.colorway || ''));
    });
    return out;
  }

  /* ---------- csv ---------- */
  function csvCell(v) {
    if (v === null || v === undefined) return '';
    var s = Array.isArray(v) ? v.join(' ') : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCsv(k, items) {
    var kd = kind(k);
    var keys = ['id'].concat(kd.fields.map(function (f) { return f.key; }));
    var lines = [keys.join(',')];
    for (var i = 0; i < items.length; i++) {
      var row = [items[i].id];
      for (var j = 0; j < kd.fields.length; j++) row.push(csvCell(items[i][kd.fields[j].key]));
      lines.push(row.join(','));
    }
    return lines.join('\r\n') + '\r\n';
  }

  /* ---------- id helper ---------- */
  function uniqueId(items, base) {
    var s = slug(base), taken = {};
    for (var i = 0; i < items.length; i++) taken[items[i].id] = 1;
    if (!taken[s]) return s;
    for (var n = 2; n < 1000; n++) if (!taken[s + '-' + n]) return s + '-' + n;
    return s + '-' + Date.now();
  }

  return {
    KINDS: KINDS, kind: kind,
    WEIGHTS: WEIGHTS, YARN_UNITS: YARN_UNITS, YARN_STATUSES: YARN_STATUSES,
    TOOL_KINDS: TOOL_KINDS, TOOL_CONDITIONS: TOOL_CONDITIONS, TOOL_KIND_LABELS: TOOL_KIND_LABELS,
    slug: slug, uniqueId: uniqueId, visible: visible, toCsv: toCsv,
    blank: function (k, name) { return kind(k).blank(name); },
    validate: function (k, raw) { return kind(k).validate(raw); },
    summarize: function (k, id, it) { return kind(k).summarize(id, it); },
    stats: function (k, items) { return kind(k).stats(items); },
    fields: function (k) { return kind(k).fields; },
    columns: function (k) { return kind(k).columns; }
  };
});
