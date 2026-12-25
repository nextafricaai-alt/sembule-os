// Maps database rows to moneymath.jobMoney: the ONE profit function used by the project Money tab, the dashboard and the Buckets page.
import { jobMoney } from './moneymath.js';
import { withTimeout } from '../utils.js';

// The automatic VAT lines of invoices (one per invoice that has VAT on). Empty until migration 024 is applied.
export async function loadVatLines(client, jobId) {
  try { let q = client.from('invoice_lines').select('invoice_id,job_id,line_total').eq('is_vat', true); if (jobId) q = q.eq('job_id', jobId); const { data, error } = await withTimeout(q); return error ? [] : data || []; } catch { return []; }
}

// partnerOf(crewPayRow) -> true when that team member is a partner company (optional).
export function jobMoneyFor(jobId, { invoices = [], balances = [], expenses = [], crewPay = [], vatLines = [] }, partnerOf = () => false) {
  const bal = id => balances.find(b => b.invoice_id === id) || {}, vat = id => vatLines.filter(l => l.invoice_id === id).reduce((t, l) => t + Number(l.line_total || 0), 0);
  return jobMoney({
    invoices: invoices.filter(i => i.job_id === jobId).map(i => { const b = bal(i.id); return { status: i.status, currency: i.currency, total: b.invoice_total, cash: b.received, wht: b.wht_withheld, balance_due: b.balance_due, vat: vat(i.id), whtApplies: !!i.wht_applies, whtRate: i.wht_rate }; }),
    expenses: expenses.filter(x => x.job_id === jobId).map(x => ({ amount: x.amount, currency: x.currency, category: x.category })),
    crew: crewPay.filter(c => c.job_id === jobId).map(c => ({ agreed: c.agreed_amount, paid: c.paid_amount, currency: c.currency, partner: partnerOf(c) }))
  });
}
