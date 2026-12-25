// Jobs: every production from booking to delivery. Crew, call sheets, readiness checklists,
// client changes and revisions. Money (crew pay, billing a change) shows only to owner and director.
import { listRows, saveRow, deleteRow } from '../data.js';
import { withTimeout } from '../utils.js';
import { CONFIG } from '../config.js';
import { canViewMoney } from '../roles.js';
import { e, value, dateValue, empty, field, selectField, textArea, setBusy } from './records.js';
import { gearTab, bindGear, specTab, bindSpec } from './jobsound.js';
import { servicePicker, readServices, serviceType, briefTab, bindBrief } from './jobbrief.js';
import { loadMoney, moneyTab, bindMoney, depositBanner, actionFor, remindClient, remindQuote } from './jobmoney.js';
import { openQuote, askQuoteAccepted } from './quotes.js';
import { stillToDo } from './nextaction.js';
import { pathFor, canTurnOffPost, POST_STAGES } from './jobpath.js';
import { daysOf, rangeDays, clashFor, describeDays, dayLabel, spanOf, ugDay } from './jobdays.js';
import { createPriceInvoice, recordPayment } from './jobbilling.js';
import { loadLinks, linksTab, bindLinks } from './joblinks.js';
import { deliveryPanel, bindDelivery } from './deliverynote.js';
import { groupedItems, needsHTML, CAT_ICON } from './gearcats.js';
import { crewOptionsFor } from '../skills.js';
import { loadJobQuote, jobQuoteTab, bindJobQuote } from './jobquote.js';
import { money, num, txt, readable, insertWithRef, whatsappTo, askForm , shareLink } from '../refs.js';

const STAGES = CONFIG.stages;
const EVIDENCE = [['', 'Choose what confirmed it'], ['deposit', 'Booking payment received'], ['purchase_order', 'Purchase order received'], ['signed_approval', 'Signed approval'], ['written_approval', 'Written approval (email / WhatsApp)']];
const ROLES = ['Camera operator', 'Switcher / director', 'Sound engineer', 'Sound assistant', 'Electrician', 'Lighting technician', 'LED wall technician', 'Drone pilot', 'Stream engineer', 'DJ', 'Stage / set manager', 'Photographer', 'Screen / playback', 'Graphics operator', 'Editor', 'Assistant / runner', 'Driver', 'Partner team: photography', 'Partner team: wedding coverage', 'Partner team: post-production', 'Partner team: other'];
const isPartner = c => (c?.skills || []).includes('Partner company');
const PARTNER_HINT = /wedd|intro|kwanjula|kukyala|photo|portrait|post|edit|documentar|brand film|music video/i;
const TEMPLATES = {
  livestream: [['net_both', 'Speed-test MTN and Airtel 5G at the venue'], ['backup_sim', 'Backup router and data loaded'], ['ups', 'UPS charged and tested with the switcher'], ['stream_keys', 'Stream links and keys received from the client'], ['test_stream', 'Private test stream done at least 1 hour before'], ['recording', 'Local recording running'], ['graphics', 'Logos and name titles loaded']],
  sound: [['voltage', 'Venue power and voltage checked'], ['generator', 'Generator and fuel confirmed (if needed)'], ['mic_batteries', 'Fresh batteries in all wireless mics'], ['soundcheck', 'Sound check done before guests arrive'], ['feed', 'Audio feed to livestream / recording tested']],
  display: [['area', 'Screen area covered from rain and direct sun'], ['power', 'Stable power confirmed (UPS or generator backup)'], ['mounting', 'Stands / mounting secure and weighted'], ['cables', 'Cables taped down and away from walkways'], ['content', 'Content received from the client'], ['playback', 'Playback laptop and files tested on the screens'], ['backup', 'Backup copy of content on a second drive']],
  backup: [['cards_copied', 'All cards copied to two drives'], ['backup_checked', 'Backup opened and checked before any card is formatted']],
  delivery: [['edit_review', 'Internal review of the edit done'], ['preview_sent', 'Client preview sent'], ['final_sent', 'Final files delivered to the client']]
};
const CAT_LABEL = { livestream: 'Livestream readiness', sound: 'Sound readiness', backup: 'Footage backup', delivery: 'Delivery', display: 'Screen / display setup' };
let selected = null, tab = 'summary', stageFilter = 'active', subStage = '', typeFilter = '', yearFilter = '', searchQ = '', filtersOpen = false, listHidden = false;
// Smart tabs, same idea as Charis: Coming up, Active, In post, Done. Each project sits in exactly one of Active / In post / Done.
const PRE = ['Enquiry', 'Quoted', 'Confirmed', 'Planning', 'Production'], POST = ['Editing', 'Review'], DONE = ['Delivered and paid'];
const day = d => (d ? String(d).slice(0, 10) : '');
const todayStr = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date());
const inDays = n => { const x = new Date(); x.setDate(x.getDate() + n); return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(x); };
const comingUp = j => !j.archived_at && PRE.includes(j.stage) && day(j.starts_at) >= todayStr() && day(j.starts_at) <= inDays(30);
const inTab = (j, f) => f === 'all' ? true : f === 'coming' ? comingUp(j) : f === 'active' ? PRE.includes(j.stage) && !j.archived_at : f === 'post' ? POST.includes(j.stage) && !j.archived_at : f === 'done' ? DONE.includes(j.stage) : j.stage === f;

const localDT = iso => iso ? new Date(new Date(iso).getTime() + 3 * 3600e3).toISOString().slice(0, 16) : '';
const fromLocal = v => v ? new Date(v + ':00+03:00').toISOString() : null;
// Dates only: the calendar picks the day. Times default to 08:00 to 18:00 and are kept if a job already has its own.
const dayOf = iso => iso ? localDT(iso).slice(0, 10) : '';
const startISO = (v, old) => !v ? null : old && dayOf(old) === v ? old : fromLocal(v + 'T08:00');
const endISO = (v, old) => !v ? null : old && dayOf(old) === v ? old : fromLocal(v + 'T18:00');
const whenText = (j, rows) => { if ((rows || []).filter(r => r.job_id === j.id).length > 1) return describeDays(daysOf(j, rows)); return whenTextBase(j); };
const whenTextBase = j => { const a = dayOf(j.starts_at), b = dayOf(j.ends_at || j.starts_at); if (!a) return 'Date not set'; const d = a === b ? readable(j.starts_at) : `${readable(j.starts_at)} to ${readable(j.ends_at)}`; const days = a === b ? 0 : Math.round((new Date(b) - new Date(a)) / 864e5) + 1; return d + (days > 1 ? ` (${days} days)` : ''); };
const time = iso => iso ? new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Kampala' }).format(new Date(iso)) : '';
const isLate = j => j.delivery_due_at && !j.delivered_at && new Date(j.delivery_due_at) < new Date();

async function rows(client, table, jobId, order = 'id') {
  const { data, error } = await withTimeout(client.from(table).select('*').eq('job_id', jobId).order(order));
  if (error) throw new Error(error.message);
  return data || [];
}

