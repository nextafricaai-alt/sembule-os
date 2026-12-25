// Delivery note (DN-YYYY-NNN): a document like the receipt, with NO prices. Made from a done job: the team confirms the lines, the PDF is shown,
// and the client can confirm receipt with a name and optional signature on their own page. Nothing is sent by itself: a person taps WhatsApp.
import { CONFIG } from '../config.js';
import { e } from './records.js';
import { serviceLabel } from '../briefdef.js';
import { insertWithRef, printDocument, readable, whatsappTo, shareLink, askForm, today } from '../refs.js';

export const isDoneJob = j => !!j && j.stage === 'Delivered and paid';

// The lines offered when a note is made. The team can change every line before saving. Supplier and partner names are never offered.
export function defaultItems(job, equipment = []) {
  const out = [], seen = new Set();
  const add = t => { const k = String(t || '').trim(); if (k && !seen.has(k.toLowerCase())) { seen.add(k.toLowerCase()); out.push(k); } };
  const svc = (job.services || []).map(serviceLabel); if (svc.length) svc.forEach(add); else add(job.service_type);
  equipment.forEach(add);
  if (job.delivery_link) add('Final photos and videos, ready to download online');
  return out;
}
export const parseLines = text => String(text || '').split('\n').map(s => s.trim()).filter(Boolean);

export function deliveryPanel(ctx) {
  const j = ctx.job; if (!isDoneJob(j) || !Array.isArray(ctx.delivery)) return '';
  const rows = ctx.delivery.map(n => `<div class="remind ${n.received_at ? 'ok' : ''}" data-dn="${n.id}"><div><strong>${e(n.reference)} · ${e(readable(n.delivered_on))}</strong><small>${n.received_at ? `Received by ${e(n.received_by)} on ${e(readable(n.received_at))}${n.signature ? ' (signed)' : ''}` : 'Not confirmed by the client yet'}</small></div>
    <span><button type="button" class="button secondary" data-dn-print="${n.id}">View / PDF</button> <button type="button" class="button secondary" data-dn-wa="${n.id}">WhatsApp</button> <button type="button" class="button secondary" data-dn-copy="${n.id}">Copy link</button></span></div>`).join('');
  return `<section class="panel" data-delivery><div class="panel-heading"><h2>Delivery note</h2><span class="subtle-label">What was handed over. No prices.</span></div>
    <div class="remind-list">${rows || '<p class="muted small-note calm">No delivery note yet.</p>'}</div>
    <div class="form-actions"><button type="button" class="button primary" data-dn-new>${ctx.delivery.length ? '+ Another delivery note' : 'Make a delivery note'}</button></div></section>`;
}

function printNote(ctx, n) {
  const j = ctx.job, c = ctx.clients.find(x => x.id === n.client_id) || {};
  const rows = (n.items || []).map((t, i) => `<tr><td style="width:34px">${i + 1}</td><td>${e(t)}</td><td class="num" style="width:70px">Yes</td></tr>`).join('');
  const sign = n.signature ? `<img alt="Signature" src="${e(n.signature)}" style="max-height:70px;max-width:100%;display:block;margin-top:6px">` : '<p style="margin-top:14px">Signature: __________________________</p>';
  printDocument({ title: n.reference, heading: 'DELIVERY NOTE', reference: n.reference, partyLabel: 'DELIVERED TO', metaLines: [`Date ${readable(n.delivered_on)}`, `Project ${e(j.reference || '')}`], party: c, notify: ctx.notify, body: `
   <div class="box" style="margin-bottom:18px"><h3>PROJECT</h3><p><strong>${e(j.title)}</strong>${j.venue ? `<br>${e(j.venue)}` : ''}${j.starts_at ? `<br>${e(readable(j.starts_at))}` : ''}</p></div>
   <table><thead><tr><th>NO.</th><th>WHAT WAS DELIVERED</th><th class="num">DELIVERED</th></tr></thead><tbody>${rows || '<tr><td>1</td><td>As agreed</td><td class="num">Yes</td></tr>'}</tbody></table>
   ${n.notes ? `<div class="box" style="margin-top:16px"><h3>NOTES</h3><p>${e(n.notes)}</p></div>` : ''}
   <div class="grid"><div class="box gold"><h3>RECEIVED BY</h3>${n.received_at ? `<p><strong>${e(n.received_by)}</strong><br>${e(readable(n.received_at))}</p>` : '<p>Name: ______________________________</p>'}${sign}</div>
    <div class="box"><h3>THANK YOU</h3><p>Thank you for choosing ${e(CONFIG.name)}. By signing you confirm that the items above were delivered to you. Questions: ${e(CONFIG.phone || '')}.</p></div></div>` });
}

export function bindDelivery(ctx, host, client, notify, run) {
  const j = ctx.job; if (!isDoneJob(j)) return;
  const c = ctx.clients.find(x => x.id === j.client_id) || {};
  const byId = id => (ctx.delivery || []).find(n => n.id === id);
  host.querySelector('[data-dn-new]')?.addEventListener('click', async () => {
    const kit = ctx.gear.all.filter(g => g.job_id === j.id).map(g => (ctx.gear.items.find(i => i.id === g.equipment_id) || {}).name).filter(Boolean);
    const a = await askForm({ title: 'Delivery note', intro: e(j.title), submit: 'Save delivery note', fields: [
      { name: 'date', label: 'Date delivered', type: 'date', value: today(), required: true },
      { name: 'items', label: 'What was delivered (one line each)', type: 'textarea', value: defaultItems(j, kit).join('\n'), hint: 'Check every line. These words go to the client. No prices.' },
      { name: 'notes', label: 'Notes (optional)', type: 'textarea' }] });
    if (!a) return;
    const items = parseLines(a.items); if (!items.length) { notify('Add at least one line.'); return; }
    await run(async () => { await insertWithRef(client, 'delivery_notes', 'reference', 'DN', { job_id: j.id, client_id: j.client_id, delivered_on: a.date, items, notes: a.notes || null }); }, 'Delivery note saved. Nothing has been sent.');
  });
  host.querySelectorAll('[data-dn-print]').forEach(b => b.addEventListener('click', () => { const n = byId(b.dataset.dnPrint); if (n) printNote(ctx, n); }));
  host.querySelectorAll('[data-dn-wa]').forEach(b => b.addEventListener('click', () => {
    const n = byId(b.dataset.dnWa); if (!n) return; const first = (c.name || '').split(' ')[0];
    whatsappTo(c.phone || '', `Hello ${first}, here is the delivery note ${n.reference} for ${j.title}. Please confirm you received everything; you can sign with your finger: ${shareLink('delivery', n.share_token)}`);
  }));
  host.querySelectorAll('[data-dn-copy]').forEach(b => b.addEventListener('click', async () => { const n = byId(b.dataset.dnCopy); try { await navigator.clipboard.writeText(shareLink('delivery', n.share_token)); notify('Link copied.'); } catch { notify(shareLink('delivery', n.share_token)); } }));
}
