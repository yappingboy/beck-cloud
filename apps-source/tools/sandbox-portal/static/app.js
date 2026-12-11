"use strict";
const $ = (sel, el) => (el || document).querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let META = null;
let me = null;

async function api(path, opts) {
  const r = await fetch(path, opts);
  let body = null;
  try { body = await r.json(); } catch (_) {}
  if (!r.ok) {
    const msg = (body && body.error) ? body.error : ("HTTP " + r.status);
    const e = new Error(msg); e.status = r.status; throw e;
  }
  return body;
}

function pill(text, cls) { return '<span class="pill ' + cls + '">' + esc(text) + "</span>"; }

function quotaTable(rows) {
  if (!rows || !rows.length) return "";
  let h = "<table><tr><th>resource</th><th>used</th><th>cap</th></tr>";
  for (const r of rows) {
    const over = r.used && r.hard && parseFloat(r.used) > parseFloat(r.hard);
    h += "<tr><td class=mono>" + esc(r.name) + "</td><td class=mono>" + esc(r.used || "0") +
         (over ? " " + pill("over", "bad") : "") + "</td><td class=mono>" + esc(r.hard) + "</td></tr>";
  }
  return h + "</table>";
}

async function render() {
  const app = $("#app");
  if (!me) { app.innerHTML = '<div class="card muted">Loading…</div>'; }
  let inst;
  try { inst = await api("/api/instance"); }
  catch (e) {
    app.innerHTML = '<div class="card"><h2>Sandbox</h2><p class="err">' + esc(e.message) + "</p></div>";
    return;
  }
  if (!inst.exists) app.innerHTML = createView();
  else app.innerHTML = statusView(inst);
  wire();
}

function createView() {
  const notices = (META.notices || []).map(n => '<div class="notice">' + esc(n) + "</div>").join("");
  const presets = META.presets.map(p =>
    '<label class="opt"><input type="radio" name="preset" value="' + esc(p.id) + '"' + (p.id === "light" ? " checked" : "") + ">" +
    "<b>" + esc(p.name) + "</b><small>" + esc(p.description) + " — " + esc(p.summary.join(", ")) + "</small></label>").join("");
  const svcs = META.services.map(s =>
    '<label class="opt"><input type="radio" name="service" value="' + esc(s.id) + '"' + (s.id === "jupyter" ? " checked" : "") + ">" +
    "<b>" + esc(s.name) + "</b><small>" + esc(s.description) + "</small></label>").join("");
  return '<div class="card"><h2>Create your sandbox</h2>' +
    '<p class="muted">You are signed in as <b class="mono">' + esc(me.user) + "</b>. Your sandbox will be namespace " +
    '<span class="mono">' + esc(me.namespace) + "</span>" +
    (me.hostname ? ', hostname <span class="mono">' + esc(me.hostname) + "</span>" : "") + ".</p>" +
    '<div class="row" style="margin:12px 0">' + presets + "</div>" +
    '<div class="row" style="margin:12px 0">' + svcs + "</div>" +
    '<div class="actions"><button id="create">Create sandbox</button></div>' +
    '<div id="create-err" class="err" style="margin-top:10px"></div>' +
    "</div>" + (notices ? '<div class="card"><h2>Before you start</h2>' + notices + "</div>" : "");
}

