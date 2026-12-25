// Quote tab inside a project, built the way Charis OS does it:
// one page to build the quote, one button to confirm the booking and issue the invoice.
import { listRows, saveRow, deleteRow } from '../data.js';
import { withTimeout } from '../utils.js';
import { e } from './records.js';
import { insertWithRef, financeSettings, money, num, askForm, COMPANY, loadCompany } from '../refs.js';
import { acceptAndBook, printQuote } from './quotes.js';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date());
const addDays = (iso, d) => { const x = new Date(iso); x.setDate(x.getDate() + d); return x.toISOString().slice(0, 10); };
const kDate = iso => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date(iso));
const nz = v => (v === '' || v == null || isNaN(Number(v))) ? 0 : Number(v);

let draft = null; // what is on the screen, per project

export async function loadJobQuote(client, job) {
  const safe = async q => { try { const { data, error } = await withTimeout(q); return error ? [] : data || []; } catch { return []; } };
  const quotes = await safe(client.from('quotes').select('*').eq('job_id', job.id).not('status', 'in', '(void,declined,expired)').order('created_at', { ascending: false }));
  const quote = quotes[0] || null;
  const [lines, services, invoices] = await Promise.all([
    quote ? safe(client.from('quote_lines').select('*').eq('quote_id', quote.id).order('position')) : [],
    safe(client.from('services').select('*').eq('active', true)),
    quote ? safe(client.from('invoices').select('id,reference,status').eq('quote_id', quote.id).neq('status', 'void')) : []
  ]);
  const leads = job.lead_id ? await safe(client.from('leads').select('*').eq('id', job.lead_id)) : [];
  let fs = {}; try { fs = await financeSettings(client); } catch { fs = {}; }
  try { await loadCompany(client); } catch { /* defaults */ }
  return { quote, lines, services, invoices, fs, leads };
}

// Starting point when there is no quote yet: the package that matches the project, otherwise one empty line.
function startDraft(job, jq) {
  if (jq.quote) {
    return { lines: jq.lines.map(l => ({ id: l.id, service_id: l.service_id, name: l.description, qty: Number(l.quantity) || 1, rate: Number(l.unit_price) || 0, details: [l.location, l.crew_count != null ? l.crew_count + ' crew' : '', l.equipment_description].filter(Boolean).join('\n') })),
      book: Number(jq.quote.booking_percent), pre: Number(jq.quote.preproduction_percent), valid: jq.quote.valid_until ? Math.max(1, Math.round((new Date(jq.quote.valid_until) - new Date(today())) / 864e5)) : 14, notes: jq.quote.inclusions || '', removed: [] };
  }
  const words = String(job.service_type || job.title || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 3);
  const hit = words.length ? jq.services.find(s => words.some(w => s.name.toLowerCase().includes(w))) : null;
  const lines = hit ? [{ id: null, service_id: hit.id, name: hit.name, qty: 1, rate: hit.pricing_method === 'fixed' ? Number(hit.starting_price_ugx || 0) : 0, details: hit.scope_notes || '' }] : [{ id: null, service_id: null, name: '', qty: 1, rate: 0, details: '' }];
  return { lines, book: nz(jq.fs.booking_percent) || 40, pre: nz(jq.fs.preproduction_percent) || 40, valid: nz(jq.fs.quote_valid_days) || 14, notes: '', removed: [] };
}

const sum = d => d.lines.reduce((s, l) => s + nz(l.qty) * nz(l.rate), 0);

