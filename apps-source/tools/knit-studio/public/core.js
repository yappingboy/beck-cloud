/* knit-studio core: pattern model, transforms, exports, chart rendering.
 * UMD: window.KS in browsers, module.exports in node. DOM-free except the
 * canvas helpers (renderChart/drawCell), which only run when called. */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KS = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Japanese machine-chart palette. One char per cell.
  var CODES = {
    '.': { label: 'Empty', hint: 'no instruction' },
    'k': { label: 'Knit', hint: 'needle in working position, forms a stitch' },
    'x': { label: 'Off', hint: 'needle out of action, float / no loop' },
    'h': { label: 'Hold', hint: 'holding position, short rows' },
    '<': { label: 'Transfer L', hint: 'loop moves one needle left' },
    '>': { label: 'Transfer R', hint: 'loop moves one needle right' },
    'a': { label: 'Color A', hint: 'color A feed' },
    'b': { label: 'Color B', hint: 'color B feed' },
    'i': { label: 'Increase', hint: 'shaping increase' },
    'd': { label: 'Decrease', hint: 'shaping decrease' },
    't': { label: 'K2tog', hint: 'knit 2 together, right-leaning decrease' }
  };
  // Intarsia color slots: 'a','b' are slots 0/1; digits and capitals extend
  // to 38 colors. The chart's optional `colors` table overrides name+hex per
  // slot; anything unset falls back to COLOR_RAMP.
  var COLOR_CODES = 'ab0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
  function hslHex(h, sat, lig) {
    var c = (1 - Math.abs(2 * lig / 100 - 1)) * sat / 100;
    var x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    var mm = 1 - c - 2 * (1 - lig / 100) + c; // normalize helper
    var l = lig / 100;
    var m2 = l - c / 2;
    var rgb = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] :
      h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return '#' + rgb.map(function (v) {
      var q = Math.round((v + m2) * 255).toString(16);
      return q.length === 1 ? '0' + q : q;
    }).join('');
  }
  var COLOR_RAMP = COLOR_CODES.map(function (code, i) {
    if (i === 0) return '#d33682'; // Color A, historic magenta
    if (i === 1) return '#268bd2'; // Color B, historic blue
    return hslHex((i * 47 + 8) % 360, 58, 46);
  });
  COLOR_CODES.forEach(function (code, i) {
    CODES[code] = {
      label: i === 0 ? 'Color A' : i === 1 ? 'Color B' : 'Color ' + (i + 1),
      hint: 'intarsia color slot ' + (i + 1), color: true
    };
  });
  // Structural extras shared by both profiles.
  CODES['m'] = { label: 'Marker', hint: 'stitch marker at this stitch' };
  CODES['l'] = { label: 'M1L', hint: 'make one left: lifted strand, twisted knit, left-leaning increase' };
  CODES['r'] = { label: 'M1R', hint: 'make one right: lifted strand, twisted knit, right-leaning increase' };
  // Hand-chart operations (hand palette exposes them; codes stay in the
  // shared alphabet so any chart can carry them).
  CODES['c'] = { label: 'Cast On', hint: 'cast-on edge / new stitches at this position' };
  CODES['f'] = { label: 'Bind Off', hint: 'bind off (cast off) at this stitch' };
  CODES['s'] = { label: 'Hold Sts', hint: 'stitches held on a holder or waste yarn, worked later' };
  CODES['z'] = { label: 'Cable RC', hint: 'cable right-cross: the back pair crosses to the right in front (2/2 RC)' };
  CODES['e'] = { label: 'Cable LC', hint: 'cable left-cross: the back pair crosses to the left in front (2/2 LC)' };
  // Symbol palette: non-color tools; color slots render dynamically per chart.
  var PALETTE = ['.', 'k', 'x', 'h', '<', '>', 'i', 'd', 't', 'm'];

  /* ---------- stitch profiles ----------
   * The chart format never changes; a profile decides what the cells MEAN
   * and how they render/speak. 'machine' is the Japanese machine-chart
   * notation (historic default). 'hand' reinterprets the same cells as
   * hand-knit stitches: k=knit, x=purl, h=wrap & turn, i=yarn over,
   * <=SSK, >=k2tog, t=k2tog, d=decrease. Stored at meta.profile ('hand';
   * absent means machine) and honored by the canvas, SVG export, .txt
   * instructions, editor palette and step checklist. */
  var SHAPE_CODES = { '<': 1, '>': 1, 'h': 1, 'i': 1, 'd': 1, 't': 1, 'l': 1, 'r': 1, 'm': 1, 'c': 1, 'f': 1, 's': 1, 'z': 1, 'e': 1 };
  // [singular, plural] words per shaping code, per profile.
  var PROFILES = {
    machine: {
      id: 'machine', label: 'Machine',
      desc: 'Japanese machine-chart: needles in and out of work',
      palette: PALETTE.slice(),
      names: {}, hints: {}, tokens: {},
      words: {
        '<': ['transfer left', 'transfers left'], '>': ['transfer right', 'transfers right'],
        't': ['k2tog', 'k2tog'], 'd': ['decrease', 'decreases'],
        'i': ['increase', 'increases'], 'h': ['holding', 'holding'],
        'm': ['marker', 'markers'], 'l': ['M1L', 'M1Ls'], 'r': ['M1R', 'M1Rs'],
        'c': ['cast on', 'cast-ons'], 'f': ['bind off', 'bind-offs'],
        's': ['held st', 'held sts'], 'z': ['RC cable', 'RC cables'], 'e': ['LC cable', 'LC cables']
      }
    },
    hand: {
      id: 'hand', label: 'Hand',
      desc: 'Hand-knit stitches: knit, purl, yarn over, decreases',
      palette: ['.', 'k', 'x', 'h', 'i', 'd', 't', '<', 'l', 'r', 'z', 'e', 'm', 'c', 'f', 's'],
      names: {
        'k': 'Knit', 'x': 'Purl', 'h': 'Wrap & Turn', 'i': 'Yarn Over',
        'd': 'Decrease', 't': 'K2tog', '<': 'SSK', '>': 'K2tog',
        'l': 'M1L', 'r': 'M1R', 'm': 'Marker',
        'c': 'Cast On', 'f': 'Bind Off', 's': 'Hold Sts',
        'z': 'Cable RC', 'e': 'Cable LC'
      },
      hints: {
        'k': 'knit stitch (blank cell, standard hand-chart RS)',
        'x': 'purl stitch (filled dot)',
        'h': 'wrap & turn at this stitch (short rows)',
        'i': 'yarn over (yo): open circle, adds a stitch',
        'd': 'decrease at this stitch',
        't': 'knit 2 together, right-leaning',
        '<': 'slip slip knit, left-leaning decrease',
        '>': 'knit 2 together, right-leaning',
        'l': 'make one left: lift strand front-to-back, knit into front loop; left-leaning',
        'r': 'make one right: lift strand back-to-front, knit into back loop; right-leaning',
        'm': 'place marker at this stitch (marks sections/repeats, not a stitch)',
        'c': 'cast on at this stitch: loops cast onto the needle (provisional CO if noted)',
        'f': 'bind off (cast off): this stitch is bound off, edge secured',
        's': 'hold these stitches on a stitch holder or waste yarn, work later',
        'z': 'cable right-cross: slip stitches to a cable needle in back (or in front per notes), knit past, then the held sts; leans right',
        'e': 'cable left-cross: slip stitches to a cable needle in front, knit past, then the held sts; leans left'
      },
      tokens: { 'k': 'k', 'x': 'p', 'h': 'w&t', 'i': 'yo', 'd': 'dec', 't': 'k2tog', '<': 'ssk', '>': 'k2tog', 'l': 'm1L', 'r': 'm1R', 'm': 'pm', 'c': 'co', 'f': 'bo', 's': 'hold', 'z': 'RC', 'e': 'LC' },
      words: {
        '<': ['SSK', 'SSKs'], '>': ['k2tog', 'k2tog'], 't': ['k2tog', 'k2tog'],
        'd': ['decrease', 'decreases'], 'i': ['yarn over', 'yarn overs'],
        'h': ['wrap & turn', 'wraps & turns'],
        'l': ['M1L', 'M1Ls'], 'r': ['M1R', 'M1Rs'], 'm': ['marker', 'markers'],
        'c': ['cast on', 'cast-ons'], 'f': ['bind off', 'bind-offs'],
        's': ['held st', 'held sts'], 'z': ['RC cable', 'RC cables'], 'e': ['LC cable', 'LC cables']
      }
    }
  };
  function profileOf(ref) {
    if (typeof ref === 'string') return PROFILES[ref] || PROFILES.machine;
    if (ref && ref.id && PROFILES[ref.id]) return PROFILES[ref.id];
    var id = ref && ref.meta && ref.meta.profile;
    return PROFILES[id] || PROFILES.machine;
  }
  // construction: meta.round === true means worked in the round (every
  // round is a right-side round, no wrong-side turns). Absent/false = flat.
  function isRound(p) { return !!(p && p.meta && p.meta.round === true); }
  function profName(prof, code) {
    return (prof.names && prof.names[code]) || (CODES[code] && CODES[code].label) || code;
  }
  function profHint(prof, code) {
    return (prof.hints && prof.hints[code]) || (CODES[code] && CODES[code].hint) || '';
  }
  // Run token for one code in this profile ('p4', '(k2tog)2'); machine = raw code.
  function profToken(prof, code, n) {
    var tok;
    if (prof.tokens && prof.tokens[code]) tok = prof.tokens[code];
    else if (colorIndex(code) >= 0) tok = prof === PROFILES.machine ? code : 'C' + (colorIndex(code) + 1);
    else tok = code;
    if (tok.length === 1) return tok + n;
    return n === 1 ? tok : '(' + tok + ')x' + n;
  }
  var profiles = {
    machine: PROFILES.machine, hand: PROFILES.hand,
    list: function () { return [PROFILES.machine, PROFILES.hand]; },
    of: profileOf, name: profName, hint: profHint, token: profToken
  };

  function colorIndex(code) { return COLOR_CODES.indexOf(code); }
  var YARN_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
  function colorsOf(p) {
    var out = [];
    if (p && Array.isArray(p.colors)) {
      p.colors.forEach(function (c) {
        if (out.length >= COLOR_CODES.length) return;
        var hex = c && /^#[0-9a-f]{6}$/i.test(String(c.hex)) ? String(c.hex).toLowerCase() : (COLOR_RAMP[out.length] || '#888888');
        var name = c ? String(c.name || '').trim().substring(0, 24) : '';
        var entry = { name: name || null, hex: hex };
        // link to a yarn-stash inventory item (knit-studio-yarn/1 id); name+hex
        // snapshot onto the chart so exports never need the inventory loaded
        if (c && typeof c.yarnId === 'string' && YARN_ID_RE.test(c.yarnId)) entry.yarnId = c.yarnId;
        out.push(entry);
      });
    }
    return out;
  }
  function colorAt(p, idx) {
    var t = colorsOf(p);
    var e = t[idx] || {};
    return {
      name: e.name || (idx < 2 ? 'Color ' + 'AB'.charAt(idx) : 'Color ' + (idx + 1)),
      hex: e.hex || COLOR_RAMP[idx] || '#888888'
    };
  }
  function colorHex(p, idx) { return colorAt(p, idx).hex; }
  function escapeXml(t) {
    return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function usedColorCodes(p) {
    var seen = [], out = [];
    (p.rows || []).forEach(function (r) {
      for (var i = 0; i < r.length; i++) {
        var ci = colorIndex(r[i]);
        if (ci >= 0 && !seen[ci]) { seen[ci] = true; out.push(COLOR_CODES[ci]); }
      }
    });
    return out;
  }

  var INK = '#e8e8e8';
  var CELL_FG = '#101010';

  /* ---------- model ---------- */

  function blank(name, width, height) {
    width = Math.max(1, width | 0);
    height = Math.max(1, height | 0);
    var row = repeat('.', width);
    var rows = [];
    for (var y = 0; y < height; y++) rows.push(row);
    return {
      format: 'knit-studio/1',
      name: name || 'untitled',
      width: width, height: height,
      gauge: null,
      rows: rows,
      meta: { tags: [], notes: '' }
    };
  }

  function repeat(ch, n) {
    var s = '';
    for (var i = 0; i < n; i++) s += ch;
    return s;
  }

  function validate(p) {
    if (!p || typeof p !== 'object') throw new Error('not a pattern object');
    if (p.format !== 'knit-studio/1') throw new Error('unsupported format: ' + p.format);
    var w = p.width | 0, h = p.height | 0;
    if (!(w > 0 && h > 0) || w > 4000 || h > 4000) throw new Error('bad dimensions');
    if (!Array.isArray(p.rows) || p.rows.length !== h) throw new Error('row count != height');
    for (var y = 0; y < h; y++) {
      var r = p.rows[y];
      if (typeof r !== 'string' || r.length !== w) throw new Error('row ' + y + ' width != ' + w);
      for (var i = 0; i < r.length; i++) {
        if (!(r[i] in CODES)) throw new Error('unknown cell code "' + r[i] + '" in row ' + y);
      }
    }
    if (p.colors !== undefined && !Array.isArray(p.colors)) delete p.colors;
    if (p.colors) p.colors = colorsOf(p);
    if (!p.meta || typeof p.meta !== 'object') p.meta = { tags: [], notes: '' };
    if (!Array.isArray(p.meta.tags)) p.meta.tags = [];
    if (p.meta.profile && !PROFILES[p.meta.profile]) delete p.meta.profile;
    if (p.meta.round !== true) delete p.meta.round; // normalize: strict bool only
    return p;
  }

  function clone(p) { return JSON.parse(JSON.stringify(p)); }

  function getCell(p, y, x) {
    if (y < 0 || y >= p.height || x < 0 || x >= p.width) return null;
    return p.rows[y][x];
  }

  // Mutates rows immutably-by-copy (rows is array of strings).
  function setCell(p, y, x, code) {
    if (y < 0 || y >= p.height || x < 0 || x >= p.width) return p;
    if (!(code in CODES)) return p;
    var r = p.rows[y];
    if (r[x] === code) return p;
    p.rows[y] = r.substring(0, x) + code + r.substring(x + 1);
    return p;
  }

  /* ---------- transforms ---------- */

  // Nearest-neighbour resample. Used for pattern resize.
  function resample(p, nw, nh) {
    nw = Math.max(1, Math.round(nw));
    nh = Math.max(1, Math.round(nh));
    var rows = [];
    for (var y = 0; y < nh; y++) {
      var sy = Math.min(p.height - 1, Math.floor((y + 0.5) * p.height / nh));
      var src = p.rows[sy];
      var out = '';
      for (var x = 0; x < nw; x++) {
        var sx = Math.min(p.width - 1, Math.floor((x + 0.5) * p.width / nw));
        out += src[sx];
      }
      rows.push(out);
    }
    var q = clone(p);
    q.width = nw; q.height = nh; q.rows = rows;
    return q;
  }

  function resizedGauge(p, factor) {
    if (!p.gauge) return p;
    var q = clone(p);
    q.gauge = {
      stsPer10cm: Math.max(1, Math.round(p.gauge.stsPer10cm * factor)),
      rowsPer10cm: Math.max(1, Math.round(p.gauge.rowsPer10cm * factor))
    };
    return q;
  }

  /* ---------- gauge-driven resize targets ----------
   * Pure math: compute the target cell counts from a gauge instead of typed
   * cells. Two shapes of opts:
   *   { toGauge: {stsPer10cm, rowsPer10cm} }  — re-gauge: the fabric KEEPS its
   *     physical size, cells are recomputed at the new gauge. Result gauge =
   *     toGauge. Needs a source gauge (opts.fromGauge or p.gauge).
   *   { wCm, hCm }  — target physical size in cm. Cells come from the pattern
   *     gauge (or opts.fromGauge override); the gauge stays as-is.
   * Fractional gauges (21.5 sts/10cm) are fine. Returns
   * {width, height, gauge, wCm, hCm} (wCm/hCm = physical size of the RESULT,
   * after integer rounding). Apply with resample(p, r.width, r.height) and
   * assign r.gauge. Cells clamp to 1-4000, same bounds as validate(). */
  function gaugeResample(p, opts) {
    opts = opts || {};
    function g(v) {
      if (!v) return null;
      var s = Number(v.stsPer10cm), r = Number(v.rowsPer10cm);
      if (!(s > 0) || !(r > 0) || !isFinite(s) || !isFinite(r)) return null;
      return { stsPer10cm: s, rowsPer10cm: r };
    }
    function dim(v) {
      if (!isFinite(v)) throw new Error('gauge math produced an out-of-range size');
      return Math.max(1, Math.min(4000, Math.round(v)));
    }
    var to = opts.toGauge ? g(opts.toGauge) : null;
    if (opts.toGauge && !to) throw new Error('target gauge needs sts AND rows per 10 cm, both > 0');
    var from = g(opts.fromGauge) || g(p.gauge);
    var eff, w, h;
    if (to) {
      if (!from) throw new Error('to re-gauge, set the pattern gauge (sts/rows per 10 cm) first');
      w = dim(p.width * to.stsPer10cm / from.stsPer10cm);
      h = dim(p.height * to.rowsPer10cm / from.rowsPer10cm);
      eff = to;
    } else {
      var wCm = Number(opts.wCm), hCm = Number(opts.hCm);
      if (!(wCm > 0) || !(hCm > 0) || !isFinite(wCm) || !isFinite(hCm)) {
        throw new Error('target size needs W and H in cm, both > 0');
      }
      if (!from) throw new Error('to size in cm, set the pattern gauge (sts/rows per 10 cm) first');
      w = dim(wCm * from.stsPer10cm / 10);
      h = dim(hCm * from.rowsPer10cm / 10);
      eff = from;
    }
    return {
      width: w, height: h, gauge: eff,
      wCm: w * 10 / eff.stsPer10cm, hCm: h * 10 / eff.rowsPer10cm
    };
  }

  function crop(p, x0, y0, w, h) {
    x0 = Math.max(0, x0 | 0); y0 = Math.max(0, y0 | 0);
    w = Math.min(p.width - x0, Math.max(1, w | 0));
    h = Math.min(p.height - y0, Math.max(1, h | 0));
    var rows = [];
    for (var y = 0; y < h; y++) rows.push(p.rows[y0 + y].substring(x0, x0 + w));
    var q = clone(p);
    q.width = w; q.height = h; q.rows = rows;
    return q;
  }

  function floodFill(p, y, x, code) {
    var target = getCell(p, y, x);
    if (target === null || target === code) return p;
    var rows = p.rows.slice();
    var stack = [[y, x]];
    while (stack.length) {
      var top = stack.pop(), yy = top[0], xx = top[1];
      if (yy < 0 || yy >= p.height || xx < 0 || xx >= p.width) continue;
      if (rows[yy][xx] !== target) continue;
      rows[yy] = rows[yy].substring(0, xx) + code + rows[yy].substring(xx + 1);
      stack.push([yy + 1, xx], [yy - 1, xx], [yy, xx + 1], [yy, xx - 1]);
    }
    p.rows = rows;
    return p;
  }

  /* ---------- raster import ----------
   * Input: luminance grid, length w*h, values 0 (black)..1 (white),
   * or null/NaN for transparent. Output: chart rows (two-color mode).
   * opts: { threshold=0.5, invert=false, dither=false }
   * Dark cells -> 'x' (needle off), light cells -> 'k' (knit): classic
   * two-color punchcard mapping. Invert swaps. */
  function imageToChart(lum, w, h, opts) {
    opts = opts || {};
    var thr = opts.threshold == null ? 0.5 : opts.threshold;
    var invert = !!opts.invert;
    var n = w * h;
    var g = new Float64Array(n);
    var empty = new Uint8Array(n);
    for (var i = 0; i < n; i++) {
      var v = lum[i];
      if (v === null || v === undefined || v !== v) { empty[i] = 1; g[i] = thr; }
      else g[i] = invert ? 1 - v : v;
    }
    if (opts.dither) {
      var wts = [[1, 0, 7 / 16], [-1, 1, 3 / 16], [0, 1, 5 / 16], [1, 1, 1 / 16]];
      for (var y = 0; y < h; y++) {
        for (var x = 0; x < w; x++) {
          var idx = y * w + x;
          if (empty[idx]) continue;
          var old = g[idx];
          var nv = old < thr ? 0 : 1;
          var err = old - nv;
          g[idx] = nv;
          for (var k = 0; k < wts.length; k++) {
            var dx = wts[k][0], dy = wts[k][1], f = wts[k][2];
            var nx = x + dx, ny = y + dy;
            if (nx < 0 || nx >= w || ny >= h) continue;
            var ni = ny * w + nx;
            if (empty[ni]) continue;
            g[ni] += err * f;
          }
        }
      }
    }
    var rows = [];
    for (var ry = 0; ry < h; ry++) {
      var row = '';
      for (var rx = 0; rx < w; rx++) {
        var ri = ry * w + rx;
        if (empty[ri]) row += '.';
        else row += g[ri] < 0.5 ? 'x' : 'k';
      }
      rows.push(row);
    }
    return { width: w, height: h, rows: rows };
  }

  // Rasterize an <img> (already loaded) into a luminance grid of wCells x hCells.
  // DOM-only. Returns { lum, w, h }.
  function sampleImage(img, wCells, hCells) {
    var cv = document.createElement('canvas');
    cv.width = wCells; cv.height = hCells;
    var ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, wCells, hCells);
    var d = ctx.getImageData(0, 0, wCells, hCells).data;
    var lum = new Array(wCells * hCells);
    for (var i = 0; i < lum.length; i++) {
      var a = d[i * 4 + 3];
      if (a < 16) { lum[i] = null; continue; }
      var r = d[i * 4], gg = d[i * 4 + 1], b = d[i * 4 + 2];
      // composite over white for partial alpha
      var aa = a / 255;
      r = r * aa + 255 * (1 - aa); gg = gg * aa + 255 * (1 - aa); b = b * aa + 255 * (1 - aa);
      lum[i] = (0.2126 * r + 0.7152 * gg + 0.0722 * b) / 255;
    }
    return { lum: lum, w: wCells, h: hCells };
  }

  // Load an image file (svg/png/jpeg/...) into an <img>. SVGs get
  // width/height patched from viewBox when absent so canvas scaling works.
  function loadImageFile(file) {
    return new Promise(function (resolve, reject) {
      var done = function (url) {
        var img = new Image();
        img.onload = function () { resolve(img); };
        img.onerror = function () { reject(new Error('could not decode image: ' + file.name)); };
        img.src = url;
      };
      if (/\.svg$/i.test(file.name) || file.type === 'image/svg+xml') {
        var fr = new FileReader();
        fr.onload = function () {
          var txt = String(fr.result);
          if (!/\swidth\s*=/.test(txt.match(/<svg[^>]*>/i) ? txt.match(/<svg[^>]*>/i)[0] : '')) {
            var vb = txt.match(/viewBox\s*=\s*["']\s*([\d.+-]+)[,\s]+([\d.+-]+)[,\s]+([\d.+-]+)[,\s]+([\d.+-]+)/i);
            if (vb) txt = txt.replace(/<svg/i, '<svg width="' + vb[3] + '" height="' + vb[4] + '"');
          }
          done(URL.createObjectURL(new Blob([txt], { type: 'image/svg+xml' })));
        };
        fr.onerror = function () { reject(new Error('could not read ' + file.name)); };
        fr.readAsText(file);
      } else {
        done(URL.createObjectURL(file));
      }
    });
  }

  /* ---------- legacy import: knitting-slicer output ----------
   * { bounds:[..], panels:[{ id, segments:{ "rowIdx": [start,end] } }] }
   * rows counted bottom-up, segments are stitch ranges [start,end).
   * Returns one pattern per panel. */
  function fromSlicer(data, baseName) {
    if (!data || !Array.isArray(data.panels) || !data.panels.length) {
      throw new Error('not a knitting-slicer project (no panels)');
    }
    var base = (baseName || 'sliced').replace(/\.svg$/i, '');
    return data.panels.map(function (panel, i) {
      var rowsIdx = Object.keys(panel.segments).map(Number).sort(function (a, b) { return a - b; });
      var maxRow = rowsIdx.length ? rowsIdx[rowsIdx.length - 1] : 0;
      var maxSt = 0;
      rowsIdx.forEach(function (r) {
        var seg = panel.segments[String(r)];
        if (seg[1] > maxSt) maxSt = seg[1];
      });
      var w = Math.max(1, maxSt), h = Math.max(1, maxRow + 1);
      var p = blank(base + '-p' + (i + 1), w, h);
      rowsIdx.forEach(function (r) {
        var seg = panel.segments[String(r)];
        var y = h - 1 - r; // slicer row 0 = bottom; rows[0] = top
        if (y < 0) return;
        var row = p.rows[y];
        for (var s = seg[0]; s < seg[1] && s < w; s++) {
          row = row.substring(0, s) + 'k' + row.substring(s + 1);
        }
        p.rows[y] = row;
      });
      p.meta.notes = 'imported from knitting-slicer panel ' + (panel.id != null ? panel.id : i + 1);
      return p;
    });
  }

  /* ---------- exports ---------- */

  // Run-length encoding of one row: "k10 x4 k6". Unworked cells ('.')
  // are skipped: instructions list only stitches you actually work;
  // wrap/hold marks show the chart's real turns.
  function rle(row, prof) {
    var out = [], prev = null, n = 0;
    for (var i = 0; i <= row.length; i++) {
      var c = i < row.length ? row[i] : null;
      if (c === prev) { n++; continue; }
      if (prev !== null && prev !== '.') out.push(prof ? profToken(prof, prev, n) : prev + n);
      prev = c; n = 1;
    }
    return out.join(' ');
  }

  // Count shaping marks in one row -> [{code, n, word}]. Order: < > t d i h.
  function rowMarks(row, prof) {
    var counts = {}, out = [];
    for (var x = 0; x < row.length; x++) {
      var ch = row[x];
      if (SHAPE_CODES[ch]) counts[ch] = (counts[ch] || 0) + 1;
    }
    ['<', '>', 't', 'd', 'i', 'h', 'l', 'r', 'm', 'z', 'e', 'c', 'f', 's'].forEach(function (c) {
      if (!counts[c]) return;
      var w = (prof.words && prof.words[c]) || PROFILES.machine.words[c];
      out.push({ code: c, n: counts[c], word: counts[c] > 1 ? w[1] : w[0] });
    });
    return out;
  }

  // Per-row knitting instructions, bottom row = 1. Face rows odd.
  // Profile-aware: a hand chart speaks knit/purl/yo; machine stays machine-chart.
  function toText(p) {
    var prof = profileOf(p);
    var hand = prof.id === 'hand';
    var rnd = isRound(p);
    var lines = [p.name + ' \u2014 ' + p.width + ' st x ' + p.height + ' ' + (rnd ? 'rounds' : 'rows') +
      (hand ? (rnd ? ' (hand-stitch chart, in the round)' : ' (hand-stitch chart)')
            : (rnd ? ' (in the round)' : ''))];
    if (p.gauge) lines.push('gauge: ' + p.gauge.stsPer10cm + ' sts x ' + p.gauge.rowsPer10cm + ' rows / 10cm');
    var nds = p.meta && Array.isArray(p.meta.needles)
      ? p.meta.needles.map(function (n) { return n && n.label ? String(n.label) : ''; }).filter(Boolean) : [];
    if (nds.length) lines.push('needles: ' + nds.join(' \u00b7 '));
    lines.push('');
    for (var r = 0; r < p.height; r++) {
      var y = p.height - 1 - r; // bottom-up
      var side = (r % 2 === 0) ? 'RS' : 'WS';
      var body = rle(p.rows[y], hand ? prof : null);
      var marks = '';
      if (hand) {
        var mk = rowMarks(p.rows[y], prof);
        if (mk.length) marks = '  \u2014  ' + mk.map(function (m) { return m.n + ' ' + m.word; }).join(', ');
      }
      lines.push((rnd ? 'Round ' + (r + 1) + ': ' : 'Row ' + (r + 1) + ' (' + side + '): ') +
        (body || 'not worked (short rows / held edge - see chart turns)') + marks);
    }
    var uc = usedColorCodes(p);
    if (uc.length) {
      lines.push('', 'colors:');
      uc.forEach(function (code) {
        var col = colorAt(p, colorIndex(code));
        lines.push('  ' + col.name + ' = ' + col.hex + '   [code "' + code + '"]');
      });
    }
    return lines.join('\n');
  }

  /* ---------- step checklist ----------
   * Turn a chart into a knittable step-by-step checklist. Row numbers count
   * from the bottom (row 1 = cast-on edge). Runs of identical rows collapse
   * into "work N rows even"; a repeating colorwork block folds into
   * "repeat block N rows x k"; shaping rows get their own step, worded by
   * the active stitch profile. Cast-on and bind-off steps bracket the chart.
   * opts: { castOn=true, bindOff=true, profile } - profile overrides the
   * pattern's own. Returns { name, profile, width, height, gaugeText,
   * total, steps: [{ n, kind, r0, r1, text, unit|null }] }. */
  function detectPeriod(seq) {
    var max = Math.min(8, Math.floor(seq.length / 2));
    for (var P = 1; P <= max; P++) {
      var ok = true;
      for (var i = P; i < seq.length; i++) {
        if (seq[i] !== seq[i - P]) { ok = false; break; }
      }
      if (ok) return P;
    }
    return 0;
  }

  function buildSteps(p, opts) {
    opts = opts || {};
    var prof = profileOf(opts.profile || p);
    var rnd = isRound(p);
    var RW = rnd ? 'Rounds' : 'Rows', rw = rnd ? 'rounds' : 'rows', each = rnd ? 'round' : 'row';
    var H = p.height, W = p.width;
    var steps = [], n = 0;
    function y(r) { return H - r; }                    // knitting row -> rows[] index
    function add(kind, r0, r1, text, unit) {
      steps.push({ n: ++n, kind: kind, r0: r0, r1: r1, text: text, unit: unit || null });
    }
    function body(r) { return rle(p.rows[y(r)], prof); }
    function marks(r) {
      return rowMarks(p.rows[y(r)], prof).map(function (m) { return m.n + ' ' + m.word; });
    }
    function side(r) { return rnd ? 'RS' : (r % 2 ? 'RS' : 'WS'); }
    function shaping(r) { return /[<>hidtlrcfsez]/.test(p.rows[y(r)]); }
    function colored(r) {
      var s = p.rows[y(r)];
      for (var x = 0; x < s.length; x++) if (colorIndex(s[x]) >= 0) return true;
      return false;
    }

    if (opts.castOn !== false) {
      var co = 'Cast on ' + W + ' sts';
      if (p.gauge && p.gauge.stsPer10cm > 0) {
        co += ' (\u2248 ' + Math.round(W * 100 / p.gauge.stsPer10cm) / 10 + ' cm at your gauge)';
      }
      add('cast-on', 0, 0, co);
    }

    var r = 1;
    while (r <= H) {
      var L = 1;
      while (r + L <= H && p.rows[y(r + L)] === p.rows[y(r)]) L++;
      var hi = r + L - 1, mk;
      if (L >= 2) {
        mk = marks(r);
        if (!shaping(r) && !colored(r)) {
          add('work', r, hi, RW + ' ' + r + '\u2013' + hi + ': work ' + L + ' ' + rw + ' even' +
            (body(r) ? ' \u2014 ' + body(r) : ''));
        } else if (!shaping(r)) {
          add('color', r, hi, RW + ' ' + r + '\u2013' + hi + ': repeat "' + body(r) +
            '" ' + L + '\u00d7', [body(r)]);
        } else {
          add('shape', r, hi, RW + ' ' + r + '\u2013' + hi + ': each ' + each + ' \u2014 ' + body(r) +
            (mk.length ? ' (' + mk.join(', ') + ')' : '') + ' \u00d7' + L);
        }
        r = hi + 1; continue;
      }
      // single row so far: try to fold a repeating no-shaping colorwork block
      if (!shaping(r) && colored(r)) {
        var sEnd = r;
        while (sEnd + 1 <= H && !shaping(sEnd + 1) && colored(sEnd + 1)) sEnd++;
        var seq = [];
        for (var q = r; q <= sEnd; q++) seq.push(p.rows[y(q)]);
        var P = seq.length >= 4 ? detectPeriod(seq) : 0;
        if (P >= 2 && seq.length >= 2 * P) {
          var unitRows = seq.slice(0, P).map(function (row) { return rle(row, prof); });
          add('color', r, r + seq.length - 1,
            RW + ' ' + r + '\u2013' + (r + seq.length - 1) + ': repeat block of ' + P +
            ' ' + rw + ' ' + Math.floor(seq.length / P) + '\u00d7 \u2014 ' + unitRows.join(' / '),
            unitRows);
          r += seq.length; continue;
        }
      }
      mk = marks(r);
      add(mk.length ? 'shape' : (colored(r) ? 'color' : 'work'), r, r,
        (rnd ? 'Round ' + r + ': ' : 'Row ' + r + ' (' + side(r) + '): ') + (body(r) || 'not worked \u2014 held edge / short-row gap') +
        (mk.length ? '  \u2014  ' + mk.join(', ') : ''));
      r++;
    }

    if (opts.bindOff !== false) {
      add('bind-off', H + 1, H + 1, 'Bind off all ' + W + ' sts. Weave in ends, wet-block to measurements.');
    }
    var gaugeText = '';
    if (p.gauge) {
      gaugeText = 'gauge: ' + p.gauge.stsPer10cm + ' sts x ' + p.gauge.rowsPer10cm + ' rows / 10cm';
    }
    return {
      name: p.name || 'pattern', profile: prof.id, width: W, height: H,
      round: rnd, gaugeText: gaugeText, total: steps.length, steps: steps
    };
  }

  // Plain-text checklist; doneMap {stepN: true} ticks boxes for export.
  function stepsToText(res, doneMap) {
    var lines = [res.name + ' \u2014 step checklist (' +
      (res.profile === 'hand' ? 'hand-knit stitches' : 'machine-chart') +
      (res.round ? ' \u00b7 in the round' : '') + ')'];
    if (res.gaugeText) lines.push(res.gaugeText);
    lines.push('');
    res.steps.forEach(function (s) {
      lines.push((doneMap && doneMap[s.n] ? '[x] ' : '[ ] ') + s.n + '. ' + s.text);
    });
    return lines.join('\n');
  }

  // Printable SVG chart, rows top-down with edge row numbers.
  function toSvg(p, cell) {
    cell = cell || 20;
    var prof = profileOf(p);
    var W = p.width * cell, H = p.height * cell, pad = 24;
    var uc = usedColorCodes(p);
    var legendH = uc.length ? 12 + Math.ceil(uc.length / 8) * 16 : 0;
    var s = '<svg xmlns="http://www.w3.org/2000/svg" width="' + (W + pad * 2) +
      '" height="' + (H + pad * 2 + legendH) + '" viewBox="0 0 ' + (W + pad * 2) + ' ' + (H + pad * 2 + legendH) + '">\n';
    s += '<rect width="100%" height="100%" fill="white"/>\n';
    var g = ' transform="translate(' + pad + ',' + pad + ')"';
    s += '<g' + g + '>\n';
    for (var y = 0; y < p.height; y++) {
      for (var x = 0; x < p.width; x++) {
        s += cellSvg(p.rows[y][x], x * cell, y * cell, cell, p, prof.id);
      }
    }
    for (var x2 = 0; x2 <= p.width; x2++) s += '<line x1="' + x2 * cell + '" y1="0" x2="' + x2 * cell + '" y2="' + H + '" stroke="#999" stroke-width="0.5"/>';
    for (var y2 = 0; y2 <= p.height; y2++) s += '<line x1="0" y1="' + y2 * cell + '" x2="' + W + '" y2="' + y2 * cell + '" stroke="#999" stroke-width="0.5"/>';
    for (var r = 1; r <= p.height; r++) {
      if (r % 5 && p.height > 10) continue; // small charts label every row
      var ty = (p.height - r) * cell + cell / 2;
      s += '<text x="-4" y="' + (ty + 4) + '" font-size="10" text-anchor="end" font-family="sans-serif">' + r + '</text>';
    }
    s += '</g>\n';
    if (uc.length) {
      s += '<g transform="translate(' + pad + ',' + (pad + H + 6) + ')" font-family="sans-serif" font-size="11">\n';
      var cx = 0, cy = 0;
      uc.forEach(function (code, i) {
        if (i && i % 8 === 0) { cx = 0; cy += 16; }
        var col = colorAt(p, colorIndex(code));
        s += '<rect x="' + cx + '" y="' + (cy + 2) + '" width="11" height="11" fill="' + col.hex + '" stroke="#333"/>' +
          '<text x="' + (cx + 15) + '" y="' + (cy + 11) + '">' + escapeXml(col.name) + ' ' + col.hex + '</text>';
        cx += 20 + 7 * col.name.length;
      });
      s += '</g>\n';
    }
    s += '</svg>\n';
    return s;
  }

  function cellSvg(code, px, py, c, p, profId) {
    var hand = profId === 'hand';
    var m = c * 0.15, s = '';
    var ci = colorIndex(code);
    if (ci >= 0) {
      return '<rect x="' + (px + m) + '" y="' + (py + m) + '" width="' + (c - 2 * m) + '" height="' + (c - 2 * m) +
        '" fill="' + colorHex(p, ci) + '" stroke="#101010" stroke-width="0.5"/>';
    }
    if (hand) {
      // print/SVG hand-chart symbols, mirrored from drawCell (paper is white)
      if (code === 'x') {
        s += '<circle cx="' + (px + c / 2) + '" cy="' + (py + c / 2) + '" r="' + (c * 0.16) + '" fill="#111"/>';
      } else if (code === 'i') {
        s += '<circle cx="' + (px + c / 2) + '" cy="' + (py + c / 2) + '" r="' + (c * 0.3) + '" fill="none" stroke="#111" stroke-width="1.5"/>';
      } else if (code === 'h') {
        s += '<rect x="' + (px + c * 0.3) + '" y="' + (py + c * 0.3) + '" width="' + (c * 0.4) + '" height="' + (c * 0.4) + '" fill="#111"/>';
      } else if (code === 'd') {
        s += '<polygon points="' + (px + m) + ',' + (py + m) + ' ' + (px + c - m) + ',' + (py + m) + ' ' + (px + c / 2) + ',' + (py + c - m) + '" fill="#111"/>';
      } else if (code === '<' || code === '>' || code === 't') {
        var ap = code === '<' ? 0.32 : 0.68;
        s += '<polyline points="' + (px + c * 0.12) + ',' + (py + c * 0.18) + ' ' + (px + c * ap) + ',' + (py + c * 0.85) + ' ' + (px + c * 0.88) + ',' + (py + c * 0.18) + '" fill="none" stroke="#111" stroke-width="1.6"/>';
      } else if (code === 'l' || code === 'r') {
        var pts = code === 'r'
          ? (px + c * 0.18) + ',' + (py + c * 0.85) + ' ' + (px + c * 0.82) + ',' + (py + c * 0.15) + ' ' + (px + c * 0.52) + ',' + (py + c * 0.15)
          : (px + c * 0.82) + ',' + (py + c * 0.85) + ' ' + (px + c * 0.18) + ',' + (py + c * 0.15) + ' ' + (px + c * 0.48) + ',' + (py + c * 0.15);
        s += '<polyline points="' + pts + '" fill="none" stroke="#111" stroke-width="1.6"/>';
      } else if (code === 'm') {
        s += '<polygon points="' + (px + c / 2) + ',' + (py + c * 0.14) + ' ' + (px + c * 0.86) + ',' + (py + c / 2) + ' ' + (px + c / 2) + ',' + (py + c * 0.86) + ' ' + (px + c * 0.14) + ',' + (py + c / 2) + '" fill="none" stroke="#111" stroke-width="1.3"/>';
      } else if (code === 'c') {
        s += '<line x1="' + (px + c * 0.1) + '" y1="' + (py + c * 0.72) + '" x2="' + (px + c * 0.9) + '" y2="' + (py + c * 0.72) + '" stroke="#111" stroke-width="1.6"/>';
        s += '<path d="M ' + (px + c * 0.19) + ' ' + (py + c * 0.72) + ' a ' + (c * 0.15) + ' ' + (c * 0.15) + ' 0 0 1 ' + (c * 0.3) + ' 0" fill="none" stroke="#111" stroke-width="1.3"/>';
        s += '<path d="M ' + (px + c * 0.51) + ' ' + (py + c * 0.72) + ' a ' + (c * 0.15) + ' ' + (c * 0.15) + ' 0 0 1 ' + (c * 0.3) + ' 0" fill="none" stroke="#111" stroke-width="1.3"/>';
      } else if (code === 'f') {
        s += '<line x1="' + (px + c * 0.1) + '" y1="' + (py + c * 0.62) + '" x2="' + (px + c * 0.68) + '" y2="' + (py + c * 0.62) + '" stroke="#111" stroke-width="1.6"/>';
        s += '<path d="M ' + (px + c * 0.66) + ' ' + (py + c * 0.62) + ' a ' + (c * 0.12) + ' ' + (c * 0.12) + ' 0 0 1 ' + (c * 0.24) + ' 0" fill="none" stroke="#111" stroke-width="1.3"/>';
      } else if (code === 's') {
        s += '<line x1="' + (px + c * 0.08) + '" y1="' + (py + c * 0.5) + '" x2="' + (px + c * 0.92) + '" y2="' + (py + c * 0.5) + '" stroke="#111" stroke-width="1.3"/>';
        s += '<circle cx="' + (px + c * 0.35) + '" cy="' + (py + c * 0.5) + '" r="' + (c * 0.13) + '" fill="none" stroke="#111" stroke-width="1.3"/>';
        s += '<circle cx="' + (px + c * 0.65) + '" cy="' + (py + c * 0.5) + '" r="' + (c * 0.13) + '" fill="none" stroke="#111" stroke-width="1.3"/>';
      } else if (code === 'z' || code === 'e') {
        var cz = code === 'z';
        var x1a = cz ? 0.12 : 0.88, x1b = cz ? 0.58 : 0.42, x2a = cz ? 0.38 : 0.62, x2b = cz ? 0.84 : 0.16;
        s += '<line x1="' + (px + c * x1a) + '" y1="' + (py + c * 0.88) + '" x2="' + (px + c * x1b) + '" y2="' + (py + c * 0.12) + '" stroke="#111" stroke-width="1.6"/>';
        s += '<line x1="' + (px + c * x2a) + '" y1="' + (py + c * 0.88) + '" x2="' + (px + c * x2b) + '" y2="' + (py + c * 0.12) + '" stroke="#111" stroke-width="1.6"/>';
        s += '<line x1="' + (px + c * x2b) + '" y1="' + (py + c * 0.12) + '" x2="' + (px + c * x2b) + '" y2="' + (py + c * 0.36) + '" stroke="#111" stroke-width="1.6"/>';
      }
      return s; // 'k' and anything else: empty paper cell
    }
    switch (code) {
      case 'x': s += '<rect x="' + px + '" y="' + py + '" width="' + c + '" height="' + c + '" fill="#111"/>'; break;
      case 'h': s += '<rect x="' + (px + c * 0.3) + '" y="' + (py + c * 0.3) + '" width="' + (c * 0.4) + '" height="' + (c * 0.4) + '" fill="#111"/>'; break;
      case '<': s += '<line x1="' + (px + c) + '" y1="' + (py + c) + '" x2="' + (px + c * 0.15) + '" y2="' + (py + c * 0.15) + '" stroke="#111" stroke-width="2"/>'; break;
      case '>': s += '<line x1="' + px + '" y1="' + (py + c) + '" x2="' + (px + c * 0.85) + '" y2="' + (py + c * 0.15) + '" stroke="#111" stroke-width="2"/>'; break;
      case 'i': s += '<polygon points="' + (px + c / 2) + ',' + (py + m) + ' ' + (px + c - m) + ',' + (py + c - m) + ' ' + (px + m) + ',' + (py + c - m) + '" fill="#2aa198"/>'; break;
      case 'd': s += '<polygon points="' + (px + m) + ',' + (py + m) + ' ' + (px + c - m) + ',' + (py + m) + ' ' + (px + c / 2) + ',' + (py + c - m) + '" fill="#dc322f"/>'; break;
      case 't':
        s += '<line x1="' + (px + c * 0.18) + '" y1="' + (py + c - m) + '" x2="' + (px + c * 0.78) + '" y2="' + (py + m) + '" stroke="#8959a8" stroke-width="' + Math.max(1, c * 0.13) + '"/>';
        s += '<line x1="' + (px + c * 0.55) + '" y1="' + (py + c - m) + '" x2="' + (px + c * 0.72) + '" y2="' + (py + c * 0.55) + '" stroke="#8959a8" stroke-width="' + Math.max(1, c * 0.1) + '"/>';
        break;
      case 'm':
        s += '<polygon points="' + (px + c / 2) + ',' + (py + c * 0.14) + ' ' + (px + c * 0.86) + ',' + (py + c / 2) + ' ' + (px + c / 2) + ',' + (py + c * 0.86) + ' ' + (px + c * 0.14) + ',' + (py + c / 2) + '" fill="none" stroke="#b06f00" stroke-width="1.5"/>';
        break;
    }
    return s;
  }

  function slug(name) {
    var s = String(name || 'pattern').toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').substring(0, 48);
    return s || 'pattern';
  }

  /* ---------- multi-panel projects ----------
   * knit-studio-project/1: a garment = named panels, each holding a full
   * knit-studio/1 chart (+ optional shaping model). Panel ids stay unique
   * and stable (p1, p2, ...) until removed. */
  var PANEL_ROLES = ['front', 'back', 'sleeve-left', 'sleeve-right', 'collar',
    'cuff', 'band', 'hood', 'pocket', 'placket', 'other'];

  function blankProject(name) {
    return {
      format: 'knit-studio-project/1',
      name: name || 'untitled project',
      gauge: null,
      panels: [],
      meta: { tags: [], notes: '' }
    };
  }

  function validatePanel(pn, where) {
    if (!pn || typeof pn !== 'object') throw new Error(where + ': not a panel');
    if (!pn.id || typeof pn.id !== 'string') throw new Error(where + ': missing id');
    pn.name = String(pn.name || pn.id);
    pn.role = PANEL_ROLES.indexOf(pn.role) >= 0 ? pn.role : 'other';
    if (pn.chart) validate(pn.chart);
    if (pn.shape != null && typeof pn.shape !== 'object') throw new Error(where + ': bad shape');
    if (pn.notes == null) pn.notes = '';
    return pn;
  }

  function validateProject(p) {
    if (!p || typeof p !== 'object') throw new Error('not a project object');
    if (p.format !== 'knit-studio-project/1') throw new Error('unsupported project format: ' + p.format);
    if (!Array.isArray(p.panels) || p.panels.length > 64) throw new Error('panels must be an array (max 64)');
    var seen = {};
    p.panels.forEach(function (pn, i) {
      validatePanel(pn, 'panel ' + i);
      if (seen[pn.id]) throw new Error('duplicate panel id: ' + pn.id);
      seen[pn.id] = 1;
    });
    if (!p.meta || typeof p.meta !== 'object') p.meta = { tags: [], notes: '' };
    if (!Array.isArray(p.meta.tags)) p.meta.tags = [];
    return p;
  }

  function nextPanelId(p) {
    var n = 1;
    while (p.panels.some(function (x) { return x.id === 'p' + n; })) n++;
    return 'p' + n;
  }

  // Add a panel from a validated chart (+ optional shaping model). Returns it.
  function addPanel(p, chart, name, role, shape) {
    validate(chart);
    var pn = {
      id: nextPanelId(p),
      name: name || (chart && chart.name) || ('Panel ' + (p.panels.length + 1)),
      role: PANEL_ROLES.indexOf(role) >= 0 ? role : 'other',
      chart: chart,
      shape: shape || null,
      notes: ''
    };
    p.panels.push(pn);
    return pn;
  }

  function getPanel(p, id) {
    for (var i = 0; i < p.panels.length; i++) if (p.panels[i].id === id) return p.panels[i];
    return null;
  }

  function removePanel(p, id) {
    var before = p.panels.length;
    p.panels = p.panels.filter(function (x) { return x.id !== id; });
    return p.panels.length < before;
  }

  // Write an edited chart back into its bound panel.
  function setPanelChart(p, id, chart) {
    var pn = getPanel(p, id);
    if (!pn) return null;
    validate(chart);
    pn.chart = chart;
    return pn;
  }

  // Stitch/row extents actually used, per panel and total width fit hint.
  function panelDims(pn) {
    if (!pn.chart) return { width: 0, height: 0 };
    return { width: pn.chart.width, height: pn.chart.height };
  }

  // Yarn length estimation. One knit stitch wraps roughly
  // BASE x (stitch width + row height) of yarn; BASE 1.45 calibrated so a
  // 10x10 cm stockinette swatch at 20 sts/26 rows lands near 6-7 m, which
  // matches a worsted gauge swatch weighed against its label's m/g.
  // Fabric multipliers are stockinette-relative and commonly quoted.
  var YARN_BASE = 1.45;
  var FABRICS = {
    stockinette: 1, garter: 1.55, rib: 1.25, seed: 1.2, lace: 0.95, cables: 1.3
  };
  function workedStitches(chart) {
    if (!chart || !Array.isArray(chart.rows)) return 0;
    var sts = 0;
    chart.rows.forEach(function (r) {
      var row;
      if (typeof r === 'string') row = r;
      else if (Array.isArray(r)) {
        row = r.map(function (c) {
          if (!c) return ' ';
          if (typeof c === 'string') return c;
          var sym = c.symbol || c.char || '';
          return sym ? sym.charAt(0) : ' ';
        }).join('');
      } else row = ' ';
      for (var i = 0; i < row.length; i++) {
        var ch = row.charAt(i);
        if (ch !== '.' && ch !== ' ' && ch !== '\u00b7' && ch !== '\u00a0') sts++;
      }
    });
    return sts;
  }
  // -> estimated meters | null when gauge or chart is missing
  function yarnMeters(chart, gauge, fabric) {
    if (!gauge || !(gauge.stsPer10cm > 0) || !(gauge.rowsPer10cm > 0) ||
      !chart || !Array.isArray(chart.rows) || !chart.rows.length) return null;
    var sts = workedStitches(chart);
    if (!sts) return null;
    var f = FABRICS[fabric] !== undefined ? FABRICS[fabric] : 1;
    var cmPerSt = YARN_BASE * (10 / gauge.stsPer10cm + 10 / gauge.rowsPer10cm) * f;
    return Math.round(sts * cmPerSt / 100);
  }
  // -> { panels: [{id, name, meters}], total: number|null, missingGauge: n }
  function projectYarn(p, fabric) {
    var res = { panels: [], total: 0, missingGauge: 0 };
    if (!p || !p.panels) return res;
    p.panels.forEach(function (pn) {
      var g = (pn.shape && pn.shape.gauge) || p.gauge || null;
      var m = yarnMeters(pn.chart, g, fabric);
      if (m === null) res.missingGauge++;
      else res.total += m;
      res.panels.push({ id: pn.id, name: pn.name, meters: m });
    });
    if (!res.total) res.total = null;
    return res;
  }

  // All-panel instruction text (chart rows + shaping notes).
  // shapingText defaults to KS.shaping.toText when loaded (browser global or test global).
  function projectToText(p, shapingText) {
    var st = shapingText;
    if (!st && typeof globalThis !== 'undefined' && globalThis.KS && globalThis.KS.shaping) st = globalThis.KS.shaping.toText;
    var lines = [p.name + ' \u2014 ' + p.panels.length + ' panel' + (p.panels.length === 1 ? '' : 's')];
    if (p.gauge) lines.push('gauge: ' + p.gauge.stsPer10cm + ' sts x ' + p.gauge.rowsPer10cm + ' rows / 10cm');
    if (p.meta && p.meta.notes) lines.push(p.meta.notes);
    p.panels.forEach(function (pn, i) {
      lines.push('', '===== PANEL ' + String.fromCharCode(65 + i) + ': ' + pn.name +
        (pn.role !== 'other' ? ' [' + pn.role + ']' : '') + ' =====');
      if (pn.notes) lines.push(pn.notes);
      if (pn.chart) {
        lines.push(toText(pn.chart));
        if (pn.shape && st) { lines.push(''); lines.push(st(pn.shape)); }
      } else lines.push('(no chart yet)');
    });
    var y = projectYarn(p, (p.meta && p.meta.fabric) || 'stockinette');
    if (y.total !== null) {
      lines.push('', 'yarn estimate: ~' + y.total + ' m (' +
        ((p.meta && p.meta.fabric) || 'stockinette') + '; rough, swatch and weigh to be sure)' +
        (y.missingGauge ? ' \u2014 ' + y.missingGauge + ' panel(s) without gauge skipped' : ''));
    }
    return lines.join('\n');
  }

  // Build a project straight from slicer output { bounds, panels:[{id,segments}] }.
  function projectFromSlicer(data, name) {
    var pats = fromSlicer(data, name || 'project');
    var proj = blankProject(name || 'sliced project');
    pats.forEach(function (pt, i) {
      proj.panels.push({
        id: nextPanelId(proj),
        name: 'Panel ' + String.fromCharCode(65 + i),
        role: 'other',
        chart: pt,
        shape: null,
        notes: 'sliced from SVG'
      });
    });
    return proj;
  }

  /* ---------- canvas rendering (browsers only) ---------- */

  function drawCell(ctx, code, px, py, size, p, profId) {
    if (code === '.') return;
    var hand = profileOf(profId || p).id === 'hand';
    var c = size, m = c * 0.15;
    var ci = colorIndex(code);
    if (ci >= 0) {
      ctx.save();
      ctx.fillStyle = colorHex(p, ci);
      ctx.fillRect(px + m, py + m, c - 2 * m, c - 2 * m);
      ctx.strokeStyle = '#101010';
      ctx.lineWidth = Math.max(0.5, c * 0.05);
      ctx.strokeRect(px + m, py + m, c - 2 * m, c - 2 * m);
      ctx.restore();
      return;
    }
    ctx.save();
    if (hand) {
      // Standard hand-chart symbols in light ink on the app's dark chart
      // ground; knit = empty cell. Paper-style export lives in toSvg.
      ctx.strokeStyle = '#e0e0e0';
      ctx.fillStyle = '#e0e0e0';
      ctx.lineCap = 'round';
      if (code === 'k') {
        // screen-only: a quiet tick marks a knit cell so it reads apart
        // from truly-empty cells; paper/SVG export keeps the blank-cell
        // convention
        ctx.strokeStyle = '#9a968c';
        ctx.lineWidth = Math.max(1, c * 0.09);
        ctx.beginPath();
        ctx.moveTo(px + c / 2, py + c * 0.3);
        ctx.lineTo(px + c / 2, py + c * 0.7);
        ctx.stroke();
      }
      else if (code === 'x') {
        ctx.beginPath();
        ctx.arc(px + c / 2, py + c / 2, Math.max(1.5, c * 0.16), 0, Math.PI * 2);
        ctx.fill();
      } else if (code === 'i') {
        ctx.lineWidth = Math.max(1, c * 0.08);
        ctx.beginPath();
        ctx.arc(px + c / 2, py + c / 2, c * 0.3, 0, Math.PI * 2);
        ctx.stroke();
      } else if (code === 'h') {
        ctx.fillRect(px + c * 0.3, py + c * 0.3, c * 0.4, c * 0.4);
      } else if (code === 'd') {
        ctx.beginPath();
        ctx.moveTo(px + m, py + m); ctx.lineTo(px + c - m, py + m); ctx.lineTo(px + c / 2, py + c - m);
        ctx.closePath(); ctx.fill();
      } else if (code === '<' || code === '>' || code === 't') {
        // decrease: two legs merge into one stitch; apex side = lean
        var ap = code === '<' ? 0.32 : 0.68;
        ctx.lineWidth = Math.max(1.5, c * 0.11);
        ctx.beginPath();
        ctx.moveTo(px + c * 0.12, py + c * 0.18); ctx.lineTo(px + c * ap, py + c * 0.85);
        ctx.moveTo(px + c * ap, py + c * 0.85); ctx.lineTo(px + c * 0.88, py + c * 0.18);
        ctx.stroke();
      } else if (code === 'l' || code === 'r') {
        // lifted increase, half of the full increase symbol; m1L mirrors m1R
        ctx.lineWidth = Math.max(1.5, c * 0.11);
        ctx.beginPath();
        if (code === 'r') {
          ctx.moveTo(px + c * 0.18, py + c * 0.85); ctx.lineTo(px + c * 0.82, py + c * 0.15);
          ctx.lineTo(px + c * 0.52, py + c * 0.15);
        } else {
          ctx.moveTo(px + c * 0.82, py + c * 0.85); ctx.lineTo(px + c * 0.18, py + c * 0.15);
          ctx.lineTo(px + c * 0.48, py + c * 0.15);
        }
        ctx.stroke();
      } else if (code === 'm') {
        ctx.lineWidth = Math.max(1, c * 0.07);
        ctx.beginPath();
        ctx.moveTo(px + c / 2, py + c * 0.14); ctx.lineTo(px + c * 0.86, py + c / 2);
        ctx.lineTo(px + c / 2, py + c * 0.86); ctx.lineTo(px + c * 0.14, py + c / 2);
        ctx.closePath(); ctx.stroke();
      } else if (code === 'c') {
        // cast on: a row of fresh loops on the needle bar at the cell's base
        ctx.lineWidth = Math.max(1, c * 0.09);
        ctx.beginPath();
        ctx.moveTo(px + c * 0.1, py + c * 0.72); ctx.lineTo(px + c * 0.9, py + c * 0.72);
        ctx.stroke();
        ctx.lineWidth = Math.max(1, c * 0.07);
        ctx.beginPath();
        ctx.arc(px + c * 0.34, py + c * 0.72, c * 0.15, Math.PI, 0);
        ctx.moveTo(px + c * 0.81, py + c * 0.72);
        ctx.arc(px + c * 0.66, py + c * 0.72, c * 0.15, Math.PI, 0);
        ctx.stroke();
      } else if (code === 'f') {
        // bind off: the working line ending in a pulled-through loop
        ctx.lineWidth = Math.max(1, c * 0.09);
        ctx.beginPath();
        ctx.moveTo(px + c * 0.1, py + c * 0.62); ctx.lineTo(px + c * 0.68, py + c * 0.62);
        ctx.stroke();
        ctx.lineWidth = Math.max(1, c * 0.07);
        ctx.beginPath();
        ctx.arc(px + c * 0.78, py + c * 0.62, c * 0.12, Math.PI, 0);
        ctx.stroke();
      } else if (code === 's') {
        // hold: stitches parked on a holder wire
        ctx.lineWidth = Math.max(1, c * 0.07);
        ctx.beginPath();
        ctx.moveTo(px + c * 0.08, py + c * 0.5); ctx.lineTo(px + c * 0.92, py + c * 0.5);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(px + c * 0.35, py + c * 0.5, c * 0.13, 0, Math.PI * 2);
        ctx.moveTo(px + c * 0.78, py + c * 0.5);
        ctx.arc(px + c * 0.65, py + c * 0.5, c * 0.13, 0, Math.PI * 2);
        ctx.stroke();
      } else if (code === 'z' || code === 'e') {
        // cable cross: two parallel strands over the needle pair; serif on
        // the side the crossing pair lands on (right = RC, left = LC)
        ctx.lineWidth = Math.max(1.5, c * 0.1);
        ctx.beginPath();
        if (code === 'z') {
          ctx.moveTo(px + c * 0.12, py + c * 0.88); ctx.lineTo(px + c * 0.58, py + c * 0.12);
          ctx.moveTo(px + c * 0.38, py + c * 0.88); ctx.lineTo(px + c * 0.84, py + c * 0.12);
          ctx.moveTo(px + c * 0.84, py + c * 0.12); ctx.lineTo(px + c * 0.84, py + c * 0.36);
        } else {
          ctx.moveTo(px + c * 0.88, py + c * 0.88); ctx.lineTo(px + c * 0.42, py + c * 0.12);
          ctx.moveTo(px + c * 0.62, py + c * 0.88); ctx.lineTo(px + c * 0.16, py + c * 0.12);
          ctx.moveTo(px + c * 0.16, py + c * 0.12); ctx.lineTo(px + c * 0.16, py + c * 0.36);
        }
        ctx.stroke();
      }
      ctx.restore();
      return;
    }
    if (code === 'x') {
      ctx.fillStyle = '#101010';
      ctx.fillRect(px + 0.5, py + 0.5, c - 1, c - 1);
    } else if (code === 'h') {
      ctx.fillStyle = '#101010';
      ctx.fillRect(px + c * 0.3, py + c * 0.3, c * 0.4, c * 0.4);
    } else if (code === '<' || code === '>') {
      ctx.strokeStyle = code === '<' ? '#b58900' : '#cb4b16';
      ctx.lineWidth = Math.max(1, c * 0.12);
      ctx.beginPath();
      if (code === '<') { ctx.moveTo(px + c, py + c); ctx.lineTo(px + c * 0.1, py + c * 0.1); }
      else { ctx.moveTo(px, py + c); ctx.lineTo(px + c * 0.9, py + c * 0.1); }
      ctx.stroke();
    } else if (code === 'i') {
      ctx.fillStyle = '#2aa198';
      ctx.beginPath();
      ctx.moveTo(px + c / 2, py + m); ctx.lineTo(px + c - m, py + c - m); ctx.lineTo(px + m, py + c - m);
      ctx.closePath(); ctx.fill();
    } else if (code === 'd') {
      ctx.fillStyle = '#dc322f';
      ctx.beginPath();
      ctx.moveTo(px + m, py + m); ctx.lineTo(px + c - m, py + m); ctx.lineTo(px + c / 2, py + c - m);
      ctx.closePath(); ctx.fill();
    } else if (code === 'm') {
      // machine-chart marker: amber diamond in the cell
      ctx.strokeStyle = '#e0a040';
      ctx.lineWidth = Math.max(1, c * 0.1);
      ctx.beginPath();
      ctx.moveTo(px + c / 2, py + c * 0.14); ctx.lineTo(px + c * 0.86, py + c / 2);
      ctx.lineTo(px + c / 2, py + c * 0.86); ctx.lineTo(px + c * 0.14, py + c / 2);
      ctx.closePath(); ctx.stroke();
    } else if (code === 't') {
      // k2tog: right-leaning decrease, two legs merging into one
      ctx.strokeStyle = '#8959a8';
      ctx.lineWidth = Math.max(1.5, c * 0.13);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(px + c * 0.18, py + c - m); ctx.lineTo(px + c * 0.78, py + m);
      ctx.stroke();
      ctx.lineWidth = Math.max(1, c * 0.1);
      ctx.beginPath();
      ctx.moveTo(px + c * 0.55, py + c - m); ctx.lineTo(px + c * 0.72, py + c * 0.55);
      ctx.stroke();
    } else { // 'k' knit: white cell, needle in working position
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(px + 0.5, py + 0.5, c - 1, c - 1);
    }
    ctx.restore();
  }

  // view: { zoom, ox, oy, showGrid, showNumbers, w, h } -> draws pattern
  function renderChart(ctx, p, view) {
    var z = view.zoom, ox = view.ox, oy = view.oy;
    ctx.fillStyle = '#262626';
    ctx.fillRect(0, 0, view.w, view.h);
    var x0 = Math.max(0, Math.floor(-ox / z));
    var y0 = Math.max(0, Math.floor(-oy / z));
    var x1 = Math.min(p.width, Math.ceil((view.w - ox) / z));
    var y1 = Math.min(p.height, Math.ceil((view.h - oy) / z));
    if (x1 <= x0 || y1 <= y0) return;
    ctx.fillStyle = '#2e2e2e';
    ctx.fillRect(ox + x0 * z, oy + y0 * z, (x1 - x0) * z, (y1 - y0) * z);
    for (var y = y0; y < y1; y++) {
      var row = p.rows[y];
      for (var x = x0; x < x1; x++) {
        if (view.dispCell) view.dispCell(ctx, row[x], Math.round(ox + x * z), Math.round(oy + y * z), Math.ceil(z), p, x, y);
        else drawCell(ctx, row[x], Math.round(ox + x * z), Math.round(oy + y * z), Math.ceil(z), p);
      }
    }
    if (view.showGrid && z >= 6) {
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (var gx = x0; gx <= x1; gx++) {
        if (gx % 10 === 0) continue;
        ctx.moveTo(ox + gx * z + 0.5, oy + y0 * z); ctx.lineTo(ox + gx * z + 0.5, oy + y1 * z);
      }
      for (var gy = y0; gy <= y1; gy++) {
        if (gy % 10 === 0) continue;
        ctx.moveTo(ox + x0 * z, oy + gy * z + 0.5); ctx.lineTo(ox + x1 * z, oy + gy * z + 0.5);
      }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.beginPath();
      for (var gx2 = x0; gx2 <= x1; gx2++) {
        if (gx2 % 10) continue;
        ctx.moveTo(ox + gx2 * z + 0.5, oy + y0 * z); ctx.lineTo(ox + gx2 * z + 0.5, oy + y1 * z);
      }
      for (var gy2 = y0; gy2 <= y1; gy2++) {
        if (gy2 % 10) continue;
        ctx.moveTo(ox + x0 * z, oy + gy2 * z + 0.5); ctx.lineTo(ox + x1 * z, oy + gy2 * z + 0.5);
      }
      ctx.stroke();
    }
    if (view.showNumbers && z >= 6) {
      ctx.font = '11px monospace';
      ctx.fillStyle = '#ccc';
      ctx.textBaseline = 'middle';
      for (var r = 1; r <= p.height; r++) {
        var py = oy + (p.height - r) * z;
        if (py + z / 2 < oy || py > oy + p.height * z) continue;
        if (py > view.h || py + z < 0) continue;
        if (r % 5 === 0) {
          ctx.fillStyle = r % 10 === 0 ? '#e0a040' : '#aaa';
          ctx.fillText(String(r), Math.min(view.w - 24, ox + p.width * z + 4), py + z / 2);
          if (ox > 14) { ctx.textAlign = 'right'; ctx.fillText(String(r), ox - 4, py + z / 2); ctx.textAlign = 'left'; }
        }
      }
      ctx.textAlign = 'center';
      // stitch numbers label the stitch they sit above (1-based), every 10th
      for (var cn = 10; cn <= p.width; cn += 10) {
        var pxn = ox + (cn - 1) * z + z / 2;
        if (pxn < 0 || pxn > view.w) continue;
        ctx.fillStyle = cn % 50 === 0 ? '#e0a040' : '#aaa';
        ctx.fillText(String(cn), pxn, Math.max(8, oy - 6));
      }
      ctx.textAlign = 'left';
    }
    // border
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.strokeRect(ox + 0.5, oy + 0.5, p.width * z, p.height * z);
  }

  function fitView(p, vw, vh, pad) {
    pad = pad == null ? 40 : pad;
    var z = Math.max(1, Math.floor(Math.min((vw - pad * 2) / p.width, (vh - pad * 2) / p.height)));
    return {
      zoom: z,
      ox: Math.round((vw - p.width * z) / 2),
      oy: Math.round((vh - p.height * z) / 2)
    };
  }

  return {
    CODES: CODES, PALETTE: PALETTE, FORMAT: 'knit-studio/1',
    blank: blank, validate: validate, clone: clone,
    getCell: getCell, setCell: setCell,
    resample: resample, resizedGauge: resizedGauge, gaugeResample: gaugeResample,
    crop: crop, floodFill: floodFill,
    imageToChart: imageToChart, sampleImage: sampleImage, loadImageFile: loadImageFile,
    fromSlicer: fromSlicer,
    PANEL_ROLES: PANEL_ROLES,
    blankProject: blankProject, validateProject: validateProject,
    addPanel: addPanel, getPanel: getPanel, removePanel: removePanel,
    setPanelChart: setPanelChart, panelDims: panelDims,
    projectToText: projectToText, projectFromSlicer: projectFromSlicer,
    yarnMeters: yarnMeters, projectYarn: projectYarn, workedStitches: workedStitches,
    YARN_BASE: YARN_BASE, FABRICS: FABRICS,
    colorIndex: colorIndex, colorsOf: colorsOf, colorAt: colorAt,
    colorHex: colorHex, usedColorCodes: usedColorCodes,
    COLOR_CODES: COLOR_CODES, COLOR_RAMP: COLOR_RAMP,
    rle: rle, toText: toText, toSvg: toSvg, slug: slug,
    profiles: profiles, buildSteps: buildSteps, stepsToText: stepsToText,
    isRound: isRound,
    drawCell: drawCell, renderChart: renderChart, fitView: fitView
  };
});
