// Crew login (role "staff"): My jobs, My calendar, Kit. Reads ONLY the staff_* views and staff_alerts, writes only through the staff_* functions.
// Nothing here can show a client, a price or any money: the database gives staff none of it (migration 035).
import { withTimeout } from '../utils.js';
import { e, empty } from './records.js';
import { askForm } from '../refs.js';

const TZ = 'Africa/Kampala';
const day = d => d ? new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: TZ }).format(new Date(d)) : '';
const time = d => d ? new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: TZ }).format(new Date(d)) : '';
const dayKey = d => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(d));
const COND = ['Good', 'Fair', 'Needs repair', 'Damaged', 'Missing parts', 'Missing'];
const STATUS = { pending: ['Please answer', 'warn'], confirmed: ['Confirmed', 'ok'], declined: ['Declined', ''] };
let selected = null, month = null, kitJob = '';

export const statusOf = a => STATUS[a] || STATUS.pending;
export const groupByDay = jobs => jobs.slice().sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at)).reduce((m, j) => { const k = dayKey(j.starts_at); (m[k] ||= []).push(j); return m; }, {});
export const upcoming = (jobs, now = Date.now()) => jobs.filter(j => new Date(j.ends_at).getTime() >= now - 12 * 3600e3).sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));

async function q(client, table, order) {
  let r = client.from(table).select('*'); if (order) r = r.order(order[0], { ascending: order[1] });
  const { data, error } = await withTimeout(r); if (error) throw new Error(error.message); return data || [];
}
async function load(client, identity) {
  const [jobs, team, kit, checkouts, alerts, me, equipJobs] = await Promise.all([q(client, 'staff_my_jobs', ['starts_at', true]), q(client, 'staff_job_team'), q(client, 'staff_job_kit'), q(client, 'staff_checkouts'), q(client, 'staff_alerts', ['created_at', false]),
    withTimeout(client.from('user_roles').select('can_manage_equipment').eq('user_id', identity.id).maybeSingle()).then(r => r.data), q(client, 'staff_equip_jobs', ['starts_at', false])]);
  return { jobs, team, kit, checkouts, alerts: alerts.slice(0, 30), canEquip: !!me?.can_manage_equipment, equipJobs };
}
const rpc = async (client, fn, args) => { const { data, error } = await withTimeout(client.rpc(fn, args)); if (error) throw new Error(error.message.replace(/^.*?:\s*/, '')); return data; };

