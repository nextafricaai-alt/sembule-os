// Quotes: price list, quote builder, quote settings, branded print view.
// Money module: the Quotes route is visible to owner and director only (roles.js),
// and the database enforces the same rule (RLS + guard_quote_line trigger).
import { pickerHTML, bindPicker, SERVICE_CATEGORIES, packageField, saveBox, savePackage } from './servicepicker.js';
import { inferServices } from './jobbrief.js';
import { listRows, saveRow, deleteRow } from '../data.js';
import { withTimeout } from '../utils.js';
import { CONFIG } from '../config.js';
import { e, value, dateValue, readableDate, empty, field, selectField, textArea, setBusy } from './records.js';
import { insertWithRef, printDocument, payDetails, askForm , shareLink, whatsappTo, COMPANY } from '../refs.js';
import { openInvoice } from './invoices.js';
import { openJob } from './jobs.js';
import { invoiceLinesFromQuote, invoiceLineDescription, planColumns, defaultDueDate, documentTotals } from './moneymath.js';
import { sendButtonsHTML, quoteMessage, waNumber } from './docshare.js';
import { termsText } from './terms.js';
import { loadPrivateNames, privateNameHits, privacyWarning } from './privacy.js';
import { builderHTML, bindBuilder, newBuilder, builderTotal, sendBlocker, lineTotal, unitOf } from './quotebuilder.js';

// One draft invoice from a quote: every line is copied (package, quantity, days, price), nothing is retyped.
// Days are folded into the quantity and the wording says so ("Photography, 2 days"). Used by Accept and book and by Make invoice.
export async function createInvoiceFromQuote(client, q, lines, job, { date, days, charge }) {
  // Pay in full by default (one due date: 7 days before the event, or today if it is sooner). A deposit can be switched on from the invoice.
  const inv = await insertWithRef(client, 'invoices', 'reference', 'SMI', { job_id: job.id, client_id: q.client_id, quote_id: q.id, currency: q.currency, usd_to_ugx: q.usd_to_ugx, fx_as_of: q.fx_as_of, status: 'draft', ...planColumns({ kind: 'full', due: defaultDueDate({ eventDate: date, today: today(), issuedOn: today() }) }), ...(q.wht_applies !== undefined ? { wht_applies: !!q.wht_applies, wht_rate: q.wht_applies ? q.wht_rate : null } : {}), ...(q.vat_applies !== undefined ? { vat_applies: !!q.vat_applies, vat_rate: q.vat_applies ? q.vat_rate : null } : {}) });
  const invLines = invoiceLinesFromQuote(lines, days, charge);
  for (const [i, l] of lines.entries()) {
    const m = invLines[i];
    await saveRow(client, 'invoice_lines', { invoice_id: inv.id, job_id: job.id, position: i + 1, source_quote_line_id: l.id, details: [l.location, l.crew_count != null ? l.crew_count + ' crew' : '', l.equipment_description].filter(Boolean).join('\n') || null, description: invoiceLineDescription(l.description, l.quantity, m.days), quantity: m.quantity, unit_price: m.unit_price }, null);
  }
  return inv;
}

// Accept a quote: create the project and a draft invoice in one step, copying every line.
export async function acceptAndBook(client, q, ctx, preset) {
  if (!ctx.lines.length) throw new Error('Add at least one item before accepting the quote.');
  const lead = ctx.leads.find(l => l.id === q.lead_id);
  const c = ctx.clients.find(x => x.id === q.client_id) || {};
  const lineDays = Math.max(1, Math.ceil(Math.max(...ctx.lines.map(l => Number(l.days) || 1))));
  const first0 = lead?.event_date || addDays(today(), 7);
  const pick = preset || await askForm({ title: 'Book this project', intro: 'Choose the event dates. This creates the project and a draft invoice.', submit: 'Book project', fields: [
    { name: 'start', label: 'First day', type: 'date', value: first0, required: true },
    { name: 'end', label: 'Last day', type: 'date', value: addDays(first0, lineDays - 1), required: true },
    { name: 'charge', label: 'Charge each item for every day booked', type: 'checkbox', value: false, hint: 'Tick this if the quote priced one day but the event runs over several days.' }] });
  if (!pick) return null;
  if (pick.end < pick.start) throw new Error('The last day cannot be before the first day.');
  const date = pick.start, days = Math.round((new Date(pick.end) - new Date(pick.start)) / 864e5) + 1;
  const starts = new Date(`${date}T08:00:00+03:00`), ends = new Date(`${addDays(date, days - 1)}T18:00:00+03:00`);
  const first = ctx.lines[0];
  const job = q.job_id ? { id: q.job_id } : await insertWithRef(client, 'jobs', 'reference', 'SM', { client_id: q.client_id, lead_id: q.lead_id, title: `${c.organisation || c.name || 'Client'} · ${first.description}`, service_type: first.description, services: inferServices(ctx.lines.map(l => l.description).join(' ')), stage: 'Quoted', starts_at: starts.toISOString(), ends_at: ends.toISOString(), venue: lead?.venue || null, audience_size: lead?.audience_size ?? null, operational_brief: lead?.operational_brief || null });
  await saveRow(client, 'quotes', { status: 'accepted', job_id: job.id }, q.id);
  if (preset?.job && ['Enquiry', 'Quoted'].includes(preset.job.stage)) await saveRow(client, 'jobs', { stage: 'Confirmed' }, preset.job.id);
  const inv = await createInvoiceFromQuote(client, q, ctx.lines, job, { date, days, charge: pick.charge });
  if (lead && ['new', 'contacted', 'qualified', 'needs_clarification'].includes(lead.status)) await saveRow(client, 'leads', { status: 'quoted' }, lead.id);
  return { job, inv };
}

const STATUS = [['draft','Draft (client cannot see it)'],['sent','Sent (client can see it)'],['accepted','Accepted'],['declined','Declined'],['expired','Expired'],['void','Void (cancelled)']];
let tab = 'quotes', selected = null, bq = null;
const sure = (title, intro, submit) => askForm({ title, intro, fields: [], submit });
// The one confirmation for "the client said yes" (the quote button and the project NEXT STEP banner both use it).
export const askQuoteAccepted = () => sure('Mark this quote as accepted?', 'The client said yes. This quote stays linked to its project. No new project is created.', 'Mark accepted');

const money = (n, cur = 'UGX') => `${cur} ${Number(n || 0).toLocaleString('en-GB', { minimumFractionDigits: cur === 'USD' ? 2 : 0, maximumFractionDigits: cur === 'USD' ? 2 : 0 })}`;
const num = v => (v === '' || v == null) ? null : Number(v);
const txt = v => (v == null ? '' : String(v).trim()) || null;
const addDays = (iso, d) => { const x = new Date(iso); x.setDate(x.getDate() + d); return x.toISOString().slice(0, 10); };
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date());

