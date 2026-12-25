// Overview dashboard: what needs Tony's attention today. Money cards only for owner and director.
import { listRows } from '../data.js';
import { withTimeout } from '../utils.js';
import { canViewMoney } from '../roles.js';
import { e } from './records.js';
import { money, readable, today as todayISO, whatsappTo, shareLink } from '../refs.js';
import { overdueInfo, splitJob, splitBlockers } from './moneymath.js';
import { needsToday, stillToDo } from './nextaction.js';
import { hasPhone, paymentReminderMessage, quoteFollowUpMessage } from './docshare.js';
import { jobMoneyFor, loadVatLines } from './jobprofit.js';
import { openJob } from './jobs.js';
import { openInvoice } from './invoices.js';
import { loadBills, billState, billLine } from './bills.js';
import { pushBanner, bindPushBanner } from './push.js';
import { loadBuckets, loadDistributions, splitProfit, ICON as BICON } from './bucketsplit.js';
const NICON = { opened: '👀', quote_accepted: '✅', terms: '✍️', brief: '📝', review: '⭐', crew: '👥', enquiry: '📩' };
const NLINK = { enquiry: '#leads', brief: '#jobs', quote_accepted: '#quotes', terms: '#jobs', review: '#feedback', crew: '#crew', opened: '#jobs' };

const DAY = 864e5;
async function view(client, name) { const { data, error } = await withTimeout(client.from(name).select('*')); if (error) throw new Error(error.message); return data || []; }

