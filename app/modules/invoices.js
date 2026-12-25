// Invoices & payments: 40/40/20 schedule, WHT, receipts, reminders.
// Owner and director only (route + RLS). Payments are never deleted, only voided by the owner.
import { listRows, saveRow, deleteRow } from '../data.js';
import { whtFromCash, whtAmount, whtOnGross, documentTotals, invoiceSummary, nextDue, planOf, paymentStages, planColumns, planBlocker } from './moneymath.js';
import { planFieldsHTML, bindPlanFields, planFromInvoice } from './planfields.js';
import { termsText } from './terms.js';
import { loadPrivateNames, privateNameHits, privacyWarning } from './privacy.js';
import { sendButtonsHTML, issuedPanelHTML, invoiceMessage, waNumber } from './docshare.js';
import { invoiceBuilderHTML, bindInvoiceBuilder, newInvoiceState, invoiceRowFromLine } from './invoicebuilder.js';
import { linesPanelHTML, bindLinesPanel, linesTotal, linesBlocker } from './linepicker.js';
import { pickerHTML, bindPicker, packageField, saveBox, savePackage } from './servicepicker.js';
import { withTimeout } from '../utils.js';
import { CONFIG } from '../config.js';
import { openJob } from './jobs.js';
import { openQuote } from './quotes.js';
import { e, value, dateValue, empty, field, selectField, textArea, setBusy } from './records.js';
import { money, num, txt, today, readable, insertWithRef, financeSettings, payDetails, whatsappTo, printDocument, askForm , shareLink, COMPANY } from '../refs.js';

const STATUS = [['draft','Draft (client cannot see it)'],['issued','Issued (final, client can see it)'],['void','Void (cancelled)']];
const METHODS = [['mtn_momo','MTN Mobile Money'],['airtel_money','Airtel Money'],['bank','Bank transfer'],['cash','Cash']];
let selected = null, filter = 'open', ib = null, ai = null, justIssued = null;
const sure = (title, intro, submit) => askForm({ title, intro, fields: [], submit });
const freshAdd = () => ({ lines: [], search: '', cat: 'all' });

async function load(client) {
  const [invoices, clients, jobs, fs, services, quotes] = await Promise.all([listRows(client, 'invoices'), listRows(client, 'clients', 'name', true), listRows(client, 'jobs'), financeSettings(client), listRows(client, 'services', 'name', true).catch(() => []), listRows(client, 'quotes').catch(() => [])]);
  const { data: balances, error } = await withTimeout(client.from('invoice_balances').select('*'));
  if (error) throw new Error(error.message);
  return { invoices, clients, jobs, fs, services, quotes, balances: balances || [] };
}
async function detail(client, id, vatReady = false) {
  const [{ data: lines, error: a }, { data: payments, error: b }] = await Promise.all([
    withTimeout((vatReady ? client.from('invoice_lines').select('*').eq('invoice_id', id).order('is_vat') : client.from('invoice_lines').select('*').eq('invoice_id', id)).order('position', { nullsFirst: false }).order('id')),
    withTimeout(client.from('payments').select('*').eq('invoice_id', id).order('paid_at'))]);
  if (a || b) throw new Error((a || b).message);
  return { lines: lines || [], payments: payments || [] };
}
const bal = (ctx, id) => ctx.balances.find(b => b.invoice_id === id) || { invoice_total: 0, received: 0, wht_withheld: 0, balance_due: 0, booking_amount: 0, preproduction_amount: 0, completion_amount: 0 };

// Which instalment is next, based on what has been paid so far.
// The next payment still owed (one tested function in moneymath.js, shared with reminders and the dashboard).
const nextStep = (inv, b) => nextDue(inv, b);

function listView(ctx) {
  const name = id => ctx.clients.find(c => c.id === id)?.name || 'Client';
  const rows = ctx.invoices.filter(i => filter === 'all' || (filter === 'open' ? i.status !== 'void' && Number(bal(ctx, i.id).balance_due) > 0.5 : i.status === filter));
  const owed = ctx.invoices.filter(i => i.status === 'issued').reduce((s, i) => s + (i.currency === 'UGX' ? Number(bal(ctx, i.id).balance_due) : 0), 0);
  const overdue = ctx.invoices.filter(i => { const n = i.status === 'issued' && nextStep(i, bal(ctx, i.id)); return n && n.due && n.due < today(); }).length;
  return `<div class="module-toolbar"><div><strong>${money(owed)} owed to you</strong><span>${overdue ? `${overdue} payment${overdue === 1 ? '' : 's'} overdue` : 'No overdue payments'}</span></div>
   <div>${[['open','Unpaid'],['draft','Drafts'],['all','All']].map(([k, l]) => `<button class="button ${filter === k ? 'primary' : 'secondary'}" data-filter="${k}">${l}</button>`).join('')}<button class="button primary" data-newinv>+ New invoice</button></div></div>
   <div class="records-layout"><section class="record-list">${rows.length ? rows.map(i => { const b = bal(ctx, i.id); const n = nextStep(i, b); const late = n?.due && n.due < today() && i.status === 'issued';
     return `<button class="record-card${i.id === selected ? ' active' : ''}" data-row="${i.id}"><span><strong>${e(i.reference)}</strong><small>${e(name(i.client_id))} · ${money(b.invoice_total, i.currency)}</small></span><span><em class="status">${e(i.status === 'issued' && Number(b.balance_due) <= 0.5 ? 'Paid' : STATUS.find(s => s[0] === i.status)[1])}</em>${late ? '<em class="overdue">Overdue</em>' : ''}</span></button>`; }).join('') : empty('No invoices here. Accept a quote to create one.')}</section>
   <section class="record-editor">${selected === 'new' ? invoiceBuilderHTML(ctx, ib || (ib = newInvoiceState())) : ctx.inv ? editor(ctx) : '<div class="select-prompt"><h2>Select an invoice</h2><p>Or press + New invoice. Accepting a quote also creates one automatically.</p></div>'}</section></div>`;
}