// ---------- list ----------
function listView(ctx) {
  // A chosen project (or a new booking) fills the whole page.
  const hasSel = selected === 'new' || !!ctx.job;
  const name = id => ctx.clients.find(c => c.id === id)?.organisation || ctx.clients.find(c => c.id === id)?.name || '';
  const active = j => !DONE.includes(j.stage) && !j.archived_at;
  const q = searchQ.trim().toLowerCase();
  const base = ctx.jobs.filter(j => !q || [j.title, j.reference, j.venue, j.service_type, name(j.client_id)].join(' ').toLowerCase().includes(q));
  const pool = base.filter(j => inTab(j, stageFilter) && (!yearFilter || (yearFilter === 'nodate' ? !/^\d{4}/.test(day(j.starts_at)) : day(j.starts_at).startsWith(yearFilter))));
  const stagesIn = STAGES.filter(st => pool.some(j => j.stage === st)), typesIn = [...new Set(pool.map(j => j.service_type).filter(Boolean))].sort();
  const years = [...new Set(base.map(j => day(j.starts_at).slice(0, 4)).filter(y => /^\d{4}$/.test(y)))].sort().reverse(), noDate = base.filter(j => !/^\d{4}/.test(day(j.starts_at))).length;
  if (subStage && !stagesIn.includes(subStage)) subStage = ''; if (typeFilter && !typesIn.includes(typeFilter)) typeFilter = ''; if (yearFilter && !years.includes(yearFilter) && yearFilter !== 'nodate') yearFilter = '';
  // Nearest first: today and upcoming dates by soonest, then dates already past (most recent first), then no date. Finished work goes last, newest first.
  const t0 = todayStr(), rank = j => DONE.includes(j.stage) ? 3 : !day(j.starts_at) ? 2 : day(j.starts_at) >= t0 ? 0 : 1;
  const when2 = j => new Date(day(j.starts_at) || '1970-01-01');
  const shown = pool.filter(j => (!subStage || j.stage === subStage) && (!typeFilter || j.service_type === typeFilter))
    .sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? when2(a) - when2(b) : when2(b) - when2(a)));
  const showFilters = filtersOpen || subStage || typeFilter || yearFilter;
  const cnt = f => base.filter(j => inTab(j, f)).length;
  const late = ctx.jobs.filter(isLate).length;
  const tabs = [['coming', 'Coming up'], ['active', 'Active'], ['post', 'In post'], ['done', 'Done'], ['all', 'All']];
  const chip = (attr, val, label, on, n) => `<button class="chip${on ? ' on' : ''}" ${attr}="${e(val)}" title="${e(label)}">${e(label.length > 28 ? label.slice(0, 27) + '…' : label)}${n != null ? ` <small>${n}</small>` : ''}</button>`;
  const when = j => { const d = day(j.starts_at); if (!d) return ''; const n = Math.round((new Date(d) - new Date(todayStr())) / 864e5); return PRE.includes(j.stage) && n >= 0 && n <= 30 ? `<em class="status soon">${n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : 'In ' + n + ' days'}</em>` : ''; };
  return `<div class="module-toolbar"><div><strong>${ctx.jobs.filter(active).length} active project${ctx.jobs.filter(active).length === 1 ? '' : 's'}</strong><span>${late ? `${late} delivery${late === 1 ? '' : 'ies'} late` : 'No late deliveries'}</span></div><button class="button primary" data-new>+ Book a Job</button></div>
   <div class="proj-split${hasSel ? ' has-sel' : ''}${hasSel && listHidden ? ' list-hidden' : ''}"><aside class="proj-side">
   <div class="proj-search"><input type="search" data-psearch placeholder="Search by project, client, reference or venue" value="${e(searchQ)}"><button type="button" class="proj-filter-btn${showFilters ? ' on' : ''}" data-ptoggle>Filters${(subStage ? 1 : 0) + (typeFilter ? 1 : 0) + (yearFilter ? 1 : 0) ? ` <b>${(subStage ? 1 : 0) + (typeFilter ? 1 : 0) + (yearFilter ? 1 : 0)}</b>` : ''}</button></div>
   <div class="proj-tabs">${tabs.map(([k, l]) => `<button type="button" class="${stageFilter === k ? 'on' : ''}" data-stage="${k}">${l}<b>${cnt(k)}</b></button>`).join('')}</div>
   ${showFilters ? `<div class="proj-filters">` : ''}${showFilters && (years.length > 1 || (years.length && noDate)) ? `<div class="chip-row sub">${chip('data-year', '', 'All years', !yearFilter, base.length)}${years.map(y => chip('data-year', y, y, yearFilter === y, base.filter(j => day(j.starts_at).startsWith(y)).length)).join('')}${noDate ? chip('data-year', 'nodate', 'No date', yearFilter === 'nodate', noDate) : ''}</div>` : ''}
   ${showFilters && stagesIn.length > 1 ? `<div class="chip-row sub">${chip('data-sub', '', 'All stages', !subStage)}${stagesIn.map(st => chip('data-sub', st, st, subStage === st, pool.filter(j => j.stage === st).length)).join('')}</div>` : ''}
   ${showFilters && typesIn.length > 1 ? `<div class="chip-row sub">${chip('data-type', '', 'All types', !typeFilter)}${typesIn.map(t => chip('data-type', t, t, typeFilter === t, pool.filter(j => j.service_type === t).length)).join('')}</div>` : ''}${showFilters ? '</div>' : ''}
   <section class="proj-list">${shown.length ? shown.map(j => `<button class="proj-card${DONE.includes(j.stage) ? ' is-done' : ''}${j.id === selected ? ' active' : ''}" data-row="${j.id}"><span class="pc-top"><strong class="pc-title">${e(j.title)}</strong>${when(j)}</span><span class="pc-meta">${e(j.reference)} · ${readable(j.starts_at)}</span>${name(j.client_id) ? `<span class="pc-client">${e(name(j.client_id))}</span>` : ''}${j.venue ? `<span class="pc-venue">📍 ${e(j.venue)}</span>` : ''}<span class="pc-badges"><em class="status">${e(j.stage)}</em>${depBadge(ctx, j)}${overdueBadge(j)}${isLate(j) ? '<em class="overdue">Delivery late</em>' : ''}</span><i class="stage-prog"><b style="width:${Math.round((STAGES.indexOf(j.stage) + 1) / STAGES.length * 100)}%"></b></i></button>`).join('') : empty('Nothing here. Try another tab, or press + Book a Job.')}</section>
   </aside>
   <section class="proj-main">${hasSel ? `<div class="job-back"><button type="button" class="button secondary small" data-back>← All projects</button><button type="button" class="button secondary small proj-hide" data-plist>${listHidden ? '☰ Show list' : '☰ Hide list'}</button>${ctx.job ? `<span class="muted">${e(ctx.job.reference)} · ${e(ctx.job.title)}</span>` : ''}</div><div class="job-page">${selected === 'new' ? newJob(ctx) : detail(ctx)}</div>` : '<div class="select-prompt"><h2>Pick a project</h2><p>Choose one from the list to see its details here, or book a new one.</p></div>'}</section></div>
</div>`;
}
// Team and kit chosen while booking, with live double-booking warnings.
function bookTeamKit(ctx) {
  const m = canViewMoney(ctx.identity.role), people = ctx.crew.filter(c => c.active);
  const opts = crewOptionsFor(people, ROLES[0], isPartner);
  const row = i => `<div class="book-row" data-brow>${selectField(`t_crew_${i}`, i ? 'Person or team' : 'Person or team', '', opts)}${selectField(`t_role_${i}`, 'Doing what', ROLES[0], ROLES.map(r => [r, r]))}${m ? field(`t_pay_${i}`, 'Pay (UGX)', '', { type: 'number', extra: 'min="0"' }) : ''}<small class="override" data-tbusy hidden></small></div>`;
  return `<div class="span-2 book-block"><p class="eyebrow skills-head">TEAM FOR THIS JOB</p><p class="muted small-note">Who goes, what they do and what they are paid. People already booked at that time are flagged. Partner companies (like Charis Creations) count as a subcontract cost in profit.</p>
    ${[0, 1, 2, 3, 4].map(row).join('')}<div data-bhint></div>${people.some(c => /charis/i.test(c.name)) ? '' : '<button type="button" class="text-button" data-addcharis>+ Add Charis Creations as a partner company</button>'}</div>
   <div class="span-2 book-block"><p class="eyebrow skills-head">KIT FOR THIS JOB</p><p class="muted small-note">Pick the date and time first: anything already booked or out on another job is flagged.</p>
    ${selectField('b_kit', 'Whole kit (optional)', '', [['', 'No kit, pick items below']].concat(ctx.gear.kits.filter(k => k.active).map(k => [k.id, k.name])))}
    <div data-needs></div>${groupedItems(ctx.gear.items.filter(i => i.active), 'b_item', i => ` <small class="override" data-gbusy="${i.id}" hidden></small>`) || '<p class="muted small-note">Add items in Equipment first.</p>'}
    <label class="check-label"><input type="checkbox" name="b_force"> Book people even if they clash (kit is never double-booked)</label></div>`;
}
function newJob(ctx) {
  const clientOpts = [['__new', '+ New client (type their details below)'], ['', '…or choose a saved client']].concat(ctx.clients.map(c => [c.id, c.organisation ? `${c.name} (${c.organisation})` : c.name]));
  return `<form id="newjob-form" class="record-form"><div class="form-title span-2"><div><p class="eyebrow">NEW JOB</p><h2>Book a Job</h2></div></div>
   ${selectField('client_id', 'Client', '__new', clientOpts)}<div class="span-2 new-client" data-newclient style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px">${field('nc_name', 'Client name', '', { required: true })}${field('nc_phone', 'Phone / WhatsApp', '', { type: 'tel' })}${field('nc_org', 'Organisation (optional)', '')}</div>${field('title', 'Project title', '', { required: true })}
   ${field('venue', 'Venue', '')}${servicePicker([])}
   ${canViewMoney(ctx.identity.role) ? `${field('price', 'Agreed price (UGX, optional)', '', { type: 'number', extra: 'min="1" step="1"' })}${field('deposit', 'Deposit already received (UGX, optional)', '', { type: 'number', extra: 'min="1" step="1"' })}${selectField('dep_method', 'Deposit paid by', 'mtn_momo', [['mtn_momo', 'MTN MoMo'], ['airtel_money', 'Airtel Money'], ['bank', 'Bank'], ['cash', 'Cash']])}` : ''}
   ${field('starts_at', 'First day', '', { type: 'date', required: true })}${field('ends_at', 'Last day (same day if it is one day)', '', { type: 'date', required: true })}
   <p class="muted small-note span-2">For a conference over several days, pick the first and last day. The team and kit are held for all of those days.</p>
   ${ctx.jobs.some(x => 'post_production' in x) ? '<label class="check-label span-2"><input type="checkbox" name="post_production"> This job has post-production (editing and client review)<small class="muted">Leave off for live events, screens and sound. Turn on for documentaries and music videos. You can change it later.</small></label>' : ''}
   ${bookTeamKit(ctx)}
   <div class="form-actions span-2"><button class="button primary" type="submit">Book job</button><button class="button secondary" type="button" data-cancel>Cancel</button></div></form>`;
}