function alertsPanel(d) {
  const unread = d.alerts.filter(a => !a.read_at);
  return `<section class="panel" data-alerts><div class="panel-heading"><h2>New for you</h2>${unread.length ? '<button type="button" class="text-button" data-allread>Mark all read</button>' : ''}</div>
   <div class="remind-list">${unread.length ? unread.map(a => `<div class="remind warn"><div><strong>${e(a.title)}</strong><small>${e(a.body || '')}</small></div><button type="button" class="button secondary" data-gotit="${a.id}">Got it</button></div>`).join('') : '<p class="muted small-note calm">Nothing new.</p>'}</div></section>`;
}
function kitRows(d, jobId, canAct) {
  const rows = d.kit.filter(k => k.job_id === jobId);
  return rows.length ? rows.map(k => `<div class="remind" data-kit="${k.equipment_id}"><div><strong>${e(k.name)}</strong><small>${e(k.category || '')}${k.asset_label ? ' · ' + e(k.asset_label) : ''}${k.condition && k.condition !== 'Good' ? ' · ' + e(k.condition) : ''}${k.accessories ? ' · ' + e(k.accessories) : ''} · <b>${k.open_checkout_id ? 'OUT' : 'in store'}</b></small></div>
    ${canAct ? `<span>${k.open_checkout_id ? `<button type="button" class="button secondary" data-in="${k.open_checkout_id}">Check in</button>` : `<button type="button" class="button secondary" data-out="${k.equipment_id}" data-job="${jobId}">Check out</button>`}${d.canEquip ? ` <button type="button" class="button secondary" data-mark="${k.equipment_id}">Damaged / missing</button>` : ''}</span>` : ''}</div>`).join('') : '<p class="muted small-note calm">No kit listed for this job.</p>';
}
function detail(d, j) {
  const [label, cls] = statusOf(j.availability), team = d.team.filter(t => t.job_id === j.job_id);
  return `<section class="panel" data-detail="${j.job_id}"><div class="panel-heading"><h2>${e(j.title)}</h2><button type="button" class="text-button" data-back>Back to my jobs</button></div>
   <div class="facts-grid"><div><small>DATE</small><b>${e(day(j.starts_at))}</b></div><div><small>CALL TIME</small><b>${j.call_time ? e(time(j.call_time)) : 'Not set yet'}</b></div><div><small>EVENT</small><b>${e(time(j.starts_at))} to ${e(time(j.ends_at))}</b></div><div><small>VENUE</small><b>${e(j.venue || 'To be confirmed')}</b></div><div><small>YOUR ROLE</small><b>${e(j.my_role)}</b></div><div><small>YOUR ANSWER</small><b class="${cls}">${e(label)}</b></div></div>
   <div class="form-actions"><button type="button" class="button ${j.availability === 'confirmed' ? 'secondary' : 'primary'}" data-answer="confirmed" data-jc="${j.job_crew_id}">I can do it</button><button type="button" class="button secondary" data-answer="declined" data-jc="${j.job_crew_id}">I cannot do it</button></div>
   ${j.instructions ? `<div class="panel-note"><strong>For you</strong><p>${e(j.instructions).replace(/\n/g, '<br>')}</p></div>` : ''}${j.call_sheet_brief ? `<div class="panel-note"><strong>Call sheet</strong><p>${e(j.call_sheet_brief).replace(/\n/g, '<br>')}</p></div>` : ''}
   <h3>The team</h3><div class="remind-list">${team.map(t => `<div class="remind"><div><strong>${e(t.name)}</strong><small>${e(t.role)}${t.call_time ? ' · call ' + e(time(t.call_time)) : ''}</small></div><span class="status">${e(statusOf(t.availability)[0])}</span></div>`).join('')}</div>
   <h3>Kit for this job</h3><div class="remind-list">${kitRows(d, j.job_id, true)}</div></section>`;
}
function jobCards(list) {
  return list.length ? list.map(j => { const [label, cls] = statusOf(j.availability); return `<button type="button" class="record-card" data-open="${j.job_id}"><strong>${e(j.title)}</strong><span>${e(day(j.starts_at))} · call ${j.call_time ? e(time(j.call_time)) : 'to be set'}${j.venue ? ' · ' + e(j.venue) : ''}</span><em class="status ${cls}">${e(label)} · ${e(j.my_role)}</em></button>`; }).join('') : empty('No jobs coming up. When you are added to one, it shows here.');
}

