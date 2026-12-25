// Finance board reports (owner and director): who owes (aging), WHT, profit, clients, cash forecast.
// Everything is read from the same invoices, payments and balances the invoice pages use, so the numbers always agree.
import { e } from './records.js';
import { money, readable } from '../refs.js';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date());
const dayDiff = (a, b) => Math.round((new Date(a) - new Date(b)) / 864e5);
const cname = (clients, id) => { const c = clients.find(x => x.id === id); return c?.organisation || c?.name || ''; };
const N = v => Number(v || 0);

export function agingTab(d) {
  const t = today();
  const rows = d.invoices.filter(i => i.status === 'issued' && i.currency === 'UGX').map(i => { const b = d.b(i.id), due = N(b.balance_due); if (due <= 0.5) return null;
    const dueOn = i.due_on || i.completion_due_on || i.booking_due_on || i.issued_on || i.created_at?.slice(0, 10); const late = Math.max(0, dayDiff(t, dueOn));
    return { i, due, dueOn, late, bucket: late === 0 ? 0 : late <= 30 ? 1 : late <= 60 ? 2 : late <= 90 ? 3 : 4, client: cname(d.clients, i.client_id), job: d.jobs.find(j => j.id === i.job_id) }; }).filter(Boolean).sort((a, z) => z.late - a.late || z.due - a.due);
  const names = ['Not yet due', '1 to 30 days late', '31 to 60 days late', '61 to 90 days late', 'Over 90 days late'];
  const sums = names.map((_, k) => rows.filter(r => r.bucket === k).reduce((s, r) => s + r.due, 0)), total = sums.reduce((a, b) => a + b, 0);
  return `<div class="kpi-grid">${names.map((n, k) => `<div class="kpi ${k >= 3 && sums[k] ? 'warn' : ''}"><small>${n}</small><strong>${money(sums[k])}</strong><span>${rows.filter(r => r.bucket === k).length} invoice${rows.filter(r => r.bucket === k).length === 1 ? '' : 's'}</span></div>`).join('')}</div>
   <section class="panel"><div class="panel-heading"><h2>Who owes you</h2><span class="subtle-label">Total ${money(total)} · oldest first</span></div>
   ${rows.length ? `<div class="table-wrap flat"><table class="data-table"><thead><tr><th>Invoice</th><th>Client</th><th>Due</th><th>Balance</th></tr></thead><tbody>${rows.map(r => `<tr><td><button class="text-button" data-inv="${r.i.id}">${e(r.i.reference)}</button><small>${e(r.job?.title || '')}</small></td><td>${e(r.client)}</td><td>${r.dueOn ? readable(r.dueOn) : '-'}${r.late ? `<small class="override">${r.late} days late</small>` : '<small>Not yet due</small>'}</td><td class="num">${money(r.due)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Nobody owes you anything right now.</p>'}</section>`;
}

export function whtTab(d) {
  const year = d.year;
  const pays = d.payments.filter(p => !p.voided_at && N(p.wht_withheld) > 0 && String(p.paid_at).startsWith(String(year)));
  const total = pays.reduce((s, p) => s + N(p.wht_withheld), 0), noCert = pays.filter(p => !p.wht_certificate_number);
  const inv = id => d.invoices.find(i => i.id === id) || {};
  const expecting = d.invoices.filter(i => (i.status === 'issued' || i.status === 'paid') && N(i.expected_wht) > 0 && N(d.b(i.id).wht_withheld) === 0);
  return `<div class="kpi-grid"><div class="kpi good"><small>WHT withheld in ${year}</small><strong>${money(total)}</strong><span>${pays.length} payment${pays.length === 1 ? '' : 's'}</span></div>
   <div class="kpi ${noCert.length ? 'warn' : 'good'}"><small>Certificates missing</small><strong>${noCert.length}</strong><span>${noCert.length ? 'Ask the client for the WHT certificate' : 'All recorded'}</span></div>
   <div class="kpi"><small>Expected but not yet withheld</small><strong>${expecting.length}</strong><span>${money(expecting.reduce((s, i) => s + N(i.expected_wht), 0))}</span></div></div>
   <section class="panel"><div class="panel-heading"><h2>Withholding tax certificates</h2><span class="subtle-label">Keep these for URA</span></div>
   ${pays.length ? `<div class="table-wrap flat"><table class="data-table"><thead><tr><th>Date</th><th>Invoice</th><th>Client</th><th>WHT</th><th>Certificate no.</th></tr></thead><tbody>${pays.map(p => { const i = inv(p.invoice_id); return `<tr><td>${readable(p.paid_at)}</td><td><button class="text-button" data-inv="${i.id}">${e(i.reference || '')}</button></td><td>${e(cname(d.clients, i.client_id))}</td><td class="num">${money(p.wht_withheld)}</td><td>${p.wht_certificate_number ? e(p.wht_certificate_number) : '<span class="override">Not recorded</span>'}</td></tr>`; }).join('')}</tbody></table></div>` : '<p class="muted">No withholding tax recorded this year.</p>'}</section>
   ${expecting.length ? `<section class="panel"><div class="panel-heading"><h2>Expected WHT, not yet withheld</h2></div><div class="table-wrap flat"><table class="data-table"><tbody>${expecting.map(i => `<tr><td><button class="text-button" data-inv="${i.id}">${e(i.reference)}</button></td><td>${e(cname(d.clients, i.client_id))}</td><td class="num">${money(i.expected_wht)}</td></tr>`).join('')}</tbody></table></div></section>` : ''}`;
}

// Shown instead of any figure that needs expenses or team pay when one of them could not be loaded.
export const missingCosts = failed => `<section class="panel"><div class="error-panel"><strong>Could not load ${failed.join(' and ')}.</strong><p>Profit and what you owe the team are not shown, because they would be wrong without ${failed.join(' and ')}. Close this screen and open Reports again. If it keeps happening, tell Hudson.</p></div></section>`;
export function profitTab(d) {
  if (d.failed?.length) return missingCosts(d.failed);
  const year = d.year, key = String(year);
  const inc = d.payments.filter(p => !p.voided_at && p.currency === 'UGX' && String(p.paid_at).startsWith(key)).reduce((s, p) => s + N(p.amount) + N(p.wht_withheld), 0);
  const exp = d.expenses.filter(x => x.currency === 'UGX' && String(x.incurred_on).startsWith(key));
  const expTotal = exp.reduce((s, x) => s + N(x.amount), 0);
  const jobYear = id => String(d.jobs.find(j => j.id === id)?.starts_at || '').startsWith(key);
  const crew = d.crewPay.filter(c => jobYear(c.job_id)), crewPaid = crew.reduce((s, c) => s + N(c.paid_amount), 0), crewOwed = crew.reduce((s, c) => s + Math.max(0, N(c.agreed_amount) - N(c.paid_amount)), 0);
  const profit = inc - expTotal - crewPaid;
  const cats = {}; exp.forEach(x => { const k = x.category || 'Other'; cats[k] = (cats[k] || 0) + N(x.amount); });
  const catRows = Object.entries(cats).sort((a, z) => z[1] - a[1]);
  return `<div class="kpi-grid"><div class="kpi good"><small>Money received in ${year}</small><strong>${money(inc)}</strong><span>Cash plus WHT withheld</span></div>
   <div class="kpi"><small>Costs paid</small><strong>${money(expTotal + crewPaid)}</strong><span>Expenses ${money(expTotal)} · crew ${money(crewPaid)}</span></div>
   <div class="kpi ${profit >= 0 ? 'good' : 'warn'}"><small>Profit so far</small><strong>${money(profit)}</strong><span>${inc ? Math.round(profit / inc * 100) : 0}% of money received</span></div></div>
   <section class="panel"><div class="panel-heading"><h2>Where the money went</h2><span class="subtle-label">${year}</span></div>
   <div class="rlist"><div class="rrow"><b>Crew paid</b><span></span><span class="num">${money(crewPaid)}</span></div>${catRows.map(([k, v]) => `<div class="rrow"><b>${e(String(k).replace(/_/g, ' '))}</b><span></span><span class="num">${money(v)}</span></div>`).join('')}</div>
   ${crewOwed ? `<p class="muted small-note">Still to pay the crew on ${year} projects: ${money(crewOwed)}. This is not counted above until it is paid.</p>` : ''}
   <p class="muted small-note">Profit here is money received minus costs actually paid. It is a quick view, not an accountant's income statement.</p></section>`;
}

export function clientsTab(d) {
  const by = {};
  d.invoices.filter(i => (i.status === 'issued' || i.status === 'paid') && i.currency === 'UGX').forEach(i => { const b = d.b(i.id), k = i.client_id; by[k] = by[k] || { total: 0, got: 0, owed: 0, n: 0 }; by[k].total += N(b.invoice_total); by[k].got += N(b.received) + N(b.wht_withheld); by[k].owed += Math.max(0, N(b.balance_due)); by[k].n++; });
  const rows = Object.entries(by).sort((a, z) => z[1].total - a[1].total), max = Math.max(0, ...rows.map(([, v]) => v.total));
  return `<section class="panel"><div class="panel-heading"><h2>Your clients by value</h2><span class="subtle-label">All issued invoices</span></div>
   ${rows.length ? `<div class="table-wrap flat"><table class="data-table"><thead><tr><th>Client</th><th>Invoices</th><th>Invoiced</th><th>Paid</th><th>Owes</th></tr></thead><tbody>${rows.map(([id, v]) => `<tr><td><strong>${e(cname(d.clients, id))}</strong></td><td>${v.n}</td><td class="num">${money(v.total)}</td><td class="num">${money(v.got)}</td><td class="num">${v.owed > 0.5 ? `<span class="override">${money(v.owed)}</span>` : '-'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">No issued invoices yet.</p>'}</section>`;
}

export function forecastTab(d) {
  if (d.failed?.length) return missingCosts(d.failed);
  const t = today(), months = [];
  for (let k = 0; k < 3; k++) { const x = new Date(); x.setDate(1); x.setMonth(x.getMonth() + k); months.push({ key: new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(x).slice(0, 7), name: new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' }).format(x), in: 0, out: 0, items: [] }); }
  const slot = date => { const key = (date && date > t ? date : t).slice(0, 7); return months.find(m => m.key === key) || (key < months[0].key ? months[0] : null); };
  d.invoices.filter(i => i.status === 'issued' && i.currency === 'UGX').forEach(i => { const due = N(d.b(i.id).balance_due); if (due <= 0.5) return; const m = slot(i.due_on || i.completion_due_on || i.booking_due_on); if (m) { m.in += due; m.items.push(i.reference); } });
  d.crewPay.forEach(c => { const owe = Math.max(0, N(c.agreed_amount) - N(c.paid_amount)); if (owe <= 0) return; const j = d.jobs.find(x => x.id === c.job_id); const m = slot(j?.ends_at ? String(j.ends_at).slice(0, 10) : null); if (m) m.out += owe; });
  const tin = months.reduce((s, m) => s + m.in, 0), tout = months.reduce((s, m) => s + m.out, 0);
  return `<div class="kpi-grid"><div class="kpi good"><small>Expected in, next 3 months</small><strong>${money(tin)}</strong><span>Unpaid invoices by due date</span></div><div class="kpi"><small>Crew still to pay</small><strong>${money(tout)}</strong><span>Agreed pay not yet paid</span></div><div class="kpi ${tin - tout >= 0 ? 'good' : 'warn'}"><small>Net</small><strong>${money(tin - tout)}</strong><span>Before other expenses</span></div></div>
   <section class="panel"><div class="panel-heading"><h2>Next three months</h2><span class="subtle-label">Late invoices count in the current month</span></div><div class="rlist">${months.map(m => `<div class="rrow"><b>${e(m.name)}<small>${m.items.length ? e(m.items.join(', ')) : 'Nothing due'}</small></b><span class="num">In ${money(m.in)}</span><span class="num">Out ${money(m.out)}</span></div>`).join('')}</div></section>`;
}