async function financeSettings(client) {
  const { data, error } = await withTimeout(client.from('finance_settings').select('*').eq('id', true).maybeSingle());
  if (error) throw new Error(error.message);
  return data || { booking_percent: 40, preproduction_percent: 40, completion_percent: 20, quote_valid_days: 14 };
}
async function linesFor(client, quoteId) {
  const { data, error } = await withTimeout(client.from('quote_lines').select('*').eq('quote_id', quoteId).order('position'));
  if (error) throw new Error(error.message);
  return data || [];
}
async function nextReference(client) {
  const year = new Date().getFullYear();
  const { data, error } = await withTimeout(client.from('quotes').select('reference').like('reference', `SMQ-${year}-%`));
  if (error) throw new Error(error.message);
  const max = (data || []).reduce((m, r) => Math.max(m, Number(r.reference.split('-')[2]) || 0), 0);
  return n => `SMQ-${year}-${String(max + 1 + n).padStart(3, '0')}`;
}

// ---------- views ----------
function tabs(identity) {
  const list = [['quotes','Quotes'],['prices','Price list']].concat(identity.role === 'owner' ? [['settings','Quote settings']] : []);
  return `<div class="tab-row">${list.map(([k, l]) => `<button class="tab${tab === k ? ' active' : ''}" data-tab="${k}">${l}</button>`).join('')}</div>`;
}
function quoteHead(q, ctx) {
  const c = ctx.clients.find(x => x.id === q.client_id) || {}, lead = (ctx.leads || []).find(l => l.id === q.lead_id);
  const job = (ctx.jobs || []).find(j => j.id === q.job_id), inv = (ctx.invoices || []).find(i => i.quote_id === q.id);
  const total = ctx.lines.reduce((s, l) => s + Number(l.line_total || 0), 0), st = q.status;
  const tone = { draft: 'grey', sent: 'gold', accepted: 'green', declined: 'red', expired: 'red', void: 'red' }[st] || 'grey';
  const label = { draft: 'Draft: client cannot see it', sent: 'Sent: waiting for the client', accepted: 'Accepted', declined: 'Declined', expired: 'Expired', void: 'Void (cancelled)' }[st] || st;
  const chip = (k, main, btns) => `<div class="doc-chip"><small>${k}</small><strong>${main}</strong><span>${btns}</span></div>`;
  const open = ['draft', 'sent'].includes(st);
  return `<div class="doc-head span-2"><div><p class="eyebrow">QUOTATION</p><h2>${e(q.reference)}</h2><p class="doc-sub">${e(c.name || 'Unknown client')} · <strong>${money(documentTotals({ net: total, vatOn: !!q.vat_applies, vatRate: q.vat_rate }).gross, q.currency)}</strong>${q.vat_applies ? ` <small>incl. VAT ${Number(q.vat_rate)}%</small>` : ''}</p></div><div class="doc-head-right"><span class="doc-pill ${tone}">${e(label)}</span><div class="doc-head-btns"><button type="button" class="button primary" data-editdetails>Edit quote</button><button type="button" class="button secondary" data-print>Print / PDF</button></div></div></div>
   <div class="doc-links span-2">
    ${chip('CLIENT', e(c.name || 'Unknown'), '')}
    ${chip('ENQUIRY', lead ? e(lead.contact_name) : 'None', '')}
    ${chip('PROJECT', job ? `${e(job.reference)} · ${e(job.title)}` : 'Created when the quote is accepted', job ? '<button type="button" class="button secondary tiny" data-openjob>Open project</button>' : '')}
    ${chip('INVOICE', inv ? e(inv.reference) : 'Created when the quote is accepted', inv ? '<button type="button" class="button secondary tiny" data-open-invoice>Open invoice</button>' : '')}
   </div>
   <div class="doc-actions span-2">
    ${st === 'draft' ? '<button type="button" class="button primary" data-sendq>Send quote (client can see it)</button>' : ''}
    ${['sent', 'accepted'].includes(st) ? sendButtonsHTML({ client: c, kind: 'quote' }) : ''}
    ${st === 'accepted' && q.job_id && !(ctx.invoices || []).some(i => i.quote_id === q.id && i.status !== 'void') ? '<button type="button" class="button primary" data-makeinv>Make invoice (copies every item)</button>' : ''}
    ${open && q.job_id ? '<button type="button" class="button primary" data-markaccepted>Mark accepted</button>' : ''}
    ${open && !q.job_id ? '<button type="button" class="button secondary" data-accept>Client said yes: Accept &amp; book</button>' : ''}
    <button type="button" class="button secondary" data-edititems>Edit items &amp; wording</button>
    <button type="button" class="button secondary" data-whatsapp>WhatsApp price message</button>
    ${st === 'sent' ? '<button type="button" class="button secondary" data-unsend>Undo send (back to draft)</button><button type="button" class="button secondary danger-text" data-decline>Client declined</button>' : ''}
    ${['declined', 'expired', 'void'].includes(st) ? '<button type="button" class="button secondary" data-unsend>Reopen as draft</button>' : ''}
    ${open && !q.job_id ? '<button type="button" class="button secondary danger-text" data-voidq>Cancel quote</button>' : ''}
   </div>
   <details class="doc-help span-2"><summary>What happens when this quote is accepted</summary><p><b>Accept &amp; book</b> marks the quote accepted, creates the project with the event dates you choose, and makes a <b>draft invoice</b> with every item, price and description copied over. The invoice stays a draft until you issue it.</p><p>After that, the quote and the invoice are separate. Correcting wording on one does not change the other, so edit both if the client's order changes.</p><p><b>Undo send</b> hides the quote from the client again while you fix it. Once accepted, the project and invoice exist, so make corrections on the invoice.</p></details>`;
}
function quoteEditor(q, ctx) {
  const { clients, leads, fs } = ctx;
  const clientOpts = [['', 'Choose a client'], ['__new', '+ Add a new client']].concat(clients.map(c => [c.id, c.organisation ? `${c.name} (${c.organisation})` : c.name]));
  const leadOpts = [['', 'No linked enquiry']].concat(leads.map(l => [l.id, `${l.contact_name} · ${l.service_requested || ''}`]));
  const issued = q?.issued_on || today();
  return `<form id="quote-form" class="record-form" data-id="${q?.id || ''}">
   ${q ? quoteHead(q, ctx) : '<div class="form-title span-2"><div><p class="eyebrow">NEW QUOTE</p><h2>Start a quote</h2></div></div>'}
   ${q ? '<details class="span-2 more" id="details-box"><summary>Client, dates and terms (Edit details)</summary><div class="form-grid">' : ''}
   ${selectField('client_id', 'Client', q?.client_id || '', clientOpts)}<div class="new-client span-2" hidden><p class="eyebrow">NEW CLIENT</p><div class="form-grid">${field('nc_name', 'Contact name', '')}${field('nc_org', 'Organisation (optional)', '')}${field('nc_phone', 'Phone / WhatsApp', '')}${field('nc_email', 'Email', '', { type: 'email' })}</div></div>${selectField('lead_id', 'Linked enquiry', q?.lead_id || '', leadOpts)}
   ${selectField('currency', 'Currency', q?.currency || 'UGX', [['UGX','UGX'],['USD','USD']])}<div class="usd-only">${field('usd_to_ugx', 'USD rate (UGX per 1 USD)', q?.usd_to_ugx ?? fs.usd_to_ugx ?? '', { type: 'number', extra: 'min="1" step="0.01"' })}</div>
   ${field('issued_on', 'Issued on', dateValue(issued), { type: 'date', required: true })}${field('valid_until', 'Valid until', dateValue(q?.valid_until || addDays(issued, fs.quote_valid_days || 14)), { type: 'date' })}
   ${q && fs && 'vat_rate' in fs ? `<label class="check-label span-2"><input type="checkbox" name="vat_applies" ${q.vat_applies ? 'checked' : ''}> Add VAT (${Number(q.vat_rate || fs.vat_rate)}%). VAT is shown as its own line. The rate is set by Tony's accountant.</label>` : ''}${q && fs && 'wht_rate' in fs ? `<label class="check-label span-2"><input type="checkbox" name="wht_applies" ${q.wht_applies ? 'checked' : ''}> Client withholds tax (WHT ${Number(q.wht_rate || fs.wht_rate)}%). The quote shows the deduction and the net amount.</label>` : ''}${textArea('inclusions', 'What is included', q?.inclusions)}${textArea('exclusions', 'Not included', q?.exclusions ?? 'Travel outside Kampala, accommodation, external equipment hire and extra days unless listed above.')}
   ${q ? '</div></details>' : ''}
   <div class="form-actions span-2"><button class="button primary" type="submit">${q ? 'Save details' : 'Create quote'}</button><button class="button secondary" type="button" data-cancel>Close</button>${q && ctx.identity.role === 'owner' ? '<button class="button danger" type="button" data-delete>Delete</button>' : ''}</div>
  </form>${q ? linesPanel(q, ctx) : ''}`;
}
function linesPanel(q, ctx) {
  const { lines, services, identity } = ctx;
  const owner = identity.role === 'owner';
  const total = lines.reduce((s, l) => s + Number(l.line_total || 0), 0);
  const svcOpts = services.filter(s => s.active).map(s => [s.id, `${s.name} (${s.pricing_method === 'fixed' ? money(s.starting_price_ugx) + '/' + s.unit : 'cost + ' + s.suggested_markup_percent + '%'})`]);
  if (owner) svcOpts.push(['custom', 'Custom line (owner prices it)']);
  const lock = l => !owner && l.manual_unit_price != null ? 'disabled' : '';
  return `<section class="quote-lines" id="items-section"><div class="section-heading"><h2>Items on this quote</h2><button type="button" class="button primary small" data-additem>+ Add item</button></div>
   ${lines.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>#</th><th>Item and what is included</th><th>Qty</th><th>Days</th><th>Unit price</th><th>Total</th><th></th></tr></thead><tbody>${lines.map((l, i) => `<tr data-line="${l.id}"><td>${i + 1}</td>
     <td><strong>${e(l.description)}</strong>${[l.location, l.crew_count != null ? l.crew_count + ' crew' : '', l.equipment_description].filter(Boolean).length ? `<small class="line-details">${e([l.location, l.crew_count != null ? l.crew_count + ' crew' : '', l.equipment_description].filter(Boolean).join('\n'))}</small>` : '<small class="override">No description yet. Press Edit to say exactly what is included.</small>'}${l.manual_unit_price != null ? `<small class="override">Negotiated from ${money(l.catalogue_unit_price, q.currency)}: ${e(l.override_reason)}</small>` : ''}</td>
     <td>${Number(l.quantity)}</td><td>${Number(l.days)}</td><td>${money(l.unit_price, q.currency)}</td>
     <td class="num">${money(l.line_total, q.currency)}</td>
     <td class="row-actions"><button type="button" class="button secondary tiny" data-qedit>Edit</button>${owner ? '<button type="button" class="button secondary tiny" data-qup title="Move up">▲</button><button type="button" class="button secondary tiny" data-qdown title="Move down">▼</button><button type="button" class="button secondary tiny danger-text" data-del-line>Remove</button>' : ''}</td></tr>`).join('')}</tbody>
     <tfoot><tr><td colspan="4">Total</td><td class="num"><strong>${money(total, q.currency)}</strong></td><td></td></tr></tfoot></table></div>
     `
     : empty('No items yet. Add the first service below.')}
   <details id="add-item" class="more"><summary>Add an item</summary><form id="line-form" class="record-form line-form"><div class="form-title span-2"><p class="eyebrow">ADD AN ITEM</p></div>
     ${pickerHTML(ctx.services)}${field('description', 'Item name (the package title)', '', {})}
     ${field('quantity', 'Quantity', 1, { type: 'number', extra: 'min="0.001" step="any"' })}${field('days', 'Days', 1, { type: 'number', extra: 'min="0.5" step="any"' })}
     ${field('crew_count', 'Crew', '', { type: 'number', extra: 'min="0" step="1"' })}${field('location', 'Location', '', {})}
     ${field('equipment_description', 'What the client gets (shown under the item)', '', {})}${owner ? field('price', 'Price per unit (custom or cost-plus lines, or a negotiated price)', '', { type: 'number', extra: 'min="0" step="any"' }) + saveBox() : ''}
     ${owner ? field('override_reason', 'Reason if you change a price', '', {}) : ''}
     <div class="form-actions span-2"><button class="button primary" type="submit">Add item</button></div></form></details>
   ${!owner ? '<p class="muted small-note">Only the owner can change prices. Ask Tony to approve a negotiated price.</p>' : ''}</section>`;
}
function quotesView(ctx) {
  const { quotes, clients } = ctx;
  const name = id => clients.find(c => c.id === id)?.name || 'Unknown client';
  const current = quotes.find(q => q.id === selected);
  return `<div class="module-toolbar"><div><strong>${quotes.length} quote${quotes.length === 1 ? '' : 's'}</strong><span>${quotes.filter(q => q.status === 'sent').length} awaiting a reply</span></div><button class="button primary" data-new>New quote</button></div>
   <div class="records-layout"><section class="record-list">${quotes.length ? quotes.map(q => `<button class="record-card${q.id === selected ? ' active' : ''}" data-row="${q.id}"><span><strong>${e(q.reference)}</strong><small>${e(name(q.client_id))} · ${readableDate(q.issued_on)}</small></span><span><em class="status">${e(STATUS.find(s => s[0] === q.status)?.[1] || q.status)}</em>${q.client_accepted_at && q.status !== 'accepted' ? '<em class="overdue">Client accepted online. Book it</em>' : ''}</span></button>`).join('') : empty('No quotes yet. Start one with New quote.')}</section>
   <section class="record-editor">${selected === 'new' && bq ? builderHTML(ctx, bq) : current ? quoteEditor(current, ctx) : '<div class="select-prompt"><h2>Select a quote</h2><p>Open a quote to add items, adjust the schedule or print it.</p></div>'}</section></div>`;
}
function pricesView(ctx) {
  const owner = ctx.identity.role === 'owner';
  const order = k => { const i = SERVICE_CATEGORIES.findIndex(c => c[0] === (k || 'extras')); return i < 0 ? 99 : i; };
  const rows = [...ctx.services].sort((a, b) => order(a.category) - order(b.category) || (a.sort ?? 999) - (b.sort ?? 999) || a.name.localeCompare(b.name));
  const pending = rows.filter(s => s.price_status === 'suggested').length;
  return `<div class="module-toolbar"><div><strong>Price list</strong><span>${pending} suggested price${pending === 1 ? '' : 's'} still to confirm</span></div></div>
   <div class="table-wrap"><table class="data-table price-table"><thead><tr><th>Service</th><th>Unit</th><th>Price (UGX) / markup</th><th>What it covers</th><th>Status</th>${owner ? '<th></th>' : ''}</tr></thead><tbody>
   ${rows.map((s, i) => `${i === 0 || (rows[i - 1].category || 'extras') !== (s.category || 'extras') ? `<tr class="price-cat"><td colspan="${owner ? 6 : 5}">${e((SERVICE_CATEGORIES.find(c => c[0] === (s.category || 'extras')) || [0, 'Extras'])[1])}</td></tr>` : ''}<tr data-service="${s.id}"><td>${owner ? `<input class="mini wide" data-f="name" value="${value(s.name)}"><select class="mini-select" data-f="category">${SERVICE_CATEGORIES.map(([k, l]) => `<option value="${k}"${(s.category || 'extras') === k ? ' selected' : ''}>${e(l)}</option>`).join('')}</select>` : `<strong>${e(s.name)}</strong>`}${s.active ? '' : '<small>Hidden from quotes</small>'}</td><td>${e(s.unit)}</td>
     <td>${owner ? (s.pricing_method === 'fixed' ? `<input class="mini wide" data-f="starting_price_ugx" type="number" min="0" value="${value(s.starting_price_ugx)}">` : `<input class="mini" data-f="suggested_markup_percent" type="number" min="0" max="100" value="${value(s.suggested_markup_percent)}">%`) : (s.pricing_method === 'fixed' ? money(s.starting_price_ugx) : `cost + ${s.suggested_markup_percent}%`)}</td>
     <td>${owner ? `<textarea class="mini-area" data-f="scope_notes" rows="3">${value(s.scope_notes)}</textarea>` : `<small>${e(s.scope_notes)}</small>`}</td>
     <td>${s.price_status === 'suggested' ? '<em class="overdue">Suggested</em>' : '<em class="status">Confirmed</em>'}</td>
     ${owner ? `<td class="row-actions"><button class="text-button" data-save-service>Save</button>${s.price_status === 'suggested' ? '<button class="text-button" data-confirm-service>Confirm price</button>' : ''}<button class="text-button" data-toggle-service>${s.active ? 'Hide' : 'Show'}</button></td>` : ''}</tr>`).join('')}
   </tbody></table></div>
   ${owner ? `<form id="service-form" class="record-form"><div class="form-title span-2"><p class="eyebrow">ADD A SERVICE</p></div>${field('name', 'Service name', '', { required: true })}${selectField('category', 'Group', 'livestream', SERVICE_CATEGORIES)}${field('unit', 'Charged per (day, event, episode…)', 'day', { required: true })}${field('starting_price_ugx', 'Price (UGX)', '', { type: 'number', required: true, extra: 'min="0"' })}${field('price_basis', 'How this price was set', 'Set by owner', {})}${textArea('scope_notes', 'What it covers', '')}<div class="form-actions span-2"><button class="button primary" type="submit">Add service</button></div></form>` : '<p class="muted small-note">Only the owner can change the price list.</p>'}`;
}
function settingsView(ctx) {
  const fs = ctx.fs;
  return `<form id="fs-form" class="record-form"><div class="form-title span-2"><div><p class="eyebrow">QUOTE SETTINGS</p><h2>Defaults for every new quote</h2></div></div>
   ${field('quote_valid_days', 'Quote valid for (days)', fs.quote_valid_days ?? 14, { type: 'number', extra: 'min="1"' })}
   ${'wht_rate' in fs ? `${field('wht_rate', 'Withholding tax rate % (default 6)', fs.wht_rate ?? 6, { type: 'number', extra: 'min="0" max="100" step="0.01"' })}<p class="span-2 muted small-note"><b>To confirm with the accountant:</b> withholding tax is worked out on the amount <b>before VAT</b>. VAT is added to the amount, then withholding tax is taken off the total. You switch each one on for each quote or invoice.</p>` : ''}${'vat_rate' in fs ? `${field('vat_rate', 'VAT rate % (default 18, set by Tony\'s accountant)', fs.vat_rate ?? 18, { type: 'number', extra: 'min="0" max="100" step="0.01"' })}<p class="span-2 muted small-note"><b>Placeholder, set by Tony's accountant.</b> VAT is OFF on every quote and invoice until you switch it on for that document, because not every client is VAT registered.</p>` : ''}${!('wht_rate' in fs) ? '<p class="span-2 muted small-note"><b>Withholding tax rate:</b> available after database update 023.</p>' : ''}
   <label>Suggested deposit %<input name="booking_percent" type="number" min="0" max="99.99" step="0.01" value="${value(fs.booking_percent)}"><small><b>Placeholder, pending Tony's confirmation.</b> Used only as the starting number when you switch on "Deposit to confirm booking" on an invoice. Invoices are pay in full unless you switch a deposit on.</small></label>
   <div class="usd-only">${field('usd_to_ugx', 'USD rate (UGX per 1 USD)', fs.usd_to_ugx ?? '', { type: 'number', extra: 'step="0.01" min="1"' })}${field('fx_as_of', 'Rate date', dateValue(fs.fx_as_of), { type: 'date' })}
   ${textArea('bank_details', 'Bank details printed on quotes', fs.bank_details)}${textArea('momo_details', 'MTN Mobile Money details', fs.momo_details)}${textArea('airtel_details', 'Airtel Money details', fs.airtel_details)}
   <div class="form-actions span-2"><button class="button primary" type="submit">Save settings</button></div></form>`;
}

// ---------- print ----------
export function printQuote(q, ctx, heading = 'QUOTATION', opts = {}) {
  const c = ctx.clients.find(x => x.id === q.client_id) || {};
  const total = ctx.lines.reduce((s, l) => s + Number(l.line_total || 0), 0);
  const tx = documentTotals({ net: total, vatOn: !!q.vat_applies, vatRate: q.vat_rate, whtOn: !!q.wht_applies, whtRate: q.wht_rate });
  printDocument({ ...opts, title: q.reference, heading, reference: q.reference, partyLabel: 'PREPARED FOR', party: c, notify: ctx.notify, terms: termsText(COMPANY.payment_terms),
   metaLines: [`Issued ${readableDate(q.issued_on)}`].concat(q.valid_until ? [`Valid until ${readableDate(q.valid_until)}`] : []), body: `
   <table><thead><tr><th>SERVICE</th><th class="num">QTY</th><th class="num">DAYS</th><th class="num">UNIT PRICE</th><th class="num">AMOUNT</th></tr></thead><tbody>
   ${ctx.lines.map(l => `<tr><td><strong>${e(l.description)}</strong><div class="details">${e([l.location, l.crew_count != null ? l.crew_count + ' crew' : '', l.equipment_description].filter(Boolean).join('\n')).replace(/\n/g, '<br>')}</div></td><td class="num">${Number(l.quantity)}</td><td class="num">${Number(l.days)}</td><td class="num">${money(l.unit_price, q.currency)}</td><td class="num">${money(l.line_total, q.currency)}</td></tr>`).join('')}</tbody></table>
   <div class="totals"><table>${q.vat_applies ? `<tr><td>Subtotal</td><td class="num">${money(tx.subtotal, q.currency)}</td></tr><tr><td>VAT ${Number(q.vat_rate)}%</td><td class="num">${money(tx.vat, q.currency)}</td></tr>` : ''}<tr class="grand"><td>TOTAL</td><td class="num">${money(tx.gross, q.currency)}</td></tr>${q.wht_applies ? `<tr><td>Less ${Number(q.wht_rate)}% withholding tax${q.vat_applies ? ' (on the amount before VAT)' : ''}</td><td class="num">− ${money(tx.wht, q.currency)}</td></tr><tr><td><strong>Net payable by client</strong></td><td class="num"><strong>${money(tx.payable, q.currency)}</strong></td></tr>` : ''}</table></div>
   <div class="grid"><div class="box gold"><h3>HOW TO PAY</h3>${payDetails(ctx.fs)}</div>
   <div class="box"><h3>INCLUDED</h3><p>${e(q.inclusions || 'Everything listed above.')}</p></div><div class="box"><h3>NOT INCLUDED</h3><p>${e(q.exclusions || '')}</p></div></div>` });
}
// Branded preview of the quote being built. Nothing is saved or sent: Hudson checks it, saves the PDF, then sends.
function previewBuilder(st, ctx) {
  const c = st.client_id === '__new' ? { name: st.nc.name, organisation: st.nc.org, phone: st.nc.phone, email: st.nc.email } : (ctx.clients.find(x => x.id === st.client_id) || {});
  const q = { reference: 'QUOTE-PREVIEW', client_id: 'preview', currency: 'UGX', issued_on: today(), valid_until: addDays(today(), ctx.fs.quote_valid_days || 14), inclusions: null, exclusions: 'Travel outside Kampala, accommodation, external equipment hire and extra days unless listed above.',
    // the preview carries the same VAT and withholding tax choices as the quote that will be saved
    vat_applies: !!st.vat, vat_rate: st.vat ? Number(ctx.fs.vat_rate) : null, wht_applies: !!st.wht, wht_rate: st.wht ? Number(ctx.fs.wht_rate) : null };
  const lines = st.lines.map(l => ({ description: l.name, equipment_description: l.desc, quantity: Number(l.qty), days: Number(l.days), crew_count: num(l.crew), location: null, unit_price: unitOf(l), line_total: lineTotal(l) }));
  printQuote(q, { ...ctx, lines, clients: [{ ...c, id: 'preview' }] }, 'QUOTATION (PREVIEW)');
}
function whatsapp(q, ctx) {
  const c = ctx.clients.find(x => x.id === q.client_id) || {};
  const total = ctx.lines.reduce((s, l) => s + Number(l.line_total || 0), 0);
  const phone = String(c.phone || '').replace(/\D/g, '').replace(/^0/, '256');
  const msg = `Hello ${c.name || ''}, thank you for considering ${CONFIG.name}. Your quotation ${q.reference} comes to ${money(total, q.currency)}${q.valid_until ? `, valid until ${readableDate(q.valid_until)}` : ''}. I have attached the full quote. Please let me know if you have any questions.`;
  window.open(`https://wa.me/${phone}?text=${encodeURIComponent(msg)}`, '_blank');
}