// ---- kit actions shared by My jobs and Kit ----
function bindKit(host, client, notify, again, d) {
  host.querySelectorAll('[data-out]').forEach(b => b.addEventListener('click', async () => {
    const a = await askForm({ title: 'Check out this kit', submit: 'Check out', fields: [{ name: 'cond', label: 'Condition going out', type: 'select', value: 'Good', options: COND.slice(0, 4).map(c => [c, c]) }, { name: 'acc', label: 'Accessories taken (optional)', type: 'textarea' }] }); if (!a) return;
    try { await rpc(client, 'staff_checkout', { p_job: b.dataset.job, p_equipment: b.dataset.out, p_custodian: null, p_due: null, p_condition: a.cond, p_accessories: a.acc || null }); notify('Checked out.'); await again(); } catch (err) { notify(err.message); }
  }));
  host.querySelectorAll('[data-in]').forEach(b => b.addEventListener('click', async () => {
    const a = await askForm({ title: 'Check in this kit', submit: 'Check in', fields: [{ name: 'cond', label: 'Condition coming back', type: 'select', value: 'Good', options: COND.map(c => [c, c]) }, { name: 'notes', label: 'Notes (missing cable, damage)', type: 'textarea' }] }); if (!a) return;
    try { await rpc(client, 'staff_checkin', { p_checkout: b.dataset.in, p_condition: a.cond, p_notes: a.notes || null }); notify(a.cond === 'Good' ? 'Checked in.' : 'Checked in and flagged for repair.'); await again(); } catch (err) { notify(err.message); }
  }));
  host.querySelectorAll('[data-mark]').forEach(b => b.addEventListener('click', async () => {
    const a = await askForm({ title: 'Damaged or missing', submit: 'Save', fields: [{ name: 'cond', label: 'Mark this item as', type: 'select', value: 'Damaged', options: COND.map(c => [c, c]) }, { name: 'notes', label: 'What happened', type: 'textarea' }] }); if (!a) return;
    try { await rpc(client, 'staff_mark_equipment', { p_equipment: b.dataset.mark, p_condition: a.cond, p_notes: a.notes || null }); notify('Saved.'); await again(); } catch (err) { notify(err.message); }
  }));
}
function bindAlerts(host, client, again) {
  const mark = async ids => { if (!ids.length) return; try { await withTimeout(client.from('staff_alerts').update({ read_at: new Date().toISOString() }).in('id', ids)); } catch { /* shown again next time */ } await again(); };
  host.querySelectorAll('[data-gotit]').forEach(b => b.addEventListener('click', () => mark([b.dataset.gotit])));
  host.querySelector('[data-allread]')?.addEventListener('click', () => mark([...host.querySelectorAll('[data-gotit]')].map(b => b.dataset.gotit)));
}

export async function mountMyWork(context) {
  const { client, host, notify, identity } = context;
  const draw = async () => {
    const y = host.parentElement?.scrollTop || 0;
    try {
      const d = await load(client, identity), j = selected && d.jobs.find(x => x.job_id === selected);
      if (selected && !j) selected = null;
      host.innerHTML = j ? detail(d, j) : `${alertsPanel(d)}<section class="panel"><div class="panel-heading"><h2>My jobs</h2><span class="subtle-label">${upcoming(d.jobs).length} coming up</span></div><div class="record-list">${jobCards(upcoming(d.jobs))}</div></section>`;
      host.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => { selected = b.dataset.open; draw(); }));
      host.querySelector('[data-back]')?.addEventListener('click', () => { selected = null; draw(); });
      host.querySelectorAll('[data-answer]').forEach(b => b.addEventListener('click', async () => {
        if (b.dataset.answer === 'declined') { const a = await askForm({ title: 'Decline this job?', intro: 'The office is told straight away.', submit: 'Yes, I cannot do it', fields: [] }); if (!a) return; }
        try { await rpc(client, 'staff_respond', { p_job_crew: b.dataset.jc, p_answer: b.dataset.answer }); notify(b.dataset.answer === 'confirmed' ? 'Thank you, you are confirmed.' : 'Thank you. The office has been told.'); await draw(); } catch (err) { notify(err.message); }
      }));
      bindKit(host, client, notify, draw, d); bindAlerts(host, client, draw);
      if (y && host.parentElement) host.parentElement.scrollTop = y;
    } catch (err) { host.innerHTML = `<div class="error-panel"><strong>Your jobs could not be loaded.</strong><p>${e(err.message)}</p></div>`; }
  };
  selected = null; await draw();
}