export async function mountDashboard(context) {
  const { client, identity, host } = context;
  host.innerHTML = '<div class="module-loading">Loading your day…</div>';
  try {
    const m = canViewMoney(identity.role);
    const owner = identity.role === 'owner';
    const [leads, jobs, checkouts, equipment, invoices, balances, profit, payments, expenses, crewPay] = await Promise.all([listRows(client, 'leads'), listRows(client, 'jobs', 'starts_at', true), listRows(client, 'checkouts', 'due_back_at', true), listRows(client, 'equipment', 'name', true),
      m ? listRows(client, 'invoices') : [], m ? view(client, 'invoice_balances') : [], m ? view(client, 'job_profit') : [], m ? listRows(client, 'payments', 'paid_at', false) : [], m ? listRows(client, 'expenses', 'incurred_on', false) : [], m ? listRows(client, 'crew_pay', 'id', true) : []]);
    const bills = m ? (await loadBills(client)) || [] : [];
    // For the "Needs you today" rows (money roles only): clients, quotes with their lines, who is on which job, and applied splits.
    const soft = async fn => { try { return await fn(); } catch { return []; } };
    const [clients, quotes, quoteLines, jobCrew, crewList, splitRows] = m ? await Promise.all([soft(() => listRows(client, 'clients')), soft(() => listRows(client, 'quotes')), soft(() => listRows(client, 'quote_lines', 'position', true)), soft(() => listRows(client, 'job_crew', 'starts_at', true)), soft(() => listRows(client, 'crew', 'name', true)), soft(() => listRows(client, 'job_splits', 'applied_at', false))]) : [[], [], [], [], [], []];
    const money3 = { invoices, balances, expenses, crewPay, vatLines: m ? await loadVatLines(client) : [] };
    // Client activity that needs a look: briefs, enquiries, accepted quotes, signed terms, reviews.
    let inbox = []; try { const r = await withTimeout(client.from('notifications').select('*').is('read_at', null).neq('kind', 'opened').order('created_at', { ascending: false }).limit(8)); inbox = r.data || []; } catch { inbox = []; }
    // Unread alerts, and (owner or director) whether any phone is registered for alerts. The overdue and kit sweeps are written by the database once per item.
    let unread = 0, registered = true;
    try { const r = await withTimeout(client.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null)); unread = r.count || 0; } catch { unread = 0; }
    if (['owner', 'director'].includes(identity.role)) { try { const r = await withTimeout(client.from('push_subscriptions').select('id', { count: 'exact', head: true })); if (!r.error) registered = (r.count || 0) > 0; } catch { registered = true; } }
    // Owner: the baskets.
    let bk = null; if (owner) { try { const b = await loadBuckets(client); if (b.ready) { const dists = await loadDistributions(client); let spend = []; try { const r = await withTimeout(client.from('bucket_spend').select('*')); spend = r.data || []; } catch { spend = []; } bk = { buckets: b.buckets, dists, spend }; } } catch { bk = null; } }
    const now = Date.now();
    const openLead = l => !['booked', 'lost', 'unavailable'].includes(l.status);
    const followUps = leads.filter(l => openLead(l) && (l.next_action_at ? new Date(l.next_action_at) < now : l.status === 'new' && now - new Date(l.created_at) > DAY));
    const upcoming = jobs.filter(j => new Date(j.starts_at) >= now - DAY && new Date(j.starts_at) < now + 14 * DAY && !j.archived_at);
    const late = jobs.filter(j => j.delivery_due_at && !j.delivered_at && new Date(j.delivery_due_at) < now);
    const out = checkouts.filter(c => !c.returned_at), overdueGear = out.filter(c => new Date(c.due_back_at) < now);
    const attention = equipment.filter(i => i.active && ['Damaged', 'Needs repair', 'Missing parts'].includes(i.condition));
    const bal = id => balances.find(b => b.invoice_id === id) || {};
    const owed = invoices.filter(i => i.status === 'issued' && i.currency === 'UGX').reduce((s, i) => s + Number(bal(i.id).balance_due || 0), 0);
    const nextDue = i => { const o = overdueInfo(i, bal(i.id), todayISO()); return o ? { amount: o.amount, due: o.due } : null; };
    const overduePay = invoices.filter(i => i.status === 'issued').map(i => ({ i, n: nextDue(i) })).filter(x => x.n?.due && String(x.n.due).slice(0, 10) < todayISO());   // Uganda date, not UTC (UTC is 3 hours behind)
    // Tell the bell about overdue invoices and kit that is not back (the database writes each one once, so repeating this is safe). Quiet if migration 031 is not there yet.
    if (['owner', 'director'].includes(identity.role)) overduePay.forEach(x => { try { Promise.resolve(client.rpc('note_invoice_overdue', { p_invoice: x.i.id })).catch(() => {}); } catch { /* ignore */ } });
    if (['owner', 'director', 'production_lead'].includes(identity.role) && overdueGear.length) { try { Promise.resolve(client.rpc('note_kit_overdue')).catch(() => {}); } catch { /* ignore */ } }
    // Needs you today: money items across every project, biggest money first (nextaction.js needsToday, unit tested).
    const kampalaDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date());
    const daysAgo = iso => Math.max(0, Math.floor((new Date(kampalaDay) - new Date(String(iso).slice(0, 10))) / DAY));
    const crewOf = p => crewList.find(c => c.id === (jobCrew.find(r => r.id === p.job_crew_id) || {}).crew_id) || {};
    let nt = { items: [], counts: { invoice: 0, crew: 0, quote: 0, split: 0, finish: 0 }, total: 0 };
    if (m) {
      const readySplits = owner && bk ? jobs.filter(j => j.stage === 'Delivered and paid' && 'costs_complete_at' in j && !splitRows.some(r => r.job_id === j.id && r.status === 'applied') && !bk.dists.some(d => d.job_id === j.id)).map(j => ({ j, jm: jobMoneyFor(j.id, money3) })).filter(({ j, jm }) => splitBlockers({ bucketsReady: true, stage: j.stage, hasIssued: jm.hasIssued, owed: jm.owed, teamPaid: jm.teamPaid, costsComplete: !!j.costs_complete_at, profit: jm.profitSoFar }).length === 0).map(({ j, jm }) => ({ job_id: j.id, profit: jm.profitSoFar })) : [];
      // Jobs marked done with something still open: money owing, a draft invoice, kit out (never blocks marking done).
      const finishList = jobs.filter(j => j.stage === 'Delivered and paid' && !j.archived_at && !(owner && splitRows.some(r => r.job_id === j.id && r.status === 'applied'))).map(j => {
        const js = invoices.filter(i => i.job_id === j.id && i.status !== 'void'), items = stillToDo({ role: identity.role, invoices: js, balances: Object.fromEntries(balances.map(b => [b.invoice_id, b])), kitOut: out.filter(c => c.job_id === j.id).length });
        return { job_id: j.id, title: j.title, items: items.map(x => x.text), amount: items.reduce((s2, x) => s2 + x.amount, 0), n: items.length };
      }).filter(x => x.n);
      nt = needsToday({
        jobs,
        invoices: overduePay.map(({ i, n }) => ({ id: i.id, reference: i.reference, job_id: i.job_id, client_id: i.client_id, status: i.status, due: n.amount, overdue: true })),
        crew: crewPay.filter(p => (p.currency || 'UGX') === 'UGX').map(p => ({ id: p.id, name: (crewOf(p).name || 'crew').split(/\s+/)[0], job_id: (jobCrew.find(r => r.id === p.job_crew_id) || {}).job_id, owed: Math.max(0, Number(p.agreed_amount) - Number(p.paid_amount)) })),
        quotes: quotes.filter(q => q.status === 'sent').map(q => ({ id: q.id, reference: q.reference, job_id: q.job_id, client_id: q.client_id, status: q.status, daysSent: daysAgo(q.issued_on), total: quoteLines.filter(l => l.quote_id === q.id).reduce((a, l) => a + Number(l.line_total || 0), 0) })),
        splits: readySplits,
        unfinished: finishList
      });
    }
    const monthKey = todayISO().slice(0, 7);
    const inMonth = payments.filter(p => !p.voided_at && String(p.paid_at).startsWith(monthKey) && p.currency === 'UGX').reduce((s, p) => s + Number(p.amount), 0);
    const spentMonth = expenses.filter(x => String(x.incurred_on).startsWith(monthKey) && x.currency === 'UGX').reduce((s, x) => s + Number(x.amount), 0);
    const teamOwed = crewPay.filter(p => p.currency === 'UGX').reduce((s, p) => s + Math.max(0, Number(p.agreed_amount) - Number(p.paid_amount)), 0);
    const teamOwedN = crewPay.filter(p => Number(p.agreed_amount) - Number(p.paid_amount) > 0.5).length;
    const teamPaidMonth = crewPay.filter(p => String(p.paid_at || '').startsWith(monthKey) && p.currency === 'UGX').reduce((s, p) => s + Number(p.paid_amount), 0);
    const cashMonth = inMonth - spentMonth - teamPaidMonth;
    const jobName = id => jobs.find(j => j.id === id);
    // Profit per project: the one profit function (money received, net of tax withheld, minus all job costs) and a projection for when it is fully paid.
    const profits = jobs.map(j => ({ job: j, jm: jobMoneyFor(j.id, money3) })).filter(x => x.jm.invoiced > 0 && x.jm.hasIssued).sort((a, b) => new Date(b.job.starts_at) - new Date(a.job.starts_at)).slice(0, 6);
    const card = (label, valueText, sub, tone, href) => `<a class="kpi ${tone || ''}" href="${href}"><small>${label}</small><strong>${valueText}</strong><span>${sub}</span></a>`;
    // True profit this month: profit of this month's projects minus the monthly bills Tony has set up.
    const monthJobs = jobs.filter(j => String(j.starts_at || '').startsWith(monthKey)).map(j => j.id);
    const jobsProfitMonth = jobs.filter(j => monthJobs.includes(j.id)).reduce((s, j) => s + jobMoneyFor(j.id, money3).profitWhenPaid, 0);
    const billsMonth = bills.reduce((s, b) => s + Number(b.amount || 0), 0);
    const trueProfit = jobsProfitMonth - billsMonth;
    let basketsHTML = '';
    if (bk) {
      const inB = k => bk.dists.filter(d => d.bucket === k).reduce((s, d) => s + Number(d.amount), 0), outB = k => bk.spend.filter(x => x.bucket === k).reduce((s, x) => s + Number(x.amount), 0);
      const waiting = jobs.filter(j => j.stage === 'Delivered and paid').reduce((s, j) => { const jm = jobMoneyFor(j.id, money3); return s + splitJob(jm.profitSoFar, bk.buckets).rows.filter(r => !bk.dists.some(d => d.job_id === j.id && d.bucket === r.key)).reduce((a, r) => a + r.amount, 0); }, 0);
      basketsHTML = `<div class="section-heading dash-h"><h2>Your baskets</h2><a class="subtle-label" href="#buckets">Open Buckets</a></div><div class="kpi-grid">${bk.buckets.map(b => { const v = b.key === 'tithe' ? inB(b.key) : inB(b.key) - outB(b.key); return card(`${BICON[b.key] || '•'} ${e(b.label)}`, money(v), b.key === 'tithe' ? 'Given so far' : `${money(outB(b.key))} spent from it`, v < 0 ? 'bad' : '', '#buckets'); }).join('')}${waiting > 0 ? card('⏳ Waiting to be shared', money(waiting), 'Profit from closed jobs not yet in a basket', 'warn', '#buckets') : ''}</div>`;
    }
    const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Africa/Kampala' }).format(new Date()));
    const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
    const alerts = [
      ...late.map(j => `<button class="alert red" data-job="${j.id}"><b>Delivery late</b>${e(j.title)} · due ${readable(j.delivery_due_at)}</button>`),
      ...overdueGear.map(c => `<a class="alert amber" href="#equipment"><b>Gear not returned</b>${e(equipment.find(x => x.id === c.equipment_id)?.name || 'Item')} with ${e(c.custodian_name)}</a>`),
      ...followUps.slice(0, 5).map(l => `<a class="alert amber" href="#leads"><b>Follow up</b>${e(l.contact_name)} · ${e(l.service_requested || '')}</a>`),
      ...bills.filter(b => ['overdue', 'soon'].includes(billState(b))).map(b => `<a class="alert ${billState(b) === 'overdue' ? 'red' : 'amber'}" href="#expenses"><b>Bill ${billState(b) === 'overdue' ? 'overdue' : 'due soon'}</b>${e(b.name)} · ${money(b.amount)} · ${billLine(b)}</a>`),
      ...attention.slice(0, 3).map(i => `<a class="alert amber" href="#equipment"><b>Equipment needs attention</b>${e(i.name)} · ${e(i.condition)}</a>`)
    ];
    const inboxHTML = inbox.length ? `<section class="panel"><div class="panel-heading"><h2>📬 From clients</h2><span class="subtle-label">${inbox.length} new · also in the 🔔 bell</span></div><div class="alert-list">${inbox.map(n => `<a class="alert plain" href="${NLINK[n.kind] || '#jobs'}" data-nread="${n.id}"${n.job_id ? ` data-njob="${n.job_id}"` : ''}><b>${NICON[n.kind] || '•'} ${e(n.title)}</b>${e(n.body || '')}</a>`).join('')}</div></section>` : '';
    const ntRow = (it, i) => `<div class="nt-row" data-nt="${it.kind}"><button type="button" class="nt-text" data-nt-open="${i}"><b>${e(it.text)}</b>${it.sub ? `<small>${e(it.sub)}</small>` : ''}</button><span class="nt-amt">${money(it.amount)}</span><button type="button" class="button primary small" data-nt-act="${i}">${e(it.button)}</button></div>`;
    const action = (label, href, ic, attr = '') => `<a class="qa" href="${href}" ${attr}><span>${ic}</span>${label}</a>`;
    host.innerHTML = `<div class="welcome-band"><div><p class="eyebrow">${greet.toUpperCase()}</p><h2>${e(identity.name?.split(' ')[0] || '')}, ${alerts.length + nt.total ? `${alerts.length + nt.total} thing${alerts.length + nt.total === 1 ? '' : 's'} need${alerts.length + nt.total === 1 ? 's' : ''} you today.` : 'everything is on track.'}</h2><p>${upcoming.length} production${upcoming.length === 1 ? '' : 's'} in the next two weeks.</p></div><img class="welcome-logo" src="./assets/brand/mark-gold.png" alt=""></div>
     <div class="quick-actions">${action('Book a Job', '#jobs', '＋', 'data-book')}${action('New enquiry', '#leads', '☎')}${m ? action('Make a quote', '#quotes', '✎') + action('Record a payment', '#invoices', '⬇') + action('Add an expense', '#expenses', '⬆') + action('Pay the team', '#teampay', '👥') : ''}</div>
     ${['owner','director','production_lead'].includes(identity.role) ? pushBanner(identity.role, registered) : ''}
     <section class="panel" data-needs><div class="panel-heading"><h2>1 · Needs you today</h2><span class="subtle-label">${m ? 'Biggest money first' : 'Most urgent first'}</span></div>
      ${(nt.total || unread) ? `<p class="nt-counts" data-nt-counts>${unread ? `<span data-nt-unread>${unread} unread alert${unread === 1 ? '' : 's'}</span>` : ''}${[['invoice', 'overdue', 'overdue'], ['crew', 'to pay', 'to pay'], ['quote', 'to follow up', 'to follow up'], ['split', 'to split', 'to split'], ['finish', 'done, to finish', 'done, to finish']].filter(([k]) => nt.counts[k]).map(([k, , l]) => `<span>${nt.counts[k]} ${l}</span>`).join('')}</p><div class="nt-list" data-nt-list>${nt.items.slice(0, 5).map(ntRow).join('')}</div>${nt.total > 5 ? `<details class="nt-more" data-nt-rest><summary>Show ${nt.total - 5} more</summary><div class="nt-list">${nt.items.slice(5).map((it, i) => ntRow(it, i + 5)).join('')}</div></details>` : ''}` : ''}
      ${alerts.length ? (nt.total ? `<details class="nt-more"><summary>Other things (${alerts.length})</summary><div class="alert-list">${alerts.join('')}</div></details>` : `<div class="alert-list">${alerts.join('')}</div>`) : (nt.total ? '' : '<p class="muted small-note calm">Nothing urgent. Well done.</p>')}</section>
     ${inboxHTML}
     ${m ? `<div class="section-heading dash-h"><h2>2 · Money</h2><span class="subtle-label">This month</span></div><div class="kpi-grid">
      ${card('Owed to you', money(owed), `${overduePay.length} payment${overduePay.length === 1 ? '' : 's'} overdue`, overduePay.length ? 'warn' : '', '#invoices')}${card('Received this month', money(inMonth), 'Payments recorded', 'good', '#invoices')}
      ${card('Team still to pay', money(teamOwed), `${teamOwedN} ${teamOwedN === 1 ? 'person' : 'people'} waiting`, teamOwed ? 'warn' : 'good', '#teampay')}${card('Spent this month', money(spentMonth), 'Expenses recorded', '', '#expenses')}
      ${owner ? card('Cash left this month', money(cashMonth), 'Received − expenses − team paid', cashMonth < 0 ? 'bad' : 'good', '#reports') : ''}
      ${owner ? card('True profit this month', money(trueProfit), billsMonth ? `Projects ${money(jobsProfitMonth)} − bills ${money(billsMonth)}` : 'Add monthly bills in Settings to include them', trueProfit < 0 ? 'bad' : 'good', '#expenses') : ''}</div>${basketsHTML}` : ''}
     <div class="section-heading dash-h"><h2>${m ? '3' : '2'} · Work</h2><span class="subtle-label">Projects, people, kit</span></div>
     <div class="kpi-grid">${card('Upcoming projects', upcoming.length, 'Next 14 days', '', '#calendar')}${card('Pipeline follow-ups', followUps.length, `${leads.filter(openLead).length} open enquiries`, followUps.length ? 'warn' : '', '#leads')}
      ${card('Late deliveries', late.length, 'Past due date', late.length ? 'bad' : 'good', '#delivery')}${card('Gear out', out.length, `${overdueGear.length} overdue`, overdueGear.length ? 'warn' : '', '#equipment')}</div>
     <section class="panel"><div class="panel-heading"><h2>Coming up</h2><a href="#calendar">Calendar</a></div><div class="alert-list">${upcoming.length ? upcoming.slice(0, 6).map(j => `<button class="alert plain" data-job="${j.id}"><b>${new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Africa/Kampala' }).format(new Date(j.starts_at))}</b>${e(j.title)}<em class="status">${e(j.stage)}</em></button>`).join('') : '<p class="muted small-note calm">No productions in the next two weeks. Book one with + Book a Job.</p>'}</div></section>
     ${owner ? `<section class="panel profit"><div class="panel-heading"><h2>${m ? '4' : '3'} · Profit per project</h2><span class="subtle-label">Owner only · money received minus all job costs</span></div>${profits.length ? `<div class="table-wrap flat"><table class="data-table"><thead><tr><th>Project</th><th class="num">Received</th><th class="num">Costs</th><th class="num">Profit so far</th><th class="num">When fully paid</th></tr></thead><tbody>${profits.map(({ job, jm }) => { const mg = jm.invoiced ? Math.round(jm.profitWhenPaid / jm.invoiced * 100) : 0; return `<tr><td><button class="text-button" data-job="${job.id}">${e(job.reference)}</button><small>${e(job.title)}</small></td><td class="num">${money(jm.cash)}</td><td class="num">${money(jm.costs.total)}</td><td class="num"><strong>${money(jm.profitSoFar)}</strong></td><td class="num">${money(jm.profitWhenPaid)}<em class="${mg < 30 ? 'overdue' : 'status'}">${mg}%</em>${jm.taxCredit ? `<small>tax credit ${money(jm.taxCredit)}</small>` : ''}</td></tr>`; }).join('')}</tbody></table></div>` : '<p class="muted small-note calm">Profit appears once a project has an issued invoice. Record team pay and expenses on each project to see the true margin.</p>'}</section>` : ''}`;
    host.querySelectorAll('[data-nread]').forEach(a => a.addEventListener('click', () => { if (a.dataset.njob) openJob(a.dataset.njob); withTimeout(client.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', a.dataset.nread)).catch(() => {}); }));
    bindPushBanner(host, client, context.notify || (m => alert(m)));
    host.querySelector('[data-book]')?.addEventListener('click', () => openJob('new'));
    const notify = context.notify || (t => alert(t));
    const act = it => {
      const c = clients.find(x => x.id === it.clientId) || {};
      if (it.kind === 'invoice') { const i = invoices.find(x => x.id === it.invoiceId) || {}, cc = clients.find(x => x.id === i.client_id) || {}; if (!hasPhone(cc)) { notify('Add the client\'s phone number first, then you can message them.'); return; } whatsappTo(cc.phone, paymentReminderMessage({ client: cc, reference: i.reference, amountText: money(it.amount, i.currency), link: shareLink('portal', i.portal_token) })); }
      else if (it.kind === 'quote') { const q = quotes.find(x => x.id === it.quoteId) || {}; if (!hasPhone(c)) { notify('Add the client\'s phone number first, then you can message them.'); return; } whatsappTo(c.phone, quoteFollowUpMessage({ client: c, reference: q.reference, link: shareLink('portal', q.portal_token) })); }
      else if (it.kind === 'crew') { openJob(it.jobId, { tab: 'money', sel: `.tp-row[data-cp="${it.crewPayId}"] [data-tpay]`, click: true }); location.hash = '#jobs'; }
      else if (it.kind === 'finish') { openJob(it.jobId); location.hash = '#jobs'; }
      else if (it.kind === 'split') { openJob(it.jobId, { tab: 'money', sel: '[data-split]', click: false }); location.hash = '#jobs'; }
    };
    host.querySelectorAll('[data-nt-act]').forEach(b => b.addEventListener('click', () => act(nt.items[Number(b.dataset.ntAct)])));
    host.querySelectorAll('[data-nt-open]').forEach(b => b.addEventListener('click', () => { const it = nt.items[Number(b.dataset.ntOpen)]; if (it.invoiceId) { openInvoice(it.invoiceId); location.hash = '#invoices'; } else if (it.jobId) { openJob(it.jobId); location.hash = '#jobs'; } else location.hash = '#quotes'; }));
    host.querySelectorAll('[data-job]').forEach(b => b.addEventListener('click', () => { openJob(b.dataset.job); location.hash = '#jobs'; }));
    host.querySelectorAll('[data-inv]').forEach(b => b.addEventListener('click', () => { openInvoice(b.dataset.inv); location.hash = '#invoices'; }));
  } catch (err) { host.innerHTML = `<div class="error-panel"><strong>The overview could not be loaded.</strong><p>${e(err.message)}</p></div>`; }
}
