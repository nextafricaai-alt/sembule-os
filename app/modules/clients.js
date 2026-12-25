// Clients: one page per client. Contact, type, score, money, projects, quotes, invoices, where they came from, reviews, referrals, key dates.
import { listRows, saveRow, deleteRow } from '../data.js';
import { withTimeout } from '../utils.js';
import { canDeleteOperations, canViewMoney } from '../roles.js';
import { e, empty, field, selectField, textArea, formActions, setBusy } from './records.js';
import { money, readable, whatsappTo, today as todayISO } from '../refs.js';
import { overdueInfo } from './moneymath.js';
import { openJob } from './jobs.js';
import { openInvoice } from './invoices.js';
import { openQuote } from './quotes.js';

const TYPES = [['', 'Choose…'], ['individual', 'Individual'], ['corporate', 'Corporate / company'], ['church', 'Church / ministry'], ['ngo', 'NGO'], ['school', 'School / university'], ['government', 'Government'], ['events', 'Event planner / agency']];
const SCORE = { gold: ['⭐ Gold', 'Top client: high value, pays on time, comes back'], good: ['🟢 Good', 'Pays on time, easy to work with'], watch: ['🟠 Watch', 'Pays late or has money overdue'], hold: ['🔴 Hold', 'Unpaid balance for over 30 days: ask for full payment upfront'], new: ['⚪ New', 'No paid project yet'] };
const SOURCE = { phone: 'Phone call', whatsapp: 'WhatsApp', email: 'Email', manual: 'Added by the team', website: 'Website form', referral: 'Referral' };
const GOLD_VALUE = 5000000; // UGX lifetime paid to count as Gold [Tony to confirm the amount]
const DAY = 864e5;
let selected = null, q = '', fType = '', fScore = '', sortBy = 'recent';

async function safe(client, table, order = 'created_at') { try { return await listRows(client, table, order, false); } catch { return []; } }
async function safeView(client, name) { try { const { data, error } = await withTimeout(client.from(name).select('*')); return error ? [] : data || []; } catch { return []; } }

// Everything we know about one client, worked out from the rest of the OS.
function profile(c, d) {
  const jobs = d.jobs.filter(j => j.client_id === c.id);
  const invs = d.invoices.filter(i => i.client_id === c.id && i.status !== 'void' && i.status !== 'draft');
  const bal = id => d.bals.find(b => b.invoice_id === id) || {};
  const invoiced = invs.filter(i => i.currency === 'UGX').reduce((s, i) => s + Number(bal(i.id).invoice_total || 0), 0);
  const paid = invs.filter(i => i.currency === 'UGX').reduce((s, i) => s + Number(bal(i.id).received || 0) + Number(bal(i.id).wht_withheld || 0), 0);
  const owed = Math.max(0, invoiced - paid);
  const pays = d.payments.filter(p => !p.voided_at && invs.some(i => i.id === p.invoice_id));
  const closed = invs.filter(i => Number(bal(i.id).balance_due || 0) <= 0.5 && Number(bal(i.id).invoice_total || 0) > 0);
  const dtp = closed.map(i => { const last = pays.filter(p => p.invoice_id === i.id).map(p => new Date(p.paid_at)).sort((a, b) => b - a)[0]; const start = new Date(i.issued_on || i.created_at); return last ? Math.max(0, Math.round((last - start) / DAY)) : null; }).filter(x => x != null);
  const avgDays = dtp.length ? Math.round(dtp.reduce((s, x) => s + x, 0) / dtp.length) : null;
  // Late follows the date of the next switched-on payment (moneymath.js overdueInfo), for issued invoices only.
  const late = invs.map(i => overdueInfo(i, bal(i.id), todayISO())).filter(o => o && o.overdue);
  const overdue = late;
  const oldestOverdue = late.length ? Math.max(...late.map(o => -o.days)) : 0;
  const reviews = d.reviews.filter(r => jobs.some(j => j.id === r.job_id) && r.received_at);
  const rating = reviews.length ? reviews.reduce((s, r) => s + Number(r.rating || 0), 0) / reviews.length : null;
  const referred = d.referrals.filter(r => r.referrer_client_id === c.id);
  const lead = d.leads.filter(l => l.client_id === c.id).sort((a, b) => new Date(a.created_at) - new Date(b.created_at))[0];
  const paidJobs = new Set(pays.map(p => d.invoices.find(i => i.id === p.invoice_id)?.job_id).filter(Boolean)).size;
  let score = 'new';
  if (oldestOverdue > 30) score = 'hold';
  else if (overdue.length || (avgDays != null && avgDays > 30)) score = 'watch';
  else if (paid >= GOLD_VALUE && (paidJobs >= 2 || jobs.length >= 2)) score = 'gold';
  else if (paid > 0) score = 'good';
  if (c.score_override && SCORE[c.score_override]) score = c.score_override;
  const last = jobs.map(j => new Date(j.starts_at)).sort((a, b) => b - a)[0] || null;
  return { jobs, invs, invoiced, paid, owed, avgDays, overdue, oldestOverdue, reviews, rating, referred, lead, score, auto: !c.score_override, last, quotes: d.quotes.filter(x => x.client_id === c.id) };
}

