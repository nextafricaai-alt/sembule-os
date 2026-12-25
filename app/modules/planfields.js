// "How will the client pay?": pay in full by default, or an optional deposit to confirm the booking.
// Shared by the invoice builder and the invoice edit box. Sums come from moneymath.js.
// The suggested 40% deposit is a PLACEHOLDER until Tony confirms it.
import { e } from './records.js';
import { money } from '../refs.js';
import { depositFromPercent, depositFromAmount, planBlocker } from './moneymath.js';

export const SUGGESTED_DEPOSIT_PERCENT = 40;
export const newPlan = ({ due = '', suggestedPercent = SUGGESTED_DEPOSIT_PERCENT } = {}) => ({ kind: 'full', due, depositPercent: suggestedPercent, depositDue: '', balanceDue: due });
// A plan from an existing deposit or full invoice row (for the edit box).
export const planFromInvoice = (inv, kind) => kind === 'deposit'
  ? { kind: 'deposit', due: String(inv.completion_due_on || inv.due_on || '').slice(0, 10), depositPercent: Number(inv.booking_percent), depositDue: String(inv.booking_due_on || '').slice(0, 10), balanceDue: String(inv.completion_due_on || inv.due_on || '').slice(0, 10) }
  : { kind: 'full', due: String(inv.completion_due_on || inv.booking_due_on || inv.due_on || '').slice(0, 10), depositPercent: SUGGESTED_DEPOSIT_PERCENT, depositDue: '', balanceDue: String(inv.completion_due_on || inv.booking_due_on || inv.due_on || '').slice(0, 10) };

const exactText = (total, pct, cur) => { const d = depositFromPercent(total, pct); return d.percent > 0 ? `Deposit: <b>${money(d.amount, cur)}</b> (${d.percent}%). Balance: <b>${money(Math.round((Number(total) - d.amount) * 100) / 100, cur)}</b>.` : 'Enter a deposit above 0%.'; };

export function planFieldsHTML(plan, total, cur = 'UGX') {
  const dep = plan.kind === 'deposit', d = depositFromPercent(total, plan.depositPercent);
  return `<div class="span-2 plan-box" data-plan><p class="eyebrow">HOW WILL THE CLIENT PAY?</p>
   <div class="plan-full" ${dep ? 'hidden' : ''} data-plan-full><label>Payment due by<input type="date" name="plan_due" value="${e(plan.due || '')}"></label><p class="muted small-note">Pay in full: one total, one due date. Any part-payment can still be recorded at any time.</p></div>
   <label class="plan-toggle"><input type="checkbox" name="plan_deposit" ${dep ? 'checked' : ''}> <b>Deposit to confirm booking</b><small>Ask for part of the money first, the rest by a later date.</small></label>
   <div class="plan-dep" ${dep ? '' : 'hidden'} data-plan-dep><div class="plan-grid">
     <label>Deposit %<input type="number" name="plan_pct" inputmode="decimal" min="0" max="100" step="0.01" value="${plan.depositPercent}"></label>
     <label>or amount (${e(cur)})<input type="number" name="plan_amt" inputmode="decimal" min="0" step="any" value="${d.amount || ''}"></label>
     <label>Deposit due by<input type="date" name="plan_dep_due" value="${e(plan.depositDue || '')}"></label>
     <label>Balance due by<input type="date" name="plan_bal_due" value="${e(plan.balanceDue || '')}"></label></div>
    <p class="plan-exact" data-plan-exact aria-live="polite">${exactText(total, plan.depositPercent, cur)}</p>
    <p class="muted small-note">Suggested deposit ${SUGGESTED_DEPOSIT_PERCENT}% is a placeholder until Tony confirms it. An amount is turned into the nearest 0.01%, and the exact amount it became is shown above.</p></div></div>`;
}

// total: () => number. onChange(plan) after every edit. Returns { read, setDefaultDue, update }.
export function bindPlanFields(root, { total, cur = 'UGX', onChange }) {
  const box = root.querySelector('[data-plan]'), q = n => box.querySelector(`[name=${n}]`);
  let touched = false;
  const read = () => ({ kind: q('plan_deposit').checked ? 'deposit' : 'full', due: q('plan_due').value, depositPercent: Number(q('plan_pct').value) || 0, depositDue: q('plan_dep_due').value, balanceDue: q('plan_bal_due').value });
  const show = () => { const on = q('plan_deposit').checked; box.querySelector('[data-plan-full]').hidden = on; box.querySelector('[data-plan-dep]').hidden = !on; };
  const update = ({ keepAmount = false } = {}) => { const d = depositFromPercent(total(), q('plan_pct').value); if (!keepAmount) q('plan_amt').value = d.amount || ''; box.querySelector('[data-plan-exact]').innerHTML = exactText(total(), q('plan_pct').value, cur); };
  const fire = () => onChange?.(read());
  q('plan_deposit').addEventListener('change', () => { if (q('plan_deposit').checked && !q('plan_bal_due').value) q('plan_bal_due').value = q('plan_due').value; if (!q('plan_deposit').checked && q('plan_bal_due').value) q('plan_due').value = q('plan_bal_due').value; show(); update(); fire(); });
  q('plan_pct').addEventListener('input', () => { update(); fire(); });
  q('plan_amt').addEventListener('input', () => { const d = depositFromAmount(total(), q('plan_amt').value); q('plan_pct').value = d.percent || ''; update({ keepAmount: true }); fire(); });
  q('plan_amt').addEventListener('change', () => { update(); fire(); });          // after typing, show the exact amount it became
  for (const n of ['plan_due', 'plan_dep_due', 'plan_bal_due']) q(n).addEventListener('input', () => { touched = true; if (n === 'plan_due') q('plan_bal_due').value = q('plan_due').value; if (n === 'plan_bal_due') q('plan_due').value = q('plan_bal_due').value; fire(); });
  show(); update();
  return { read, update, blocker: () => planBlocker(read()),
    setDefaultDue: iso => { if (touched || !iso) return; q('plan_due').value = iso; q('plan_bal_due').value = iso; fire(); } };
}
