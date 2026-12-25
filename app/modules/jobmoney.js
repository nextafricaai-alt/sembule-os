// Projects > Money tab. Money in, money out, and (owner only) net profit for one project.
import { saveRow, deleteRow } from '../data.js';
import { canViewMoney } from '../roles.js';
import { withTimeout } from '../utils.js';
import { e, field, selectField } from './records.js';
import { openInvoice } from './invoices.js';
import { billingBlock, bindBilling, loadBilling } from './jobbilling.js';
import { loadBuckets, loadDistributions, splitProfit, ICON } from './bucketsplit.js';
import { askForm } from '../refs.js';
import { jobMoneyFor, loadVatLines } from './jobprofit.js';
import { depositPrompt } from './moneymath.js';
import { depositMessage, hasPhone } from './docshare.js';
import { splitSection, bindSplit, loadSplits, splitState, LOCK_MESSAGE } from './jobsplit.js';
import { whtFromCash, splitBlockers } from './moneymath.js';
import { money, num, txt, today, readable, insertWithRef, financeSettings, whatsappTo, shareLink } from '../refs.js';
import { nextAction, moneyStatus, QUOTE_FOLLOW_UP_DAYS } from './nextaction.js';
import { paymentReminderMessage, quoteFollowUpMessage } from './docshare.js';

const METHOD = [['mtn_momo', 'MTN MoMo'], ['airtel_money', 'Airtel Money'], ['bank', 'Bank'], ['cash', 'Cash']];
const METHOD_LABEL = Object.fromEntries(METHOD);
const sure = (title, intro, submit) => askForm({ title, intro, fields: [], submit });
const q = async (client, table, col, val, order) => { let r = client.from(table).select('*').eq(col, val); if (order) r = r.order(order); const { data, error } = await withTimeout(r); if (error) throw new Error(error.message); return data || []; };

export async function loadMoney(client, jobId, job) {
  const [invoices, bals, expenses] = await Promise.all([q(client, 'invoices', 'job_id', jobId, 'issued_on'), q(client, 'invoice_balances', 'job_id', jobId), q(client, 'expenses', 'job_id', jobId, 'incurred_on')]);
  let payments = [];
  if (invoices.length) { const { data, error } = await withTimeout(client.from('payments').select('*').in('invoice_id', invoices.map(i => i.id)).order('paid_at', { ascending: false })); if (error) throw new Error(error.message); payments = data || []; }
  const [bk, dists, splits, vatLines, fs] = await Promise.all([loadBuckets(client), loadDistributions(client, jobId), loadSplits(client, jobId), loadVatLines(client, jobId), financeSettings(client).catch(() => ({}))]);
  const billing = job ? await loadBilling(client, job) : { lines: [], quotes: [] };
  return { billing, invoices, bals, expenses, payments, buckets: bk.buckets, bucketsReady: bk.ready, dists, splits, vatLines, fs };
}

// "No deposit yet. Ask for one": a visible prompt that never blocks anything. Money roles only (the amount is money).
const depositFor = ctx => { const m = ctx.money; if (!m || !canViewMoney(ctx.identity.role)) return null; return depositPrompt({ stage: ctx.job.stage, invoices: m.invoices, balances: Object.fromEntries(m.bals.map(b => [b.invoice_id, b])), percent: m.fs && m.fs.booking_percent }); };
export function depositBanner(ctx) {
  const p = depositFor(ctx); if (!p) return '';
  const c = ctx.clients.find(x => x.id === ctx.job.client_id) || {};
  return `<div class="deposit-prompt" data-deposit-prompt role="status"><div><b>No deposit yet. Ask for one.</b><small>Nothing has been paid and no deposit was set. The suggested deposit is ${money(p.amount)} (${p.percent}%, a placeholder pending Tony). You can carry on without one.</small></div>${hasPhone(c) ? `<button type="button" class="button primary" data-ask-deposit>Ask for ${money(p.amount)} on WhatsApp</button>` : '<span class="muted small-note">Add the client\'s phone number to message them.</span>'}</div>`;
}