function statusView(inst) {
  const pills = [];
  pills.push(inst.phase === "Active" ? pill("namespace Active", "ok") : pill("namespace " + (inst.phase || "?"), "warn"));
  for (const w of (inst.workloads || [])) {
    pills.push(w.state === "running" ? pill(w.name + " running", "ok")
      : w.state === "stopped" ? pill(w.name + " stopped", "dim") : pill(w.name + " starting", "warn"));
  }
  if (inst.certReady !== undefined) {
    pills.push(inst.certReady ? pill("TLS cert ready", "ok") : pill("TLS cert issuing…", "warn"));
  }
  let host = "";
  if (inst.hostname && (inst.workloads || []).length) {
    host = '<p style="margin:14px 0 0"><a href="https://' + esc(inst.hostname) + '/" target="_blank" rel="noopener">' +
      esc(inst.hostname) + " ↗</a> <span class=muted>(behind SSO; ready once the cert is Ready)</span></p>";
  }
  const notices = (META.notices || []).map(n => '<div class="notice">' + esc(n) + "</div>").join("");
  const hasJupyter = (inst.workloads || []).some(w => w.name === "jupyter");
  return '<div class="card"><h2>Your sandbox</h2><div class="row">' + pills.join(" ") + "</div>" + host +
    '<div class="actions">' +
    (hasJupyter ? '<button class="ghost" id="start">Start</button><button class="ghost" id="stop">Stop</button>' : "") +
    '<button class="danger" id="destroy">Destroy…</button></div>' +
    '<div id="act-err" class="err" style="margin-top:10px"></div></div>' +
    '<div class="card"><h2>Quota (sandbox-quota)</h2>' + (quotaTable(inst.quota) || '<p class="muted">no quota data yet</p>') + "</div>" +
    '<div class="card"><h2>Access details</h2><table>' +
    "<tr><td>namespace</td><td class=mono>" + esc(inst.namespace) + "</td></tr>" +
    "<tr><td>service account</td><td class=mono>" + esc(inst.namespace) + "</td></tr>" +
    "<tr><td>created</td><td class=mono>" + esc(inst.createdAt || "?") + "</td></tr></table>" +
    '<p class="muted">For a kubeconfig bound to your service account, ask an admin (see the pattern doc, RBAC section).' +
    " Your tenant-admin token works only inside " + esc(inst.namespace) + ".</p></div>" +
    (notices ? '<div class="card"><h2>Good to know</h2>' + notices + "</div>" : "");
}

function busy(on) {
  for (const b of document.querySelectorAll("button")) b.disabled = on;
}

async function act(fn, errEl) {
  errEl.textContent = "";
  busy(true);
  try { await fn(); await render(); }
  catch (e) { errEl.textContent = e.message; }
  busy(false);
}

function wire() {
  const createErr = $("#create-err"), actErr = $("#act-err");
  const c = $("#create");
  if (c) c.onclick = () => act(async () => {
    const preset = $('input[name=preset]:checked').value;
    const service = $('input[name=service]:checked').value;
    await api("/api/instance", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ preset, service }) });
  }, createErr);
  const st = $("#start");
  if (st) st.onclick = () => act(() => api("/api/instance/start", { method: "POST" }), actErr);
  const sp = $("#stop");
  if (sp) sp.onclick = () => act(() => api("/api/instance/stop", { method: "POST" }), actErr);
  const d = $("#destroy");
  if (d) d.onclick = () => {
    const t = prompt('Destroying deletes the namespace and ALL its data immediately and permanently.\nType "' + me.name + '" to confirm:');
    if (t !== me.name) { actErr.textContent = "Cancelled (confirmation did not match)."; return; }
    act(() => api("/api/instance", { method: "DELETE" }), actErr);
  };
}

async function boot() {
  try { META = await api("/api/meta"); $("#ver").textContent = "sandbox-portal " + META.version; }
  catch (e) { $("#app").innerHTML = '<div class="card"><p class="err">portal meta unavailable: ' + esc(e.message) + "</p></div>"; return; }
  try { me = await api("/api/me"); }
  catch (e) {
    $("#app").innerHTML = '<div class="card"><h2>Sign-in required</h2><p class="err">' + esc(e.message) +
      "</p><p class=muted>Open <span class=mono>sandbox.tools.becklab.cloud</span> through the SSO edge and sign in.</p></div>";
    return;
  }
  if (me.validName === false) {
    $("#app").innerHTML = '<div class="card"><h2>Sign-in name not usable</h2><p class="err">' + esc(me.hint || "invalid name") +
      "</p></div>";
    return;
  }
  await render();
  setInterval(() => { if (!document.hidden && me) render().catch(() => {}); }, 10000);
}
boot();