export async function mountMyCal(context) {
  const { client, host, identity } = context;
  const now = new Date(); month ||= `${dayKey(now).slice(0, 7)}`;
  const draw = async () => {
    try {
      const d = await load(client, identity), jobs = d.jobs.filter(j => dayKey(j.starts_at).startsWith(month)), groups = groupByDay(jobs);
      const label = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(month + '-15T12:00:00Z'));
      host.innerHTML = `<section class="panel"><div class="panel-heading"><button type="button" class="button secondary" data-mm="-1" aria-label="Earlier month">‹</button><h2>${e(label)}</h2><button type="button" class="button secondary" data-mm="1" aria-label="Later month">›</button></div>
       ${Object.keys(groups).length ? Object.entries(groups).map(([k, list]) => `<h3>${e(day(k + 'T12:00:00+03:00'))}</h3><div class="remind-list">${list.map(j => `<div class="remind"><div><strong>${e(j.title)}</strong><small>Call ${j.call_time ? e(time(j.call_time)) : 'to be set'} · ${e(j.my_role)}${j.venue ? ' · ' + e(j.venue) : ''}</small></div><span class="status ${statusOf(j.availability)[1]}">${e(statusOf(j.availability)[0])}</span></div>`).join('')}</div>`).join('') : empty('Nothing this month.')}</section>`;
      host.querySelectorAll('[data-mm]').forEach(b => b.addEventListener('click', () => { const [yy, mm] = month.split('-').map(Number), n = new Date(Date.UTC(yy, mm - 1 + Number(b.dataset.mm), 1)); month = `${n.getUTCFullYear()}-${String(n.getUTCMonth() + 1).padStart(2, '0')}`; draw(); }));
    } catch (err) { host.innerHTML = `<div class="error-panel"><strong>Your calendar could not be loaded.</strong><p>${e(err.message)}</p></div>`; }
  };
  await draw();
}

export async function mountMyKit(context) {
  const { client, host, notify, identity } = context;
  const draw = async () => {
    try {
      const [d, equipment] = await Promise.all([load(client, identity), q(client, 'staff_equipment', ['name', true])]);
      const out = new Map(d.checkouts.filter(c => !c.returned_at).map(c => [c.equipment_id, c]));
      const cats = [...new Set(equipment.map(x => x.category || 'Other'))].sort();
      const manager = d.canEquip ? `<section class="panel"><div class="panel-heading"><h2>Check kit for a job</h2><span class="subtle-label">Equipment manager</span></div>
        <label>Job<select data-kitjob><option value="">Choose a job</option>${d.equipJobs.map(j => `<option value="${j.id}"${j.id === kitJob ? ' selected' : ''}>${e(day(j.starts_at))} · ${e(j.title)}</option>`).join('')}</select></label>
        ${kitJob ? `<div class="remind-list">${kitRows(d, kitJob, true)}</div>` : ''}</section>` : '';
      host.innerHTML = `${manager}<section class="panel"><div class="panel-heading"><h2>All equipment</h2><span class="subtle-label">${equipment.length} items</span></div>${cats.map(c => `<h3>${e(c)}</h3><div class="remind-list">${equipment.filter(x => (x.category || 'Other') === c).map(x => `<div class="remind"><div><strong>${e(x.name)}</strong><small>${x.asset_label ? e(x.asset_label) + ' · ' : ''}${e(x.condition || '')}${x.accessories ? ' · ' + e(x.accessories) : ''}${out.has(x.id) ? ` · <b>OUT with ${e(out.get(x.id).custodian_name)}</b>` : ''}</small></div>${d.canEquip ? `<button type="button" class="button secondary" data-mark="${x.id}">Damaged / missing</button>` : ''}</div>`).join('')}</div>`).join('') || empty('No equipment listed.')}</section>`;
      host.querySelector('[data-kitjob]')?.addEventListener('change', ev => { kitJob = ev.target.value; draw(); });
      bindKit(host, client, notify, draw, d);
    } catch (err) { host.innerHTML = `<div class="error-panel"><strong>The kit list could not be loaded.</strong><p>${e(err.message)}</p></div>`; }
  };
  await draw();
}
