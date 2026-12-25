// Pure money sums, no screen code, so plain Node tests run the same code the app runs.
// Money is recorded, never moved. UGX has no cents: whole shillings for prices and withholding tax.
// The booking/balance functions mirror the database view public.invoice_balances exactly (migrations/000_baseline).
const n = v => (v === '' || v == null || isNaN(Number(v))) ? 0 : Number(v);
export const round2 = v => Math.round((n(v) + Number.EPSILON) * 100) / 100;
export const wholeShillings = v => Math.round(n(v));

// quote_lines.line_total in the database: quantity x days x unit price, rounded to 2 decimals.
export const quoteLineTotal = ({ quantity, days, unit_price }) => round2(n(quantity) * n(days) * n(unit_price));
export const quoteTotal = lines => round2(lines.reduce((s, l) => s + quoteLineTotal(l), 0));

// Quote lines become invoice lines when a quote is accepted and booked. charge=true charges every line for every booked day.
// The invoice total must equal the quote total when charge is false.
export function invoiceLinesFromQuote(lines, bookedDays, charge) {
  return lines.map(l => {
    const days = charge ? Math.max(n(l.days) || 1, bookedDays) : (n(l.days) || 1);
    const quantity = n(l.quantity) * days, unit_price = n(l.unit_price);
    return { days, quantity, unit_price, line_total: round2(quantity * unit_price) };
  });
}
export const invoiceTotal = lines => round2(lines.reduce((s, l) => s + n(l.line_total), 0));

// Payment plan on an invoice. The percentages are PLACEHOLDERS (40/40/20) until Tony confirms them.
export function splitAmounts(total, bookingPct, preproductionPct) {
  const t = n(total), booking = round2(t * n(bookingPct) / 100), preproduction = round2(t * n(preproductionPct) / 100);
  return { booking, preproduction, completion: round2(t - booking - preproduction) };
}
export const balanceDue = (total, cash, wht) => round2(n(total) - n(cash) - n(wht));
// Client pays 94% in cash and withholds 6% of the whole amount (Uganda WHT placeholder rate).
// vatRate: when the invoice carries VAT, withholding tax is worked out on the amount BEFORE VAT (to confirm with the accountant), so the effective rate on the money received is lower.
export const whtFromCash = (cash, rate = 6, vatRate = 0) => { const e = n(rate) / (1 + n(vatRate) / 100); return Math.round(n(cash) * e / (100 - e)); };
// Withholding tax inside a gross amount (VAT included) when the tax is worked out on the amount before VAT.
export const whtOnGross = (gross, vatRate, whtRate) => whtAmount(n(gross) / (1 + n(vatRate) / 100), whtRate);

// ---- quote and invoice builders (1.45.5) ----
// Price per unit in whole shillings; a builder line is price x quantity x days.
export const unitPrice = v => wholeShillings(v);
export const lineAmount = (price, qty, days) => unitPrice(price) * n(qty) * n(days);
// Invoice lines have no days column, so days are folded into the quantity (qty x days) and the wording carries them,
// so the invoice matches the quote the client already saw: "Photography, 2 days" or "Sound, 2 x 3 days".
export function invoiceLineDescription(name, quantity, days) {
  const d = n(days) || 1, q = n(quantity) || 1;
  if (d === 1) return name;
  const dw = `${d} ${d === 1 ? 'day' : 'days'}`;
  return q === 1 ? `${name}, ${dw}` : `${name}, ${q} x ${dw}`;
}
// What is shown at the top of an invoice, from the figures of the invoice_balances view.
export function invoiceSummary(b) {
  const total = round2(b.invoice_total), cash = round2(b.received), wht = round2(b.wht_withheld);
  const paid = round2(cash + wht), balance = balanceDue(total, cash, wht);
  const state = total > 0 && balance <= 0.5 ? 'paid' : paid > 0 ? 'part' : 'unpaid';
  return { total, cash, wht, paid, balance, state, share: total > 0 ? Math.max(0, Math.min(100, Math.round(paid / total * 100))) : 0 };
}