function body(job, jq, d, client = {}) {
  const q = jq.quote, total = sum(d), comp = Math.max(0, 100 - nz(d.book) - nz(d.pre));
  const accepted = q && q.status === 'accepted', inv = jq.invoices[0];
  const banner = !q ? '' : accepted
    ? `<div class="jq-banner ok"><div><b>✅ Booking confirmed</b><small>${inv ? `Invoice ${e(inv.reference)} is ${inv.status === 'draft' ? 'ready (not yet sent to the client)' : 'with the client'}.` : 'The invoice is on the Money tab.'}</small></div><button type="button" class="button primary" data-jq-money>Go to Money (invoice and payments)</button></div>`
    : `<div class="jq-banner"><div><b>Did the client accept this quote?</b><small>Press this once they agree. It books the project and makes the invoice for you to check on the Money tab. Nothing goes to the client yet.</small></div><button type="button" class="button primary" data-jq-confirm>✅ Confirm booking + issue invoice</button></div>`;
  const pk = jq.services.slice().sort((a, b) => (a.sort ?? 999) - (b.sort ?? 999) || a.name.localeCompare(b.name));
  const rows = d.lines.map((l, i) => `<div class="jq-line" data-i="${i}">
     <div class="jq-row"><input data-f="name" value="${e(l.name)}" placeholder="Service or package name"><input data-f="qty" type="number" min="0" step="any" value="${l.qty}" aria-label="Quantity" placeholder="Qty"><input data-f="rate" type="number" min="0" step="any" value="${l.rate}" aria-label="Rate" placeholder="Rate (UGX)"><div class="jq-amt">${money(nz(l.qty) * nz(l.rate))}</div><button type="button" class="button secondary tiny danger-text" data-jq-del="${i}" title="Remove this line">×</button></div>
     <textarea data-f="details" rows="2" placeholder="What the client gets, one thing per line (people, kit, deliverables)">${e(l.details)}</textarea></div>`).join('');
  const co = COMPANY, cname = client.organisation || client.name || job.client_name || '';
  const card = `<div class="jq-co"><div><p class="eyebrow">FROM</p><b>${e(co.legalName || '')}</b><small>${[co.address, co.phone, co.email, co.website].filter(Boolean).map(e).join('<br>')}${co.tin ? '<br>TIN ' + e(co.tin) : ''}${co.registration_no ? '<br>Reg. ' + e(co.registration_no) : ''}</small></div><div><p class="eyebrow">PREPARED FOR</p><b>${e(cname || 'Client not set')}</b><small>${[client.organisation && client.name ? client.name : '', client.phone, client.email].filter(Boolean).map(e).join('<br>')}</small></div></div>`;
  return `<div class="jq">
   <div class="jq-title"><div><h3>📄 Quotation</h3><small class="muted">Build the quote for ${e(job.title)}. Save it, print it, then confirm when the client agrees.</small></div>
    <div class="jq-btns">${q ? '<button type="button" class="button secondary" data-jq-print title="Prints the last saved version">🖨 Print / PDF</button>' : ''}<button type="button" class="button primary" data-jq-save>💾 Save quote</button></div></div>
   ${banner}
   ${card}
   <div class="jq-card"><p class="eyebrow">SERVICES AND PACKAGES</p>
     <div class="jq-head"><span>Description</span><span>Qty</span><span>Rate (UGX)</span><span>Amount</span><span></span></div>
     ${rows}
     <div class="jq-add"><label class="jq-pick">+ Add from my packages<select data-jq-pick><option value="">${pk.length ? 'Choose a package…' : 'No packages yet'}</option>${pk.map(s => `<option value="${s.id}">${e(s.name)}${s.pricing_method === 'fixed' && s.starting_price_ugx ? ' (' + Number(s.starting_price_ugx).toLocaleString('en-GB') + ')' : ''}</option>`).join('')}</select></label><button type="button" class="button secondary" data-jq-blank>+ Add a blank line</button></div></div>
   <div class="jq-card"><p class="eyebrow">SUMMARY AND PAYMENT PLAN</p>
     <div class="jq-sum"><span>Total</span><b data-jq-total>${money(total)}</b></div>
     <div class="jq-plan"><label>To confirm the booking (%)<input data-jq-book type="number" min="0" max="100" step="any" value="${nz(d.book)}"></label><label>Before production (%)<input data-jq-pre type="number" min="0" max="100" step="any" value="${nz(d.pre)}"></label><label>On completion (%)<input value="${comp}" disabled></label></div>
     <p class="muted small-note" data-jq-plan>${money(total * nz(d.book) / 100)} to book · ${money(total * nz(d.pre) / 100)} before production · ${money(total * comp / 100)} on completion</p>
     <label class="jq-valid">Quote valid for <input data-jq-valid type="number" min="1" max="90" value="${nz(d.valid)}"> days</label></div>
   <div class="jq-card"><p class="eyebrow">NOTES (OPTIONAL)</p><textarea data-jq-notes rows="2" placeholder="Anything else to include, shown on the quote under Included">${e(d.notes)}</textarea></div>
  </div>`;
}

