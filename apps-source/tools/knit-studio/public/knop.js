/* knit-studio knop: Knithub-style editor operations + display layer.
 * Pure model ops (transforms, edge insert/delete, clipboard, wand, edge-lane
 * geometry, units, print sheet) plus browser-only renderers (color/both/knit
 * display cells, tracker/ruler/selection overlays, knitwear mockups).
 * UMD like stamps.js; needs KS core loaded first. Attach point: KS.knop. */
(function (root, factory) {
  var mod = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = mod;
  else { root.KS = root.KS || {}; root.KS.knop = mod; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  function core() {
    var ks = (typeof globalThis !== 'undefined' && globalThis.KS) || (typeof KS !== 'undefined' ? KS : null);
    if (!ks || !ks.COLOR_CODES) throw new Error('knop: knit-studio core not loaded');
    return ks;
  }

  /* ---------- transforms ---------- */

  function flipH(p) {
    var K = core(), q = K.clone(p);
    q.rows = p.rows.map(function (r) { return r.split('').reverse().join(''); });
    return q;
  }
  function flipV(p) {
    var K = core(), q = K.clone(p);
    q.rows = p.rows.slice().reverse();
    return q;
  }
  // 90° rotation; clockwise=true turns right. Gauge axes swap with the fabric.
  function rot90(p, cw) {
    var K = core(), W = p.width, H = p.height, rows = [];
    for (var y = 0; y < W; y++) {
      var r = '';
      for (var x = 0; x < H; x++) {
        r += cw ? p.rows[H - 1 - x][y] : p.rows[x][W - 1 - y];
      }
      rows.push(r);
    }
    var q = K.clone(p);
    q.width = H; q.height = W; q.rows = rows;
    if (q.gauge) {
      q.gauge = { stsPer10cm: p.gauge.rowsPer10cm, rowsPer10cm: p.gauge.stsPer10cm };
    }
    return q;
  }

  /* ---------- edge insert / delete (mutate; true = changed) ---------- */

  var MAXDIM = 4000;
  function insertRow(p, y, code) {
    var K = core();
    code = K.CODES[code] ? code : '.';
    if (y < 0 || y > p.height || p.height >= MAXDIM) return false;
    p.rows.splice(y, 0, repeatStr(code, p.width));
    p.height++;
    return true;
  }
  function repeatStr(ch, n) {
    var s = '';
    for (var i = 0; i < n; i++) s += ch;
    return s;
  }
  function deleteRow(p, y) {
    if (y < 0 || y >= p.height || p.height <= 1) return false;
    p.rows.splice(y, 1);
    p.height--;
    return true;
  }
  function insertCol(p, x, code) {
    var K = core();
    code = K.CODES[code] ? code : '.';
    if (x < 0 || x > p.width || p.width >= MAXDIM) return false;
    for (var y = 0; y < p.height; y++) {
      var r = p.rows[y];
      p.rows[y] = r.substring(0, x) + code + r.substring(x);
    }
    p.width++;
    return true;
  }
  function deleteCol(p, x) {
    if (x < 0 || x >= p.width || p.width <= 1) return false;
    for (var y = 0; y < p.height; y++) {
      var r = p.rows[y];
      p.rows[y] = r.substring(0, x) + r.substring(x + 1);
    }
    p.width--;
    return true;
  }

  /* ---------- clipboard + wand ----------
   * clip = {width, height, rows:[strings]}   mask rows use '1' = included. */
  function copyRegion(p, x0, y0, x1, y1, mask) {
    var ax = Math.max(0, Math.min(x0, x1)), bx = Math.min(p.width - 1, Math.max(x0, x1));
    var ay = Math.max(0, Math.min(y0, y1)), by = Math.min(p.height - 1, Math.max(y0, y1));
    if (bx < ax || by < ay) return null;
    var rows = [];
    for (var y = ay; y <= by; y++) {
      var r = '';
      for (var x = ax; x <= bx; x++) {
        var inc = !mask || (mask[y - ay] && mask[y - ay][x - ax] === '1');
        r += inc ? p.rows[y][x] : '.';
      }
      rows.push(r);
    }
    return { width: bx - ax + 1, height: by - ay + 1, rows: rows };
  }
  // Paste clip with top-left at (x, y). transparent: '.' cells do not overwrite.
  function pasteRegion(p, x, y, clip, transparent) {
    if (!clip) return 0;
    var K = core(), n = 0;
    for (var j = 0; j < clip.height; j++) {
      var yy = y + j;
      if (yy < 0 || yy >= p.height) continue;
      for (var i = 0; i < clip.width; i++) {
        var xx = x + i, code = clip.rows[j][i];
        if (xx < 0 || xx >= p.width) continue;
        if (transparent && code === '.') continue;
        if (K.getCell(p, yy, xx) !== code) n++;
        K.setCell(p, yy, xx, code);
      }
    }
    return n;
  }
  function clearRegion(p, x0, y0, x1, y1, mask) {
    var ax = Math.min(x0, x1), ay = Math.min(y0, y1);
    var w = Math.abs(x1 - x0) + 1, h = Math.abs(y1 - y0) + 1;
    if (ax < 0) { w += ax; ax = 0; }          // clamp to grid
    if (ay < 0) { h += ay; ay = 0; }
    w = Math.min(w, p.width - ax); h = Math.min(h, p.height - ay);
    if (w <= 0 || h <= 0) return 0;
    var rows = [];
    for (var j = 0; j < h; j++) {
      var r = '';
      for (var i = 0; i < w; i++) {
        var inc = !mask || (mask[j] && mask[j][i] === '1');
        r += inc ? '.' : p.rows[ay + j][ax + i];
      }
      rows.push(r);
    }
    return pasteRegion(p, ax, ay, { width: w, height: h, rows: rows }, false);
  }
  // Magic wand: 4-connected blob of the clicked code. null on empty cells.
  function wandRegion(p, sx, sy) {
    var target = p.rows[sy] && p.rows[sy][sx];
    if (!target || target === '.') return null;
    var inc = {}, minx = sx, maxx = sx, miny = sy, maxy = sy, stack = [[sy, sx]];
    inc[sy + ':' + sx] = 1;
    while (stack.length) {
      var c = stack.pop(), y = c[0], x = c[1];
      if (x < minx) minx = x; if (x > maxx) maxx = x;
      if (y < miny) miny = y; if (y > maxy) maxy = y;
      var nb = [[y - 1, x], [y + 1, x], [y, x - 1], [y, x + 1]];
      for (var i = 0; i < 4; i++) {
        var ny = nb[i][0], nx = nb[i][1];
        if (ny < 0 || ny >= p.height || nx < 0 || nx >= p.width) continue;
        if (p.rows[ny][nx] !== target || inc[ny + ':' + nx]) continue;
        inc[ny + ':' + nx] = 1;
        stack.push([ny, nx]);
      }
    }
    var mask = [];
    for (var yy = miny; yy <= maxy; yy++) {
      var r = '';
      for (var xx = minx; xx <= maxx; xx++) r += inc[yy + ':' + xx] ? '1' : '.';
      mask.push(r);
    }
    return { x0: minx, y0: miny, x1: maxx, y1: maxy, mask: mask };
  }

  /* ---------- edge-lane geometry (hover to add/remove rows/cols) ----------
   * top/bottom lanes pick a COLUMN by x; left/right lanes pick a ROW by y.
   * The whole lane strip is the button: plain click inserts (before for
   * top/left, after for bottom/right), Alt-click deletes the picked line.
   * Pure geometry so it is testable. */
  function edgeGeom(p, view, mx, my, lane, delMode) {
    var L = lane || 14;
    var gx = view.ox, gy = view.oy, gw = p.width * view.zoom, gh = p.height * view.zoom;
    var side, idx, band;
    if (mx >= gx && mx <= gx + gw && my >= gy - L && my < gy) {
      side = 'top'; idx = Math.max(0, Math.min(p.width - 1, Math.floor((mx - gx) / view.zoom)));
      band = { x: gx, y: gy - L, w: gw, h: L };
    } else if (mx >= gx && mx <= gx + gw && my >= gy + gh && my <= gy + gh + L) {
      side = 'bottom'; idx = Math.max(0, Math.min(p.width - 1, Math.floor((mx - gx) / view.zoom)));
      band = { x: gx, y: gy + gh, w: gw, h: L };
    } else if (my >= gy && my <= gy + gh && mx >= gx - L && mx < gx) {
      side = 'left'; idx = Math.max(0, Math.min(p.height - 1, Math.floor((my - gy) / view.zoom)));
      band = { x: gx - L, y: gy, w: L, h: gh };
    } else if (my >= gy && my <= gy + gh && mx >= gx + gw && mx <= gx + gw + L) {
      side = 'right'; idx = Math.max(0, Math.min(p.height - 1, Math.floor((my - gy) / view.zoom)));
      band = { x: gx + gw, y: gy, w: L, h: gh };
    } else return null;
    return { side: side, idx: idx, btn: delMode ? 'del' : 'add', band: band, mx: mx, my: my };
  }
  // Apply an edge-lane click. Returns message string or null.
  function edgeApply(p, hit) {
    if (!hit || !hit.btn) return null;
    var ok, msg = null;
    if (hit.side === 'top' || hit.side === 'bottom') {
      if (hit.btn === 'add') ok = insertCol(p, hit.side === 'top' ? hit.idx : hit.idx + 1);
      else ok = deleteCol(p, hit.idx);
      msg = (hit.btn === 'add' ? 'Inserted column ' : 'Deleted column ') + (hit.idx + 1);
    } else {
      if (hit.btn === 'add') ok = insertRow(p, hit.side === 'left' ? hit.idx : hit.idx + 1);
      else ok = deleteRow(p, hit.idx);
      msg = (hit.btn === 'add' ? 'Inserted row ' : 'Deleted row ') + (p.height - hit.idx);
    }
    return ok ? msg : null;
  }
  function drawEdgeLane(ctx, hit) {
    if (!hit) return;
    ctx.save();
    ctx.fillStyle = 'rgba(0,120,212,0.22)';
    ctx.fillRect(hit.band.x, hit.band.y, hit.band.w, hit.band.h);
    var horiz = hit.side === 'top' || hit.side === 'bottom';
    var lx = horiz ? hit.mx : hit.band.x + hit.band.w / 2;
    var ly = horiz ? hit.band.y + hit.band.h / 2 : hit.my;
    ctx.fillStyle = '#e8e8e8';
    ctx.font = 'bold 10px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(hit.btn === 'del' ? '\u2212 remove' : '+ insert', lx, ly);
    ctx.restore();
  }

  /* ---------- display cells (color / both / knit) ---------- */

  function shade(hex, f) {
    var n = parseInt(String(hex).slice(1), 16);
    if (!(n >= 0)) return hex;
    var r = Math.min(255, Math.max(0, Math.round(((n >> 16) & 255) * f)));
    var g = Math.min(255, Math.max(0, Math.round(((n >> 8) & 255) * f)));
    var b = Math.min(255, Math.max(0, Math.round((n & 255) * f)));
    var s = ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
    return '#' + s;
  }
  var FILLS = {
    'k': '#f2efe6', 'x': '#141414', 'h': '#e0a040', 'i': '#2aa198',
    'd': '#dc322f', 't': '#8959a8', '<': '#b58900', '>': '#cb4b16'
  };
  var FILLS_HAND = { 'x': '#ded9cd' };
  function cellColor(p, code, hand) {
    var K = core();
    if (code === '.') return null;
    var ci = K.colorIndex(code);
    if (ci >= 0) return K.colorHex(p, ci);
    if (hand && FILLS_HAND[code]) return FILLS_HAND[code];
    return FILLS[code] || null;
  }
  function fillCell(ctx, px, py, c, hex) {
    ctx.fillStyle = hex;
    ctx.fillRect(px + 0.5, py + 0.5, c - 1, c - 1);
  }
  function knitV(ctx, px, py, c, hex) {
    var lw = Math.max(1, c * 0.32);
    ctx.lineCap = 'round';
    ctx.lineWidth = lw;
    ctx.strokeStyle = shade(hex, 0.86);
    ctx.beginPath();
    ctx.moveTo(px + c * 0.12, py + c * 0.08);
    ctx.lineTo(px + c * 0.5, py + c * 0.88);
    ctx.lineTo(px + c * 0.88, py + c * 0.08);
    ctx.stroke();
    ctx.lineWidth = lw * 0.5;
    ctx.strokeStyle = shade(hex, 1.18);
    ctx.beginPath();
    ctx.moveTo(px + c * 0.12, py + c * 0.08);
    ctx.lineTo(px + c * 0.5, py + c * 0.88);
    ctx.lineTo(px + c * 0.88, py + c * 0.08);
    ctx.stroke();
  }
  /* ---------- fabric simulator (hand profile): real yarn rendering ---------- */
  // deterministic per-cell wobble so stitch tension varies like a hand
  // knitter's, without making identical cells differ (probes rely on that)
  function jf(x, y, k) {
    var n = Math.sin((x + 1) * 12.9898 + (y + 1) * 78.233 + k * 37.719) * 43758.5453;
    return ((n - Math.floor(n)) - 0.5) * 2;
  }
  // yarn strand: shadow + body + highlight strokes along a bezier, plus
  // short slanted twist striations so strands read as twisted yarn,
  // not flat lines
  function yarnStrand(ctx, x1, y1, cx, cy, x2, y2, w, hex) {
    ctx.lineCap = 'round';
    ctx.strokeStyle = shade(hex, 0.62);
    ctx.lineWidth = w;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.quadraticCurveTo(cx, cy, x2, y2); ctx.stroke();
    ctx.strokeStyle = hex;
    ctx.lineWidth = w * 0.74;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.quadraticCurveTo(cx, cy, x2, y2); ctx.stroke();
    ctx.strokeStyle = shade(hex, 1.3);
    ctx.lineWidth = Math.max(0.4, w * 0.22);
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.quadraticCurveTo(cx, cy, x2, y2); ctx.stroke();
    ctx.strokeStyle = shade(hex, 0.5);
    ctx.lineWidth = Math.max(0.4, w * 0.15);
    ctx.beginPath();
    var steps = w >= 7 ? 5 : 3, half = w * 0.45;
    for (var i = 1; i <= steps; i++) {
      var t = i / (steps + 1), mt = 1 - t;
      var qx = mt * mt * x1 + 2 * mt * t * cx + t * t * x2;
      var qy = mt * mt * y1 + 2 * mt * t * cy + t * t * y2;
      var dx = 2 * (mt * (cx - x1) + t * (x2 - cx));
      var dy = 2 * (mt * (cy - y1) + t * (y2 - cy));
      var L = Math.sqrt(dx * dx + dy * dy) || 1;
      dx /= L; dy /= L;
      var tx = dx * 0.71 - dy * 0.7, ty = dy * 0.71 + dx * 0.7;
      ctx.moveTo(qx - tx * half, qy - ty * half);
      ctx.lineTo(qx + tx * half, qy + ty * half);
    }
    ctx.stroke();
  }
  // stockinette stitch: two curved legs converging at the base, where
  // each wraps around the stitch below
  function yarnKnit(ctx, px, py, c, hex, x, y) {
    var w = c * 0.3 * (1 + jf(x, y, 1) * 0.08);
    var a = jf(x, y, 2) * c * 0.03, b = jf(x, y, 3) * c * 0.03;
    yarnStrand(ctx, px + c * 0.5 + a, py + c * 0.95, px + c * 0.3, py + c * 0.5, px + c * 0.09, py + c * 0.03, w, hex);
    yarnStrand(ctx, px + c * 0.5 + b, py + c * 0.95, px + c * 0.7, py + c * 0.5, px + c * 0.91, py + c * 0.03, w, hex);
  }
  function overlayGlyph(ctx, code, px, py, c, K, profId) {
    if (code === 'k' || code === 'x' || code === '.') return;
    var s = Math.max(7, c * 0.6), gx = px + (c - s) / 2, gy = py + (c - s) / 2;
    ctx.save();
    ctx.globalAlpha = 0.95;
    K.drawCell(ctx, code, gx, gy, s, null, profId);
    ctx.restore();
  }
  function dispFor(mode, profId) {
    var K = core();
    if (!mode || mode === 'symbol') return null;
    var hand = K.profiles.of(profId || 'machine').id === 'hand';
    if (mode === 'color' || mode === 'both') {
      return function (ctx, code, px, py, c, p) {
        if (code === '.') return;
        var hex = cellColor(p, code, hand);
        if (hex) fillCell(ctx, px, py, c, hex);
        if (mode === 'both' || !hex || hand) K.drawCell(ctx, code, px, py, c, p, profId);
      };
    }
    if (mode === 'knit') {
      return function (ctx, code, px, py, c, p, x, y) {
        if (code === '.') return;
        var ci = K.colorIndex(code);
        var hex = ci >= 0 ? K.colorHex(p, ci) : (hand && code === 'x' ? '#ded9cd' : '#f2efe6');
        if (!hand && code === 'x') {
          ctx.fillStyle = '#101010';
          ctx.fillRect(px, py, c, c);
          return;
        }
        // 'c'/'f'/'s' deliberately absent: cast-on, bind-off and held
        // stitches leave no mark on the fabric itself, so the preview
        // paints them as plain stitches (symbols live in Symbols view)
        if (hand && ci < 0 && c >= 8 && 'xihdtlrm<>ze'.indexOf(code) >= 0) {
          if (code === 'x') {
            // purl side of the fabric: a rolled horizontal bump, recessed,
            // with its legs dropping to the row below
            var pw = c * 0.34 * (1 + jf(x, y, 1) * 0.06);
            var ph = shade(hex, 0.82);
            yarnStrand(ctx, px + c * 0.04, py + c * 0.7, px + c * 0.5, py + c * 0.22, px + c * 0.96, py + c * 0.7, pw, ph);
            yarnStrand(ctx, px + c * 0.04, py + c * 0.7, px + c * 0.12, py + c * 0.86, px + c * 0.2, py + c * 0.98, pw * 0.7, ph);
            yarnStrand(ctx, px + c * 0.96, py + c * 0.7, px + c * 0.88, py + c * 0.86, px + c * 0.8, py + c * 0.98, pw * 0.7, ph);
            return;
          }
          if (code === 'i') {
            // yarn over: dark hole, thin strand stretched taut across it
            ctx.fillStyle = shade(hex, 0.3);
            ctx.beginPath();
            ctx.arc(px + c / 2, py + c * 0.58, c * 0.26, 0, Math.PI * 2);
            ctx.fill();
            yarnStrand(ctx, px + c * 0.02, py + c * 0.46, px + c * 0.5, py + c * 0.06, px + c * 0.98, py + c * 0.46, c * 0.16, shade(hex, 1.08));
            return;
          }
          if (code === '<' || code === '>' || code === 't') {
            // decrease: two legs cross - back strand first, front on top,
            // whole thing leaning the direction the decrease leans
            var lft = code === '<';
            var bx1 = lft ? 0.76 : 0.24, bx2 = lft ? 0.3 : 0.7;
            var fx1 = lft ? 0.56 : 0.44, fx2 = lft ? 0.12 : 0.88;
            yarnStrand(ctx, px + c * bx1, py + c * 0.06, px + c * (bx1 + bx2) / 2, py + c * 0.5, px + c * bx2, py + c * 0.96, c * 0.3, shade(hex, 0.78));
            yarnStrand(ctx, px + c * fx1, py + c * 0.04, px + c * (fx1 + fx2) / 2, py + c * 0.52, px + c * fx2, py + c * 0.94, c * 0.3, hex);
            return;
          }
          if (code === 'd') {
            // decrease: two legs converging into a single exit strand
            yarnStrand(ctx, px + c * 0.16, py + c * 0.06, px + c * 0.3, py + c * 0.46, px + c * 0.42, py + c * 0.74, c * 0.26, shade(hex, 0.85));
            yarnStrand(ctx, px + c * 0.84, py + c * 0.06, px + c * 0.7, py + c * 0.46, px + c * 0.58, py + c * 0.74, c * 0.26, shade(hex, 0.85));
            yarnStrand(ctx, px + c * 0.5, py + c * 0.66, px + c * 0.5, py + c * 0.84, px + c * 0.5, py + c * 0.98, c * 0.3, hex);
            return;
          }
          if (code === 'l' || code === 'r') {
            // made increase: a twisted bar picked up from below, two new
            // legs diverging out of it; the bar tilt marks L vs R
            var up = code === 'l' ? 0.7 : 0.86, dn = code === 'l' ? 0.86 : 0.7;
            yarnStrand(ctx, px + c * 0.2, py + c * up, px + c * 0.5, py + c * 0.68, px + c * 0.8, py + c * dn, c * 0.22, shade(hex, 0.7));
            yarnStrand(ctx, px + c * 0.34, py + c * 0.66, px + c * 0.26, py + c * 0.36, px + c * 0.16, py + c * 0.05, c * 0.26, hex);
            yarnStrand(ctx, px + c * 0.66, py + c * 0.66, px + c * 0.74, py + c * 0.36, px + c * 0.84, py + c * 0.05, c * 0.26, hex);
            return;
          }
          if (code === 'h') {
            // wrap & turn: normal stitch with an extra strand wrapped
            // diagonally around its top
            yarnKnit(ctx, px, py, c, hex, x, y);
            yarnStrand(ctx, px + c * 0.08, py + c * 0.36, px + c * 0.5, py + c * 0.14, px + c * 0.92, py + c * 0.36, c * 0.2, shade(hex, 1.05));
            return;
          }
          if (code === 'm') {
            // marker: invisible in fabric, but leaves a slightly looser
            // vertical seam with tiny ladder rungs between the stitches
            yarnStrand(ctx, px + c * 0.5, py + c * 0.04, px + c * 0.58, py + c * 0.5, px + c * 0.5, py + c * 0.96, c * 0.12, shade(hex, 0.55));
            ctx.strokeStyle = shade(hex, 0.42);
            ctx.lineWidth = Math.max(0.5, c * 0.05);
            ctx.beginPath();
            for (var r0 = 0; r0 < 3; r0++) {
              var yy = py + c * (0.24 + r0 * 0.26);
              ctx.moveTo(px + c * 0.38, yy); ctx.lineTo(px + c * 0.62, yy);
            }
            ctx.stroke();
            return;
          }
          if (code === 'z' || code === 'e') {
            // cable cross: two strands twisting over each other across the
            // cell - the front strand is drawn last, wider and brighter
            var rc = code === 'z';
            var s1 = rc ? [0.1, 0.92, 0.62, 0.6, 0.76, 0.08] : [0.9, 0.92, 0.38, 0.6, 0.24, 0.08];
            var s2 = rc ? [0.3, 0.94, 0.74, 0.56, 0.9, 0.12] : [0.7, 0.94, 0.26, 0.56, 0.1, 0.12];
            yarnStrand(ctx, px + c * s1[0], py + c * s1[1], px + c * s1[2], py + c * s1[3], px + c * s1[4], py + c * s1[5], c * 0.3, shade(hex, 0.8));
            yarnStrand(ctx, px + c * s2[0], py + c * s2[1], px + c * s2[2], py + c * s2[3], px + c * s2[4], py + c * s2[5], c * 0.32, hex);
            return;
          }
          yarnKnit(ctx, px, py, c, hex, x, y);
          return;
        }
        if (hand) yarnKnit(ctx, px, py, c, hex, x, y);
        else knitV(ctx, px, py, c, ((x + y) % 2) ? shade(hex, 0.96) : hex);
        if (c >= 11 && !hand) overlayGlyph(ctx, code, px, py, c, K, profId);
      };
    }
    return null;
  }

  /* ---------- overlays: tracker, selection, ruler ---------- */

  function rowY(p, view, rowFromBottom) {
    return view.oy + (p.height - rowFromBottom) * view.zoom;
  }
  function drawTracker(ctx, p, view, row) {
    if (!(row >= 1 && row <= p.height)) return;
    var y = rowY(p, view, row), z = view.zoom;
    ctx.save();
    ctx.fillStyle = 'rgba(224,160,64,0.16)';
    ctx.fillRect(view.ox, y, p.width * z, z);
    ctx.strokeStyle = '#e0a040';
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = 1.5;
    ctx.strokeRect(view.ox + 0.5, y + 0.5, p.width * z - 1, z - 1);
    ctx.setLineDash([]);
    ctx.fillStyle = '#e0a040';
    ctx.font = 'bold 11px monospace';
    ctx.textBaseline = 'middle';
    var lbl = '\u25b6 ' + row;
    ctx.fillText(lbl, view.ox + 4, y + z / 2);
    var rx = view.ox + p.width * z + 4;
    if (rx < view.w - 30) ctx.fillText(String(row), rx, y + z / 2);
    ctx.restore();
  }
  function drawSel(ctx, p, view, sel) {
    if (!sel) return;
    var z = view.zoom;
    var x0 = Math.min(sel.x0, sel.x1), x1 = Math.max(sel.x0, sel.x1);
    var y0 = Math.min(sel.y0, sel.y1), y1 = Math.max(sel.y0, sel.y1);
    ctx.save();
    ctx.strokeStyle = '#00d0ff';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(view.ox + x0 * z + 0.5, view.oy + y0 * z + 0.5,
      (x1 - x0 + 1) * z - 1, (y1 - y0 + 1) * z - 1);
    ctx.setLineDash([]);
    if (sel.mask && z >= 5) {
      ctx.strokeStyle = 'rgba(0,208,255,0.5)';
      ctx.lineWidth = 1;
      for (var y = 0; y < sel.mask.length; y++) {
        for (var x = 0; x < sel.mask[y].length; x++) {
          if (sel.mask[y][x] !== '1') continue;
          ctx.strokeRect(view.ox + (x0 + x) * z + 0.5, view.oy + (y0 + y) * z + 0.5, z - 1, z - 1);
        }
      }
    }
    ctx.restore();
  }
  function drawGhost(ctx, view, clip, dx, dy) {
    if (!clip) return;
    ctx.save();
    ctx.globalAlpha = 0.6;
    ctx.strokeStyle = '#00d0ff';
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(view.ox + dx * view.zoom, view.oy + dy * view.zoom,
      clip.width * view.zoom, clip.height * view.zoom);
    ctx.restore();
  }
  // Physical ruler along the chart edges; labels from the pattern's gauge.
  function drawRuler(ctx, p, view, unit) {
    if (!p.gauge || !p.gauge.stsPer10cm || !p.gauge.rowsPer10cm) return;
    core();
    var z = view.zoom, gx = view.ox, gy = view.oy;
    var gw = p.width * z, gh = p.height * z;
    var f = unit === 'in' ? 0.393701 : 1; // cm -> display unit
    // Label positions at cell fractions; label spacing adapts so screen
    // distance between labels stays readable (~34 px minimum).
    function ticks(nCells, per10) {
      var out = [], cellLen = (10 / per10) * f; // one cell in display units
      var every = 1;
      while (every * z < 34 && every < 5000) every++;
      for (var n = 0; n <= nCells; n += every) {
        out.push({ px: n * z, label: fmt(n * cellLen, 1) });
      }
      return out;
    }
    ctx.save();
    ctx.font = '10px monospace';
    ctx.strokeStyle = '#7fb0d0';
    ctx.fillStyle = '#9fc8e8';
    ctx.lineWidth = 1;
    var tx = ticks(p.width, p.gauge.stsPer10cm);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    tx.forEach(function (tk) {
      var X = gx + tk.px;
      if (X < 0 || X > view.w) return;
      ctx.beginPath();
      ctx.moveTo(X + 0.5, gy + gh + 2);
      ctx.lineTo(X + 0.5, gy + gh + 7);
      ctx.stroke();
      ctx.fillText(tk.label, X + (tk.px ? 8 : 2), gy + gh + 9);
    });
    var ty = ticks(p.height, p.gauge.rowsPer10cm);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ty.forEach(function (tk) {
      var Y = gy + gh - tk.px;
      if (Y < 0 || Y > view.h) return;
      ctx.beginPath();
      ctx.moveTo(gx + gw + 2, Y + 0.5);
      ctx.lineTo(gx + gw + 7, Y + 0.5);
      ctx.stroke();
      ctx.fillText(tk.label, gx + gw + 10, Y);
    });
    ctx.restore();
  }
  function fmt(v, d) {
    var m = Math.pow(10, d == null ? 1 : d);
    return String(Math.round(v * m) / m);
  }

  /* ---------- units ---------- */

  var PX_PER_CM = 96 / 2.54;
  function cm2in(cm) { return cm / 2.54; }
  function in2cm(i2) { return i2 * 2.54; }
  function fmtLen(cm, unit) {
    if (cm == null || !isFinite(cm)) return '';
    return unit === 'in'
      ? (Math.round(cm2in(cm) * 10) / 10) + ' in'
      : (Math.round(cm * 10) / 10) + ' cm';
  }
  // Uniform zoom (screen px per cell) making stitches their real width at 96dpi.
  function realSizeZoom(gauge) {
    if (!gauge || !(gauge.stsPer10cm > 0)) return null;
    var z = PX_PER_CM * (10 / gauge.stsPer10cm);
    return Math.max(1, Math.min(64, Math.round(z * 2) / 2));
  }

  /* ---------- color usage + print sheet ---------- */

  function colorUsage(p) {
    var K = core(), counts = {};
    (p.rows || []).forEach(function (r) {
      for (var i = 0; i < r.length; i++) {
        var ci = K.colorIndex(r[i]);
        if (ci >= 0) counts[ci] = (counts[ci] || 0) + 1;
      }
    });
    var out = [];
    Object.keys(counts).map(Number).sort(function (a, b) { return a - b; }).forEach(function (ci) {
      var col = K.colorAt(p, ci);
      out.push({ code: K.COLOR_CODES[ci], idx: ci, name: col.name, hex: col.hex, count: counts[ci] });
    });
    return out;
  }
  function esc(t) {
    return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  // Print / save-as-PDF document (browser: window.print()). opts:
  // {unit:'cm'|'in', knitDataUrl, cell}
  function printSheetHTML(p, opts) {
    var K = core();
    opts = opts || {};
    var unit = opts.unit === 'in' ? 'in' : 'cm';
    var prof = K.profiles.of(p);
    var bits = [p.width + ' st \u00d7 ' + p.height + ' rows'];
    if (p.gauge) {
      bits.push('gauge ' + p.gauge.stsPer10cm + ' sts / ' + p.gauge.rowsPer10cm + ' rows per 10 cm');
      bits.push('finished \u2248 ' + fmtLen(p.width * 10 / p.gauge.stsPer10cm, unit) +
        ' \u00d7 ' + fmtLen(p.height * 10 / p.gauge.rowsPer10cm, unit));
    }
    if (prof.id === 'hand') bits.push('hand-stitch chart');
    var usage = colorUsage(p);
    var legend = usage.map(function (u) {
      return '<span class="chipc"><i style="background:' + u.hex + '"></i>' +
        esc(u.name) + ' &middot; ' + u.count + ' st &middot; <code>' + esc(u.code) + '</code></span>';
    }).join(' ');
    var body =
      '<!doctype html><html><head><meta charset="utf-8"><title>' + esc(p.name) + '</title>' +
      '<style>body{font:13px/1.5 system-ui,sans-serif;color:#111;margin:24px}' +
      'h1{font-size:20px;margin:0 0 2px}.muted{color:#555;font-size:12px}' +
      '.chipc{display:inline-block;margin:2px 8px 2px 0;font-size:12px}' +
      '.chipc i{display:inline-block;width:12px;height:12px;border:1px solid #333;' +
      'vertical-align:-2px;margin-right:4px;border-radius:2px}' +
      '.knit{margin:14px 0;max-width:100%}pre.chart{margin-top:10px}' +
      '@media print{.noprint{display:none}}</style></head><body>' +
      '<h1>' + esc(p.name) + '</h1><div class="muted">' + esc(bits.join(' \u00b7 ')) + '</div>' +
      (usage.length ? '<div style="margin-top:6px">' + legend + '</div>' : '') +
      (p.meta && p.meta.notes ? '<p>' + esc(p.meta.notes) + '</p>' : '') +
      (opts.knitDataUrl ? '<img class="knit" alt="fabric preview" src="' + opts.knitDataUrl + '">' : '') +
      '<div class="noprint"><button onclick="print()">Print / Save as PDF</button></div>' +
      '<div style="margin-top:10px">' + K.toSvg(p, opts.cell || 14) + '</div>' +
      '</body></html>';
    return body;
  }

  /* ---------- knitwear mockups (browser canvas) ---------- */

  function knitwearPath(ctx, kind, w, h) {
    ctx.beginPath();
    if (kind === 'beanie') {
      var brim = h * 0.14, dome = (w * 0.55);
      ctx.moveTo(w * 0.16, h);
      ctx.lineTo(w * 0.16, brim + dome * 0.55);
      ctx.bezierCurveTo(w * 0.16, -dome * 0.25, w * 0.84, -dome * 0.25, w * 0.84, brim + dome * 0.55);
      ctx.lineTo(w * 0.84, h);
      ctx.closePath();
    } else if (kind === 'sweater') {
      ctx.moveTo(w * 0.30, h * 0.06);
      ctx.bezierCurveTo(w * 0.40, h * 0.14, w * 0.60, h * 0.14, w * 0.70, h * 0.06);
      ctx.lineTo(w * 0.96, h * 0.26);
      ctx.lineTo(w * 0.84, h * 0.44);
      ctx.lineTo(w * 0.78, h * 0.38);
      ctx.lineTo(w * 0.78, h * 0.94);
      ctx.lineTo(w * 0.22, h * 0.94);
      ctx.lineTo(w * 0.22, h * 0.38);
      ctx.lineTo(w * 0.16, h * 0.44);
      ctx.lineTo(w * 0.04, h * 0.26);
      ctx.closePath();
    } else if (kind === 'mitten') {
      ctx.moveTo(w * 0.30, h);
      ctx.lineTo(w * 0.30, h * 0.40);
      ctx.bezierCurveTo(w * 0.30, h * 0.02, w * 0.74, h * 0.02, w * 0.74, h * 0.40);
      ctx.lineTo(w * 0.74, h * 0.52);
      ctx.bezierCurveTo(w * 0.95, h * 0.55, w * 0.95, h * 0.82, w * 0.74, h * 0.82);
      ctx.lineTo(w * 0.74, h);
      ctx.closePath();
    } else {
      var r = Math.min(14, w * 0.04, h * 0.04);
      ctx.moveTo(r, 0);
      ctx.arcTo(w, 0, w, h, r);
      ctx.arcTo(w, h, 0, h, r);
      ctx.arcTo(0, h, 0, 0, r);
      ctx.arcTo(0, 0, w, 0, r);
      ctx.closePath();
    }
  }
  // Browser-only: tile the knit-mode fabric and clip it into a garment path.
  function renderKnitwear(canvas, p, kind, opts) {
    var K = core();
    opts = opts || {};
    var repX = Math.max(1, Math.min(24, opts.repX || 1));
    var repY = Math.max(1, Math.min(24, opts.repY || 1));
    var ctx = canvas.getContext('2d');
    var d = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    var W = canvas.clientWidth || canvas.width, H = canvas.clientHeight || canvas.height;
    canvas.width = Math.round(W * d); canvas.height = Math.round(H * d);
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.fillStyle = '#1e1e1e';
    ctx.fillRect(0, 0, W, H);
    var z0 = 5;
    var tile = document.createElement('canvas');
    tile.width = p.width * z0; tile.height = p.height * z0;
    var tg = tile.getContext('2d');
    tg.fillStyle = '#232323';
    tg.fillRect(0, 0, tile.width, tile.height);
    var knit = dispFor('knit', K.profiles.of(p).id);
    for (var y = 0; y < p.height; y++) {
      for (var x = 0; x < p.width; x++) {
        var code = p.rows[y][x];
        if (code === '.') continue;
        knit(tg, code, x * z0, y * z0, z0, p, x, y);
      }
    }
    var tex = document.createElement('canvas');
    tex.width = tile.width * repX; tex.height = tile.height * repY;
    var tx = tex.getContext('2d');
    tx.imageSmoothingEnabled = false;
    for (var ry = 0; ry < repY; ry++)
      for (var rx = 0; rx < repX; rx++)
        tx.drawImage(tile, rx * tile.width, ry * tile.height);
    var fit = Math.min((W * 0.82) / tex.width, (H * 0.86) / tex.height);
    var dw = tex.width * fit, dh = tex.height * fit;
    var dx = (W - dw) / 2, dy = (H - dh) / 2 + H * 0.02;
    ctx.save();
    knitwearPath(ctx, kind, W, H);
    ctx.clip();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(tex, dx, dy, dw, dh);
    var grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, 'rgba(255,255,255,0.10)');
    grad.addColorStop(0.5, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.25)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1.5;
    knitwearPath(ctx, kind, W, H);
    ctx.stroke();
  }

  return {
    flipH: flipH, flipV: flipV, rot90: rot90,
    insertRow: insertRow, deleteRow: deleteRow, insertCol: insertCol, deleteCol: deleteCol,
    copyRegion: copyRegion, pasteRegion: pasteRegion, clearRegion: clearRegion, wandRegion: wandRegion,
    edgeGeom: edgeGeom, edgeApply: edgeApply, drawEdgeLane: drawEdgeLane,
    dispFor: dispFor, cellColor: cellColor, shade: shade,
    drawTracker: drawTracker, drawSel: drawSel, drawGhost: drawGhost, drawRuler: drawRuler,
    PX_PER_CM: PX_PER_CM, fmtLen: fmtLen, cm2in: cm2in, in2cm: in2cm, realSizeZoom: realSizeZoom,
    colorUsage: colorUsage, printSheetHTML: printSheetHTML,
    knitwearPath: knitwearPath, renderKnitwear: renderKnitwear
  };
});