const daysSince = iso => iso ? Math.max(0, Math.floor((Date.now() - new Date(String(iso).slice(0, 10) + 'T00:00:00+03:00')) / 864e5)) : 0;
const partnerOfFn = ctx => pp => (ctx.crew.find(c => c.id === (ctx.crewRows.find(r => r.id === pp.job_crew_id) || {}).crew_id)?.skills || []).includes('Partner company');
const crewName = (ctx, p) => ctx.crew.find(c => c.id === (ctx.crewRows.find(r => r.id === p.job_crew_id) || {}).crew_id)?.name || 'Crew';
// The one next step for this project (see nextaction.js). Money roles get money steps; the production lead only ever gets stage steps.
export function actionFor(ctx) {
  const j = ctx.job, m = ctx.money, mon = canViewMoney(ctx.identity.role) && !!m;
  const costs = { complete: !!j.costs_complete_at };
  if (!mon) return nextAction(j, null, null, [], costs, { migrated: false, locked: false, ready: false });
  const qs = (m.billing?.quotes || []).filter(q => q.job_id === j.id), q = qs.find(x => x.status === 'accepted') || qs.find(x => x.status === 'sent') || qs[0] || null;
  const bal = id => m.bals.find(b => b.invoice_id === id) || {};
  const invoice = m.invoices.filter(i => i.status !== 'void' && i.currency === 'UGX').map(i => ({ id: i.id, reference: i.reference, status: i.status, total: Number(bal(i.id).invoice_total || 0), received: Number(bal(i.id).received || 0) + Number(bal(i.id).wht_withheld || 0), due: Number(bal(i.id).balance_due || 0) }));
  const crew = ctx.pay.filter(p => (p.currency || 'UGX') === 'UGX').map(p => ({ id: p.id, name: crewName(ctx, p).split(/\s+/)[0], owed: Math.max(0, Number(p.agreed_amount || 0) - Number(p.paid_amount || 0)) })).filter(p => p.owed > 0.5);
  const st = splitState({ job: j, splits: m.splits, dists: m.dists });
  let ready = false;
  if (st.migrated && !st.locked && ctx.identity.role === 'owner') {
    const jm = jobMoneyFor(j.id, { invoices: m.invoices, balances: m.bals, expenses: m.expenses, crewPay: ctx.pay, vatLines: m.vatLines }, partnerOfFn(ctx));
    ready = splitBlockers({ bucketsReady: m.bucketsReady, stage: j.stage, hasIssued: jm.hasIssued, owed: jm.owed, teamPaid: jm.teamPaid, costsComplete: !!j.costs_complete_at, profit: jm.profitSoFar }).length === 0;
  }
  return nextAction(j, q ? { id: q.id, reference: q.reference, status: q.status, daysSent: daysSince(q.issued_on) } : null, invoice, crew, costs, { migrated: st.migrated, locked: st.locked, ready });
}
const clientOf = ctx => ctx.clients.find(x => x.id === ctx.job.client_id) || {};
// One way to remind a client about money owed: opens a prepared WhatsApp message. A person taps send.
export function remindClient(ctx, invoiceId, notify) {
  const m = ctx.money, c = clientOf(ctx), bal = id => m.bals.find(b => b.invoice_id === id) || {};
  const inv = m.invoices.find(i => i.id === invoiceId) || m.invoices.find(i => i.status === 'issued' && Number(bal(i.id).balance_due) > 0.5);
  if (!inv) { notify('Nothing is owed on this project.'); return; }
  if (!hasPhone(c)) { notify('Add the client\'s phone number first, then you can message them.'); return; }
  whatsappTo(c.phone, paymentReminderMessage({ client: c, reference: inv.reference, amountText: money(bal(inv.id).balance_due, inv.currency), link: shareLink('portal', inv.portal_token) }));
}
export function remindQuote(ctx, quoteId, notify) {
  const q = (ctx.money.billing?.quotes || []).find(x => x.id === quoteId), c = clientOf(ctx);
  if (!q) { notify('That quote was not found.'); return; }
  if (!hasPhone(c)) { notify('Add the client\'s phone number first, then you can message them.'); return; }
  whatsappTo(c.phone, quoteFollowUpMessage({ client: c, reference: q.reference, link: shareLink('portal', q.portal_token) }));
}

