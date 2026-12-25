// Delivery note page: the client sees what was delivered (no prices) and can confirm receipt with their name and an optional signature.
// One link per note (its private token). Reads and signs through two database functions only.
import { getClient } from './db.js';

const e = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const date = d => d ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Kampala' }).format(new Date(d.length === 10 ? d + 'T12:00:00+03:00' : d)) : '';
const root = document.getElementById('page');
const token = new URLSearchParams(location.search).get('t') || '';
const invalid = msg => { root.innerHTML = `<div class="pp-card"><h1>This link is not available</h1><p>${e(msg)}</p></div>`; };

function render(d, client) {
  const signed = !!d.received_at;
  const items = (d.items || []).map(t => `<li>${e(t)}</li>`).join('');
  root.innerHTML = `<header class="pp-head"><img src="./assets/brand/logo-white.png" alt="${e(d.company?.name || 'Sembule Media')}"><span>DELIVERY NOTE</span></header>
   <div class="pp-card"><p class="pp-eyebrow">${e(d.reference)} · ${e(d.client)}</p><h1>${e(d.title)}</h1>
    <p class="pp-sub">Delivered ${date(d.delivered_on)}${d.venue ? ' · ' + e(d.venue) : ''}</p>
    <h2>What was delivered</h2><ul class="dn-items">${items || '<li>As agreed.</li>'}</ul>${d.notes ? `<p class="pp-note">${e(d.notes).replace(/\n/g, '<br>')}</p>` : ''}
    ${signed ? `<section class="hub-step done"><div class="hub-n">✓</div><div class="hub-body"><h2>Received</h2><p>Received by <b>${e(d.received_by)}</b> on ${date(d.received_at)}. Thank you.</p>${d.signature ? `<img class="dn-sig" alt="Signature" src="${e(d.signature)}">` : ''}</div></section>`
    : `<form id="receive" class="hub-form"><h2>Confirm you received this</h2><label>Your full name<input name="name" required minlength="2" maxlength="120" autocomplete="name"></label>
       <label>Signature (optional)<canvas id="sig" width="600" height="200" style="width:100%;height:140px;border:1px solid #bbb;border-radius:8px;background:#fff;touch-action:none"></canvas></label>
       <button type="button" class="pp-btn ghost sm" id="clear">Clear signature</button>
       <button class="pp-btn" type="submit">Confirm received</button></form>`}
   </div><footer class="pp-foot">${[d.company?.name, d.company?.phone, d.company?.email, d.company?.website].filter(Boolean).map(e).join(' · ')}<br><b>THE GIANTS OF MULTIMEDIA</b></footer>`;
  if (signed) return;
  const cv = root.querySelector('#sig'), cx = cv.getContext('2d'); let drawing = false, inked = false;
  cx.lineWidth = 4; cx.lineCap = 'round'; cx.strokeStyle = '#111';
  const pos = ev => { const r = cv.getBoundingClientRect(); return [(ev.clientX - r.left) * cv.width / r.width, (ev.clientY - r.top) * cv.height / r.height]; };
  cv.addEventListener('pointerdown', ev => { drawing = true; cv.setPointerCapture(ev.pointerId); const [x, y] = pos(ev); cx.beginPath(); cx.moveTo(x, y); cx.lineTo(x + .1, y + .1); cx.stroke(); inked = true; });
  cv.addEventListener('pointermove', ev => { if (!drawing) return; const [x, y] = pos(ev); cx.lineTo(x, y); cx.stroke(); });
  ['pointerup', 'pointercancel'].forEach(t => cv.addEventListener(t, () => { drawing = false; }));
  root.querySelector('#clear').addEventListener('click', () => { cx.clearRect(0, 0, cv.width, cv.height); inked = false; });
  root.querySelector('#receive').addEventListener('submit', async ev => {
    ev.preventDefault(); const f = ev.target, b = f.querySelector('button[type=submit]'); b.disabled = true; b.textContent = 'Saving…';
    let sig = inked ? cv.toDataURL('image/png') : null; if (sig && sig.length > 190000) sig = null;
    const { data, error } = await client.rpc('delivery_receive', { p_token: token, p_name: f.name.value.trim(), p_signature: sig });
    if (error || !data) { b.disabled = false; b.textContent = 'Confirm received'; alert('Could not save. Please check your connection and try again.'); return; }
    load(client);
  });
}

async function load(client) {
  const { data, error } = await client.rpc('delivery_page', { p_token: token });
  if (error || !data) return invalid('This delivery note is not available or the link has changed. Please contact us.');
  render(data, client);
}

(async () => {
  if (!/^[0-9a-f-]{36}$/i.test(token)) return invalid('Please use the link we sent you.');
  try { await load(await getClient()); } catch { invalid('We could not load this page. Please check your connection and try again.'); }
})();