// ---- payment plan (1.45.7) ----
// An invoice is one of three kinds, held in the existing columns (no new columns, the balance view is untouched):
//   'full'    pay in full (the default): 0 / 0 / 100, one due date.
//   'deposit' a deposit to confirm the booking, then the balance: D / 0 / (100 - D), two dates.
//   'staged'  the older booking / before production / completion schedule, kept exactly as it was.
// Stages that are not switched on (0%) are never listed, so they can never be overdue.
// The 40% deposit is a PLACEHOLDER until Tony confirms it.
export const addDaysISO = (iso, d) => { const x = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); };
// 7 days before the event, or today if the event is sooner. With no event date: 14 days after the issue date. Always editable.
export function defaultDueDate({ eventDate, today, issuedOn }) {
  if (eventDate) { const d = addDaysISO(eventDate, -7); return d < today ? today : d; }
  return addDaysISO(issuedOn || today, 14);
}
export function planOf(inv) {
  const book = n(inv.booking_percent), pre = n(inv.preproduction_percent), comp = n(inv.completion_percent);
  if (pre > 0) return 'staged';
  if (book > 0 && comp > 0) return 'deposit';
  return 'full';
}
const day = v => (v ? String(v).slice(0, 10) : null);
// b = a row of the invoice_balances view (invoice_total, booking_amount, preproduction_amount).
export function paymentStages(inv, b) {
  const total = round2(b.invoice_total), booking = round2(b.booking_amount), pre = round2(b.preproduction_amount), kind = planOf(inv);
  if (kind === 'full') return [{ key: 'full', label: 'Payment due', phrase: 'payment', percent: 100, amount: total, cumulative: total, due: day(n(inv.completion_percent) > 0 ? inv.completion_due_on || inv.due_on : inv.booking_due_on || inv.due_on) }];
  if (kind === 'deposit') return [
    { key: 'deposit', label: 'Deposit to confirm booking', phrase: 'deposit', percent: n(inv.booking_percent), amount: booking, cumulative: booking, due: day(inv.booking_due_on) },
    { key: 'balance', label: 'Balance', phrase: 'balance', percent: n(inv.completion_percent), amount: round2(total - booking), cumulative: total, due: day(inv.completion_due_on || inv.due_on) }];
  return [
    { key: 'booking', label: 'Booking payment', phrase: 'booking payment', percent: n(inv.booking_percent), amount: booking, cumulative: booking, due: day(inv.booking_due_on) },
    { key: 'pre', label: 'Before production', phrase: 'pre-production payment', percent: n(inv.preproduction_percent), amount: pre, cumulative: round2(booking + pre), due: day(inv.preproduction_due_on) },
    { key: 'final', label: 'Final payment', phrase: 'final payment', percent: n(inv.completion_percent), amount: round2(total - booking - pre), cumulative: total, due: day(inv.completion_due_on || inv.due_on) }].filter(s => s.percent > 0);
}
// The next payment still owed: the first switched-on stage that the money received so far does not cover.
export function nextDue(inv, b) {
  const paid = n(b.received) + n(b.wht_withheld);
  const s = paymentStages(inv, b).find(x => paid + 0.5 < x.cumulative);
  return s ? { ...s, amount: round2(s.cumulative - paid) } : null;
}
// Overdue follows the date of the next switched-on stage only. today is an ISO date (Uganda time).
export function overdueInfo(inv, b, today) {
  if (inv.status !== 'issued') return null;
  const nx = nextDue(inv, b); if (!nx || !nx.due) return null;
  const days = Math.round((Date.parse(`${nx.due}T00:00:00Z`) - Date.parse(`${day(today)}T00:00:00Z`)) / 864e5);
  return { ...nx, days, overdue: days < 0 };
}
// Deposit entered as a percent, or as an amount converted to the nearest 0.01%. Always returns the exact amount it became.
export function depositFromPercent(total, percent) { const p = Math.min(100, Math.max(0, round2(percent))); return { percent: p, amount: round2(n(total) * p / 100) }; }
export function depositFromAmount(total, amount) { const t = n(total); if (t <= 0) return { percent: 0, amount: 0 }; return depositFromPercent(t, n(amount) / t * 100); }
// The database columns for a plan. plan: { kind: 'full', due } or { kind: 'deposit', depositPercent, depositDue, balanceDue }.
export function planColumns(plan) {
  if (plan.kind === 'deposit') {
    const p = round2(plan.depositPercent);
    if (!(p > 0 && p < 100)) throw new Error('The deposit must be more than 0% and less than 100%.');
    return { booking_percent: p, preproduction_percent: 0, completion_percent: round2(100 - p), booking_due_on: plan.depositDue || null, preproduction_due_on: null, completion_due_on: plan.balanceDue || null, due_on: plan.balanceDue || null };
  }
  return { booking_percent: 0, preproduction_percent: 0, completion_percent: 100, booking_due_on: null, preproduction_due_on: null, completion_due_on: plan.due || null, due_on: plan.due || null };
}
// Why a plan cannot be saved yet, or ''.
export function planBlocker(plan) {
  if (plan.kind !== 'deposit') return '';
  const p = round2(plan.depositPercent);
  if (!(p > 0 && p < 100)) return 'The deposit must be more than 0% and less than 100%.';
  if (plan.depositDue && plan.balanceDue && plan.depositDue > plan.balanceDue) return 'The deposit date must not be after the balance date.';
  return '';
}