export function moneyTab(ctx) {
  const m = ctx.money, owner = ctx.identity.role === 'owner', cur = 'UGX';
  const live = m.invoices.filter(i => i.status !== 'void' && i.currency === cur);
  const bal = id => m.bals.find(b => b.invoice_id === id) || {};
  const invoiced = live.reduce((s, i) => s + Number(bal(i.id).invoice_total || 0), 0);
  const received = live.reduce((s, i) => s + Number(bal(i.id).received || 0) + Number(bal(i.id).wht_withheld || 0), 0);
  const whtHeld = live.reduce((s, i) => s + Number(bal(i.id).wht_withheld || 0), 0);
  const due = Math.max(0, invoiced - received), pct = invoiced > 0 ? Math.min(100, Math.round(received / invoiced * 100)) : 0;
  const crewCost = ctx.pay.filter(p => p.currency === cur).reduce((s, p) => s + Number(p.agreed_amount || 0), 0);
  const crewPaid = ctx.pay.filter(p => p.currency === cur).reduce((s, p) => s + Number(p.paid_amount || 0), 0);
  const otherCost = m.expenses.filter(x => x.currency === cur).reduce((s, x) => s + Number(x.amount || 0), 0);
  const partnerOf = pp => (ctx.crew.find(c => c.id === (ctx.crewRows.find(r => r.id === pp.job_crew_id) || {}).crew_id)?.skills || []).includes('Partner company');
  const partnerCost = ctx.pay.filter(p => p.currency === cur && partnerOf(p)).reduce((s, p) => s + Number(p.agreed_amount || 0), 0);
  // ONE profit function (moneymath.jobMoney): money received net of tax withheld, minus all job costs. Subcontractor costs are deducted like any other cost.
  const jm = jobMoneyFor(ctx.job.id, { invoices: m.invoices, balances: m.bals, expenses: m.expenses, crewPay: ctx.pay, vatLines: m.vatLines }, partnerOf);
  const cost = jm.costs.total, profit = jm.profitWhenPaid, margin = jm.invoiced > 0 ? Math.round(profit / jm.invoiced * 100) : 0;
  const locked = splitState({ job: ctx.job, splits: m.splits, dists: m.dists }).locked;
  const issued = live.filter(i => i.status === 'issued');
  const who = id => ctx.crew.find(c => c.id === (ctx.crewRows.find(r => r.id === id) || {}).crew_id)?.name || 'Crew';
  const payable = live.filter(i => i.status !== 'void');
  const cashIn = live.reduce((s, i) => s + Number(bal(i.id).received || 0), 0), expWht = live.reduce((s, i) => s + Number(i.expected_wht || 0), 0);
  const cashInHand = cashIn - crewPaid - otherCost, willKeep = jm.profitWhenPaid;
  const crewOwed = ctx.pay.filter(p => p.currency === cur).reduce((s, p) => s + Math.max(0, Number(p.agreed_amount || 0) - Number(p.paid_amount || 0)), 0);
  const ms = moneyStatus(profit, jm.invoiced), verdict = [{ healthy: 'good', tight: 'tight', loss: 'bad', none: 'none' }[ms.tone], ms.label];
  const owedPeople = ctx.pay.filter(p => (p.currency || 'UGX') === cur && Number(p.agreed_amount) - Number(p.paid_amount) > 0.5), firstOwed = owedPeople[0];
  const issuedDue = live.some(i => i.status === 'issued' && Number(bal(i.id).balance_due) > 0.5);
  const glance = `<section class="panel money-glance"><div class="mg-head"><p class="eyebrow">💰 MONEY AT A GLANCE</p></div>
    ${owner && invoiced > 0 ? `<div class="mg-check ${verdict[0]}" data-money-status="${ms.tone}"><div><small>${verdict[1]} · PROFIT CHECK</small><span>Price ${money(jm.invoiced)} · Team −${money(crewCost)} · Costs −${money(otherCost)}</span></div><strong>You keep ${money(profit)} (${margin}%)</strong></div>` : ''}
    <div class="mg-tiles"><div class="mg-tile good"><small>CASH IN HAND NOW</small><strong>${money(cashInHand)}</strong><span>received, minus team pay and costs already paid out</span></div>
      ${owner ? `<div class="mg-tile"><small>WHEN FULLY PAID, YOU KEEP</small><strong>${money(willKeep)}</strong><span>${invoiced > 0 ? Math.round(willKeep / invoiced * 100) : 0}% of ${money(invoiced)}${Math.max(whtHeld, expWht) > 0 ? ' after tax withheld' : ''}</span></div>` : ''}</div>
    <div class="mg-row act" data-row-client><div><strong>👤 Client still owes</strong><small>${money(received)} received of ${money(invoiced)}</small></div><div class="mg-act">${due > 0.5 ? `<strong class="warn">${money(due)}</strong>${issuedDue ? '<button type="button" class="button primary small" data-remind-client>Remind</button>' : ''}` : '<strong class="good">✓ clear</strong>'}</div></div>
    <div class="mg-row act" data-row-team><div><strong>👥 Team still owed</strong><small>${firstOwed ? (owedPeople.length > 1 ? `${owedPeople.length} people waiting` : 'Pay them in the list below') : 'Everyone is paid'}</small></div><div class="mg-act">${crewOwed > 0.5 ? `<strong class="warn">${money(crewOwed)}</strong>${firstOwed ? `<button type="button" class="button primary small" data-pay-first="${firstOwed.id}">Pay ${e(crewName(ctx, firstOwed).split(/\s+/)[0])}</button>` : ''}` : '<strong class="good">✓ clear</strong>'}</div></div>
    <div class="mg-row"><div><strong>🧾 Costs on this job</strong><small>${m.expenses.length ? m.expenses.length + ' recorded' : 'None recorded'}</small></div><strong>${money(otherCost)}</strong></div></section>`;
  const initials = n => String(n || '?').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
  const teamRows = ctx.pay.map(p => { const x = ctx.crewRows.find(r => r.id === p.job_crew_id) || {}, c = ctx.crew.find(c0 => c0.id === x.crew_id) || {}, b = Math.max(0, Number(p.agreed_amount) - Number(p.paid_amount)), isP = (c.skills || []).includes('Partner company');
    return `<div class="tp-row${b <= 0.5 ? ' paid' : ''}" data-cp="${p.id}"><div class="tp-who"><span class="tp-av">${e(initials(c.name))}</span><div><strong>${e(c.name || 'Crew')}</strong><small>${e(x.role || '')}${isP ? ' · Partner company' : ''}</small></div></div>
     <div class="tp-amt"><strong>${money(p.agreed_amount, p.currency)}</strong>${Number(p.paid_amount) > 0 ? `<small class="good">Paid ${money(p.paid_amount, p.currency)}${p.paid_at ? ' · ' + readable(p.paid_at) : ''}</small>` : '<small>Agreed</small>'}</div>
     <div class="tp-act">${b > 0.5 ? `<select data-tmethod aria-label="How you pay">${METHOD.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select><button type="button" class="button primary small" data-tpay>Pay ${money(b, p.currency)}</button><button type="button" class="button secondary small" data-tpart>Pay part</button>` : '<em class="tp-done">✓ Paid</em>'}${Number(p.paid_amount) > 0 ? '<button type="button" class="button secondary small tp-slip" data-treceipt>📄 Payslip</button><button type="button" class="text-button danger-text" data-tundo>Undo</button>' : ''}</div></div>`; }).join('');
  const sec = (n, icon, title, sub, body) => `<section class="panel money-sec"><div class="panel-heading"><div><p class="eyebrow">STEP ${n}</p><h2>${icon} ${e(title)}</h2>${sub ? `<small class="muted">${e(sub)}</small>` : ''}</div></div><div class="money-body">${body}</div></section>`;

  const s1 = sec(1, '📥', 'Money in', 'Every shilling that has come in for this project',
   `<div class="money-big"><div><small>RECEIVED</small><strong>${money(received)}</strong><span>of ${money(invoiced)} invoiced</span></div><div class="r"><small>STILL DUE FROM CLIENT</small><strong class="${due > 0 ? 'warn' : 'good'}">${money(due)}</strong></div></div>
    <div class="rbar"><i style="width:${pct}%"></i></div><p class="muted small-note">${pct}% collected</p>
    ${billingBlock(ctx)}
    ${payable.length ? `<form id="pay-form" class="record-form line-form"><div class="form-title span-2"><p class="eyebrow">RECORD A DEPOSIT OR PAYMENT RECEIVED</p></div>
      ${payable.length > 1 ? selectField('invoice_id', 'Invoice', payable[0].id, payable.map(i => [i.id, `${i.reference} · due ${money(bal(i.id).balance_due)}`])) : `<input type="hidden" name="invoice_id" value="${payable[0].id}">`}
      ${field('amount', 'Amount received (UGX)', '', { type: 'number', required: true, extra: 'min="0" step="1"' })}${selectField('method', 'How was it paid?', 'mtn_momo', METHOD)}
      ${field('paid_on', 'Date received', today(), { type: 'date', required: true })}${field('transaction_reference', 'Transaction reference or note', '')}
      <label class="check-label span-2"><input type="checkbox" name="wht" ${payable.some(i => i.wht_applies) ? 'checked' : ''}> Client withheld tax (WHT ${Number((payable.find(i => i.wht_applies) || {}).wht_rate || 6)}%). They paid the rest in cash.</label>
      <div class="form-actions span-2"><button class="button primary" type="submit">Record payment</button></div></form>` : ''}
    ${m.payments.length ? `<h3 class="money-h">🧾 Payment history</h3><div class="table-wrap flat"><table class="data-table"><thead><tr><th>Receipt</th><th>Date</th><th>Method</th><th class="num">Amount</th></tr></thead><tbody>${m.payments.map(p => `<tr${p.voided_at ? ' class="voided"' : ''}><td>${e(p.receipt_number)}${p.voided_at ? '<small>Voided</small>' : ''}</td><td>${readable(p.paid_at)}</td><td>${e(METHOD_LABEL[p.method] || p.method)}</td><td class="num">${money(p.amount, p.currency)}</td></tr>`).join('')}</tbody></table></div><p class="muted small-note">Void a payment or print a receipt from Invoices.</p>` : ''}`);

  const s2 = sec(2, '📤', 'Money out', 'Team pay and costs charged to this project',
   `<div class="money-big"><div><small>TOTAL COST SO FAR</small><strong>${money(cost)}</strong><span>${money(crewPaid)} of team pay already paid</span></div></div>
    <h3 class="money-h">👥 The team on this job</h3>${ctx.pay.length ? `<div class="tp-list">${teamRows}</div><p class="muted small-note">Pay sends nothing. Send the money first (MoMo, bank or cash), then press Pay to record it. Agree pay on the Team tab.</p>` : '<p class="muted small-note">No team pay agreed yet. Add people and their pay on the Team tab.</p>'}
    <h3 class="money-h">Other costs (fuel, generator hire, transport, meals)</h3>${m.expenses.length ? `<div class="table-wrap flat"><table class="data-table"><thead><tr><th>Cost</th><th>Date</th><th class="num">Amount</th><th></th></tr></thead><tbody>${m.expenses.map(x => `<tr data-exp="${x.id}"><td><strong>${e(x.description)}</strong><small>${x.category === 'subcontractor' ? '🔒 Subcontractor (private)' : e(x.category)}${x.supplier ? ' · ' + e(x.supplier) : ''}</small></td><td>${readable(x.incurred_on)}</td><td class="num">${money(x.amount, x.currency)}</td><td class="row-actions"><button type="button" class="text-button danger-text" data-expdel>Remove</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted small-note">Nothing added yet.</p>'}
    <form id="exp-form" class="record-form line-form"><div class="form-title span-2"><p class="eyebrow">ADD A COST</p></div>
      ${selectField('category', 'Type', 'transport', [['transport', 'Transport and fuel'], ['equipment_hire', 'Equipment hire'], ['subcontractor', 'Subcontractor (private)'], ['generator', 'Generator and power'], ['internet', 'Internet and data'], ['meals', 'Meals and refreshments'], ['accommodation', 'Accommodation'], ['consumables', 'Consumables (cards, batteries, tape)'], ['other', 'Other']])}${field('supplier', 'Paid to (a subcontractor name stays private)', '')}${field('description', 'What was it for?', '', { required: true })}<p class="span-2 muted small-note" data-sub-note hidden>Subcontractor costs come off the profit like any other cost. They are private: they never appear on a quote, invoice, PDF or the client page.</p>
      ${field('amount', 'Amount (UGX)', '', { type: 'number', required: true, extra: 'min="0" step="1"' })}${field('incurred_on', 'Date', today(), { type: 'date', required: true })}
      <div class="form-actions span-2"><button class="button primary" type="submit">Add cost</button></div></form>`);

  const s3 = owner ? sec(3, '🏁', 'Net profit', 'Money received minus every job cost',
   `<div class="money-big profit ${jm.profitSoFar < 0 ? 'loss' : ''}"><div><small>PROFIT ON MONEY RECEIVED SO FAR</small><strong>${money(jm.profitSoFar)}</strong><span>${invoiced > 0 ? `When fully paid: ${money(jm.profitWhenPaid)} (${margin}% of what you invoiced)` : 'Invoice the project to see profit'}</span></div></div>
    ${invoiced > 0 && jm.profitWhenPaid <= 0 ? `<p class="alert red"><b>This project costs ${money(-jm.profitWhenPaid)} more than it brings in.</b>Check the invoice and the costs above. A job with no profit cannot be split.</p>` : ''}
    <div class="table-wrap flat"><table class="data-table"><tbody><tr><td>Invoiced${jm.vatTotal ? ' (without VAT)' : ''}</td><td class="num">${money(jm.invoiced)}</td></tr>${jm.vatTotal ? `<tr><td>VAT charged: collected for the taxman, <b>not profit</b> (${money(jm.vatCollected)} collected so far)</td><td class="num">${money(jm.vatTotal)}</td></tr>` : ''}<tr><td>Money received (cash)</td><td class="num">${money(jm.cash)}</td></tr><tr><td>Team pay</td><td class="num">− ${money(jm.costs.team)}</td></tr>${jm.costs.subcontractor ? `<tr><td>Subcontractors (private)</td><td class="num">− ${money(jm.costs.subcontractor)}</td></tr>` : ''}<tr><td>Other costs</td><td class="num">− ${money(jm.costs.other)}</td></tr></tbody><tfoot><tr><td><strong>Profit so far</strong></td><td class="num"><strong>${money(jm.profitSoFar)}</strong></td></tr><tr><td>Tax credit held by the client for URA (not spendable)</td><td class="num">${money(jm.taxCredit)}</td></tr></tfoot></table></div>
    <p class="muted small-note">Tax the client withheld is shown on its own as a tax credit. It is not cash and is never part of the profit that gets shared. Cash actually in hand so far: ${money(cashInHand)}. Only the owner sees this section. Subcontractor costs never appear on any client document.</p>`) : `<section class="panel money-sec"><div class="money-body"><p class="muted">🔒 Net profit is private to the owner.</p></div></section>`;
  const s4 = owner ? splitSection(ctx, jm) : '';
  const lockBanner = locked ? `<p class="alert amber" data-lock-banner><b>🔒 ${e(LOCK_MESSAGE)}</b></p>` : '';
  return `<div class="money-tab">${lockBanner}${glance}${s1}${s2}${s3}${s4}</div>`;
}

export function bindMoney(ctx, host, client, notify, run) {
  bindBilling(ctx, host, client, notify, run);
  const j = ctx.job; if (!j || !ctx.money) return;
  const pf = host.querySelector('#pay-form');
  pf?.addEventListener('submit', async ev => { ev.preventDefault(); const fd = new FormData(pf);
    const inv = ctx.money.invoices.find(i => i.id === fd.get('invoice_id')); if (!inv) { notify('Choose an invoice.'); return; }
    const amount = num(fd.get('amount')) || 0; if (amount <= 0) { notify('Enter the amount received.'); return; }
    const bal = ctx.money.bals.find(b => b.invoice_id === inv.id) || {};
    if (amount > Number(bal.balance_due || 0) + 0.5 && !await sure('More than the balance due', 'This is more than the balance due. Record it anyway?', 'Record anyway')) return;
    const p = { invoice_id: inv.id, currency: inv.currency, amount, wht_withheld: fd.get('wht') ? whtFromCash(amount, Number(inv.wht_rate || 6), inv.vat_applies ? inv.vat_rate : 0) : 0, method: fd.get('method'), paid_at: new Date(fd.get('paid_on') + 'T12:00:00+03:00').toISOString(), transaction_reference: txt(fd.get('transaction_reference')) };
    run(async () => {
      const saved = await insertWithRef(client, 'payments', 'receipt_number', 'SMR', p);
      if (inv.status === 'draft') await saveRow(client, 'invoices', { status: 'issued' }, inv.id);
      if (['Enquiry', 'Quoted'].includes(j.stage)) await saveRow(client, 'jobs', { stage: 'Confirmed', booking_evidence_type: 'deposit', booking_confirmed_at: new Date().toISOString() }, j.id);
      notify(`Payment recorded. Receipt ${saved.receipt_number}.`);
    });
  });
  host.querySelector('[data-newinv]')?.addEventListener('click', () => run(async () => {
    const inv = await insertWithRef(client, 'invoices', 'reference', 'SMI', { job_id: j.id, client_id: j.client_id, currency: 'UGX', status: 'draft' });
    openInvoice(inv.id); location.hash = '#invoices';
  }, 'Draft invoice created. Add the items, then issue it.'));
  host.querySelectorAll('[data-openinv]').forEach(a => a.addEventListener('click', ev => { ev.preventDefault(); openInvoice(a.dataset.openinv); location.hash = '#invoices'; }));
  bindSplit(ctx, host, client, notify, run);
  host.querySelector('[data-remind-client]')?.addEventListener('click', () => remindClient(ctx, null, notify));
  host.querySelector('[data-pay-first]')?.addEventListener('click', ev => host.querySelector(`.tp-row[data-cp="${ev.currentTarget.dataset.payFirst}"] [data-tpay]`)?.click());
  host.querySelector('[data-ask-deposit]')?.addEventListener('click', () => { const p = depositFor(ctx), c = ctx.clients.find(x => x.id === j.client_id) || {}; if (!p) return; whatsappTo(c.phone, depositMessage({ client: c, projectTitle: j.title, amountText: money(p.amount), percent: p.percent })); });
  host.querySelectorAll('.tp-row[data-cp]').forEach(row => {
    const x = ctx.pay.find(p => p.id === row.dataset.cp); if (!x) return;
    const link = ctx.crewRows.find(r => r.id === x.job_crew_id) || {}, person = ctx.crew.find(c => c.id === link.crew_id) || {};
    const record = async (amt, method) => {
      const left = Number(x.agreed_amount) - Number(x.paid_amount);
      if (!(amt > 0)) { notify('Enter the amount paid.'); return; }
      if (amt > left + 0.5) { notify(`That is more than the ${money(left, x.currency)} still owed. Raise the agreed pay on the Team tab first.`); return; }
      if (!await sure('Record this payment?', `${money(amt, x.currency)} paid to ${person.name || 'this person'} by ${METHOD_LABEL[method]}. This only records the payment. Send the money first.`, 'Record payment')) return;
      run(() => saveRow(client, 'crew_pay', { paid_amount: Number(x.paid_amount) + amt, paid_at: new Date().toISOString(), payment_reference: [x.payment_reference, `${money(amt, x.currency)} ${METHOD_LABEL[method]} @${today()}`].filter(Boolean).join(' · ') }, x.id), `Payment to ${person.name || 'crew'} recorded. Tap Payslip to save it as a PDF or send it.`);
    };
    const method = () => row.querySelector('[data-tmethod]')?.value || 'mtn_momo';
    row.querySelector('[data-tpay]')?.addEventListener('click', () => record(Number(x.agreed_amount) - Number(x.paid_amount), method()));
    row.querySelector('[data-tpart]')?.addEventListener('click', async () => { const a = await askForm({ title: `Pay part to ${person.name || 'crew'}`, intro: `Still owed ${money(Number(x.agreed_amount) - Number(x.paid_amount), x.currency)}`, submit: 'Continue', fields: [{ name: 'amt', label: `Amount paid now (${x.currency})`, type: 'number', min: 0, required: true }] }); if (a) record(num(a.amt) || 0, method()); });
    row.querySelector('[data-treceipt]')?.addEventListener('click', async () => { const { printCrewSlip } = await import('./teampay.js'); printCrewSlip(person, { p: x, r: link, j }, notify); });
    row.querySelector('[data-tundo]')?.addEventListener('click', async () => {
      const segs = String(x.payment_reference || '').split(' · ').filter(Boolean), last = segs[segs.length - 1] || '', m = /([\d,]+(?:\.\d+)?)/.exec(last), amt = m ? Number(m[1].replace(/,/g, '')) : 0;
      if (!amt) { notify('I could not read the last payment. Fix it from Pay the team.'); return; }
      if (!await sure('Undo the last payment?', `${person.name || 'This person'}: ${last}. This removes ${money(amt, x.currency)} from what they were paid. It does not move any money.`, 'Undo payment')) return;
      const rest = segs.slice(0, -1), prevOn = /@(\d{4}-\d{2}-\d{2})/.exec(rest[rest.length - 1] || '');
      run(() => saveRow(client, 'crew_pay', { paid_amount: Math.max(0, Number(x.paid_amount) - amt), paid_at: rest.length && prevOn ? new Date(prevOn[1] + 'T12:00:00+03:00').toISOString() : null, payment_reference: rest.length ? rest.join(' · ') : null }, x.id), 'Last payment undone.');
    });
  });
  const ef = host.querySelector('#exp-form');
  ef?.querySelector('[name=category]')?.addEventListener('change', ev => { ef.querySelector('[data-sub-note]').hidden = ev.target.value !== 'subcontractor'; });
  ef?.addEventListener('submit', ev => { ev.preventDefault(); const fd = new FormData(ef); const amount = num(fd.get('amount')) || 0; if (amount <= 0) { notify('Enter the amount.'); return; }
    run(() => saveRow(client, 'expenses', { job_id: j.id, category: fd.get('category'), description: String(fd.get('description')).trim(), supplier: txt(fd.get('supplier')), amount, currency: 'UGX', incurred_on: fd.get('incurred_on') }), 'Cost added.'); });
  host.querySelectorAll('[data-exp] [data-expdel]').forEach(b => b.addEventListener('click', async () => { if (await sure('Remove this cost?', '', 'Remove')) run(() => deleteRow(client, 'expenses', b.closest('[data-exp]').dataset.exp), 'Cost removed.'); }));
}