// ---------- detail ----------
function detail(ctx) {
  const j = ctx.job;
  const c = ctx.clients.find(x => x.id === j.client_id) || {};
  const tabs = [['summary', 'Overview'], ['overview', 'Edit'], ...(canViewMoney(ctx.identity.role) ? [['quote', ctx.jq?.quote ? 'Quote ✓' : 'Quote']] : []), ['links', 'Client links'], ...(canViewMoney(ctx.identity.role) ? [['money', 'Money']] : []), ['crew', `Team (${ctx.crewRows.length})`], ['gear', `Kit (${ctx.gear.all.filter(g => g.job_id === ctx.job.id).length})`], ['brief', j.brief_status === 'submitted' ? 'Client brief ✓' : 'Client brief'], ['spec', 'Pre-Event'], ['checklist', 'Checklist'], ['changes', `Changes (${ctx.changes.length})`], ['revisions', `Post-Production (${ctx.revisions.length})`]];
  const done = ctx.checks.filter(x => x.completed_at).length;
  return `<div class="job-head"><div><p class="eyebrow"><span class="ref-chip">${e(j.reference)}</span> <em class="status">${e(j.stage)}</em> · ${e(c.organisation || c.name || '')}</p><h2>${e(j.title)}</h2><p class="muted">${whenText(j, ctx.days)}${j.venue ? ' · ' + e(j.venue) : ''}</p></div>
    <div class="job-actions"><button type="button" class="button secondary" data-jtab="overview">Edit</button><button type="button" class="button secondary" data-dup>Duplicate</button>${ctx.identity.role === 'owner' ? '<button type="button" class="button danger" data-delete-top>Delete</button>' : ''}</div>
    <div class="stage-track">${pathFor(j).map((s, i, p) => `<span class="${p.indexOf(j.stage) >= i ? 'on' : ''}" title="${e(s)}"></span>`).join('')}<small>${e(j.stage)}</small></div></div>
   ${depositBanner(ctx)}
   <div class="tab-row">${tabs.map(([k, l]) => `<button class="tab${tab === k ? ' active' : ''}" data-jtab="${k}">${e(l)}</button>`).join('')}</div>
   ${tab === 'summary' ? summaryTab(ctx) : tab === 'quote' ? jobQuoteTab(ctx) : tab === 'crew' ? crewTab(ctx) : tab === 'gear' ? gearTab(ctx) : tab === 'links' && ctx.links ? linksTab(ctx) : tab === 'money' && ctx.money ? moneyTab(ctx) : tab === 'brief' ? briefTab(ctx) : tab === 'spec' ? specTab(ctx) : tab === 'checklist' ? checklistTab(ctx, done) : tab === 'changes' ? changesTab(ctx) : tab === 'revisions' ? revisionsTab(ctx) : overviewTab(ctx)}`;
}
// Badges on the project list.
function depBadge(ctx, j) {
  if (!ctx.jobMoney) return '';
  const invs = ctx.jobMoney.inv.filter(i => i.job_id === j.id && i.status !== 'void'); if (!invs.length) return '';
  const b = invs.map(i => ctx.jobMoney.bal.find(x => x.invoice_id === i.id) || {}), tot = b.reduce((s, x) => s + Number(x.invoice_total || 0), 0), rec = b.reduce((s, x) => s + Number(x.received || 0) + Number(x.wht_withheld || 0), 0);
  return rec <= 0 ? '<small class="badge-dot no">● no deposit</small>' : rec + 0.5 >= tot ? '<small class="badge-dot ok">● paid</small>' : '<small class="badge-dot dep">● dep</small>';
}
function overdueBadge(j) {
  if (['Delivered and paid'].includes(j.stage) || !j.ends_at) return '';
  const done = ['Editing', 'Review'].includes(j.stage), days = Math.floor((Date.now() - new Date(j.ends_at)) / 864e5);
  return !done && days > 0 && STAGES.indexOf(j.stage) < STAGES.indexOf('Editing') ? `<small class="overdue">🔥 Overdue ${days}d</small>` : '';
}
// The one thing to do next on this project, with one button. The choice is made by nextAction() in nextaction.js (unit tested).
const sure = (title, intro, submit) => askForm({ title, intro, fields: [], submit });
function nextStep(ctx) {
  const j = ctx.job, a = actionFor(ctx), head = `NEXT STEP · NOW ${a.stage.toUpperCase()} · STEP ${a.step} OF ${a.steps}`;
  const warn = [];
  if (a.key === 'stage') {
    if (j.stage === 'Confirmed' && !ctx.crewRows.length) warn.push('no team yet');
    if (j.stage === 'Planning') { if (!ctx.crewRows.length) warn.push('no team assigned'); if (ctx.crewRows.some(r => r.availability !== 'confirmed')) warn.push('some crew have not confirmed'); if (!ctx.gear.all.some(r => r.job_id === j.id)) warn.push('no kit reserved'); }
  }
  if (a.key === 'done') return `<div class="next-bar done" data-next-action="done"><div><p class="eyebrow">${e(head)}</p><p class="nb-why"><b>Why:</b> ${e(a.why)}</p></div></div>`;
  const id = a.invoiceId || a.quoteId || a.crewPayId || '';
  const canDone = ['Confirmed', 'Planning', 'Production', 'Editing', 'Review'].includes(j.stage) && !(a.key === 'stage' && a.to === 'Delivered and paid');   // a job can be marked done from any working stage, whatever else is waiting
  const doneBtn = canDone ? `<button type="button" class="button secondary nb-btn" data-na="stage" data-to="Delivered and paid" data-markdone>Mark job done</button>` : '';
  return `<div class="next-bar" data-next-action="${e(a.key)}"><div class="nb-text"><p class="eyebrow">${e(head)}</p><button type="button" class="button primary nb-btn" data-na="${e(a.key)}" data-id="${e(id)}" data-to="${e(a.to || '')}">${e(a.label)}</button>${doneBtn}<p class="nb-why"><b>Why:</b> ${e(a.why)}${warn.length ? ` <span class="overdue">Check: ${e(warn.join(', '))}.</span>` : ''}</p></div></div>`;
}
// A job that is marked done shows what is still unfinished as a plain list (never blocks anything).
function stillList(ctx) {
  const j = ctx.job; if (j.stage !== 'Delivered and paid') return '';
  const list = stillToDo({ role: ctx.identity.role, invoices: ctx.money?.invoices || [], balances: Object.fromEntries((ctx.money?.bals || []).map(b => [b.invoice_id, b])), kitOut: ctx.gear.out.filter(c => c.job_id === j.id && !c.returned_at).length, unbilledChanges: (ctx.changes || []).filter(c => !(ctx.charges || []).some(x => x.change_id === c.id)).length });
  return `<section class="panel still-todo" data-still-todo><div class="panel-heading"><h2>${list.length ? 'Still to do' : 'All tidy'}</h2><span class="subtle-label">Job done${j.delivered_at ? ' ' + readable(j.delivered_at) : ''}</span></div>${list.length ? `<ul class="still-list">${list.map(x => `<li data-still="${x.key}">${e(x.text)}</li>`).join('')}</ul>` : '<p class="muted small-note calm">Nothing is waiting on this job.</p>'}</section>`;
}
// Day facts from the client's brief.
function dayFacts(j) {
  const b = j.brief || {}, f = (l, v) => v ? `<div><small>${l}</small><b>${e(v)}</b></div>` : '';
  const html = f(b.w_names ? 'COUPLE' : 'EVENT', b.w_names || b.ev_name) + f('VENUE', b.venue || j.venue) + f('TIME', b.ev_start ? `${b.ev_start}${b.ev_end ? ' to ' + b.ev_end : ''}` : '') + f('GUESTS', b.guests) + f('SET-UP ACCESS', b.setup) + f('ON-SITE CONTACT', b.site_name ? `${b.site_name}${b.site_phone ? ' · ' + b.site_phone : ''}` : '') + f('GETTING READY', b.w_prep) + f('CEREMONY', b.w_ceremony) + f('RECEPTION', b.w_reception);
  return html ? `<section class="panel day-facts"><div class="panel-heading"><h2>📍 Day facts</h2><span class="subtle-label">From the client's brief</span></div><div class="facts-grid">${html}</div></section>` : '';
}
// Summary: everything about this one project on one screen.
function summaryTab(ctx) {
  const j = ctx.job, m = canViewMoney(ctx.identity.role), owner = ctx.identity.role === 'owner';
  const c = ctx.clients.find(x => x.id === j.client_id) || {};
  const who = id => ctx.crew.find(p => p.id === id) || {};
  const pay = id => ctx.pay.find(p => p.job_crew_id === id);
  const kit = ctx.gear.all.filter(r => r.job_id === j.id).map(r => ({ r, i: ctx.gear.items.find(x => x.id === r.equipment_id) || { name: 'Item', category: 'Other' } }));
  const clash = r => !!clashFor({ jobId: j.id, days: daysOf(j, ctx.days), key: 'equipment_id', id: r.equipment_id, rows: ctx.gear.all, jobs: ctx.jobs, dayRows: ctx.days });
  const box = (title, go, body) => `<section class="panel sum-box"><div class="panel-heading"><h2>${title}</h2>${go ? `<button type="button" class="text-button" data-jtab="${go}">Open</button>` : ''}</div><div class="money-body">${body}</div></section>`;
  // Money
  let moneyBox = '';
  if (m && ctx.money) {
    const live = ctx.money.invoices.filter(i => i.status !== 'void' && i.currency === 'UGX'), bal = id => ctx.money.bals.find(b => b.invoice_id === id) || {};
    const inv = live.reduce((s, i) => s + Number(bal(i.id).invoice_total || 0), 0), rec = live.reduce((s, i) => s + Number(bal(i.id).received || 0) + Number(bal(i.id).wht_withheld || 0), 0);
    const team = ctx.pay.filter(p => (p.currency || 'UGX') === 'UGX').reduce((s, p) => s + Number(p.agreed_amount || 0), 0), other = ctx.money.expenses.filter(x => x.currency === 'UGX').reduce((s, x) => s + Number(x.amount || 0), 0);
    const row = (l, v, b) => `<tr><td>${l}</td><td class="num">${b ? '<strong>' : ''}${v}${b ? '</strong>' : ''}</td></tr>`;
    moneyBox = box('💰 Money', 'money', inv ? `<table class="data-table"><tbody>${row('Price (invoiced)', money(inv))}${row('Paid by client', money(rec))}${row('Still to collect', money(Math.max(0, inv - rec)), true)}${row('Team and partners', '− ' + money(team))}${row('Other costs', '− ' + money(other))}${owner ? row('Company keeps', money(inv - team - other), true) : ''}</tbody></table>` : '<p class="muted">No price set yet. <button type="button" class="text-button" data-jtab="money">Set the price</button></p>');
  }
  const teamBox = box(`👥 Team (${ctx.crewRows.length})`, 'crew', ctx.crewRows.length ? `<table class="data-table"><tbody>${ctx.crewRows.map(r => { const p = who(r.crew_id), pp = pay(r.id); return `<tr><td><strong>${e(p.name || '')}</strong><small>${e(r.role)}${r.call_time ? ' · call ' + time(r.call_time) : ''}</small></td><td><em class="${r.availability === 'confirmed' ? 'status' : 'overdue'}">${r.availability === 'confirmed' ? 'Confirmed' : r.availability === 'declined' ? 'Declined' : 'Waiting'}</em></td>${m ? `<td class="num">${pp ? money(pp.agreed_amount) : '<small class="overdue">No pay set</small>'}</td>` : ''}</tr>`; }).join('')}</tbody></table>` : '<p class="muted">Nobody assigned yet. <button type="button" class="text-button" data-jtab="crew">Add the team</button></p>');
  const kitBox = box(`🎒 Kit (${kit.length})`, 'gear', `${needsHTML(j.services || [], kit.map(k => k.i))}${kit.length ? `<table class="data-table"><tbody>${kit.map(({ r, i }) => `<tr><td>${CAT_ICON[i.category] || '📦'} ${e(i.name)}</td><td>${clash(r) ? '<em class="overdue">Clash with another job</em>' : '<em class="status">Booked</em>'}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No kit reserved yet. <button type="button" class="text-button" data-jtab="gear">Reserve kit</button></p>'}`);
  const facts = `<div class="sum-facts"><p><b>Client:</b> ${e(c.organisation || c.name || '-')}${c.phone ? ' · ' + e(c.phone) : ''}</p><p><b>When:</b> ${whenText(j, ctx.days)}</p><p><b>Where:</b> ${e(j.venue || 'Venue not set')}</p><p><b>Brief:</b> ${j.brief_status === 'submitted' ? '✓ Filled in by the client' : 'Not filled in yet'} · <b>Terms:</b> ${j.terms_signed_at ? '✓ Signed' : 'Not signed yet'}</p>${j.delivery_due_at ? `<p><b>Delivery due:</b> ${readable(j.delivery_due_at)}${j.delivered_at ? ' · ✓ Delivered' : ''}</p>` : ''}</div>`;
  return nextStep(ctx) + stillList(ctx) + deliveryPanel(ctx) + dayFacts(j) + facts + `<div class="sum-grid">${moneyBox}${teamBox}${kitBox}</div>`;
}
// Event days: the days this job runs (Monday and Friday). The team and kit are held on these days only.
function daysPanel(ctx) {
  if (!ctx.days) return '';   // migration 028 not applied yet: the first and last day fields below are used
  const j = ctx.job, d = daysOf(j, ctx.days), single = d.length <= 1;
  return `<section class="panel event-days" data-event-days><div class="panel-heading"><div><p class="eyebrow">EVENT DAYS</p><h2>📅 ${e(describeDays(d))}</h2></div></div>
    <p class="muted small-note">The team and kit are held on these days only. A one-day job has one day. Add a day for each day the job runs.</p>
    <div class="day-chips">${d.map(x => `<span class="day-chip" data-day="${x}"><b>${e(dayLabel(x))}</b>${single ? '' : `<button type="button" class="text-button" data-day-del="${x}" aria-label="Remove ${e(dayLabel(x))}">✕</button>`}</span>`).join('')}</div>
    <div class="day-add"><label>Add a day<input type="date" data-day-new></label><button type="button" class="button secondary" data-day-add>Add this day</button></div></section>`;
}
function overviewTab(ctx) {
  const j = ctx.job, owner = ctx.identity.role === 'owner';
  return `${daysPanel(ctx)}<form id="job-form" class="record-form">
   ${selectField('stage', 'Stage', j.stage, pathFor(j).map(s => [s, s]))}${'post_production' in j ? `<label class="check-label span-2" data-post-row><input type="checkbox" name="post_production" ${j.post_production ? 'checked' : ''} ${j.post_production && !canTurnOffPost(j) ? 'disabled' : ''}> This job has post-production (editing and client review)<small class="muted">${j.post_production && !canTurnOffPost(j) ? 'Move the job out of Editing or Review before turning this off.' : 'Off for live events, screens and sound: the job goes from the event straight to Delivered and paid. Turn it on for documentaries and music videos. You can change it later without losing anything.'}</small></label>` : ''}${selectField('booking_evidence_type', 'Booking confirmed by', j.booking_evidence_type || '', EVIDENCE)}
   ${field('title', 'Project title', j.title, { required: true })}${servicePicker(j.services || [])}
   ${ctx.days ? '' : `${field('starts_at', 'First day', dayOf(j.starts_at), { type: 'date', required: true })}${field('ends_at', 'Last day (same day if it is one day)', dayOf(j.ends_at), { type: 'date', required: true })}`}
   ${field('venue', 'Venue', j.venue)}${field('audience_size', 'Audience size', j.audience_size, { type: 'number', extra: 'min="0"' })}
   ${field('venue_contact_name', 'Venue / client contact on the day', j.venue_contact_name)}${field('venue_contact_phone', 'Contact phone', j.venue_contact_phone)}
   ${textArea('operational_brief', 'Production brief', j.operational_brief, 'What the client wants, running order, special moments. No prices here.')}
   ${textArea('call_sheet_brief', 'Notes for the crew call sheet', j.call_sheet_brief, 'Dress code, parking, meals, where to meet.')}
   <div class="span-2 subhead"><p class="eyebrow">DELIVERY</p></div>
   ${field('delivery_due_at', 'Delivery due', localDT(j.delivery_due_at), { type: 'datetime-local' })}${field('delivery_link', 'Delivery link (optional, Google Drive etc.)', j.delivery_link)}
   ${field('included_revisions', 'Revision rounds included', j.included_revisions, { type: 'number', extra: 'min="0"' })}
   <label class="check-label"><input type="checkbox" name="delivered" ${j.delivered_at ? 'checked' : ''}> Job completed${j.delivered_at ? ` <small>${readable(j.delivered_at)}</small>` : ''}</label>
   <div class="span-2 subhead"><p class="eyebrow">PERMISSION TO PUBLISH</p></div>
   <label class="check-label span-2"><input type="checkbox" name="publication_consent" ${j.publication_consent ? 'checked' : ''}> The client agrees we may use photos and videos from this project in our portfolio and social media</label>
   ${field('consent_restrictions', 'Any limits (e.g. no faces of children, no logo)', j.consent_restrictions)}
   <div class="form-actions span-2"><button class="button primary" type="submit">Save project</button><button class="button secondary" type="button" data-cancel>Close</button>${owner ? '<button class="button danger" type="button" data-delete>Delete</button>' : ''}</div></form>`;
}
function crewTab(ctx) {
  const money_ = canViewMoney(ctx.identity.role), j = ctx.job;
  const pay = id => ctx.pay.find(p => p.job_crew_id === id);
  const who = id => ctx.crew.find(c => c.id === id) || {};
  const clash = r => !!clashFor({ jobId: r.job_id, days: daysOf(ctx.job, ctx.days), key: 'crew_id', id: r.crew_id, rows: ctx.allCrewRows, jobs: ctx.jobs, dayRows: ctx.days, skip: o => o.id === r.id || isPartner(who(o.crew_id)) }) && !isPartner(who(r.crew_id));
  const crewOpts = crewOptionsFor(ctx.crew.filter(c => c.active), ROLES[0], isPartner);
  return `${ctx.crewRows.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Person</th><th>Role</th><th>Call time</th><th>Status</th>${money_ ? '<th>Agreed pay</th>' : ''}<th></th></tr></thead><tbody>
   ${ctx.crewRows.map(r => { const p = pay(r.id), c = who(r.crew_id); return `<tr data-jc="${r.id}"><td><strong>${e(c.name || '')}</strong>${isPartner(c) ? '<small class="source-badge">Partner company · subcontract</small>' : ''}<small>${e(c.phone || '')}</small>${clash(r) ? '<small class="override">Also booked on another project at this time</small>' : ''}</td><td>${e(r.role)}${r.instructions ? `<small>${e(r.instructions)}</small>` : ''}</td><td>${r.call_time ? readable(r.call_time) + ' ' + time(r.call_time) : '-'}</td>
    <td><select class="mini-select" data-avail>${[['pending', 'Waiting'], ['confirmed', 'Confirmed'], ['declined', 'Declined']].map(([k, l]) => `<option value="${k}"${r.availability === k ? ' selected' : ''}>${l}</option>`).join('')}</select></td>
    ${money_ ? `<td><input class="mini wide" type="number" min="0" data-pay value="${value(p?.agreed_amount)}" placeholder="UGX">${p && Number(p.paid_amount) ? `<small>Paid ${money(p.paid_amount)}</small>` : ''}</td>` : ''}
    <td class="row-actions"><button type="button" class="text-button" data-sheet>Call sheet</button><button type="button" class="text-button" data-calllink>Send link</button>${money_ ? '<button type="button" class="text-button" data-save-pay>Save pay</button><button type="button" class="text-button" data-paid>Mark paid</button>' : ''}<button type="button" class="text-button danger-text" data-remove>Remove</button></td></tr>`; }).join('')}</tbody></table></div>` : empty('No crew on this project yet.')}
   ${partnerHint(ctx, `${j.title} ${(j.services || []).join(' ')}`)}
   <form id="crew-form" class="record-form line-form"><div class="form-title span-2"><p class="eyebrow">ADD CREW</p>${ctx.crew.length ? '' : '<a class="text-button" href="#crew">Add people to the crew directory first</a>'}</div>
    ${selectField('crew_id', 'Person', '', crewOpts)}${selectField('role', 'Role', ROLES[0], ROLES.map(r => [r, r]))}
    ${field('call_time', 'Call time', localDT(new Date(new Date(j.starts_at).getTime() - 2 * 3600e3).toISOString()), { type: 'datetime-local' })}${money_ ? field('agreed', 'Agreed pay (UGX)', '', { type: 'number', extra: 'min="0"' }) : ''}
    ${field('instructions', 'Instructions for this person', '')}
    <div class="form-actions span-2"><button class="button primary" type="submit">Add to project</button></div></form>`;
}
function partnerHint(ctx, text) {
  const partners = ctx.crew.filter(c => c.active && isPartner(c));
  const charis = partners.find(c => /charis/i.test(c.name));
  if (!PARTNER_HINT.test(text || '')) return '';
  return `<div class="alert plain partner-hint"><b>🤝 Suggested partner team: Charis Creations</b>Photography, weddings and serious post-production. Add them below with the role "Partner team" and the amount Tony will pay them, so profit is right.${charis ? '' : ' <button type="button" class="text-button" data-addcharis>+ Add Charis Creations as a partner company</button>'}</div>`;
}
function checklistTab(ctx, done) {
  const cats = [...new Set(ctx.checks.map(c => c.category))];
  const missing = Object.keys(TEMPLATES).filter(k => !cats.includes(k));
  return `<div class="module-toolbar"><div><strong>${done} of ${ctx.checks.length} done</strong><span>${ctx.checks.length ? 'Tick each item as it is checked on site' : 'Add the checklists this project needs'}</span></div><div>${missing.map(k => `<button class="button secondary" data-template="${k}">+ ${e(CAT_LABEL[k])}</button>`).join('')}</div></div>
   ${cats.map(cat => `<div class="check-group"><h3>${e(CAT_LABEL[cat] || cat)}</h3>${ctx.checks.filter(c => c.category === cat).map(c => `<label class="check-item${c.completed_at ? ' done' : ''}"><input type="checkbox" data-check="${c.id}" ${c.completed_at ? 'checked' : ''}><span>${e(c.label)}${c.completed_at ? `<small>Done ${readable(c.completed_at)} ${time(c.completed_at)}</small>` : ''}</span></label>`).join('')}</div>`).join('')}`;
}
function changesTab(ctx) {
  const money_ = canViewMoney(ctx.identity.role);
  const billed = id => ctx.charges.find(c => c.change_id === id);
  return `<p class="muted small-note">Anything the client adds on the day (extra hour, extra camera, extra venue) goes here, so it is never forgotten on the bill.</p>
   ${ctx.changes.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Change</th><th>Asked by</th><th>When</th>${money_ ? '<th>Billing</th>' : ''}</tr></thead><tbody>${ctx.changes.map(ch => { const b = billed(ch.id); return `<tr data-change="${ch.id}"><td>${e(ch.description)}</td><td>${e(ch.requested_by || '-')}</td><td>${readable(ch.occurred_at)}</td>${money_ ? `<td>${b ? `<em class="status">Billed ${money(b.amount, b.currency)}</em>` : '<button type="button" class="text-button" data-bill>Add to bill</button>'}</td>` : ''}</tr>`; }).join('')}</tbody></table></div>` : empty('No changes logged.')}
   <form id="change-form" class="record-form line-form"><div class="form-title span-2"><p class="eyebrow">LOG A CHANGE</p></div>${field('description', 'What changed?', '', { required: true })}${field('requested_by', 'Who asked for it?', '')}<div class="form-actions span-2"><button class="button primary" type="submit">Log change</button></div></form>`;
}
function revisionsTab(ctx) {
  const inc = Number(ctx.job.included_revisions ?? 2);
  return `<p class="muted small-note">${inc} revision round${inc === 1 ? ' is' : 's are'} included. Extra rounds are flagged so they can be charged.</p>
   ${ctx.revisions.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Round</th><th>Feedback</th><th>Requested</th><th>Status</th></tr></thead><tbody>${ctx.revisions.map(r => `<tr data-rev="${r.id}"><td><strong>Round ${r.round_number}</strong>${r.round_number > inc ? '<small class="override">Chargeable round</small>' : ''}</td><td>${e(r.feedback)}${r.preview_link ? `<small><a href="${e(r.preview_link)}" target="_blank" rel="noopener">Preview link</a></small>` : ''}</td><td>${readable(r.requested_at)}</td><td>${r.completed_at ? '<em class="status">Done</em>' : '<button type="button" class="text-button" data-rev-done>Mark done</button>'}</td></tr>`).join('')}</tbody></table></div>` : empty('No revision requests yet.')}
   <form id="rev-form" class="record-form line-form"><div class="form-title span-2"><p class="eyebrow">NEW REVISION REQUEST · ROUND ${ctx.revisions.length + 1}${ctx.revisions.length + 1 > inc ? ' (CHARGEABLE)' : ''}</p></div>${textArea('feedback', 'Client feedback (all points in one place)', '')}${field('preview_link', 'Preview link', '')}<div class="form-actions span-2"><button class="button primary" type="submit">Save request</button></div></form>`;
}

// ---------- WhatsApp call sheet ----------
function callSheet(ctx, r) {
  const j = ctx.job, c = ctx.crew.find(x => x.id === r.crew_id) || {}, p = ctx.pay.find(x => x.job_crew_id === r.id);
  const lines = [`Hello ${c.name || ''}, you are booked with ${CONFIG.name}.`, '', `Job: ${j.reference} ${j.title}`, `Date: ${readable(j.starts_at)}`, `Call time: ${r.call_time ? time(r.call_time) + ' on ' + readable(r.call_time) : time(j.starts_at)}`, `Venue: ${j.venue || 'to be confirmed'}`];
  if (j.venue_contact_name || j.venue_contact_phone) lines.push(`On-site contact: ${[j.venue_contact_name, j.venue_contact_phone].filter(Boolean).join(', ')}`);
  lines.push(`Your role: ${r.role}`);
  if (r.instructions) lines.push(`Instructions: ${r.instructions}`);
  if (j.call_sheet_brief) lines.push('', j.call_sheet_brief);
  if (p && canViewMoney(ctx.identity.role)) lines.push('', `Agreed pay: ${money(p.agreed_amount, p.currency)}`);
  lines.push('', 'Please reply YES to confirm. Thank you.');
  whatsappTo(c.phone, lines.join('\n'));
}

// ---------- draw & bind ----------
let resetNext = false, afterClick = null;
// Event days (migration 028). null before it is applied: every job then runs each day from its first to its last day.
const loadDays = async client => { try { return await listRows(client, 'job_days', 'day', true); } catch { return null; } };
// The page that actually scrolls: the nearest scrollable parent, else the window.
const scrollParent = el => { for (let n = el?.parentElement; n; n = n.parentElement) { const o = window.getComputedStyle(n).overflowY; if ((o === 'auto' || o === 'scroll') && n.scrollHeight > n.clientHeight) return n; } return document.scrollingElement || document.documentElement; };
async function draw(context) {
  const { client, host, identity } = context;
  const keepScroll = host.querySelector('.proj-list')?.scrollTop || 0;
  // Redraws after a save keep the page exactly where it was: no loading flash, no jump to the top.
  const scroller = scrollParent(host), keepY = scroller.scrollTop, hadView = !!host.querySelector('.proj-split'), reset = resetNext; resetNext = false;
  if (!hadView) host.innerHTML = '<div class="module-loading">Loading jobs…</div>';
  try {
    const [jobs, clients, crew] = await Promise.all([listRows(client, 'jobs', 'starts_at', true), listRows(client, 'clients', 'name', true), listRows(client, 'crew', 'name', true)]);
    const job = jobs.find(j => j.id === selected) || null;
    let extra = { crewRows: [], checks: [], changes: [], revisions: [], pay: [], charges: [], allCrewRows: [], gear: { all: [], items: [], kits: [], kitItems: [], out: [] }, money: null, links: null };
    if (selected === 'new') {
      const [all, gAll, gItems, gKits, gKitItems, gOut] = await Promise.all([listRows(client, 'job_crew', 'starts_at', true), listRows(client, 'job_equipment', 'starts_at', true), listRows(client, 'equipment', 'name', true), listRows(client, 'kits', 'name', true), listRows(client, 'kit_items', 'kit_id', true), listRows(client, 'checkouts', 'checked_out_at', false)]);
      extra = { ...extra, days: await loadDays(client), allCrewRows: all, gear: { all: gAll, items: gItems, kits: gKits, kitItems: gKitItems, out: gOut } };
    }
    if (job) {
      const m = canViewMoney(identity.role);
      const [crewRows, checks, changes, revisions, pay, charges, all] = await Promise.all([rows(client, 'job_crew', job.id), rows(client, 'job_checklists', job.id), rows(client, 'job_changes', job.id, 'occurred_at'), rows(client, 'job_revisions', job.id, 'round_number'), m ? rows(client, 'crew_pay', job.id) : [], m ? rows(client, 'job_charges', job.id) : [], listRows(client, 'job_crew', 'starts_at', true)]);
      const [gAll, gItems, gKits, gKitItems, gOut] = await Promise.all([listRows(client, 'job_equipment', 'starts_at', true), listRows(client, 'equipment', 'name', true), listRows(client, 'kits', 'name', true), listRows(client, 'kit_items', 'kit_id', true), listRows(client, 'checkouts', 'checked_out_at', false)]);
      const money_ = m && (tab === 'money' || tab === 'summary') ? await loadMoney(client, job.id, job) : null;
      const jq_ = m && (tab === 'quote' || tab === 'summary') ? await loadJobQuote(client, job) : null;
      const links_ = tab === 'links' ? { ...(await loadLinks(client, job, m)), money: m } : null;
      let delivery = null; if (job.stage === 'Delivered and paid') { try { delivery = await rows(client, 'delivery_notes', job.id, 'created_at'); } catch { delivery = null; } }
      extra = { delivery, days: await loadDays(client), links: links_, jq: jq_, money: money_, crewRows, checks, changes, revisions, pay, charges, allCrewRows: all, gear: { all: gAll, items: gItems, kits: gKits, kitItems: gKitItems, out: gOut } };
    }
    let jobMoney = null; if (canViewMoney(identity.role)) { try { const [inv, bal] = await Promise.all([listRows(client, 'invoices', 'created_at', false), withTimeout(client.from('invoice_balances').select('*')).then(r => r.data || [])]); jobMoney = { inv, bal }; } catch { jobMoney = null; } }
    context.ctx = { ...context, jobs, clients, crew, job, jobMoney, ...extra };
    host.innerHTML = listView(context.ctx);
    const pl = host.querySelector('.proj-list'); if (pl && keepScroll) pl.scrollTop = keepScroll;
    if (!reset && hadView) scroller.scrollTop = keepY;
    bind(context);
    if (afterClick) { const w = afterClick; afterClick = null; const el = host.querySelector(w.sel); if (el) { el.scrollIntoView({ block: 'center' }); if (w.click) el.click(); } }
  } catch (err) { context.ctx = null; host.innerHTML = `<div class="error-panel"><strong>Jobs could not be loaded.</strong><p>${e(err.message)}</p><button class="button secondary" data-retry>Try again</button></div>`; bind(context); }
}

function bind(context) {
  const { host, client, notify, identity } = context, ctx = context.ctx;
  const run = async (fn, ok) => { try { await fn(); if (ok) notify(ok); await draw(context); } catch (err) { notify(err.message); } };
  host.querySelector('[data-retry]')?.addEventListener('click', () => draw(context));
  if (!ctx) return;
  host.querySelector('[data-new]')?.addEventListener('click', () => { selected = 'new'; resetNext = true; draw(context); });
  host.querySelector('[data-back]')?.addEventListener('click', () => { selected = null; tab = 'summary'; resetNext = true; draw(context); });
  host.querySelectorAll('[data-stage]').forEach(b => b.addEventListener('click', () => { stageFilter = b.dataset.stage; subStage = ''; typeFilter = ''; draw(context); }));
  host.querySelector('[data-plist]')?.addEventListener('click', e2 => { listHidden = !listHidden; host.querySelector('.proj-split')?.classList.toggle('list-hidden', listHidden); e2.currentTarget.textContent = listHidden ? '☰ Show list' : '☰ Hide list'; });
  host.querySelector('[data-ptoggle]')?.addEventListener('click', () => { filtersOpen = !filtersOpen; draw(context); });
  host.querySelectorAll('[data-sub]').forEach(b => b.addEventListener('click', () => { subStage = b.dataset.sub; draw(context); }));
  host.querySelectorAll('[data-type]').forEach(b => b.addEventListener('click', () => { typeFilter = b.dataset.type; draw(context); }));
  host.querySelectorAll('[data-year]').forEach(b => b.addEventListener('click', () => { yearFilter = b.dataset.year; subStage = ''; typeFilter = ''; draw(context); }));
  const ps = host.querySelector('[data-psearch]'); if (ps) { let t; ps.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { searchQ = ps.value; if (searchQ.trim()) { stageFilter = 'all'; subStage = ''; typeFilter = ''; yearFilter = ''; } draw(context).then?.(() => { const n = host.querySelector('[data-psearch]'); n?.focus(); n?.setSelectionRange(n.value.length, n.value.length); }); }, 350); }); }
  host.querySelectorAll('[data-row]').forEach(b => b.addEventListener('click', () => { selected = b.dataset.row; tab = 'summary'; resetNext = true; draw(context); }));
  host.querySelectorAll('[data-cancel]').forEach(b => b.addEventListener('click', () => { selected = null; draw(context); }));
  bindGear(ctx, host, client, notify, run); bindSpec(ctx, host, client, notify, run); bindBrief(ctx, host, client, notify, run); bindMoney(ctx, host, client, notify, run); if (ctx.job && tab === 'quote') bindJobQuote(ctx, host, client, notify, run, t => { tab = t; draw(context); }); bindLinks(ctx, host, notify); bindDelivery(ctx, host, client, notify, run);
  host.querySelectorAll('[data-na]').forEach(naBtn => naBtn.addEventListener('click', async ev => {
    const btn = ev.currentTarget, key = btn.dataset.na, id = btn.dataset.id, to = btn.dataset.to, j = ctx.job; if (!j) return;
    const jump = async (t, sel) => { tab = t; afterClick = { sel, click: true }; await draw(context); };
    if (key === 'new_quote') { location.hash = '#quotes'; return; }
    if (key === 'open_quote' || key === 'make_invoice') { openQuote(id); location.hash = '#quotes'; return; }
    if (key === 'mark_accepted') { if (await askQuoteAccepted()) run(() => saveRow(client, 'quotes', { status: 'accepted' }, id), 'Quote marked accepted. Press Make invoice to bill it.'); return; }
    if (key === 'remind_client') { remindClient(ctx, id, notify); return; }
    if (key === 'remind_quote') { remindQuote(ctx, id, notify); return; }
    if (key === 'issue_invoice') return jump('money', `[data-binv="${id}"] [data-issue]`);
    if (key === 'pay_crew') return jump('money', `.tp-row[data-cp="${id}"] [data-tpay]`);
    if (key === 'mark_costs') return jump('money', '[data-costs-complete]');
    if (key === 'apply_split') return jump('money', '[data-applysplit]');
    if (key === 'stage') {
      const closing = to === 'Delivered and paid';
      // Mark job done is ONE tap: no questions, no blocking checks. What is unfinished shows as "Still to do" afterwards.
      if (!closing && !await sure(`Move ${j.reference} to ${to}?`, '', 'Move')) return;
      const v = { stage: to }; if (closing && !j.delivered_at) v.delivered_at = new Date().toISOString();
      try { await saveRow(client, 'jobs', v, j.id); notify(closing ? 'Job marked done.' : `Moved to ${to}.`); await draw(context); } catch (err) { notify(/production lead|owner, a director/i.test(err.message) ? 'Only the owner, a director or the production lead can mark a job done.' : err.message); }
    }
  }));
  host.querySelectorAll('[data-jtab]').forEach(b => b.addEventListener('click', () => { tab = b.dataset.jtab; draw(context); }));

  const nf = host.querySelector('#newjob-form');
  const ncBox = nf?.querySelector('[data-newclient]'), ncSel = nf?.querySelector('[name=client_id]');
  const ncToggle = () => { const on = ncSel.value === '__new'; ncBox.style.display = on ? 'grid' : 'none'; ncBox.querySelector('[name=nc_name]').required = on; };
  if (ncBox && ncSel) { ncSel.addEventListener('change', ncToggle); ncToggle(); }
  // Role picks the best people first: anyone with a matching skill is starred and listed on top.
  const wireRole = (root, personSel, roleSel) => { const ps = root.querySelector(personSel), rs = root.querySelector(roleSel); if (!ps || !rs) return; rs.addEventListener('change', () => { const keep = ps.value; ps.innerHTML = crewOptionsFor(ctx.crew.filter(c => c.active), rs.value, isPartner).map(([k, t]) => `<option value="${e(k)}"${k === keep ? ' selected' : ''}>${e(t)}</option>`).join(''); }); };
  nf?.querySelectorAll('[data-brow]').forEach(r => wireRole(r, '[name^=t_crew_]', '[name^=t_role_]'));
  { const cfm = host.querySelector('#crew-form'); if (cfm) wireRole(cfm, '[name=crew_id]', '[name=role]'); }
  const formDays = () => { const f = nf?.querySelector('[name=starts_at]')?.value, l = nf?.querySelector('[name=ends_at]')?.value; return f && l && l >= f ? rangeDays(startISO(f), endISO(l)) : []; };
  const jobRef = id => ctx.jobs.find(x => x.id === id)?.reference || 'another job';
  const crewBusy = id => { const d = formDays(); if (!d.length || !id || isPartner(ctx.crew.find(c => c.id === id))) return ''; const c = clashFor({ jobId: '__new', days: d, key: 'crew_id', id, rows: ctx.allCrewRows, jobs: ctx.jobs, dayRows: ctx.days, skip: r => isPartner(ctx.crew.find(x => x.id === r.crew_id)) }); return c ? `Already booked on ${jobRef(c.job.id)} on ${dayLabel(c.day)}` : ''; };
  const gearBusy = id => { const d = formDays(); if (!d.length) return ''; const c = clashFor({ jobId: '__new', days: d, key: 'equipment_id', id, rows: ctx.gear.all, jobs: ctx.jobs, dayRows: ctx.days }); if (c) return `booked on ${jobRef(c.job.id)} on ${dayLabel(c.day)}`; const co = ctx.gear.out.find(o => o.equipment_id === id && !o.returned_at && new Date(o.due_back_at) > new Date(startISO(nf?.querySelector('[name=starts_at]')?.value))); return co ? `out until ${readable(co.due_back_at)}` : ''; };
  const refreshBusy = () => { if (!nf) return;
    nf.querySelectorAll('[data-brow]').forEach(r => { const b = crewBusy(r.querySelector('select').value), t = r.querySelector('[data-tbusy]'); t.textContent = b; t.hidden = !b; });
    nf.querySelectorAll('[data-gbusy]').forEach(t => { const b = gearBusy(t.dataset.gbusy); t.textContent = b; t.hidden = !b; });
    const nb = nf.querySelector('[data-needs]'); if (nb) { const svc = readServices(nf), kitIds = nf.querySelector('[name=b_kit]')?.value ? ctx.gear.kitItems.filter(k => k.kit_id === nf.querySelector('[name=b_kit]').value).map(k => k.equipment_id) : [], ids = new Set([...nf.querySelectorAll('[name=b_item]:checked')].map(x => x.value).concat(kitIds)); nb.innerHTML = needsHTML(svc, ctx.gear.items.filter(i => ids.has(i.id))); nf.querySelectorAll('details.gear-cat').forEach(d => { const c = d.querySelector('[data-cat]')?.dataset.cat; if (c && nb.textContent.includes('✗') && nb.innerHTML.includes(c.split(' (')[0])) d.open = true; }); }
    const hint = nf.querySelector('[data-bhint]'); if (hint) { const text = `${nf.querySelector('[name=title]')?.value || ''} ${[...nf.querySelectorAll('input[type=checkbox]:checked')].map(x => x.closest('label')?.textContent || '').join(' ')}`; hint.innerHTML = PARTNER_HINT.test(text) ? '<p class="alert plain"><b>🤝 Suggested: Charis Creations</b>For photography, weddings and serious post-production. Add them as a row above with a Partner team role and the agreed amount.</p>' : ''; } };
  nf?.addEventListener('change', refreshBusy); nf?.addEventListener('input', ev => { if (ev.target.name === 'title') refreshBusy(); });
  host.querySelectorAll('[data-addcharis]').forEach(b => b.addEventListener('click', async () => { try { await saveRow(client, 'crew', { name: 'Charis Creations Ltd', active: true, skills: ['Partner company', 'Photography', 'Editing', 'Camera'] }, null); notify('Charis Creations added as a partner company. Add their phone number in Crew.'); await draw(context); } catch (err) { notify(err.message); } }));
  const addTeamKit = async (j, fd) => { const force = !!fd.get('b_force'), skipped = [];
    for (let i = 0; i < 5; i++) { const cid = fd.get(`t_crew_${i}`); if (!cid) continue; if (!force && crewBusy(cid)) { skipped.push(ctx.crew.find(c => c.id === cid)?.name || 'Someone'); continue; }
      const r = await saveRow(client, 'job_crew', { job_id: j.id, crew_id: cid, role: fd.get(`t_role_${i}`), call_time: new Date(new Date(j.starts_at).getTime() - 2 * 3600e3).toISOString(), starts_at: j.starts_at, ends_at: j.ends_at }, null);
      const amt = num(fd.get(`t_pay_${i}`)); if (amt != null && amt > 0) await saveRow(client, 'crew_pay', { job_crew_id: r.id, job_id: j.id, agreed_amount: amt }, null); }
    let ids = fd.getAll('b_item'); if (fd.get('b_kit')) ids = [...new Set(ids.concat(ctx.gear.kitItems.filter(k => k.kit_id === fd.get('b_kit')).map(k => k.equipment_id)))];
    for (const id of ids) { if (gearBusy(id)) { skipped.push(ctx.gear.items.find(x => x.id === id)?.name || 'An item'); continue; } await saveRow(client, 'job_equipment', { job_id: j.id, equipment_id: id, starts_at: j.starts_at, ends_at: j.ends_at }, null); }
    if (skipped.length) notify(`Not booked because they are busy at that time: ${skipped.join(', ')}. Sort these out on the Team and Kit tabs.`); };
  nf?.addEventListener('submit', ev => { ev.preventDefault(); const fd = new FormData(nf);
    const isNew = fd.get('client_id') === '__new';
    if (!isNew && !fd.get('client_id')) { notify('Choose a saved client, or pick "+ New client".'); return; }
    if (isNew && !txt(fd.get('nc_name'))) { notify('Type the new client\'s name.'); return; }
    const svc = readServices(nf); if (!svc.length) { notify('Tick at least one kind of project.'); return; }
    if (!fd.get('starts_at')) { notify('Choose the first day of the job.'); return; }
    if (!fd.get('ends_at') || fd.get('ends_at') < fd.get('starts_at')) { notify('The last day cannot be before the first day.'); return; }
    const sb = nf.querySelector('[type=submit]'); if (sb?.disabled) return; if (sb) { sb.disabled = true; sb.textContent = 'Booking…'; }
    setTimeout(() => { if (sb?.isConnected) { sb.disabled = false; sb.textContent = 'Book job'; } }, 20000);
    run(async () => { let cid = fd.get('client_id'); if (isNew) { const nc = await saveRow(client, 'clients', { name: txt(fd.get('nc_name')), phone: txt(fd.get('nc_phone')), organisation: txt(fd.get('nc_org')) }, null); cid = nc.id; } const j = await insertWithRef(client, 'jobs', 'reference', 'SM', { client_id: cid, title: fd.get('title').trim(), service_type: serviceType(svc), services: svc, venue: txt(fd.get('venue')), starts_at: startISO(fd.get('starts_at')), ends_at: endISO(fd.get('ends_at')), stage: 'Quoted', ...(nf.querySelector('[name=post_production]') ? { post_production: fd.get('post_production') === 'on' } : {}) }); selected = j.id; tab = 'brief'; await addTeamKit(j, fd); const price = num(fd.get('price')), dep = num(fd.get('deposit')); if (price && price > 0) { const inv = await createPriceInvoice(client, j, price, j.title); tab = 'money'; if (dep && dep > 0) await recordPayment(client, j, inv, Math.min(dep, price), fd.get('dep_method') || 'cash', null, 'Deposit recorded at booking'); } }, 'Project booked. The price and any deposit are on the Money tab.'); });

  nf?.querySelector('[name=starts_at]')?.addEventListener('change', ev => { const end = nf.querySelector('[name=ends_at]'); const v = ev.target.value; if (v && (!end.value || end.value < v)) end.value = v; });
  const job = ctx.job; if (!job) return;
  // Event days: each change saves at once. The job's first and last day follow the days; the database refuses a kit double booking.
  const spanSave = async days => { const sp = spanOf(days); if (!sp) return; await saveRow(client, 'jobs', { starts_at: startISO(sp.first, job.starts_at), ends_at: endISO(sp.last, job.ends_at) }, job.id); };
  host.querySelector('[data-day-add]')?.addEventListener('click', () => {
    const v = host.querySelector('[data-day-new]')?.value, have = daysOf(job, ctx.days);
    if (!v) { notify('Pick the day to add.'); return; } if (have.includes(v)) { notify('That day is already on the job.'); return; }
    run(async () => { await saveRow(client, 'job_days', { job_id: job.id, day: v }, null); await spanSave([...have, v]); }, 'Day added.');   // the day is saved first so a kit clash is refused before anything moves
  });
  host.querySelectorAll('[data-day-del]').forEach(b => b.addEventListener('click', async () => {
    const day = b.dataset.dayDel, rows = (ctx.days || []).filter(r => r.job_id === job.id), row = rows.find(r => String(r.day).slice(0, 10) === day), left = daysOf(job, ctx.days).filter(x => x !== day);
    if (!row || !left.length) return;
    if (!await sure(`Remove ${dayLabel(day)}?`, 'The team and kit are no longer held on that day.', 'Remove day')) return;
    run(async () => { await deleteRow(client, 'job_days', row.id); await spanSave(left); }, 'Day removed.');
  }));
  const jf = host.querySelector('#job-form');
  jf?.addEventListener('submit', ev => { ev.preventDefault(); const fd = new FormData(jf);
    const v = { stage: fd.get('stage'), booking_evidence_type: fd.get('booking_evidence_type') || null, title: fd.get('title').trim(), service_type: readServices(jf).length ? serviceType(readServices(jf)) : job.service_type, services: readServices(jf), ...(ctx.days ? {} : { starts_at: startISO(fd.get('starts_at'), job.starts_at), ends_at: endISO(fd.get('ends_at'), job.ends_at) }), venue: txt(fd.get('venue')), audience_size: num(fd.get('audience_size')), venue_contact_name: txt(fd.get('venue_contact_name')), venue_contact_phone: txt(fd.get('venue_contact_phone')), operational_brief: txt(fd.get('operational_brief')), call_sheet_brief: txt(fd.get('call_sheet_brief')), delivery_due_at: fromLocal(fd.get('delivery_due_at')), delivery_link: txt(fd.get('delivery_link')), included_revisions: num(fd.get('included_revisions')) ?? 2, consent_restrictions: txt(fd.get('consent_restrictions')) };
    if (STAGES.indexOf(v.stage) >= STAGES.indexOf('Confirmed') && !v.booking_evidence_type) { notify('Choose what confirmed the booking (payment, purchase order or approval) before moving past Quoted.'); return; }
    if (v.stage === 'Confirmed' && !job.booking_confirmed_at) v.booking_confirmed_at = new Date().toISOString();
    if ('post_production' in job && !jf.querySelector('[name=post_production]')?.disabled) v.post_production = fd.get('post_production') === 'on';
    const delivered = fd.get('delivered') === 'on'; if (delivered && !job.delivered_at) v.delivered_at = new Date().toISOString(); if (!delivered) v.delivered_at = null;
    const cl = ctx.clients.find(x => x.id === job.client_id) || {}, first = (cl.name || '').split(' ')[0], hub = job.hub_token ? shareLink('client', job.hub_token) : '';
    if (v.stage === 'Confirmed' && job.stage !== 'Confirmed' && cl.phone && confirm('Send the client a booking confirmation on WhatsApp?')) whatsappTo(cl.phone, `Hello ${first}, you are booked with Sembule Media for ${job.title} on ${readable(v.starts_at)}${v.venue ? ' at ' + v.venue : ''}. ${hub ? `Your brief, booking terms, payments and receipts are all on this page: ${hub}` : ''}\nThank you. We look forward to it.`);
    const consent = fd.get('publication_consent') === 'on'; v.publication_consent = consent;
    if (consent && !job.publication_consent) { v.consent_recorded_at = new Date().toISOString(); v.consent_recorded_by = identity.id; v.consent_withdrawn_at = null; }
    if (!consent && job.publication_consent) v.consent_withdrawn_at = new Date().toISOString();
    const filesReady = !!(v.delivered_at && !job.delivered_at && cl.phone && job.post_production);   // only jobs with post-production have files to hand over
    setBusy(jf, true); run(async () => { await saveRow(client, 'jobs', v, job.id);
      if (filesReady && await sure('Tell the client their files are ready?', 'Opens a prepared WhatsApp message. You press send.', 'Open WhatsApp')) whatsappTo(cl.phone, `Hello ${first}, your files for ${job.title} are ready. ${v.delivery_link ? `Download them here: ${v.delivery_link}` : ''}${hub ? `\nEverything for your event, and a short review form, is on your page: ${hub}` : ''}\nThank you for choosing Sembule Media. A short review would mean a lot to us.`); }, 'Project saved.'); });
  host.querySelector('[data-dup]')?.addEventListener('click', () => run(async () => { const n = await insertWithRef(client, 'jobs', 'reference', 'SM', { client_id: job.client_id, title: job.title + ' (copy)', service_type: job.service_type, services: job.services || [], venue: job.venue, starts_at: job.starts_at, ends_at: job.ends_at, stage: 'Quoted' }); selected = n.id; tab = 'overview'; }, 'Job duplicated. Change the date and title.'));
  host.querySelector('[data-delete-top]')?.addEventListener('click', () => { if (confirm('Delete this project? Only do this for a project created by mistake.')) run(async () => { await deleteRow(client, 'jobs', job.id); selected = null; }, 'Job deleted.'); });
  jf?.querySelector('[data-delete]')?.addEventListener('click', () => { if (confirm('Delete this project? Only do this for a project created by mistake.')) run(async () => { await deleteRow(client, 'jobs', job.id); selected = null; }, 'Job deleted.'); });

  // crew
  const cf = host.querySelector('#crew-form');
  cf?.addEventListener('submit', ev => { ev.preventDefault(); const fd = new FormData(cf); if (!fd.get('crew_id')) { notify('Choose a person.'); return; }
    run(async () => { const r = await saveRow(client, 'job_crew', { job_id: job.id, crew_id: fd.get('crew_id'), role: fd.get('role'), call_time: fromLocal(fd.get('call_time')), instructions: txt(fd.get('instructions')), starts_at: job.starts_at, ends_at: job.ends_at }, null);
      const amt = num(fd.get('agreed')); if (amt != null) await saveRow(client, 'crew_pay', { job_crew_id: r.id, job_id: job.id, agreed_amount: amt }, null); }, 'Added to the project.'); });
  host.querySelectorAll('[data-jc]').forEach(row => {
    const r = ctx.crewRows.find(x => x.id === row.dataset.jc), p = ctx.pay.find(x => x.job_crew_id === r.id);
    row.querySelector('[data-avail]')?.addEventListener('change', ev => run(() => saveRow(client, 'job_crew', { availability: ev.target.value }, r.id), 'Status updated.'));
    row.querySelector('[data-sheet]')?.addEventListener('click', () => callSheet(ctx, r));
    row.querySelector('[data-calllink]')?.addEventListener('click', () => { const cr = ctx.crew.find(x => x.id === r.crew_id) || {}; whatsappTo(cr.phone, `Hello ${cr.name || ''}, your call details for ${job.title} are here. Please open and tap Yes to confirm: ${shareLink('call', r.share_token)}`); });
    row.querySelector('[data-save-pay]')?.addEventListener('click', () => { const amt = num(row.querySelector('[data-pay]').value); if (amt == null) { notify('Enter the agreed pay.'); return; } run(() => saveRow(client, 'crew_pay', p ? { agreed_amount: amt } : { job_crew_id: r.id, job_id: job.id, agreed_amount: amt }, p?.id || null), 'Pay saved.'); });
    row.querySelector('[data-paid]')?.addEventListener('click', async () => { if (!p) { notify('Save the agreed pay first.'); return; } const a = await askForm({ title: 'Mark crew as paid', submit: 'Mark paid', fields: [{ name: 'ref', label: 'Payment reference', value: 'MoMo', hint: 'MoMo transaction ID, cash, bank, etc.' }] }); if (!a) return; const ref = a.ref; run(() => saveRow(client, 'crew_pay', { paid_amount: p.agreed_amount, paid_at: new Date().toISOString(), payment_reference: ref }, p.id), 'Marked as paid.'); });
    row.querySelector('[data-remove]')?.addEventListener('click', () => { if (confirm('Remove this person from the project?')) run(async () => { if (p) await deleteRow(client, 'crew_pay', p.id); await deleteRow(client, 'job_crew', r.id); }, 'Removed.'); });
  });

  // checklist
  host.querySelectorAll('[data-template]').forEach(b => b.addEventListener('click', () => run(async () => { const k = b.dataset.template; for (const [key, label] of TEMPLATES[k]) await saveRow(client, 'job_checklists', { job_id: job.id, category: k, item_key: key, label }, null); }, 'Checklist added.')));
  host.querySelectorAll('[data-check]').forEach(i => i.addEventListener('change', () => run(() => saveRow(client, 'job_checklists', i.checked ? { completed_at: new Date().toISOString(), completed_by: identity.id } : { completed_at: null, completed_by: null }, i.dataset.check))));

  // changes
  const chf = host.querySelector('#change-form');
  chf?.addEventListener('submit', ev => { ev.preventDefault(); const fd = new FormData(chf); run(() => saveRow(client, 'job_changes', { job_id: job.id, description: fd.get('description').trim(), requested_by: txt(fd.get('requested_by')) }, null), 'Change logged.'); });
  host.querySelectorAll('[data-change] [data-bill]').forEach(b => b.addEventListener('click', async () => {
    const ch = ctx.changes.find(x => x.id === b.closest('[data-change]').dataset.change);
    const a = await askForm({ title: 'Bill this change', intro: e(ch.description), submit: 'Add to invoice', fields: [{ name: 'amt', label: 'Price (UGX)', type: 'number', min: 0, required: true }, { name: 'note', label: 'Approval note', value: 'Agreed with client on the day', required: true, hint: 'Who agreed and how.' }] }); if (!a) return;
    const amt = num(a.amt), note = a.note; if (amt == null || !note) return;
    run(async () => {
      const { data: drafts, error } = await withTimeout(client.from('invoices').select('id').eq('job_id', job.id).eq('status', 'draft').limit(1)); if (error) throw new Error(error.message);
      let invId = drafts?.[0]?.id;
      if (!invId) invId = (await insertWithRef(client, 'invoices', 'reference', 'SMI', { job_id: job.id, client_id: job.client_id, currency: 'UGX', status: 'draft', booking_percent: 0, preproduction_percent: 0, completion_percent: 100, commercial_notes: 'Extra work invoice' })).id;
      const { error: e2 } = await withTimeout(client.rpc('bill_job_change', { p_change_id: ch.id, p_invoice_id: invId, p_amount: amt, p_approval_note: note })); if (e2) throw new Error(e2.message);
    }, 'Added to a draft invoice for this project. Issue it from Invoices.');
  }));

  // revisions
  const rf = host.querySelector('#rev-form');
  rf?.addEventListener('submit', ev => { ev.preventDefault(); const fd = new FormData(rf); if (!txt(fd.get('feedback'))) { notify('Write the client feedback.'); return; } run(() => saveRow(client, 'job_revisions', { job_id: job.id, round_number: ctx.revisions.length + 1, feedback: fd.get('feedback').trim(), preview_link: txt(fd.get('preview_link')) }, null), 'Revision request saved.'); });
  host.querySelectorAll('[data-rev] [data-rev-done]').forEach(b => b.addEventListener('click', () => run(() => saveRow(client, 'job_revisions', { completed_at: new Date().toISOString() }, b.closest('[data-rev]').dataset.rev), 'Marked done.')));
}
export async function mountJobs(context) { if (pendingJob) { selected = pendingJob; pendingJob = null; tab = pendingAfter?.tab || 'summary'; afterClick = pendingAfter ? { sel: pendingAfter.sel, click: !!pendingAfter.click } : null; pendingAfter = null; } else { selected = null; } await draw(context); }
let pendingJob = null, pendingAfter = null;
// after (optional): { tab, sel, click } opens that tab, scrolls to sel and, if click, taps it (the existing button, so there is only one way to do it).
export function openJob(id, after) { pendingJob = id; pendingAfter = after || null; }