// ---------- draw & bind ----------
async function draw(context) {
  const { client, identity, host } = context;
  host.innerHTML = '<div class="module-loading">Loading quotes…</div>';
  try {
    const [quotes, clients, services, leads, fs, jobs, invoices] = await Promise.all([listRows(client, 'quotes'), listRows(client, 'clients', 'name', true), listRows(client, 'services', 'name', true), listRows(client, 'leads'), financeSettings(client), listRows(client, 'jobs').catch(() => []), listRows(client, 'invoices').catch(() => [])]);
    const lines = selected && selected !== 'new' ? await linesFor(client, selected) : [];
    const privateNames = await loadPrivateNames(client);
    const ctx = { ...context, quotes, clients, services, leads, fs, lines, jobs, invoices, privateNames };
    context.ctx = ctx;
    host.innerHTML = tabs(identity) + (tab === 'prices' ? pricesView(ctx) : tab === 'settings' && identity.role === 'owner' ? settingsView(ctx) : quotesView(ctx));
    bind(context);
  } catch (error) { context.ctx = null; host.innerHTML = `<div class="error-panel"><strong>Quotes could not be loaded.</strong><p>${e(error.message)}</p><button class="button secondary" data-retry>Try again</button></div>`; bind(context); }
}
// Settings keep one number now: the suggested deposit. It is stored as deposit / 0 / rest so the database rule (add to 100) still holds.
const pctValues = fd => { const d = Math.round(Number(fd.get('booking_percent')) * 100) / 100; return { booking_percent: d, preproduction_percent: 0, completion_percent: Math.round((100 - d) * 100) / 100 }; };
const pctOK = v => v.booking_percent + v.preproduction_percent + v.completion_percent === 100;

