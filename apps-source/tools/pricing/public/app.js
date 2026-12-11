'use strict';
let PRICING = null;

const $ = (id) => document.getElementById(id);

function money(s){ return '$' + s; }

function renderPips(f){
  const el = $('pips'); el.innerHTML = '';
  for (let i = 0; i < f.total; i++){
    const d = document.createElement('div');
    d.className = 'pip' + (i < f.remaining ? ' open' : '');
    el.appendChild(d);
  }
}

function render(){
  if (!PRICING) return;
  const f = PRICING.founding;
  document.body.classList.toggle('soldout', !f.open);
  $('slotsLeft').textContent = f.remaining;
  $('slotsTotal').textContent = f.total;
  renderPips(f);
  if (!f.open){
    $('foundingBanner').querySelector('p').innerHTML =
      'All 10 founding slots are claimed. Thanks for the launch energy — standard pricing applies.';
    $('claimBtn').disabled = true;
    $('claimBtn').textContent = 'Founding slots full';
  }
  const grid = $('plans'); grid.innerHTML = '';
  const sel = $('plan'); sel.innerHTML = '';
  for (const p of PRICING.plans){
    const card = document.createElement('div');
    card.className = 'card' + (p.popular ? ' popular' : '');
    card.innerHTML =
      (p.popular ? '<span class="badge">Most popular</span>' : '') +
      '<h3>' + p.name + '</h3>' +
      '<p class="tagline">' + p.tagline + '</p>' +
      '<div class="price">' +
        (f.open ? '<span class="was">' + money(p.priceUsd) + '</span>' : '') +
        money(f.open ? p.founding.priceUsd : p.priceUsd) +
        '<span class="per"> / mo</span>' +
      '</div>' +
      (f.open ? '<span class="founder-tag">FOUNDING −' + p.founding.discountPct + '%</span>' : '') +
      '<ul>' + p.features.map(x => '<li>' + x + '</li>').join('') + '</ul>' +
      '<a class="btn' + (p.popular ? '' : ' ghost') + '" href="#claim">' +
        (f.open ? 'Claim founding ' + money(p.founding.priceUsd) : 'Choose ' + p.name) +
      '</a>';
    grid.appendChild(card);
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.name + ' — ' + money(f.open ? p.founding.priceUsd : p.priceUsd) + '/mo';
    sel.appendChild(opt);
  }
}

async function load(){
  const r = await fetch('/api/pricing');
  PRICING = await r.json();
  render();
}

function showResult(cls, html){
  const el = $('result');
  el.className = 'result ' + cls;
  el.innerHTML = html;
}

$('claimForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('claimBtn');
  btn.disabled = true; btn.textContent = 'Claiming…';
  try {
    const r = await fetch('/api/founding/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: $('email').value, plan: $('plan').value })
    });
    const j = await r.json();
    if (r.status === 201 || j.already) {
      const c = j.claim;
      showResult('ok',
        (j.already ? 'Welcome back — ' : 'You\'re founding member <strong>#' + c.slot + '</strong>! ') +
        'Your code: <code>' + c.code + '</code> · ' + c.plan + ' at <strong>$' + c.monthlyUsd +
        '/mo</strong> (was $' + (c.regularMonthlyCents / 100).toFixed(2) + '/mo), locked in for life. Check your email for the checkout link.');
      await load();
    } else if (r.status === 409) {
      showResult('err', 'Ouch — the last founding slot was just claimed. Standard pricing still beats the alternatives.');
      await load();
    } else {
      showResult('err', 'Could not claim: ' + (j.error || ('HTTP ' + r.status)));
    }
  } catch (err) {
    showResult('err', 'Network error: ' + err.message);
  } finally {
    if (!$('claimBtn').textContent.startsWith('Founding')){
      btn.disabled = false; btn.textContent = 'Claim 50% off';
    }
  }
});

async function doLookup(){
  const email = $('email').value;
  if (!email){ showResult('err', 'Enter the email you claimed with first.'); return; }
  const r = await fetch('/api/founding/lookup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email })
  });
  const j = await r.json();
  if (r.status === 200){
    const c = j.claim;
    showResult('ok', 'Founding member <strong>#' + c.slot + '</strong>: code <code>' + c.code +
      '</code> · ' + c.plan + ' at $' + c.monthlyUsd + '/mo since ' + c.claimedAt.slice(0, 10) + '.');
  } else {
    showResult('err', j.error || 'No claim found for that email.');
  }
}

load().catch(() => { $('slotsLeft').textContent = '?'; });

// The edge CSP (`script-src 'self'`) refuses inline on* attributes, so the one
// handler in this page is wired here instead (card 5b9edc12).
document.getElementById('lookupLink').addEventListener('click', doLookup);