// The client page gets three "dues" from the public database function (label, percent, due). Only the switched-on stages are shown.
export function portalStages(dues, b) {
  const d = dues || [];
  return paymentStages({ booking_percent: n(d[0]?.percent), preproduction_percent: n(d[1]?.percent), completion_percent: n(d[2]?.percent), booking_due_on: d[0]?.due, preproduction_due_on: d[1]?.due, completion_due_on: d[2]?.due, due_on: null }, b);
}

// ---- withholding tax, job money and the profit split (1.45.8) ----
// WHT on a quote or invoice: rate % of the total (the base before or after VAT is a PLACEHOLDER pending Tony's accountant; the app has no VAT yet).
export const whtAmount = (total, rate) => Math.round(n(total) * n(rate) / 100);
export const whtNet = (total, rate) => round2(n(total) - whtAmount(total, rate));

// One job's money, from plain rows: invoices { status, currency, total, cash, wht, balance_due, whtApplies, whtRate },
// expenses { amount, currency, category }, crew { agreed, paid, currency, partner }.
// Profit = money actually received (cash, net of tax withheld) minus ALL job costs (team pay, other costs, subcontractors).
// Tax withheld is a separate tax credit, never spendable profit. Subcontractor cost = 'subcontractor' expenses + partner-company crew pay.
export function jobMoney({ invoices = [], expenses = [], crew = [] }) {
  const ugx = x => (x.currency || 'UGX') === 'UGX', sum = (a, f) => round2(a.reduce((t, x) => t + n(f(x)), 0));
  const live = invoices.filter(i => i.status !== 'void' && ugx(i)), issued = live.filter(i => i.status === 'issued');
  const exp = expenses.filter(ugx), cr = crew.filter(ugx);
  // VAT is collected for the taxman, so it is never profit: it comes out of what was invoiced, and out of the cash in the same proportion as it was paid.
  const vatOf = i => Math.min(n(i.vat), n(i.total)), paidShare = i => (n(i.total) > 0 ? Math.min(1, (n(i.cash) + n(i.wht)) / n(i.total)) : 0);
  const invoicedGross = sum(live, i => i.total), vatTotal = sum(live, vatOf), invoiced = round2(invoicedGross - vatTotal);
  const cash = sum(live, i => i.cash), whtHeld = sum(live, i => i.wht), vatCollected = round2(live.reduce((t, i) => t + vatOf(i) * paidShare(i), 0));
  // withholding tax is worked out on the amount BEFORE VAT (to confirm with the accountant)
  const whtExpected = round2(live.reduce((t, i) => t + (i.whtApplies ? Math.max(n(i.wht), whtAmount(n(i.total) - vatOf(i), i.whtRate)) : n(i.wht)), 0));
  const subExp = sum(exp.filter(x => x.category === 'subcontractor'), x => x.amount), otherExp = sum(exp.filter(x => x.category !== 'subcontractor'), x => x.amount);
  const partnerCrew = sum(cr.filter(c => c.partner), c => c.agreed), crewTotal = sum(cr, c => c.agreed);
  const total = round2(otherExp + subExp + crewTotal), owed = sum(issued, i => i.balance_due);
  return { invoiced, invoicedGross, vatTotal, vatCollected, cash, whtHeld, whtExpected, taxCredit: whtHeld,
    costs: { team: round2(crewTotal - partnerCrew), subcontractor: round2(subExp + partnerCrew), other: otherExp, total },
    profitSoFar: round2(cash - vatCollected - total), profitWhenPaid: round2(invoiced - whtExpected - total),
    owed, hasIssued: issued.length > 0, fullyPaid: issued.length > 0 && owed <= 0.5, teamPaid: cr.every(c => n(c.paid) + 0.5 >= n(c.agreed)) };
}