function bind(context) {
  const { host, client, notify } = context, ctx = context.ctx;
  const run = async (fn, ok) => { try { await fn(); if (ok) notify(ok); await draw(context); } catch (err) { notify(err.message); } };
  host.querySelector('[data-retry]')?.addEventListener('click', () => draw(context));
  host.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => { tab = b.dataset.tab; draw(context); }));
  host.querySelector('[data-new]')?.addEventListener('click', () => { selected = 'new'; bq = newBuilder(context.ctx?.fs || {}); draw(context); });
  host.querySelectorAll('[data-row]').forEach(b => b.addEventListener('click', () => { selected = b.dataset.row; draw(context); }));
  host.querySelector('[data-cancel]')?.addEventListener('click', () => { selected = null; draw(context); });
  if (!ctx) return;
  const q = ctx.quotes.find(x => x.id === selected);

  const saveBuilder = async (st, status) => {
    let cid = st.client_id;
    if (cid === '__new') cid = (await saveRow(client, 'clients', { name: txt(st.nc.name), organisation: txt(st.nc.org), phone: txt(st.nc.phone), email: txt(st.nc.email) }, null)).id;
    const v = { client_id: cid, currency: 'UGX', issued_on: today(), valid_until: addDays(today(), ctx.fs.quote_valid_days || 14), status: 'draft', inclusions: null, exclusions: 'Travel outside Kampala, accommodation, external equipment hire and extra days unless listed above.', booking_percent: Number(st.book), preproduction_percent: Number(st.pre), completion_percent: 100 - Number(st.book) - Number(st.pre), ...(ctx.fs && 'wht_rate' in ctx.fs ? { wht_applies: !!st.wht, wht_rate: st.wht ? ctx.fs.wht_rate : null } : {}), ...(ctx.fs && 'vat_rate' in ctx.fs ? { vat_applies: !!st.vat, vat_rate: st.vat ? ctx.fs.vat_rate : null } : {}) };
    const ref = await nextReference(client); let saved = null;
    for (let i = 0; i < 4 && !saved; i++) { try { saved = await saveRow(client, 'quotes', { ...v, reference: ref(i) }, null); } catch (err) { if (!/duplicate|unique/i.test(err.message) || i === 3) throw err; } }
    for (let i = 0; i < st.lines.length; i++) {
      const l = st.lines[i], svc = l.svc, fixed = svc && svc.pricing_method === 'fixed', price = unitOf(l);
      const row = { quote_id: saved.id, position: i + 1, service_id: svc ? svc.id : null, description: txt(l.name), unit: txt(l.unit) || 'item', quantity: Number(l.qty), days: Number(l.days), crew_count: num(l.crew), location: null, equipment_description: txt(l.desc) };
      let cat = price;
      if (svc && fixed) cat = Number(svc.starting_price_ugx || 0);
      else if (svc) { const cost = Number(l.cost) || 0; cat = Math.round(cost * (1 + Number(svc.suggested_markup_percent || 0) / 100)); row.external_hire_cost = cost; row.markup_percent = svc.suggested_markup_percent; }
      row.catalogue_unit_price = cat;
      // A price changed on this quote is kept on the line only. The price list is never touched.
      if (svc && price !== cat) { row.manual_unit_price = price; row.override_reason = 'Price adjusted on this quote'; }
      await saveRow(client, 'quote_lines', row, null);
    }
    // Status only changes after every line is saved, so a quote with no lines can never be sent.
    if (status === 'sent') saved = await saveRow(client, 'quotes', { status: 'sent' }, saved.id);
    return saved;
  };
  const finish = async (saved, msg) => { selected = saved.id; bq = null; notify(msg); await draw(context); };
  const bform = host.querySelector('#qb');
  if (bform && bq) bindBuilder(host, ctx, bq, {
    send: async st => {
      if (sendBlocker(st)) return;
      if (!await sure('Send this quote?', `Total ${money(builderTotal(st))}. The client link will show it. Nothing is messaged until you press Send PDF on WhatsApp on the next screen.`, 'Send quote')) return;
      setBusy(bform, true);
      try { await finish(await saveBuilder(st, 'sent'), 'Quote is live. Now press Send PDF on WhatsApp below.'); } catch (err) { notify(err.message); setBusy(bform, false); }
    },
    preview: st => previewBuilder(st, ctx),
    notify,
    draft: async st => { setBusy(bform, true); try { await finish(await saveBuilder(st, 'draft'), 'Draft saved. The client cannot see it yet.'); } catch (err) { notify(err.message); setBusy(bform, false); } }
  });

  const form = host.querySelector('#quote-form');
  const pick = form?.querySelector('[name=client_id]'), box = form?.querySelector('.new-client');
  const lead = form?.querySelector('[name=lead_id]');
  const syncNew = () => { if (box) box.hidden = pick.value !== '__new'; };
  const curSel = form?.querySelector('[name=currency]'), usd = form?.querySelector('.usd-only');
  const syncUsd = () => { if (usd) usd.hidden = curSel.value !== 'USD'; }; curSel?.addEventListener('change', syncUsd); syncUsd();
  pick?.addEventListener('change', syncNew);
  lead?.addEventListener('change', () => { const l = ctx.leads.find(x => x.id === lead.value); if (!l) return; if (l.client_id) { pick.value = l.client_id; } else { pick.value = '__new'; form.querySelector('[name=nc_name]').value = l.contact_name || ''; form.querySelector('[name=nc_phone]').value = l.phone || ''; form.querySelector('[name=nc_email]').value = l.email || ''; } syncNew(); });
  form?.addEventListener('submit', async ev => {
    ev.preventDefault(); const fd = new FormData(form);
    const v = { client_id: fd.get('client_id') || null, lead_id: fd.get('lead_id') || null, currency: fd.get('currency'), issued_on: fd.get('issued_on'), valid_until: fd.get('valid_until') || null, inclusions: txt(fd.get('inclusions')), exclusions: txt(fd.get('exclusions')) };
    if (ctx.fs && 'wht_rate' in ctx.fs) { v.wht_applies = !!fd.get('wht_applies'); v.wht_rate = v.wht_applies ? (q?.wht_rate || ctx.fs.wht_rate) : null; }
    if (ctx.fs && 'vat_rate' in ctx.fs) { v.vat_applies = !!fd.get('vat_applies'); v.vat_rate = v.vat_applies ? (q?.vat_rate || ctx.fs.vat_rate) : null; }
    if (v.client_id === '__new') {
      const nc = { name: txt(fd.get('nc_name')), organisation: txt(fd.get('nc_org')), phone: txt(fd.get('nc_phone')), email: txt(fd.get('nc_email')) };
      if (!nc.name) { notify('Enter the new client\'s name.'); return; }
      try { v.client_id = (await saveRow(client, 'clients', nc, null)).id; } catch (err) { notify(err.message); return; }
    }
    if (!v.client_id) { notify('Choose a client, or pick "+ Add a new client".'); return; }
    if (v.currency === 'USD') { v.usd_to_ugx = num(fd.get('usd_to_ugx')); v.fx_as_of = ctx.fs.fx_as_of || today(); if (!v.usd_to_ugx) { notify('Enter the USD rate for a USD quote.'); return; } } else { v.usd_to_ugx = null; v.fx_as_of = null; }
    setBusy(form, true);
    try {
      if (form.dataset.id) { await saveRow(client, 'quotes', v, form.dataset.id); }
      else {
        const ref = await nextReference(client); let saved = null;
        for (let i = 0; i < 4 && !saved; i++) { try { saved = await saveRow(client, 'quotes', { ...v, reference: ref(i) }, null); } catch (err) { if (!/duplicate|unique/i.test(err.message) || i === 3) throw err; } }
        selected = saved.id;
      }
      notify('Quote saved.'); await draw(context);
    } catch (err) { notify(err.message); setBusy(form, false); }
  });
  form?.querySelector('[data-delete]')?.addEventListener('click', async () => { if (!await sure('Delete this quote?', 'The quote and all its items are deleted for good.', 'Delete quote')) return; run(async () => { for (const l of ctx.lines) await deleteRow(client, 'quote_lines', l.id); await deleteRow(client, 'quotes', q.id); selected = null; }, 'Quote deleted.'); });
  form?.querySelector('[data-print]')?.addEventListener('click', () => printQuote(q, ctx));
  if (q) {
    const qc = ctx.clients.find(x => x.id === q.client_id) || {};
    const qwa = () => ({ phone: waNumber(qc.phone), text: quoteMessage({ client: qc, company: CONFIG.name, reference: q.reference, totalText: money(ctx.lines.reduce((s, l) => s + Number(l.line_total || 0), 0), q.currency), validText: q.valid_until ? readableDate(q.valid_until) : '' }) });
    host.querySelector('[data-sendpdf]')?.addEventListener('click', () => printQuote(q, ctx, 'QUOTATION', { auto: 'share', wa: qwa() }));
    host.querySelector('[data-dlpdf]')?.addEventListener('click', () => printQuote(q, ctx, 'QUOTATION', { auto: 'download' }));
  }
  form?.querySelector('[data-whatsapp]')?.addEventListener('click', () => whatsapp(q, ctx));
  form?.querySelector('[data-link]')?.addEventListener('click', () => { if (!['sent', 'accepted'].includes(q.status)) { notify('Set the quote status to Sent first. Clients cannot see drafts.'); return; }
    const c = ctx.clients.find(x => x.id === q.client_id) || {};
    whatsappTo(c.phone, `Hello ${c.name || ''}, here is your quotation ${q.reference} from ${CONFIG.name}: ${shareLink('portal', q.portal_token)}`); });
  // A quote that already belongs to a project (made from the project side) is only marked accepted: no second project, and its project link is kept.
  form?.querySelector('[data-markaccepted]')?.addEventListener('click', async () => {
    if (!q.job_id || !['draft', 'sent'].includes(q.status)) return;
    if (!await askQuoteAccepted()) return;
    const hasInvoice = (ctx.invoices || []).some(i => i.quote_id === q.id && i.status !== 'void');
    run(() => saveRow(client, 'quotes', { status: 'accepted' }, q.id), hasInvoice ? 'Quote marked accepted.' : 'Quote marked accepted. Press Make invoice to bill it.');
  });
  form?.querySelector('[data-accept]')?.addEventListener('click', async () => {
    try { const r = await acceptAndBook(client, q, ctx); if (!r) return; notify(`Booked as job ${r.job.reference}. Draft invoice ${r.inv.reference} is ready.`); openInvoice(r.inv.id); location.hash = '#invoices'; }
    catch (err) { notify(err.message); await draw(context); }
  });
  form?.querySelector('[data-open-invoice]')?.addEventListener('click', async () => {
    const { data } = await withTimeout(client.from('invoices').select('id').eq('quote_id', q.id).limit(1));
    if (data?.[0]) { openInvoice(data[0].id); location.hash = '#invoices'; } else notify('No invoice found for this quote.');
  });

  const jump = (sel, open) => { const el = host.querySelector(sel); if (!el) return; if (open && el.tagName === 'DETAILS') el.open = true; el.scrollIntoView({ behavior: 'smooth', block: 'start' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600); };
  host.querySelector('[data-edititems]')?.addEventListener('click', () => jump('#items-section'));
  host.querySelector('[data-additem]')?.addEventListener('click', () => jump('#add-item', true));
  host.querySelector('[data-editdetails]')?.addEventListener('click', () => jump('#details-box', true));
  host.querySelector('[data-makeinv]')?.addEventListener('click', async () => {
    const job = (ctx.jobs || []).find(j => j.id === q.job_id);
    if (!job) { notify('The project for this quote was not found.'); return; }
    if ((ctx.invoices || []).some(i => i.quote_id === q.id && i.status !== 'void')) { notify('This quote already has an invoice.'); return; }
    if (!ctx.lines.length) { notify('This quote has no items to copy.'); return; }
    const total = ctx.lines.reduce((s, l) => s + Number(l.line_total || 0), 0);
    if (!await sure('Make the invoice?', `All ${ctx.lines.length} item${ctx.lines.length === 1 ? '' : 's'} on ${q.reference} are copied into a new draft invoice for ${money(total, q.currency)}. Nothing is sent to the client.`, 'Make invoice')) return;
    try {
      const kday = iso => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date(iso));
      const date = kday(job.starts_at), days = Math.round((new Date(kday(job.ends_at || job.starts_at)) - new Date(date)) / 864e5) + 1;
      const inv = await createInvoiceFromQuote(client, q, ctx.lines, job, { date, days, charge: false });
      notify(`Draft invoice ${inv.reference} is ready. Check it, then issue it.`); openInvoice(inv.id); location.hash = '#invoices';
    } catch (err) { notify(err.message); await draw(context); }
  });
  host.querySelector('[data-openjob]')?.addEventListener('click', () => { openJob(q.job_id); location.hash = '#jobs'; });
  host.querySelector('[data-sendq]')?.addEventListener('click', async () => { if (!ctx.lines.length) { notify('Add at least one item first.'); return; } if (await sure('Send this quote?', 'The client link will show it. Nothing is messaged until you press Send PDF on WhatsApp. You can undo this.', 'Send quote')) run(() => saveRow(client, 'quotes', { status: 'sent' }, q.id), 'Quote is live. Now press Send PDF on WhatsApp below.'); });
  host.querySelector('[data-unsend]')?.addEventListener('click', () => run(() => saveRow(client, 'quotes', { status: 'draft' }, q.id), 'Back to draft. The client cannot see it now.'));
  host.querySelector('[data-decline]')?.addEventListener('click', async () => { if (await sure('Client declined?', 'Mark this quote as declined by the client.', 'Mark declined')) run(() => saveRow(client, 'quotes', { status: 'declined' }, q.id), 'Marked declined.'); });
  host.querySelector('[data-voidq]')?.addEventListener('click', async () => { if (await sure('Cancel this quote?', 'It stays on record as void.', 'Cancel quote')) run(() => saveRow(client, 'quotes', { status: 'void' }, q.id), 'Quote cancelled.'); });

  const lf = host.querySelector('#line-form');
  if (lf) bindPicker(lf, ctx.services, s => {
    lf.description.value = s ? s.name : '';
    if (lf.equipment_description) lf.equipment_description.value = s ? (s.scope_notes || '') : '';
    if (lf.price) { lf.price.value = ''; lf.price.placeholder = s && s.pricing_method === 'fixed' ? `${Number(s.starting_price_ugx).toLocaleString('en-GB')} (leave empty to keep)` : s ? 'Supplier cost per unit' : 'Price per unit'; }
    (s ? lf.quantity : lf.description).focus();
  });
  lf?.addEventListener('submit', ev => {
    ev.preventDefault(); const fd = new FormData(lf); const svcId = fd.get('service');
    if (!svcId) { notify('Tap a package, or press + Item not in the list.'); return; }
    const svc = svcId === '__custom' ? null : ctx.services.find(s => s.id === svcId);
    if (!svc && ctx.identity.role !== 'owner') { notify('Only the owner can add an item that is not in the price list.'); return; }
    const price = num(fd.get('price'));
    const line = { quote_id: q.id, position: ctx.lines.reduce((m, l) => Math.max(m, l.position), 0) + 1, service_id: svc ? svc.id : null, description: txt(fd.get('description')) || svc?.name || 'Custom item', unit: svc?.unit || 'item', quantity: num(fd.get('quantity')) || 1, days: num(fd.get('days')) || 1, crew_count: num(fd.get('crew_count')), location: txt(fd.get('location')), equipment_description: txt(fd.get('equipment_description')), catalogue_unit_price: 0 };
    if (!svc || svc.pricing_method === 'cost_plus') {
      if (price == null) { notify(svc ? 'Enter the supplier cost per unit. The markup is added for you.' : 'Enter the price per unit for this item.'); return; }
      line.catalogue_unit_price = svc ? Math.round(price * (1 + Number(svc.suggested_markup_percent || 0) / 100)) : price;
      if (svc) { line.external_hire_cost = price; line.markup_percent = svc.suggested_markup_percent; }
    } else if (price != null) {
      line.manual_unit_price = price; line.override_reason = txt(fd.get('override_reason'));
      if (!line.override_reason) { notify('Add a reason for the changed price.'); return; }
    }
    run(async () => { if (!svc && fd.get('savepkg')) { const r = await savePackage((t, v) => saveRow(client, t, v, null), ctx.services, { name: line.description, details: line.equipment_description, price }); if (r === 'exists') notify('That name is already in your packages, so it was not saved again.'); } return saveRow(client, 'quote_lines', line, null); }, 'Item added.');
  });
  host.querySelectorAll('[data-line]').forEach(row => {
    row.querySelector('[data-del-line]')?.addEventListener('click', async () => { if (await sure('Remove this item?', '', 'Remove')) run(() => deleteRow(client, 'quote_lines', row.dataset.line), 'Item removed.'); });
    const idx = ctx.lines.findIndex(x => x.id === row.dataset.line), ql = ctx.lines[idx];
    const reorder = async o => { for (let k = 0; k < o.length; k++) if (Number(o[k].position) !== k + 1) await saveRow(client, 'quote_lines', { position: k + 1 }, o[k].id); };
    const moveQ = d => { const t = idx + d; if (t < 0 || t >= ctx.lines.length) return; const o = [...ctx.lines]; const [x] = o.splice(idx, 1); o.splice(t, 0, x); run(() => reorder(o)); };
    row.querySelector('[data-qup]')?.addEventListener('click', () => moveQ(-1));
    row.querySelector('[data-qdown]')?.addEventListener('click', () => moveQ(1));
    row.querySelector('[data-qedit]')?.addEventListener('click', async () => {
      const owner = ctx.identity.role === 'owner', eff = Number(ql.unit_price);
      const fields = [...(ctx.services?.length ? [packageField(ctx.services, { name: 'd', details: 'det' })] : []), { name: 'd', label: 'Item name (the package title)', value: ql.description, required: true }, { name: 'det', label: 'What the client gets (one thing per line)', type: 'textarea', value: ql.equipment_description || '' }, { name: 'loc', label: 'Location (optional)', value: ql.location || '' }, { name: 'crew', label: 'Crew (optional)', type: 'number', value: ql.crew_count != null ? String(ql.crew_count) : '' }, { name: 'q', label: 'Quantity', type: 'number', value: String(Number(ql.quantity)) }, { name: 'days', label: 'Days', type: 'number', value: String(Number(ql.days)) }];
      if (owner) fields.push({ name: 'p', label: `Price per unit (${q.currency})`, type: 'number', value: String(eff), hint: 'Change it only to negotiate. A reason will be asked.' });
      fields.push({ name: 'pos', label: 'Position in the list (1 = top)', type: 'number', value: String(idx + 1) });
      const a = await askForm({ title: `Edit item ${idx + 1}`, submit: 'Save item', fields }); if (!a) return;
      const qty = num(a.q), dys = num(a.days); if (!qty || qty <= 0 || !dys || dys <= 0) { notify('Check the quantity and days.'); return; }
      { const msg = privacyWarning(privateNameHits([a.d, a.det], ctx.privateNames)); if (msg) notify(msg); }
      const v = { description: a.d.trim(), equipment_description: (a.det || '').trim() || null, location: (a.loc || '').trim() || null, crew_count: num(a.crew), quantity: qty, days: dys };
      if (owner) { const m = num(a.p); if (m != null && Math.abs(m - eff) > 0.001) { if (ql.catalogue_unit_price != null && Math.abs(m - Number(ql.catalogue_unit_price)) < 0.001) { v.manual_unit_price = null; v.override_reason = null; } else { const r = (await askForm({ title: 'Price changed', submit: 'Save price', fields: [{ name: 'r', label: 'Reason for the negotiated price', value: ql.override_reason || 'Agreed with client', required: true }] }))?.r; if (!r) { notify('A reason is needed for a changed price.'); return; } v.manual_unit_price = m; v.override_reason = r; } } }
      run(async () => { await saveRow(client, 'quote_lines', v, ql.id); const to = Math.min(ctx.lines.length, Math.max(1, num(a.pos) || idx + 1)) - 1; if (to !== idx) { const o = [...ctx.lines]; const [x] = o.splice(idx, 1); o.splice(to, 0, x); await reorder(o); } }, 'Item updated.'); });
  });

  host.querySelectorAll('[data-service]').forEach(row => {
    const s = ctx.services.find(x => x.id === row.dataset.service); const get = f => row.querySelector(`[data-f="${f}"]`);
    row.querySelector('[data-save-service]')?.addEventListener('click', () => { const v = { scope_notes: get('scope_notes').value.trim() || s.scope_notes, updated_at: new Date().toISOString() }; if (get('name') && get('name').value.trim()) v.name = get('name').value.trim(); if (get('category')) v.category = get('category').value; if (get('starting_price_ugx')) v.starting_price_ugx = num(get('starting_price_ugx').value); if (get('suggested_markup_percent')) v.suggested_markup_percent = num(get('suggested_markup_percent').value); run(() => saveRow(client, 'services', v, s.id), 'Price list updated.'); });
    row.querySelector('[data-confirm-service]')?.addEventListener('click', () => run(() => saveRow(client, 'services', { price_status: 'owner_confirmed', updated_at: new Date().toISOString() }, s.id), `${s.name} price confirmed.`));
    row.querySelector('[data-toggle-service]')?.addEventListener('click', () => run(() => saveRow(client, 'services', { active: !s.active }, s.id), s.active ? 'Hidden from new quotes.' : 'Shown in quotes again.'));
  });
  const sf = host.querySelector('#service-form');
  sf?.addEventListener('submit', ev => { ev.preventDefault(); const fd = new FormData(sf); const name = fd.get('name').trim(); const code = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') + '_' + Date.now().toString(36).slice(-4); run(() => saveRow(client, 'services', { code, name, unit: fd.get('unit').trim(), pricing_method: 'fixed', starting_price_ugx: num(fd.get('starting_price_ugx')), price_status: 'owner_confirmed', scope_notes: txt(fd.get('scope_notes')) || name, price_basis: txt(fd.get('price_basis')) || 'Set by owner', category: fd.get('category') || 'extras' }, null), 'Service added.'); });

  const ff = host.querySelector('#fs-form');
  ff?.addEventListener('submit', ev => {
    ev.preventDefault(); const fd = new FormData(ff); const v = { id: true, quote_valid_days: num(fd.get('quote_valid_days')), usd_to_ugx: num(fd.get('usd_to_ugx')), fx_as_of: fd.get('fx_as_of') || null, bank_details: txt(fd.get('bank_details')), momo_details: txt(fd.get('momo_details')), airtel_details: txt(fd.get('airtel_details')), ...pctValues(fd) };
    if (!(v.booking_percent >= 0 && v.booking_percent < 100)) { notify('The suggested deposit must be between 0 and 99.99%.'); return; }
    if ('wht_rate' in ctx.fs) { v.wht_rate = num(fd.get('wht_rate')); if (!(v.wht_rate >= 0 && v.wht_rate <= 100)) { notify('The withholding tax rate must be between 0 and 100%.'); return; } }
    if ('vat_rate' in ctx.fs) { v.vat_rate = num(fd.get('vat_rate')); if (!(v.vat_rate >= 0 && v.vat_rate <= 100)) { notify('The VAT rate must be between 0 and 100%.'); return; } }
    run(async () => { const { error } = await withTimeout(client.from('finance_settings').upsert(v, { onConflict: 'id' })); if (error) throw new Error(error.message); }, 'Quote settings saved.');
  });
}
let pendingQuote = null;
export function openQuote(id) { pendingQuote = id; }
export async function mountQuotes(context) { selected = pendingQuote || null; pendingQuote = null; tab = 'quotes'; await draw(context); }