export function jobQuoteTab(ctx) {
  const jq = ctx.jq; if (!jq) return '<p class="muted">Loading…</p>';
  if (!draft || draft.jobId !== ctx.job.id || draft.stamp !== (jq.quote?.id || 'new') + '|' + jq.lines.length + '|' + (jq.quote?.status || '')) draft = { jobId: ctx.job.id, stamp: (jq.quote?.id || 'new') + '|' + jq.lines.length + '|' + (jq.quote?.status || ''), d: startDraft(ctx.job, jq) };
  return `<div id="jq-root">${body(ctx.job, jq, draft.d, (ctx.clients || []).find(c => c.id === ctx.job.client_id))}</div>`;
}

export function bindJobQuote(ctx, host, client, notify, run, goTab) {
  const root = host.querySelector('#jq-root'); if (!root) return;
  const job = ctx.job, jq = ctx.jq, d = draft.d;
  const read = () => { root.querySelectorAll('.jq-line').forEach(r => { const l = d.lines[Number(r.dataset.i)]; if (!l) return; l.name = r.querySelector('[data-f=name]').value; l.qty = r.querySelector('[data-f=qty]').value; l.rate = r.querySelector('[data-f=rate]').value; l.details = r.querySelector('[data-f=details]').value; });
    d.book = root.querySelector('[data-jq-book]')?.value; d.pre = root.querySelector('[data-jq-pre]')?.value; d.valid = root.querySelector('[data-jq-valid]')?.value; d.notes = root.querySelector('[data-jq-notes]')?.value || ''; };
  const cl = (ctx.clients || []).find(c => c.id === job.client_id);
  // Callers read() the screen first; paint must not read again or it overwrites the line just added or removed.
  const paint = () => { root.innerHTML = body(job, jq, d, cl); wire(); };
  const live = () => { read(); const total = sum(d), comp = Math.max(0, 100 - nz(d.book) - nz(d.pre));
    root.querySelectorAll('.jq-line').forEach(r => { const l = d.lines[Number(r.dataset.i)]; r.querySelector('.jq-amt').textContent = money(nz(l.qty) * nz(l.rate)); });
    root.querySelector('[data-jq-total]').textContent = money(total);
    root.querySelector('[data-jq-plan]').textContent = `${money(total * nz(d.book) / 100)} to book · ${money(total * nz(d.pre) / 100)} before production · ${money(total * comp / 100)} on completion`;
    const cp = root.querySelector('.jq-plan input[disabled]'); if (cp) cp.value = comp; };
  const save = async () => {
    read();
    const lines = d.lines.filter(l => (l.name || '').trim());
    if (!lines.length) throw new Error('Add at least one service with a name.');
    if (lines.some(l => nz(l.rate) <= 0 && !(l.service_id && jq.services.find(s => s.id === l.service_id)?.pricing_method === 'cost_plus'))) throw new Error('Every line needs a rate above zero.');
    if (nz(d.book) + nz(d.pre) > 100) throw new Error('The booking and pre-production percentages add up to more than 100.');
    const comp = 100 - nz(d.book) - nz(d.pre);
    const valid = addDays(today(), Math.max(1, nz(d.valid) || 14));
    let q = jq.quote;
    const head = { valid_until: valid, booking_percent: nz(d.book), preproduction_percent: nz(d.pre), completion_percent: comp, inclusions: (d.notes || '').trim() || null };
    if (q) q = await saveRow(client, 'quotes', head, q.id);
    else q = await insertWithRef(client, 'quotes', 'reference', 'SMQ', { client_id: job.client_id, lead_id: job.lead_id || null, job_id: job.id, currency: 'UGX', status: 'draft', issued_on: today(), ...head });
    for (const id of d.removed) await deleteRow(client, 'quote_lines', id);
    d.removed = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i], svc = l.service_id ? jq.services.find(s => s.id === l.service_id) : null, fixed = svc && svc.pricing_method === 'fixed';
      const row = { quote_id: q.id, position: i + 1, description: l.name.trim(), unit: svc?.unit || 'item', quantity: nz(l.qty) || 1, days: 1, equipment_description: (l.details || '').trim() || null, location: null, crew_count: null, service_id: fixed ? svc.id : null, manual_unit_price: null, override_reason: null, external_hire_cost: null, markup_percent: null };
      if (fixed) { row.catalogue_unit_price = Number(svc.starting_price_ugx || 0); if (Math.round(nz(l.rate)) !== Math.round(row.catalogue_unit_price)) { row.manual_unit_price = nz(l.rate); row.override_reason = 'Agreed with client'; } }
      else row.catalogue_unit_price = nz(l.rate);
      await saveRow(client, 'quote_lines', row, l.id || null);
    }
    return q;
  };
  const wire = () => {
    root.querySelectorAll('.jq-line input, .jq-line textarea').forEach(i => i.addEventListener('input', live));
    root.querySelectorAll('[data-jq-book],[data-jq-pre],[data-jq-valid]').forEach(i => i.addEventListener('input', live));
    root.querySelectorAll('[data-jq-del]').forEach(b => b.addEventListener('click', () => { read(); const i = Number(b.dataset.jqDel); const [x] = d.lines.splice(i, 1); if (x?.id) d.removed.push(x.id); if (!d.lines.length) d.lines.push({ id: null, service_id: null, name: '', qty: 1, rate: 0, details: '' }); paint(); }));
    root.querySelector('[data-jq-blank]')?.addEventListener('click', () => { read(); d.lines.push({ id: null, service_id: null, name: '', qty: 1, rate: 0, details: '' }); paint(); });
    root.querySelector('[data-jq-pick]')?.addEventListener('change', ev => { const s = jq.services.find(x => x.id === ev.target.value); if (!s) return; read();
      const row = { id: null, service_id: s.id, name: s.name, qty: 1, rate: s.pricing_method === 'fixed' ? Number(s.starting_price_ugx || 0) : 0, details: s.scope_notes || '' };
      if (d.lines.length === 1 && !(d.lines[0].name || '').trim() && !nz(d.lines[0].rate)) d.lines[0] = row; else d.lines.push(row); paint(); });
    root.querySelector('[data-jq-save]')?.addEventListener('click', () => run(async () => { await save(); draft = null; }, 'Quote saved.'));
    root.querySelector('[data-jq-money]')?.addEventListener('click', () => goTab('money'));
    root.querySelector('[data-jq-print]')?.addEventListener('click', () => { if (!jq.quote) return; printQuote(jq.quote, { clients: ctx.clients, lines: jq.lines, notify, fs: jq.fs }); });
    root.querySelector('[data-jq-confirm]')?.addEventListener('click', () => run(async () => {
      const q = { ...(jq.quote || {}), ...(await save()), job_id: job.id, client_id: job.client_id }; draft = null;
      if (!await askForm({ title: 'Confirm this booking?', intro: 'This marks the quote as accepted, books the project and makes the invoice. You then check the invoice on the Money tab before it goes to the client.', fields: [], submit: 'Confirm booking' })) return;
      const fresh = await withTimeout(client.from('quote_lines').select('*').eq('quote_id', q.id).order('position'));
      const lines = fresh.data || [];
      const leads = jq.leads || [];
      const res = await acceptAndBook(client, q, { lines, leads, clients: ctx.clients }, { start: kDate(job.starts_at), end: kDate(job.ends_at || job.starts_at), charge: false, job });
      if (res) goTab('money');
    }, 'Booking confirmed. The invoice is ready on the Money tab.'));
  };
  wire();
}