function pillFor(inv, b, late) {
  if (inv.status === 'void') return ['Void (cancelled)', 'red'];
  if (inv.status === 'draft') return ['Draft: not final, client cannot see it', 'grey'];
  if (Number(b.invoice_total) > 0 && Number(b.balance_due) <= 0.5) return ['Paid in full', 'green'];
  if (Number(b.received) + Number(b.wht_withheld) > 0) return [late ? 'Part paid, payment overdue' : 'Part paid', late ? 'red' : 'gold'];
  return [late ? 'Issued, payment overdue' : 'Issued, awaiting payment', late ? 'red' : 'gold'];
}
function docHead(ctx, b, n) {
  const { inv, payments, identity } = ctx, owner = identity.role === 'owner', cur = inv.currency;
  const c = ctx.clients.find(x => x.id === inv.client_id) || {}, job = ctx.jobs.find(j => j.id === inv.job_id), quote = (ctx.quotes || []).find(q => q.id === inv.quote_id);
  const live = payments.filter(p => !p.voided_at).length, late = !!(n && n.due && n.due < today() && inv.status === 'issued');
  const [label, tone] = pillFor(inv, b, late), canEdit = inv.status === 'draft' || (inv.status === 'issued' && owner);
  const chip = (k, main, btns) => `<div class="doc-chip"><small>${k}</small><strong>${main}</strong><span>${btns}</span></div>`;
  return `<div class="doc-head span-2"><div><p class="eyebrow">INVOICE</p><h2>${e(inv.reference)}</h2><p class="doc-sub">${e(c.name || 'Unknown client')} · <strong>${money(b.invoice_total, cur)}</strong></p></div><div class="doc-head-right"><span class="doc-pill ${tone}">${e(label)}</span><div class="doc-head-btns">${canEdit ? '<button type="button" class="button primary" data-editall>Edit invoice</button>' : ''}<button type="button" class="button secondary" data-print>Print / PDF</button></div></div></div>
   <div class="doc-links span-2">
    ${chip('CLIENT', e(c.name || 'Unknown'), '')}
    ${chip('PROJECT', job ? `${e(job.reference)} · ${e(job.title)}` : 'Not linked', `${job ? '<button type="button" class="button secondary tiny" data-openjob>Open project</button>' : ''}<button type="button" class="button secondary tiny" data-chgjob>${job ? 'Change' : 'Link a project'}</button>`)}
    ${chip('QUOTE', quote ? `${e(quote.reference)}` : 'None (invoice made directly)', `${quote ? '<button type="button" class="button secondary tiny" data-openquote>Open quote</button>' : ''}<button type="button" class="button secondary tiny" data-chgquote>${quote ? 'Change' : 'Link a quote'}</button>`)}
   </div>
   <div class="doc-actions span-2">
    ${inv.status === 'draft' ? '<button type="button" class="button primary" data-issue>Issue invoice (make it final)</button>' : ''}
    ${inv.status === 'issued' && justIssued !== inv.id ? sendButtonsHTML({ client: c, kind: 'invoice' }) : ''}
    ${inv.status !== 'void' && Number(b.balance_due) > 0.5 && inv.status === 'issued' ? '<button type="button" class="button secondary" data-gopay>Record payment</button>' : ''}
    ${inv.status === 'issued' && n ? '<button type="button" class="button secondary" data-remind>WhatsApp reminder</button>' : ''}
    ${inv.status === 'issued' && owner && !live ? '<button type="button" class="button secondary" data-redraft>Undo issue (back to draft)</button>' : ''}
    ${owner && inv.status !== 'void' && !live ? '<button type="button" class="button secondary danger-text" data-void>Void invoice</button>' : ''}
    ${owner && inv.status === 'void' ? '<button type="button" class="button secondary" data-reopen>Reopen as draft</button>' : ''}
   </div>
   <details class="doc-help span-2"><summary>How the quote, project and invoice connect</summary><p><b>Quote accepted:</b> the quote is marked accepted, a project is created and a draft invoice is made with every item and its description copied over. Changing the invoice later does not change the quote.</p><p><b>Invoice:</b> every invoice belongs to one project. Payments recorded here show on that project's Money tab, and the project's profit uses them.</p><p><b>Draft vs issued:</b> a draft is private. Issuing makes it final and the client's link shows it. If no payment has been recorded you can undo the issue. Once payments exist, the owner can still correct items and wording, and the balance updates.</p><p><b>Voiding:</b> cancels the invoice and keeps the record. It needs all payments to be voided first.</p></details>`;
}
// Total, paid and balance at a glance. Figures come from the invoice_balances view; the sums go through moneymath.js.
// The tax split of an invoice: lines without VAT, the automatic VAT line, withholding tax on the amount BEFORE VAT (to confirm with the accountant).
const taxOf = (inv, b, lines = []) => { const vat = lines.filter(l => l.is_vat).reduce((t, l) => t + Number(l.line_total || 0), 0), net = Number(b.invoice_total || 0) - vat; const gross = Number(b.invoice_total || 0), wht = inv.wht_applies ? whtAmount(net, inv.wht_rate) : 0; return { net, vat, gross, wht, payable: gross - wht }; };
function summaryHTML(b, cur, inv, lines = []) {
  const x = invoiceSummary(b), label = { paid: 'Paid in full', part: 'Part paid', unpaid: 'Nothing paid yet' }[x.state];
  return `<div class="inv-sum span-2 ${x.state}"><div class="inv-sum-main"><div><small>Total</small><strong>${money(x.total, cur)}</strong></div><div><small>Paid${x.wht ? ' (cash + WHT)' : ''}</small><strong>${money(x.paid, cur)}</strong></div><div class="inv-balance"><small>Balance</small><strong>${money(x.balance, cur)}</strong></div></div>
   <div class="inv-bar" role="img" aria-label="${x.share}% paid"><i style="width:${x.share}%"></i></div>
   <p class="inv-sum-note"><b>${label}</b>${x.wht ? ` · cash ${money(x.cash, cur)} + tax withheld ${money(x.wht, cur)}` : ''}</p>${inv && inv.vat_applies ? `<p class="inv-sum-note" data-vat-note>Includes VAT ${Number(inv.vat_rate)}%: ${money(taxOf(inv, b, lines).vat, cur)}.</p>` : ''}${inv && inv.wht_applies ? `<p class="inv-sum-note" data-wht-note>Client withholds ${Number(inv.wht_rate)}% tax${inv.vat_applies ? ' on the amount before VAT' : ''}: less ${money(taxOf(inv, b, lines).wht, cur)} withheld, net payable by the client ${money(taxOf(inv, b, lines).payable, cur)}.</p>` : ''}</div>`;
}
function editor(ctx) {
  const { inv, lines, payments, identity } = ctx;
  const owner = identity.role === 'owner';
  const canEdit = inv.status === 'draft' || (inv.status === 'issued' && owner);
  const b = bal(ctx, inv.id), n = nextStep(inv, b), cur = inv.currency;
  const job = ctx.jobs.find(j => j.id === inv.job_id);
  const client0 = ctx.clients.find(x => x.id === inv.client_id) || {};
  return `<form id="inv-form" class="record-form" data-id="${inv.id}">
   ${justIssued === inv.id && inv.status === 'issued' ? issuedPanelHTML({ client: client0, reference: inv.reference }) : ''}
   ${docHead(ctx, b, n)}
   ${summaryHTML(b, cur, inv, lines)}
   ${n ? `<p class="span-2 next-step">Next: <strong>${e(n.label)} ${money(n.amount, cur)}</strong>${n.due ? ` due ${readable(n.due)}` : ''}</p>` : '<p class="span-2 next-step">Fully settled.</p>'}
   <details class="span-2 more" id="details-box"><summary>Dates, notes and status (Edit dates &amp; notes)</summary><div class="form-grid">
   ${selectField('status', 'Status', inv.status, STATUS)}${field('issued_on', 'Issued on', dateValue(inv.issued_on), { type: 'date' })}
   ${planOf(inv) === 'staged' ? `${field('booking_due_on', `Booking ${Number(inv.booking_percent)}% due`, dateValue(inv.booking_due_on), { type: 'date' })}${field('preproduction_due_on', `Before production ${Number(inv.preproduction_percent)}% due`, dateValue(inv.preproduction_due_on), { type: 'date' })}${field('completion_due_on', `Final ${Number(inv.completion_percent)}% due`, dateValue(inv.completion_due_on), { type: 'date' })}<p class="span-2 muted small-note">This invoice uses the older 3-stage schedule. New invoices are pay in full or deposit plus balance.</p>` : planFieldsHTML(planFromInvoice(inv, planOf(inv)), b.invoice_total, cur)}${field('expected_wht', 'Expected withholding tax', inv.expected_wht, { type: 'number', extra: 'min="0" step="any"' })}${ctx.fs && 'vat_rate' in ctx.fs ? `<label class="check-label span-2"><input type="checkbox" name="vat_applies" ${inv.vat_applies ? 'checked' : ''}> Add VAT (${Number(inv.vat_rate || ctx.fs.vat_rate)}%). VAT is one automatic line on the invoice. The rate is set by Tony's accountant.</label>` : ''}${ctx.fs && 'wht_rate' in ctx.fs ? `<label class="check-label span-2"><input type="checkbox" name="wht_applies" ${inv.wht_applies ? 'checked' : ''}> Client withholds tax (WHT ${Number(inv.wht_rate || (ctx.fs && ctx.fs.wht_rate) || 6)}%). Documents show the deduction and the net amount.</label>` : ''}
   ${textArea('commercial_notes', 'Notes (internal)', inv.commercial_notes)}
   </div>
   <div class="form-actions"><button class="button primary" type="submit">Save</button><button class="button secondary" type="button" data-cancel>Close</button>${owner && !payments.length ? '<button class="button danger" type="button" data-delete>Delete</button>' : ''}</div></details></form>

  <section class="quote-lines" id="items-section"><div class="section-heading"><h2>What is being billed</h2>${canEdit ? '<button type="button" class="button primary small" data-additem>+ Add item</button>' : ''}</div>
   ${lines.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>#</th><th>Item</th><th>Qty</th><th>Unit price</th><th class="num">Total</th><th></th></tr></thead><tbody>${lines.map((l, i) => `<tr data-line="${l.id}"><td>${i + 1}</td><td><strong>${e(l.description)}</strong>${l.details ? `<small class="line-details">${e(l.details)}</small>` : ''}</td><td>${Number(l.quantity)}</td><td>${money(l.unit_price, cur)}</td><td class="num">${money(l.line_total, cur)}</td><td class="row-actions">${canEdit && !l.job_charge_id && !l.is_vat ? `<button type="button" class="button secondary tiny" data-up ${i ? '' : 'disabled'} title="Move up">▲</button><button type="button" class="button secondary tiny" data-down ${i < lines.length - 1 ? '' : 'disabled'} title="Move down">▼</button><button type="button" class="button secondary tiny" data-edit-line>Edit</button><button type="button" class="button secondary tiny danger-text" data-del-line>Remove</button>` : ''}</td></tr>`).join('')}</tbody><tfoot><tr><td></td><td colspan="3"><strong>Total</strong></td><td class="num"><strong>${money(b.invoice_total, cur)}</strong></td><td></td></tr></tfoot></table></div>${inv.status === 'issued' && owner ? `<p class="muted small-note">${payments.filter(p => !p.voided_at).length ? 'This invoice is issued and has payments. You can still correct items, prices and wording. Payments stay as recorded and the balance updates.' : 'This invoice is issued. You can still correct items, prices and wording.'} Every change is logged.</p>` : inv.status === 'issued' ? '<p class="muted small-note">Issued invoice. Only the owner can change its items.</p>' : ''}` : empty('No items on this invoice yet. Add them below.')}
   ${canEdit ? `<details id="add-item" class="more"><summary>Add items from your packages</summary><div class="record-form line-form ai">${linesPanelHTML(ctx, ai || (ai = freshAdd()), { noun: 'invoice' })}
     <div class="span-2 qb-total"><div class="qb-total-row"><span>Adding</span><strong data-ai-total>${money(linesTotal(ai.lines))}</strong></div></div>
     <div class="form-actions span-2 qb-send"><p class="muted small-note" data-ai-why></p><button class="button primary" type="button" data-ai-add disabled>Add to invoice</button></div></div></details>` : '<p class="muted small-note">This invoice cannot be edited by your role. Ask the owner.</p>'}
  </section>

  <section class="quote-lines" id="pay-section"><div class="section-heading"><h2>Payments</h2><span class="subtle-label">${payments.filter(p => !p.voided_at).length} recorded</span></div>
   ${payments.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Receipt</th><th>Date</th><th>Method</th><th>Received</th><th>WHT</th><th></th></tr></thead><tbody>${payments.map(p => `<tr data-pay="${p.id}"${p.voided_at ? ' class="voided"' : ''}><td><strong>${e(p.receipt_number)}</strong>${p.voided_at ? `<small>Voided: ${e(p.void_reason)}</small>` : p.transaction_reference ? `<small>Ref ${e(p.transaction_reference)}</small>` : ''}</td><td>${readable(p.paid_at)}</td><td>${e(METHODS.find(m => m[0] === p.method)?.[1] || p.method)}</td><td class="num">${money(p.amount, cur)}</td><td class="num">${Number(p.wht_withheld) ? money(p.wht_withheld, cur) + (p.wht_certificate_number ? `<small>Cert ${e(p.wht_certificate_number)}</small>` : '<small class="override">Certificate pending</small>') : '-'}</td><td class="row-actions">${p.voided_at ? '' : `<button type="button" class="text-button" data-receipt>Receipt</button><button type="button" class="text-button" data-sendrec>Send receipt</button>${owner ? '<button type="button" class="text-button danger-text" data-void>Void</button>' : ''}`}</td></tr>`).join('')}</tbody></table></div>` : empty('No payments yet.')}
   ${inv.status !== 'void' && Number(b.balance_due) > 0.5 ? `<form id="pay-form" class="record-form line-form"><div class="form-title span-2"><p class="eyebrow">RECORD A PAYMENT</p></div>
    ${field('amount', `Amount received (${cur})`, n ? Math.round(n.amount - (inv.wht_applies ? whtOnGross(n.amount, inv.vat_applies ? inv.vat_rate : 0, inv.wht_rate) : 0)) : '', { type: 'number', required: true, extra: 'min="0" step="any"' })}${selectField('method', 'Paid by', 'mtn_momo', METHODS)}
    ${field('paid_on', 'Date paid', today(), { type: 'date', required: true })}${field('transaction_reference', 'Transaction ID / reference', '', {})}
    <label class="check-label span-2"><input type="checkbox" name="wht6" data-wht6 ${inv.wht_applies ? 'checked' : ''}> Client withheld ${inv.wht_applies ? Number(inv.wht_rate) : 6}% WHT (they paid the rest and will send a certificate)</label>${field('wht_withheld', 'Tax withheld by client (WHT)', n && inv.wht_applies ? whtOnGross(n.amount, inv.vat_applies ? inv.vat_rate : 0, inv.wht_rate) : '', { type: 'number', extra: 'min="0" step="any"' })}<p class="span-2 muted small-note" data-whtnote></p>${field('wht_certificate_number', 'WHT certificate number', '', {})}
    <div class="form-actions span-2"><button class="button primary" type="submit">Record payment</button></div></form>` : ''}
  </section>



`;
}

// opts: { auto: 'share' | 'download', wa: { phone, text } } come from the big send buttons.
function printInvoice(ctx, opts = {}) {
  const { inv, lines } = ctx, b = bal(ctx, inv.id), cur = inv.currency, c = ctx.clients.find(x => x.id === inv.client_id) || {};
  const paid = Number(b.received) + Number(b.wht_withheld);
  const kind = planOf(inv), stages = paymentStages(inv, b), fullDue = stages[0]?.due, tx = taxOf(inv, b, lines);
  const sched = [['booking', 'To confirm the booking', b.booking_amount, inv.booking_due_on], ['preproduction', 'Before production', b.preproduction_amount, inv.preproduction_due_on], ['completion', 'On completion, before final files', b.completion_amount, inv.completion_due_on]];
  // Pay in full prints no schedule: one total and one due date. A deposit prints two rows. The older 3-stage schedule prints as it always did.
  const schedBox = kind === 'full' ? '' : `<div class="box"><h3>PAYMENT SCHEDULE</h3>${kind === 'staged' ? sched.map(([k, l, a, d]) => `<p>${l} (${Number(inv[k + '_percent'])}%)<br><strong>${money(a, cur)}</strong>${d ? ` by ${readable(d)}` : ''}</p>`).join('') : stages.map(x => `<p>${x.label} (${x.percent}%)<br><strong>${money(x.amount, cur)}</strong>${x.due ? ` by ${readable(x.due)}` : ''}</p>`).join('')}</div>`;
  printDocument({ ...opts, title: inv.reference, heading: 'INVOICE', reference: inv.reference, metaLines: [`Issued ${readable(inv.issued_on)}`].concat(kind === 'full' && fullDue ? [`Payment due ${readable(fullDue)}`] : []), party: c, notify: ctx.notify, terms: termsText(COMPANY.payment_terms), body: `
   <table><thead><tr><th>DESCRIPTION</th><th class="num">QTY</th><th class="num">UNIT PRICE</th><th class="num">AMOUNT</th></tr></thead><tbody>
   ${lines.filter(l => !l.is_vat).map(l => `<tr><td><strong>${e(l.description)}</strong>${l.details ? `<div class="details">${e(l.details).replace(/\n/g, '<br>')}</div>` : ''}</td><td class="num">${Number(l.quantity)}</td><td class="num">${money(l.unit_price, cur)}</td><td class="num">${money(l.line_total, cur)}</td></tr>`).join('')}</tbody></table>
   <div class="totals"><table>${inv.vat_applies ? `<tr><td>Subtotal</td><td class="num">${money(tx.net, cur)}</td></tr><tr><td>VAT ${Number(inv.vat_rate)}%</td><td class="num">${money(tx.vat, cur)}</td></tr>` : ''}${paid ? `<tr><td>Invoice total</td><td class="num">${money(b.invoice_total, cur)}</td></tr><tr><td>Paid to date</td><td class="num">${money(paid, cur)}</td></tr>` : ''}${inv.wht_applies ? `<tr><td>Less ${Number(inv.wht_rate)}% withholding tax${inv.vat_applies ? ' (on the amount before VAT)' : ''}</td><td class="num">− ${money(tx.wht, cur)}</td></tr><tr><td><strong>Net payable by client</strong></td><td class="num"><strong>${money(tx.payable, cur)}</strong></td></tr>` : ''}
    <tr class="grand"><td>${paid ? 'BALANCE DUE' : 'TOTAL'}</td><td class="num">${money(paid ? b.balance_due : b.invoice_total, cur)}</td></tr></table></div>
   <div class="grid"${schedBox ? '' : ' style="grid-template-columns:1fr"'}>${schedBox}
   <div class="box gold"><h3>HOW TO PAY</h3>${payDetails(ctx.fs)}<p>Please quote <strong>${e(inv.reference)}</strong> as your payment reference.</p></div></div>` });
}
function amountInWords(n) {
  n = Math.round(Number(n) || 0);
  const ones = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
  const under1000 = x => { const h = Math.floor(x / 100), r = x % 100; const t = r < 20 ? ones.at(r) : `${tens.at(Math.floor(r / 10))}${r % 10 ? '-' + ones.at(r % 10) : ''}`; return [h ? `${ones.at(h)} hundred` : '', t].filter(Boolean).join(h && r ? ' and ' : ''); };
  if (n === 0) return 'zero';
  const parts = [[1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand'], [1, '']].map(([v, w]) => { const k = Math.floor(n / v) % 1000; return k ? `${under1000(k)}${w ? ' ' + w : ''}` : ''; }).filter(Boolean);
  const w = parts.join(', ');
  return w.charAt(0).toUpperCase() + w.slice(1);
}
// Round rubber-stamp seal in Sembule green and gold, slightly tilted like a real stamp.
function premiumStamp(line1, line2, date, ref) {
  const g = '#04592A', gold = '#BF9000';
  return `<svg width="190" height="190" viewBox="0 0 200 200" style="transform:rotate(-12deg);opacity:.95" xmlns="http://www.w3.org/2000/svg" aria-label="${e(line1 + ' ' + line2)}">
    <defs><path id="st-top" d="M 30 100 A 70 70 0 0 1 170 100"/><path id="st-bot" d="M 36 100 A 64 64 0 0 0 164 100"/>
      <filter id="st-ink"><feTurbulence type="fractalNoise" baseFrequency="2.2" numOctaves="1" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -0.55 1.15" result="m"/><feComposite in="SourceGraphic" in2="m" operator="in"/></filter></defs>
    <g filter="url(#st-ink)">
      <circle cx="100" cy="100" r="94" fill="none" stroke="${g}" stroke-width="4"/>
      <circle cx="100" cy="100" r="86" fill="none" stroke="${g}" stroke-width="1.2"/>
      <circle cx="100" cy="100" r="56" fill="none" stroke="${gold}" stroke-width="1.4"/>
      <text font-family="Axiforma,Arial,sans-serif" font-size="12.5" font-weight="700" letter-spacing="3.2" fill="${g}"><textPath href="#st-top" startOffset="50%" text-anchor="middle">SEMBULE MEDIA LTD</textPath></text>
      <text font-family="Axiforma,Arial,sans-serif" font-size="9" font-weight="700" letter-spacing="3" fill="${g}" dominant-baseline="hanging"><textPath href="#st-bot" startOffset="50%" text-anchor="middle">KAMPALA · UGANDA</textPath></text>
      <text x="22" y="104" font-size="11" fill="${gold}" text-anchor="middle">★</text><text x="178" y="104" font-size="11" fill="${gold}" text-anchor="middle">★</text>
      <rect x="18" y="${line2 ? 82 : 88}" width="164" height="${line2 ? 38 : 26}" rx="3" fill="#fff" stroke="${g}" stroke-width="2.2"/>
      <text x="100" y="${line2 ? 99 : 106}" font-family="Axiforma,Arial,sans-serif" font-size="${line2 ? 15 : 16}" font-weight="800" letter-spacing="2.4" fill="${g}" text-anchor="middle">${e(line1)}</text>
      ${line2 ? `<text x="100" y="115" font-family="Axiforma,Arial,sans-serif" font-size="11" font-weight="700" letter-spacing="4.5" fill="${gold}" text-anchor="middle">${e(line2)}</text>` : ''}
      <text x="100" y="${line2 ? 66 : 74}" font-family="Axiforma,Arial,sans-serif" font-size="8.5" font-weight="600" letter-spacing="1.4" fill="${g}" text-anchor="middle">${e(String(date).toUpperCase())}</text>
      <text x="100" y="${line2 ? 140 : 130}" font-family="Axiforma,Arial,sans-serif" font-size="8.5" font-weight="600" letter-spacing="1.4" fill="${g}" text-anchor="middle">${e(ref)}</text>
    </g></svg>`;
}
function printReceipt(ctx, p) {
  const { inv } = ctx, cur = inv.currency, c = ctx.clients.find(x => x.id === inv.client_id) || {}, b = bal(ctx, inv.id);
  const job = ctx.jobs.find(j => j.id === inv.job_id) || {};
  const method = METHODS.find(m => m[0] === p.method)?.[1] || p.method;
  const upTo = (ctx.payments || []).filter(x => !x.voided_at && new Date(x.paid_at) <= new Date(p.paid_at)).reduce((s, x) => s + Number(x.amount) + Number(x.wht_withheld || 0), 0);
  const total = Number(b.invoice_total || 0), left = Math.max(0, total - upTo), credited = Number(p.amount) + Number(p.wht_withheld || 0);
  const when = job.starts_at ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Kampala' }).format(new Date(job.starts_at)) : '';
  printDocument({ title: p.receipt_number, heading: 'RECEIPT', reference: p.receipt_number, partyLabel: 'RECEIVED FROM', metaLines: [`Date ${readable(p.paid_at)}`, `Invoice ${e(inv.reference)}`], party: c, notify: ctx.notify, body: `
   <div class="box" style="margin-bottom:18px"><h3>FOR</h3><p><strong>${e(job.title || 'Services')}</strong>${job.reference ? ` · ${e(job.reference)}` : ''}${when ? `<br>${e(when)}` : ''}${job.venue ? ` · ${e(job.venue)}` : ''}</p></div>
   <table><thead><tr><th>PAYMENT</th><th>METHOD</th><th class="num">AMOUNT</th></tr></thead><tbody>
   <tr><td>Payment received with thanks</td><td>${e(method)}${p.transaction_reference ? `<small>Ref ${e(p.transaction_reference)}</small>` : ''}</td><td class="num">${money(p.amount, cur)}</td></tr>
   ${Number(p.wht_withheld) ? `<tr><td>Withholding tax deducted by client</td><td>${p.wht_certificate_number ? `Certificate ${e(p.wht_certificate_number)}` : 'Certificate to follow'}</td><td class="num">${money(p.wht_withheld, cur)}</td></tr>` : ''}</tbody></table>
   <p style="font-size:11px;margin:14px 0 0;color:#333"><strong style="color:#04592A">Amount in words:</strong> ${e(amountInWords(credited))} ${cur === 'UGX' ? 'Uganda shillings' : 'US dollars'} only.</p>
   <div class="totals"><table>
     <tr><td>Invoice total</td><td class="num">${money(total, cur)}</td></tr>
     <tr><td>Paid to date (including this receipt)</td><td class="num">${money(upTo, cur)}</td></tr>
     <tr class="grand"><td>${left <= 0.5 ? 'FULLY PAID' : 'BALANCE REMAINING'}</td><td class="num">${money(left, cur)}</td></tr></table></div>
   <div class="grid"><div class="box gold"><h3>RECEIVED BY</h3><p>Name: ______________________________</p><p style="margin-top:14px">Signature: __________________________</p></div>
    <div class="box"><h3>THANK YOU</h3><p>Thank you for choosing Sembule Media. Please keep this receipt for your records. Questions about this payment: ${e(COMPANY.phone)}.</p></div></div>
   <div style="display:flex;justify-content:flex-end;margin-top:-6px">${premiumStamp(left <= 0.5 ? 'PAID IN FULL' : 'PAYMENT', left <= 0.5 ? '' : 'RECEIVED', readable(p.paid_at), p.receipt_number)}</div>` });
}

async function draw(context) {
  const { client, host } = context;
  host.innerHTML = '<div class="module-loading">Loading invoices…</div>';
  try {
    const base = await load(client);
    const inv = base.invoices.find(i => i.id === selected) || null;
    const d = inv ? await detail(client, inv.id, !!(base.fs && 'vat_rate' in base.fs)) : { lines: [], payments: [] };
    context.ctx = { ...context, ...base, ...d, inv, privateNames: await loadPrivateNames(client) };
    host.innerHTML = listView(context.ctx);
    bind(context);
  } catch (err) { context.ctx = null; host.innerHTML = `<div class="error-panel"><strong>Invoices could not be loaded.</strong><p>${e(err.message)}</p><button class="button secondary" data-retry>Try again</button></div>`; bind(context); }
}

function bind(context) {
  const { host, client, notify } = context, ctx = context.ctx;
  const run = async (fn, ok) => { try { await fn(); if (ok) notify(ok); await draw(context); } catch (err) { notify(err.message); } };
  host.querySelector('[data-retry]')?.addEventListener('click', () => draw(context));
  if (!ctx) return;
  const owner = ctx.identity?.role === 'owner';
  host.querySelectorAll('[data-filter]').forEach(b => b.addEventListener('click', () => { filter = b.dataset.filter; draw(context); }));
  host.querySelectorAll('[data-row]').forEach(b => b.addEventListener('click', () => { selected = b.dataset.row; draw(context); }));
  host.querySelector('[data-cancel]')?.addEventListener('click', () => { selected = null; draw(context); });
  host.querySelector('[data-newinv]')?.addEventListener('click', () => { selected = 'new'; ib = newInvoiceState(); draw(context); });
  bindInvoiceBuilder(host, ctx, ib || newInvoiceState(), { notify, create: async st => {
    const form = host.querySelector('#ib'); setBusy(form, true);
    try {
      let cid = st.client_id;
      if (cid === '__new') cid = (await saveRow(client, 'clients', { name: txt(st.nc.name), phone: txt(st.nc.phone), organisation: txt(st.nc.org) }, null)).id;
      let jid = st.job_id;
      if (jid === '__new') { const d = st.nj_date || today(); jid = (await insertWithRef(client, 'jobs', 'reference', 'SM', { client_id: cid, title: txt(st.nj_title), service_type: txt(st.nj_title), services: [], stage: 'Quoted', starts_at: new Date(d + 'T09:00:00+03:00').toISOString(), ends_at: new Date(d + 'T17:00:00+03:00').toISOString() })).id; }
      const plan = planColumns(st.plan);
      const created = await insertWithRef(client, 'invoices', 'reference', 'SMI', { job_id: jid, client_id: cid, currency: 'UGX', status: 'draft', issued_on: today(), ...plan, ...(ctx.fs && 'wht_rate' in ctx.fs ? { wht_applies: !!st.wht, wht_rate: st.wht ? ctx.fs.wht_rate : null } : {}), ...(ctx.fs && 'vat_rate' in ctx.fs ? { vat_applies: !!st.vat, vat_rate: st.vat ? ctx.fs.vat_rate : null } : {}) });
      for (const [i, l] of st.lines.entries()) { const r = invoiceRowFromLine(l); await saveRow(client, 'invoice_lines', { invoice_id: created.id, job_id: jid, position: i + 1, description: r.description, details: r.details, quantity: r.quantity, unit_price: r.unit_price }, null); }
      selected = created.id; filter = 'all'; ib = null; notify('Draft invoice created. Check it, then issue it.'); await draw(context);
    } catch (err) { notify(err.message); setBusy(form, false); }
  } });
  const inv = ctx.inv; if (!inv) return;
  const c = ctx.clients.find(x => x.id === inv.client_id) || {};

  const f = host.querySelector('#inv-form');
  const planUI = f?.querySelector('[data-plan]') ? bindPlanFields(f, { total: () => Number(bal(ctx, inv.id).invoice_total), cur: inv.currency }) : null;
  f?.addEventListener('submit', ev => { ev.preventDefault(); const fd = new FormData(f);
    let dates;
    if (planUI) { const plan = planUI.read(), why = planBlocker(plan); if (why) { notify(why); return; } dates = planColumns(plan); }
    else dates = { booking_due_on: fd.get('booking_due_on') || null, preproduction_due_on: fd.get('preproduction_due_on') || null, completion_due_on: fd.get('completion_due_on') || null };
    setBusy(f, true);
    const wht = ctx.fs && 'wht_rate' in ctx.fs ? { wht_applies: !!fd.get('wht_applies'), wht_rate: fd.get('wht_applies') ? (inv.wht_rate || ctx.fs.wht_rate) : null } : {};
    const vat = ctx.fs && 'vat_rate' in ctx.fs ? { vat_applies: !!fd.get('vat_applies'), vat_rate: fd.get('vat_applies') ? (inv.vat_rate || ctx.fs.vat_rate) : null } : {};
    run(() => saveRow(client, 'invoices', { status: fd.get('status'), issued_on: fd.get('issued_on') || today(), ...dates, ...wht, ...vat, expected_wht: num(fd.get('expected_wht')) || 0, commercial_notes: txt(fd.get('commercial_notes')) }, inv.id), 'Invoice saved.'); });
  f?.querySelector('[data-delete]')?.addEventListener('click', async () => { if (await sure('Delete this invoice?', 'It is deleted for good.', 'Delete invoice')) run(async () => { for (const l of ctx.lines) await deleteRow(client, 'invoice_lines', l.id); await deleteRow(client, 'invoices', inv.id); selected = null; }, 'Invoice deleted.'); });
  f?.querySelector('[data-print]')?.addEventListener('click', () => printInvoice(ctx));
  const waFor = () => ({ phone: waNumber(c.phone), text: invoiceMessage({ client: c, company: CONFIG.name, reference: inv.reference, totalText: money(bal(ctx, inv.id).invoice_total, inv.currency) }) });
  host.querySelector('[data-sendpdf]')?.addEventListener('click', () => printInvoice(ctx, { auto: 'share', wa: waFor() }));
  host.querySelector('[data-dlpdf]')?.addEventListener('click', () => printInvoice(ctx, { auto: 'download' }));
  host.querySelector('[data-issued-ok]')?.addEventListener('click', () => { justIssued = null; draw(context); });
  f?.querySelector('[data-link]')?.addEventListener('click', () => { if (inv.status !== 'issued') { notify('Issue the invoice first (record the first payment, or set its status to Issued). Clients cannot see drafts.'); return; }
    whatsappTo(c.phone, `Hello ${c.name || ''}, here is your invoice ${inv.reference} from ${CONFIG.name}, with how to pay and your payment history: ${shareLink('portal', inv.portal_token)}`); });
  f?.querySelector('[data-remind]')?.addEventListener('click', () => { const n = nextStep(inv, bal(ctx, inv.id)); if (!n) { notify('Nothing is due on this invoice.'); return; }
    whatsappTo(c.phone, `Hello ${c.name || ''}, a gentle reminder from ${CONFIG.name}: the ${n.label.toLowerCase()} of ${money(n.amount, inv.currency)} on invoice ${inv.reference}${n.due ? ` is due ${readable(n.due)}` : ' is now due'}. Please use ${inv.reference} as the payment reference. Thank you.`); });

  host.querySelector('[data-editall]')?.addEventListener('click', async () => {
    if (planOf(inv) !== 'staged') { jump('#details-box', true); return; }
    const D = v => (v ? String(v).slice(0, 10) : '');
    const a = await askForm({ title: `Edit ${inv.reference}`, intro: 'Change the dates, tax or notes here. To change items or wording, use the Edit button on each item just below.', submit: 'Save changes', fields: [
      { name: 'issued_on', label: 'Issue date', type: 'date', value: D(inv.issued_on) },
      { name: 'booking_due_on', label: `Booking payment due (${Number(inv.booking_percent)}%)`, type: 'date', value: D(inv.booking_due_on) },
      { name: 'preproduction_due_on', label: `Before production due (${Number(inv.preproduction_percent)}%)`, type: 'date', value: D(inv.preproduction_due_on) },
      { name: 'completion_due_on', label: `Final payment due (${Number(inv.completion_percent)}%)`, type: 'date', value: D(inv.completion_due_on) },
      { name: 'expected_wht', label: 'Expected withholding tax (UGX, optional)', type: 'number', value: String(inv.expected_wht || '') },
      { name: 'commercial_notes', label: 'Internal notes', type: 'textarea', value: inv.commercial_notes || '' }] });
    if (!a) return;
    run(() => saveRow(client, 'invoices', { issued_on: a.issued_on || inv.issued_on || today(), booking_due_on: a.booking_due_on || null, preproduction_due_on: a.preproduction_due_on || null, completion_due_on: a.completion_due_on || null, expected_wht: num(a.expected_wht) || 0, commercial_notes: txt(a.commercial_notes) }, inv.id), 'Invoice updated.');
  });
  const jump = (sel, open) => { const el = host.querySelector(sel); if (!el) return; if (open && el.tagName === 'DETAILS') el.open = true; el.scrollIntoView({ behavior: 'smooth', block: 'start' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600); };
  host.querySelector('[data-edititems]')?.addEventListener('click', () => jump('#items-section'));
  host.querySelector('[data-additem]')?.addEventListener('click', () => jump('#add-item', true));
  host.querySelector('[data-editdetails]')?.addEventListener('click', () => jump('#details-box', true));
  host.querySelector('[data-gopay]')?.addEventListener('click', () => jump('#pay-form'));
  host.querySelector('[data-issue]')?.addEventListener('click', async () => { if (!ctx.lines.length) { notify('Add at least one item first.'); return; } if (await sure('Issue this invoice?', 'It becomes final and the client link will show it. You can undo this until a payment is recorded.', 'Issue invoice')) run(async () => { await saveRow(client, 'invoices', { status: 'issued', issued_on: inv.issued_on || today() }, inv.id); justIssued = inv.id; }, 'Invoice issued.'); });
  host.querySelector('[data-void]')?.addEventListener('click', async () => { const a = await askForm({ title: 'Void this invoice?', intro: 'It stays on record as void and the client link stops showing it.', submit: 'Void invoice', fields: [{ name: 'r', label: 'Reason', required: true }] }); if (!a?.r) return; run(() => saveRow(client, 'invoices', { status: 'void', commercial_notes: [inv.commercial_notes, `Voided ${today()}: ${a.r}`].filter(Boolean).join('\n') }, inv.id), 'Invoice voided.'); });
  host.querySelector('[data-reopen]')?.addEventListener('click', () => run(() => saveRow(client, 'invoices', { status: 'draft' }, inv.id), 'Reopened as a draft.'));
  host.querySelector('[data-openjob]')?.addEventListener('click', () => { openJob(inv.job_id); location.hash = '#jobs'; });
  host.querySelector('[data-openquote]')?.addEventListener('click', () => { openQuote(inv.quote_id); location.hash = '#quotes'; });
  host.querySelector('[data-chgjob]')?.addEventListener('click', async () => { const opts = ctx.jobs.filter(j => j.client_id === inv.client_id).map(j => [j.id, `${j.reference} · ${j.title}`]); if (!opts.length) { notify('This client has no projects yet. Create one from Projects first.'); return; }
    const a = await askForm({ title: 'Which project is this invoice for?', intro: 'Only this client\'s projects are listed.', submit: 'Link project', fields: [{ name: 'j', label: 'Project', type: 'select', options: opts, value: inv.job_id }] }); if (a?.j) run(() => saveRow(client, 'invoices', { job_id: a.j }, inv.id), 'Project linked.'); });
  host.querySelector('[data-chgquote]')?.addEventListener('click', async () => { const opts = [['', 'No quote']].concat((ctx.quotes || []).filter(q => q.client_id === inv.client_id).map(q => [q.id, `${q.reference} · ${q.status}`]));
    const a = await askForm({ title: 'Which quote is this invoice from?', intro: 'Linking only records the connection. It does not copy or change any items.', submit: 'Save link', fields: [{ name: 'q', label: 'Quote', type: 'select', options: opts, value: inv.quote_id || '' }] }); if (a) run(() => saveRow(client, 'invoices', { quote_id: a.q || null }, inv.id), 'Quote link saved.'); });

  const ap = host.querySelector('#add-item .ai');
  if (ap) {
    ai = ai || freshAdd(); const addBtn = ap.querySelector('[data-ai-add]');
    const refreshAdd = () => { const why = linesBlocker(ai.lines, 'invoice'); ap.querySelector('[data-ai-total]').textContent = money(linesTotal(ai.lines)); ap.querySelector('[data-ai-why]').textContent = ai.lines.length ? why : ''; addBtn.disabled = !!why; };
    bindLinesPanel(ap, ctx, ai, { noun: 'invoice', notify, onChange: refreshAdd }); refreshAdd();
    addBtn.addEventListener('click', () => { if (linesBlocker(ai.lines, 'invoice')) return; const picked = ai.lines; ai = null;
      run(async () => { let pos = ctx.lines.reduce((m, l) => Math.max(m, Number(l.position) || 0), ctx.lines.length);
        for (const l of picked) { const r = invoiceRowFromLine(l); await saveRow(client, 'invoice_lines', { invoice_id: inv.id, job_id: inv.job_id, position: ++pos, description: r.description, details: r.details, quantity: r.quantity, unit_price: r.unit_price }, null); } },
        `${picked.length} item${picked.length === 1 ? '' : 's'} added.`); });
  }
  // Reorder, edit, unlock.
  const renumber = async order => { for (let i = 0; i < order.length; i++) await saveRow(client, 'invoice_lines', { position: i + 1 }, order[i].id); };
  host.querySelectorAll('[data-line]').forEach(row => { const idx = ctx.lines.findIndex(l => l.id === row.dataset.line), l = ctx.lines[idx];
    const move = d => { const o = [...ctx.lines]; const [x] = o.splice(idx, 1); o.splice(idx + d, 0, x); run(() => renumber(o)); };
    row.querySelector('[data-up]')?.addEventListener('click', () => idx > 0 && move(-1));
    row.querySelector('[data-down]')?.addEventListener('click', () => idx < ctx.lines.length - 1 && move(1));
    row.querySelector('[data-edit-line]')?.addEventListener('click', async () => {
      const a = await askForm({ title: `Edit item ${idx + 1}`, submit: 'Save', fields: [...(ctx.services?.length ? [packageField(ctx.services, { name: 'd', details: 'det', price: 'p' })] : []), { name: 'd', label: 'Item name (the package title)', type: 'textarea', value: l.description, required: true }, { name: 'det', label: 'What the client gets (one thing per line)', type: 'textarea', value: l.details || '' }, { name: 'q', label: 'Quantity', type: 'number', min: 0, value: String(Number(l.quantity)), required: true }, ...(owner ? [{ name: 'p', label: `Unit price (${inv.currency})`, type: 'number', min: 0, value: String(Number(l.unit_price)), required: true }] : []), { name: 'pos', label: 'Position in the list (1 = top)', type: 'number', min: 1, value: String(idx + 1) }, ...(owner ? [{ name: 'sp', type: 'checkbox', label: 'Also save this to my packages, so I can pick it next time' }] : [])] });
      if (!a) return; { const msg = privacyWarning(privateNameHits([a.d, a.det], ctx.privateNames)); if (msg) notify(msg); }
      const q = num(a.q), pr = owner ? num(a.p) : Number(l.unit_price); if (!q || q <= 0 || pr == null || pr < 0) { notify('Check the quantity and price.'); return; }
      run(async () => { if (a.sp) { const r = await savePackage((t, v) => saveRow(client, t, v, null), ctx.services || [], { name: a.d, details: a.det, price: pr }); if (r === 'exists') notify('That name is already in your packages, so it was not saved again.'); } await saveRow(client, 'invoice_lines', { description: a.d.trim(), details: (a.det || '').trim() || null, quantity: q, unit_price: pr }, l.id); const to = Math.min(ctx.lines.length, Math.max(1, num(a.pos) || idx + 1)) - 1; if (to !== idx) { const o = [...ctx.lines]; const [x] = o.splice(idx, 1); o.splice(to, 0, x); await renumber(o); } }, 'Item updated.'); }); });
  host.querySelector('[data-redraft]')?.addEventListener('click', async () => { if (await sure('Unlock this invoice?', 'The client page shows it again only after you issue it.', 'Unlock')) run(() => saveRow(client, 'invoices', { status: 'draft' }, inv.id), 'Unlocked. Edit the items, then set it back to Issued.'); });
  host.querySelectorAll('[data-line] [data-del-line]').forEach(b => b.addEventListener('click', async () => { if (await sure('Remove this item?', '', 'Remove')) run(() => deleteRow(client, 'invoice_lines', b.closest('[data-line]').dataset.line), 'Item removed.'); }));

  const pf = host.querySelector('#pay-form');
  if (pf) { const calc = () => { const amt = num(pf.elements.amount.value) || 0, note = pf.querySelector('[data-whtnote]');
      if (pf.elements.wht6.checked) { const rate = inv.wht_applies ? Number(inv.wht_rate) : 6, w = whtFromCash(amt, rate, inv.vat_applies ? inv.vat_rate : 0); pf.elements.wht_withheld.value = w; note.textContent = `Client paid ${money(amt, inv.currency)} in cash and withheld ${money(w, inv.currency)} (${rate}% of the amount${inv.vat_applies ? ' before VAT' : ''}). Together they clear ${money(amt + w, inv.currency)} of the invoice.`; }
      else note.textContent = (num(pf.elements.wht_withheld.value) || 0) ? `Cash ${money(amt, inv.currency)} + WHT ${money(num(pf.elements.wht_withheld.value), inv.currency)} = ${money(amt + num(pf.elements.wht_withheld.value), inv.currency)} cleared.` : ''; };
    pf.elements.wht6.addEventListener('change', calc); pf.elements.amount.addEventListener('input', calc); pf.elements.wht_withheld.addEventListener('input', () => { pf.elements.wht6.checked = false; calc(); }); }
  pf?.addEventListener('submit', async ev => {
    ev.preventDefault(); const fd = new FormData(pf);
    const p = { invoice_id: inv.id, currency: inv.currency, amount: num(fd.get('amount')) || 0, wht_withheld: num(fd.get('wht_withheld')) || 0, wht_certificate_number: txt(fd.get('wht_certificate_number')), method: fd.get('method'), paid_at: new Date(fd.get('paid_on') + 'T12:00:00+03:00').toISOString(), transaction_reference: txt(fd.get('transaction_reference')) };
    if (p.amount + p.wht_withheld <= 0) { notify('Enter the amount received.'); return; }
    if (p.amount + p.wht_withheld > Number(bal(ctx, inv.id).balance_due) + 0.5) { notify(`That is more than the balance due (${money(bal(ctx, inv.id).balance_due, inv.currency)}). Check the amount.`); return; }
    setBusy(pf, true);
    run(async () => {
      const saved = await insertWithRef(client, 'payments', 'receipt_number', 'SMR', p);
      if (inv.status === 'draft') await saveRow(client, 'invoices', { status: 'issued' }, inv.id);
      const job = ctx.jobs.find(j => j.id === inv.job_id);
      if (job && ['Enquiry', 'Quoted'].includes(job.stage)) await saveRow(client, 'jobs', { stage: 'Confirmed', booking_evidence_type: 'deposit', booking_confirmed_at: new Date().toISOString() }, job.id);
      notify(`Payment recorded. Receipt ${saved.receipt_number}${job && ['Enquiry', 'Quoted'].includes(job.stage) ? '. The project is now confirmed.' : '.'}`);
    });
  });
  host.querySelectorAll('[data-pay]').forEach(row => {
    const p = ctx.payments.find(x => x.id === row.dataset.pay);
    row.querySelector('[data-receipt]')?.addEventListener('click', () => printReceipt(ctx, p));
    row.querySelector('[data-sendrec]')?.addEventListener('click', () => { const inv = ctx.inv, c = ctx.clients.find(x => x.id === inv.client_id) || {}; if (!c.phone) { alert('Add the client phone number first.'); return; } whatsappTo(c.phone, `Hello ${(c.name || '').split(' ')[0]}, thank you. We have received ${money(p.amount, inv.currency)} for invoice ${inv.reference}. Your receipt ${p.receipt_number} is ready${inv.portal_token ? `, together with your balance and every receipt, here: ${shareLink('portal', inv.portal_token)}` : '.'}\nSembule Media`); });
    row.querySelector('[data-void]')?.addEventListener('click', async () => { const a = await askForm({ title: 'Void this payment', submit: 'Void payment', fields: [{ name: 'reason', label: 'Reason', required: true, hint: 'For example: bounced, or entered twice.' }] }); const reason = a?.reason; if (reason) run(() => saveRow(client, 'payments', { voided_at: new Date().toISOString(), void_reason: reason.trim() }, p.id), 'Payment voided.'); });
  });
}
let pending = null;
export async function mountInvoices(context) { if (pending) { selected = pending; filter = 'all'; pending = null; } else { filter = 'open'; selected = null; } await draw(context); }
export function openInvoice(id) { pending = id; }