// The five-way split: tithe first (a percent of profit), then the rest by the bucket percentages read from money_buckets (never hard-coded).
// Whole shillings; the amounts always add up to exactly the profit. The rounding leftover goes to the LAST bucket by sort order (Operations).
// This is the same rule as the database function apply_job_split (tests compare them to the shilling).
export function splitJob(profit, buckets) {
  const p = Math.round(n(profit));
  if (!(p > 0)) return { profit: Math.max(0, p), loss: true, rows: [], rounding: null };
  const sorted = [...buckets].sort((a, b) => n(a.sort) - n(b.sort) || String(a.key).localeCompare(String(b.key)));
  const tithe = sorted.find(b => b.key === 'tithe'), others = sorted.filter(b => b.key !== 'tithe');
  if (!others.length || round2(others.reduce((t, b) => t + n(b.pct), 0)) !== 100) return { profit: p, rows: [], rounding: null, error: 'The bucket percentages (after the tithe) must add up to 100.' };
  const hundredths = x => Math.round(n(x) * 100);                       // integer maths, so no floating point drift
  const titheAmt = tithe ? Math.round(p * hundredths(tithe.pct) / 10000) : 0, rest = p - titheAmt;
  const rows = tithe ? [{ ...tithe, amount: titheAmt }] : []; let used = 0;
  let leftover = 0;
  others.forEach((b, i) => { const plain = Math.round(rest * hundredths(b.pct) / 10000), last = i === others.length - 1, a = last ? rest - used : plain; if (last) leftover = a - plain; used += a; rows.push({ ...b, amount: a }); });
  return { profit: p, rows, rounding: others[others.length - 1].key, leftover };
}

// Why "Apply this job split" is disabled, in order. Empty means it can be applied.
export function splitBlockers({ bucketsReady = true, stage, hasIssued, owed = 0, teamPaid = true, costsComplete = false, profit = 0 }) {
  const out = [];
  if (!bucketsReady) out.push('The buckets are being set up. Ask Hudson to finish the setup.');
  if (stage !== 'Delivered and paid') out.push('Mark the project "Delivered and paid" in Overview.');
  if (!hasIssued) out.push('There is no issued invoice on this project yet.');
  else if (owed > 0.5) out.push(`The client still owes UGX ${Math.round(owed).toLocaleString('en-GB')}.`);
  if (!teamPaid) out.push('Someone on the team is not fully paid yet.');
  if (!costsComplete) out.push('Mark the job costs as complete.');
  if (!(Math.round(n(profit)) > 0)) out.push('This job made no profit, so there is nothing to split.');
  return out;
}

// ---- VAT and the deposit prompt (1.46.0) ----
// VAT is a per-document choice (default OFF) at a rate set in Settings (default 18%, set by Tony's accountant).
// ORDER used everywhere: VAT is added to the amount; withholding tax is worked out on the amount BEFORE VAT. TO CONFIRM WITH THE ACCOUNTANT.
export const vatAmount = (net, rate) => Math.round(n(net) * n(rate) / 100);
export function documentTotals({ net, vatOn = false, vatRate = 0, whtOn = false, whtRate = 0 }) {
  const subtotal = round2(net), vat = vatOn ? vatAmount(subtotal, vatRate) : 0, gross = round2(subtotal + vat), wht = whtOn ? whtAmount(subtotal, whtRate) : 0;
  return { subtotal, vat, gross, wht, payable: round2(gross - wht) };
}

// "No deposit yet. Ask for one": a visible, never-blocking prompt for a confirmed job with nothing paid and no deposit set.
// invoices: [{ status, currency, booking_percent, preproduction_percent, completion_percent }]; balances by invoice id. percent = the suggested deposit (a placeholder pending Tony).
export const CONFIRMED_STAGES = ['Confirmed', 'Planning', 'Production', 'Editing', 'Review'];
export function depositPrompt({ stage, invoices = [], balances = {}, percent }) {
  if (!CONFIRMED_STAGES.includes(stage) || !(n(percent) > 0)) return null;
  const live = invoices.filter(i => i.status !== 'void' && (i.currency || 'UGX') === 'UGX');
  const total = round2(live.reduce((t, i) => t + n((balances[i.id] || {}).invoice_total), 0));
  if (!(total > 0)) return null;
  if (live.some(i => planOf(i) !== 'full')) return null;                                     // a deposit or the older schedule is already set
  if (live.some(i => n((balances[i.id] || {}).received) + n((balances[i.id] || {}).wht_withheld) > 0)) return null;   // something has been paid
  const d = depositFromPercent(total, percent);
  return d.amount > 0 ? { percent: d.percent, amount: d.amount, total } : null;
}