const upcomingDates = c => (Array.isArray(c.key_dates) ? c.key_dates : []).map(k => { if (!k?.date) return null; const d = new Date(k.date), now = new Date(); let next = new Date(now.getFullYear(), d.getMonth(), d.getDate()); if (next < new Date(now.toDateString())) next = new Date(now.getFullYear() + 1, d.getMonth(), d.getDate()); return { ...k, next, days: Math.round((next - new Date(now.toDateString())) / DAY) }; }).filter(Boolean).sort((a, b) => a.days - b.days);

function card(c, p, m) {
  const [label] = SCORE[p.score];
  return `<button class="record-card${c.id === selected ? ' active' : ''}" data-row="${c.id}"><span><strong>${e(c.organisation || c.name)}</strong><small>${c.organisation ? e(c.name) + ' · ' : ''}${e(TYPES.find(t => t[0] === c.client_type)?.[1] || c.phone || 'No type set')}</small></span><span class="cl-badges"><em class="score-chip s-${p.score}">${label}</em>${m && p.owed > 0.5 ? `<small class="overdue">Owes ${money(p.owed)}</small>` : ''}</span></button>`;
}

function detail(c, p, ctx) {
  const m = canViewMoney(ctx.identity.role), [label, why] = SCORE[p.score];
  const contact = `<div class="cl-actions">${c.phone ? `<button type="button" class="button primary small" data-wa>WhatsApp</button><a class="button secondary small" href="tel:${e(c.phone)}">Call</a>` : ''}${c.email ? `<a class="button secondary small" href="mailto:${e(c.email)}">Email</a>` : ''}<button type="button" class="button secondary small" data-edit>Edit details</button></div>`;
  const kpi = (l, v, s, tone = '') => `<div class="kpi ${tone}"><small>${l}</small><strong>${v}</strong><span>${s}</span></div>`;
  const dates = upcomingDates(c);
  return `<div class="cl-head"><div><p class="eyebrow">${e(TYPES.find(t => t[0] === c.client_type)?.[1] || 'CLIENT')}</p><h2>${e(c.organisation || c.name)}</h2><p class="muted">${c.organisation ? e(c.name) + ' · ' : ''}${e(c.phone || 'No phone')}${c.email ? ' · ' + e(c.email) : ''}${c.location ? ' · ' + e(c.location) : ''}</p></div>
    <div class="cl-score s-${p.score}"><b>${label}</b><small>${e(why)}${p.auto ? '' : ' · set by Tony'}</small></div></div>${contact}
   ${c.notes ? `<p class="alert plain"><b>Tony's note</b>${e(c.notes)}</p>` : ''}
   ${m ? `<div class="kpi-grid">${kpi('Lifetime value', money(p.paid), `${money(p.invoiced)} invoiced`, p.score === 'gold' ? 'good' : '')}${kpi('Still owed', money(p.owed), p.overdue.length ? `${p.overdue.length} overdue · oldest ${p.oldestOverdue} days` : 'Nothing overdue', p.owed > 0.5 ? (p.overdue.length ? 'bad' : 'warn') : 'good')}${kpi('Pays in', p.avgDays == null ? '-' : `${p.avgDays} days`, 'Average, invoice to full payment', p.avgDays > 30 ? 'warn' : '')}${kpi('Projects', p.jobs.length, p.last ? `Last ${readable(p.last.toISOString())}` : 'None yet')}</div>` : `<div class="kpi-grid">${kpi('Projects', p.jobs.length, p.last ? `Last ${readable(p.last.toISOString())}` : 'None yet')}</div>`}
   <section class="panel"><div class="panel-heading"><h2>🤝 Relationship</h2></div><div class="money-body">
     <p><b>Came to us through:</b> ${p.lead ? `${e(SOURCE[p.lead.source] || p.lead.source)} on ${readable(p.lead.created_at)}` : 'Not recorded'}</p>
     <p><b>Review:</b> ${p.rating != null ? `${'★'.repeat(Math.round(p.rating))}${'☆'.repeat(5 - Math.round(p.rating))} (${p.rating.toFixed(1)} from ${p.reviews.length})${p.reviews[0]?.message ? ` · “${e(p.reviews[0].message)}”` : ''}` : 'No review yet'}</p>
     <p><b>Referred to us:</b> ${p.referred.length ? p.referred.map(r => e(r.referred_name)).join(', ') : 'Nobody yet'}</p>
     <p><b>Important dates:</b> ${dates.length ? dates.map(k => `${e(k.label || 'Date')} · ${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(k.next)}${k.days <= 30 ? ` <em class="overdue">in ${k.days} day${k.days === 1 ? '' : 's'}</em>` : ''}`).join(' · ') : 'None yet. Add anniversaries, church or company events in Edit details.'}</p>
   </div></section>
   <section class="panel"><div class="panel-heading"><h2>🎬 Projects</h2><span class="subtle-label">${p.jobs.length}</span></div>${p.jobs.length ? `<div class="alert-list">${[...p.jobs].sort((a, b) => new Date(b.starts_at) - new Date(a.starts_at)).map(j => `<button class="alert plain" data-job="${j.id}"><b>${readable(j.starts_at)}</b>${e(j.title)}<em class="status">${e(j.stage)}</em></button>`).join('')}</div>` : '<p class="muted small-note calm">No projects yet.</p>'}</section>
   ${m ? `<section class="panel"><div class="panel-heading"><h2>🧾 Quotes and invoices</h2></div><div class="alert-list">${p.quotes.map(x => `<button class="alert plain" data-quote="${x.id}"><b>${e(x.reference)}</b>Quote<em class="status">${e(x.status)}</em></button>`).join('')}${ctx.data.invoices.filter(i => i.client_id === c.id && i.status !== 'void').map(i => { const b = ctx.data.bals.find(x => x.invoice_id === i.id) || {}; return `<button class="alert ${Number(b.balance_due) > 0.5 && i.status === 'issued' ? 'amber' : 'plain'}" data-inv="${i.id}"><b>${e(i.reference)}</b>${money(b.invoice_total)}${Number(b.balance_due) > 0.5 ? ` · owes ${money(b.balance_due)}` : ' · paid'}<em class="status">${e(i.status)}</em></button>`; }).join('') || (p.quotes.length ? '' : '<p class="muted small-note calm">No quotes or invoices yet.</p>')}</div></section>` : ''}`;
}

function editor(c, identity) {
  const kd = Array.isArray(c?.key_dates) ? c.key_dates : [];
  const rows = [0, 1, 2].map(i => `<div class="book-row" style="grid-template-columns:2fr 1fr">${field(`kd_label_${i}`, i ? 'Another date' : 'Important date (e.g. Wedding anniversary, Annual conference)', kd[i]?.label || '')}${field(`kd_date_${i}`, 'Date', kd[i]?.date || '', { type: 'date' })}</div>`).join('');
  return `<form id="client-form" class="record-form" data-id="${c?.id || ''}"><div class="form-title span-2"><div><p class="eyebrow">${c ? 'EDIT CLIENT' : 'NEW CLIENT'}</p><h2>${c ? e(c.organisation || c.name) : 'Add a client'}</h2></div></div>
   ${field('name', 'Contact person', c?.name, { required: true })}${field('organisation', 'Organisation (optional)', c?.organisation)}
   ${field('phone', 'Phone / WhatsApp', c?.phone, { type: 'tel' })}${field('email', 'Email', c?.email, { type: 'email' })}
   ${field('location', 'Location', c?.location)}${selectField('client_type', 'Type of client', c?.client_type || '', TYPES)}
   ${identity.role === 'owner' ? selectField('score_override', 'Client score', c?.score_override || '', [['', 'Automatic (recommended)'], ...Object.entries(SCORE).filter(([k]) => k !== 'new').map(([k, v]) => [k, v[0]])]) : ''}
   ${textArea('notes', "Tony's note (only the team sees this)", c?.notes || '', 'e.g. Pays late but brings big jobs. Prefers WhatsApp. Decision maker is the bishop.')}
   <div class="span-2 book-block"><p class="eyebrow skills-head">IMPORTANT DATES</p><p class="muted small-note">The Clients page flags these 30 days before, so you can reach out before they need you.</p>${rows}</div>
   ${formActions(c?.id, canDeleteOperations(identity.role))}</form>`;
}

async function draw(context) {
  const { client, identity, host } = context;
  host.innerHTML = '<div class="module-loading">Loading clients…</div>';
  try {
    const m = canViewMoney(identity.role);
    const [rows, jobs, leads, reviews, referrals] = await Promise.all([listRows(client, 'clients', 'name', true), safe(client, 'jobs', 'starts_at'), safe(client, 'leads'), safe(client, 'reviews'), safe(client, 'referrals')]);
    const [invoices, bals, payments, quotes] = m ? await Promise.all([safe(client, 'invoices'), safeView(client, 'invoice_balances'), safe(client, 'payments', 'paid_at'), safe(client, 'quotes')]) : [[], [], [], []];
    const data = { jobs, leads, reviews, referrals, invoices, bals, payments, quotes };
    const profiles = new Map(rows.map(c => [c.id, profile(c, data)]));
    context.ctx = { ...context, rows, data, profiles };
    const P = c => profiles.get(c.id), term = q.trim().toLowerCase();
    const list = rows.filter(c => (!term || `${c.name} ${c.organisation || ''} ${c.phone || ''} ${c.email || ''}`.toLowerCase().includes(term)) && (!fType || c.client_type === fType) && (!fScore || P(c).score === fScore));
    list.sort(sortBy === 'value' ? (a, b) => P(b).paid - P(a).paid : sortBy === 'owed' ? (a, b) => P(b).owed - P(a).owed : sortBy === 'name' ? (a, b) => (a.organisation || a.name).localeCompare(b.organisation || b.name) : (a, b) => (P(b).last || new Date(b.created_at)) - (P(a).last || new Date(a.created_at)));
    const current = rows.find(x => x.id === selected);
    const counts = Object.keys(SCORE).map(k => [k, rows.filter(c => P(c).score === k).length]);
    const owedTotal = rows.reduce((s, c) => s + P(c).owed, 0);
    const soon = rows.flatMap(c => upcomingDates(c).filter(k => k.days <= 30).map(k => ({ c, k })));
    const editing = selected && String(selected).startsWith('edit:') ? rows.find(x => x.id === selected.slice(5)) : null;
    host.innerHTML = `<div class="module-toolbar"><div><strong>${rows.length} clients</strong><span>${counts.filter(x => x[1]).map(([k, n]) => `${SCORE[k][0]} ${n}`).join(' · ')}${m && owedTotal > 0.5 ? ` · ${money(owedTotal)} owed` : ''}</span></div><button class="button primary" data-new>New client</button></div>
     ${soon.length ? `<div class="alert-list">${soon.map(({ c, k }) => `<button class="alert amber" data-row="${c.id}"><b>📅 ${e(k.label || 'Important date')} in ${k.days} day${k.days === 1 ? '' : 's'}</b>${e(c.organisation || c.name)}: a good time to reach out</button>`).join('')}</div>` : ''}
     <div class="cl-filters"><input type="search" placeholder="Search name, phone, email…" value="${e(q)}" data-q>
      <select data-ftype>${TYPES.map(([k, l]) => `<option value="${k}"${fType === k ? ' selected' : ''}>${k ? l : 'All types'}</option>`).join('')}</select>
      <select data-fscore><option value="">All scores</option>${Object.entries(SCORE).map(([k, v]) => `<option value="${k}"${fScore === k ? ' selected' : ''}>${v[0]}</option>`).join('')}</select>
      <select data-sort>${[['recent', 'Most recent'], ...(m ? [['value', 'Highest value'], ['owed', 'Owes the most']] : []), ['name', 'A to Z']].map(([k, l]) => `<option value="${k}"${sortBy === k ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
     <div class="records-layout"><section class="record-list">${list.length ? list.map(c => card(c, P(c), m)).join('') : empty(rows.length ? 'No clients match.' : 'No clients yet. Add one here, or they are created when you book a job.')}</section>
     <section class="record-editor">${selected === 'new' ? editor(null, identity) : editing ? editor(editing, identity) : current ? detail(current, P(current), context.ctx) : '<div class="select-prompt"><h2>Select a client</h2><p>See their projects, money, score and history in one place.</p></div>'}</section></div>`;
    bind(context);
  } catch (error) { context.ctx = null; host.innerHTML = `<div class="error-panel"><strong>Clients could not be loaded.</strong><p>${e(error.message)}</p><button class="button secondary" data-retry>Try again</button></div>`; bind(context); }
}

function bind(context) {
  const { host, client, notify } = context, ctx = context.ctx;
  host.querySelector('[data-retry]')?.addEventListener('click', () => draw(context));
  if (!ctx) return;
  host.querySelector('[data-new]')?.addEventListener('click', () => { selected = 'new'; draw(context); });
  host.querySelectorAll('[data-row]').forEach(x => x.addEventListener('click', () => { selected = x.dataset.row; draw(context); }));
  const qi = host.querySelector('[data-q]'); qi?.addEventListener('change', () => { q = qi.value; draw(context); });
  host.querySelector('[data-ftype]')?.addEventListener('change', ev => { fType = ev.target.value; draw(context); });
  host.querySelector('[data-fscore]')?.addEventListener('change', ev => { fScore = ev.target.value; draw(context); });
  host.querySelector('[data-sort]')?.addEventListener('change', ev => { sortBy = ev.target.value; draw(context); });
  const cur = ctx.rows.find(x => x.id === selected);
  if (cur) {
    host.querySelector('[data-edit]')?.addEventListener('click', () => { selected = 'edit:' + cur.id; draw(context); });
    host.querySelector('[data-wa]')?.addEventListener('click', () => whatsappTo(cur.phone, `Hello ${(cur.name || '').split(' ')[0]}, `));
    host.querySelectorAll('[data-job]').forEach(b => b.addEventListener('click', () => { openJob(b.dataset.job); location.hash = '#jobs'; }));
    host.querySelectorAll('[data-inv]').forEach(b => b.addEventListener('click', () => { openInvoice(b.dataset.inv); location.hash = '#invoices'; }));
    host.querySelectorAll('[data-quote]').forEach(b => b.addEventListener('click', () => { openQuote(b.dataset.quote); location.hash = '#quotes'; }));
  }
  host.querySelector('[data-cancel]')?.addEventListener('click', () => { selected = String(selected).startsWith('edit:') ? selected.slice(5) : null; draw(context); });
  const form = host.querySelector('#client-form'); if (!form) return;
  form.addEventListener('submit', async event => {
    event.preventDefault(); const fd = new FormData(form); setBusy(form, true);
    const t = k => (fd.get(k) || '').toString().trim() || null;
    const key_dates = [0, 1, 2].map(i => ({ label: t(`kd_label_${i}`), date: t(`kd_date_${i}`) })).filter(k => k.date);
    const values = { name: t('name'), organisation: t('organisation'), phone: t('phone'), email: t('email'), location: t('location'), client_type: t('client_type'), notes: t('notes'), key_dates };
    if (fd.has('score_override')) values.score_override = t('score_override');
    try {
      const dup = ctx.rows.find(x => x.id !== form.dataset.id && ((values.phone && x.phone === values.phone) || (values.email && x.email?.toLowerCase() === values.email.toLowerCase())));
      if (dup && !confirm(`${dup.name} has the same phone or email. Save a separate client anyway?`)) { setBusy(form, false); return; }
      const saved = await saveRow(client, 'clients', values, form.dataset.id || null); selected = saved.id; notify('Client saved.'); await draw(context);
    } catch (error) { notify(error.message); setBusy(form, false); }
  });
  form.querySelector('[data-delete]')?.addEventListener('click', async () => { if (!confirm('Delete this client permanently? Their projects and invoices stay.')) return; try { await deleteRow(client, 'clients', form.dataset.id); selected = null; notify('Client deleted.'); await draw(context); } catch (error) { notify(error.message); } });
}

export function openClient(id) { selected = id; }
export async function mountClients(context) { if (selected === 'new' || String(selected || '').startsWith('edit:')) selected = null; await draw(context); }
