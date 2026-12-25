// Equipment: the register (by category, serial numbers, condition), check out and check in, kits, and servicing.
import { listRows, saveRow, deleteRow } from '../data.js';
import { withTimeout } from '../utils.js';
import { canViewMoney } from '../roles.js';
import { e, empty, field, selectField, textArea, setBusy } from './records.js';
import { txt, readable, askForm, money, num, today } from '../refs.js';
import { openJob } from './jobs.js';
import { CATS, CAT_ICON, groupedItems } from './gearcats.js';

const COND = ['Good', 'Fair', 'Needs repair', 'Damaged', 'Missing parts'];
const BAD = ['Needs repair', 'Damaged', 'Missing parts'];
const DAY = 864e5;
let tab = 'items', selected = null, editId = null, q = '', fCat = '', fState = '';
const allCats = items => [...CATS, ...new Set(items.map(i => i.category).filter(c => c && !CATS.includes(c)))];
const short = c => String(c || 'Other').split(' (')[0];
const localDT = iso => iso ? new Date(new Date(iso).getTime() + 3 * 3600e3).toISOString().slice(0, 16) : '';
const fromLocal = v => v ? new Date(v + ':00+03:00').toISOString() : null;
const hm = iso => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Kampala' }).format(new Date(iso));
const addMonths = (d, m) => { const x = new Date(d); x.setMonth(x.getMonth() + m); return x; };

// Where is it, and is it due for a service?
function state(i, ctx) {
  const out = ctx.checkouts.find(c => c.equipment_id === i.id && !c.returned_at);
  const now = new Date();
  const next = ctx.reserved.filter(r => r.equipment_id === i.id && new Date(r.ends_at) > now).sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at))[0];
  let serviceDue = null;
  if (i.service_every_months) { const base = i.last_serviced_on || i.purchase_date || i.created_at; serviceDue = addMonths(base, Number(i.service_every_months)); }
  const dueDays = serviceDue ? Math.round((serviceDue - now) / DAY) : null;
  return { out, next, serviceDue, dueDays, broken: BAD.includes(i.condition), lateBack: out && new Date(out.due_back_at) < now };
}
function stateLine(i, s, ctx) {
  const job = id => ctx.jobs.find(j => j.id === id)?.reference || 'a job';
  const bits = [];
  if (s.out) bits.push(`<em class="${s.lateBack ? 'overdue' : 'status'}">Out with ${e(s.out.custodian_name)}${s.lateBack ? ' · late' : ''}</em>`);
  else if (s.broken) bits.push(`<em class="overdue">${e(i.condition)}</em>`);
  else bits.push('<em class="status">In store</em>');
  if (s.next && !s.out) bits.push(`<small>Booked ${e(job(s.next.job_id))} · ${readable(s.next.starts_at)}</small>`);
  if (s.dueDays != null && s.dueDays <= 14) bits.push(`<small class="overdue">${s.dueDays < 0 ? `Service ${-s.dueDays}d overdue` : `Service in ${s.dueDays}d`}</small>`);
  return bits.join('');
}

// ---------- Items ----------
function itemsTab(ctx) {
  const m = canViewMoney(ctx.identity.role), cats = allCats(ctx.items), term = q.trim().toLowerCase();
  const st = new Map(ctx.items.map(i => [i.id, state(i, ctx)]));
  const shown = ctx.items.filter(i => (!term || `${i.name} ${i.serial_number || ''} ${i.asset_label || ''}`.toLowerCase().includes(term)) && (!fCat || (i.category || 'Other') === fCat) && (
    !fState || (fState === 'out' ? st.get(i.id).out : fState === 'store' ? !st.get(i.id).out && i.active : fState === 'repair' ? st.get(i.id).broken : fState === 'service' ? st.get(i.id).dueDays != null && st.get(i.id).dueDays <= 14 : fState === 'retired' ? !i.active : true)));
  const active = ctx.items.filter(i => i.active), outN = active.filter(i => st.get(i.id).out).length, badN = active.filter(i => st.get(i.id).broken).length;
  const cur = ctx.items.find(i => i.id === selected);
  const list = cats.map(c => { const l = shown.filter(i => (i.category || 'Other') === c); return l.length ? `<p class="eyebrow cat-head">${CAT_ICON[c] || '📦'} ${e(short(c))} · ${l.length}</p>` + l.map(i => `<button class="record-card${i.id === selected ? ' active' : ''}${i.active ? '' : ' retired'}" data-row="${i.id}"><span><strong>${e(i.name)}</strong><small>${i.serial_number ? 'SN ' + e(i.serial_number) : 'No serial number'}${i.asset_label ? ' · #' + e(i.asset_label) : ''}${i.active ? '' : ' · retired'}</small></span><span class="cl-badges">${stateLine(i, st.get(i.id), ctx)}</span></button>`).join('') : ''; }).join('');
  return `<div class="module-toolbar"><div><strong>${active.length} items</strong><span>${active.length - outN} in store · ${outN} out${badN ? ` · ${badN} need repair` : ''}</span></div><div><button class="button secondary" data-bulk>Add several</button><button class="button primary" data-new>Add item</button></div></div>
   <div class="cl-filters"><input type="search" placeholder="Search name, serial or sticker number…" value="${e(q)}" data-q>
    <select data-fcat><option value="">All categories</option>${cats.map(c => `<option value="${e(c)}"${fCat === c ? ' selected' : ''}>${CAT_ICON[c] || '📦'} ${e(short(c))}</option>`).join('')}</select>
    <select data-fstate>${[['', 'Everything'], ['store', 'In store'], ['out', 'Out now'], ['repair', 'Needs repair'], ['service', 'Service due'], ['retired', 'Retired / sold']].map(([k, l]) => `<option value="${k}"${fState === k ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
   <div class="records-layout"><section class="record-list">${list || empty(ctx.items.length ? 'Nothing matches.' : 'No items yet. Tap Add item, or Add several to type a list in one go.')}</section>
   <section class="record-editor">${selected === 'bulk' ? bulkForm(ctx) : selected === 'new' || selected === 'edit' ? itemForm(selected === 'edit' ? ctx.items.find(i => i.id === editId) : null, ctx, m) : cur ? itemView(cur, st.get(cur.id), ctx, m) : '<div class="select-prompt"><h2>Your equipment register</h2><p>Every camera, cable and extension with its serial number, condition, where it is and when it needs a service. Tap an item to see its history.</p></div>'}</section></div>`;
}

function itemView(i, s, ctx, m) {
  const hist = ctx.checkouts.filter(c => c.equipment_id === i.id).sort((a, b) => new Date(b.checked_out_at || b.created_at) - new Date(a.checked_out_at || a.created_at)).slice(0, 8);
  const svc = ctx.services.filter(x => x.equipment_id === i.id).sort((a, b) => new Date(b.serviced_on) - new Date(a.serviced_on));
  const job = id => ctx.jobs.find(j => j.id === id) || {};
  const row = (l, v) => v ? `<tr><td>${l}</td><td>${v}</td></tr>` : '';
  return `<div class="cl-head"><div><p class="eyebrow">${CAT_ICON[i.category] || '📦'} ${e(short(i.category))}</p><h2>${e(i.name)}</h2><p class="muted">${i.serial_number ? 'Serial ' + e(i.serial_number) : '<span class="overdue">No serial number yet</span>'}${i.asset_label ? ' · Sticker #' + e(i.asset_label) : ''}</p></div><div class="cl-badges">${stateLine(i, s, ctx)}</div></div>
   <div class="cl-actions"><button type="button" class="button secondary small" data-edit>Edit</button><button type="button" class="button secondary small" data-service>Log a service or repair</button></div>
   <div class="table-wrap flat"><table class="data-table"><tbody>
    ${row('Condition', e(i.condition || '-'))}${row('Owned or hired', i.ownership === 'external_hire' ? `Hired from ${e(i.supplier_name || 'supplier')}` : 'Owned by Sembule')}
    ${row('Bought', i.purchase_date ? readable(i.purchase_date) : '')}${m ? row('Price paid', i.purchase_price ? money(i.purchase_price) : '') : ''}
    ${row('Service', i.service_every_months ? `Every ${i.service_every_months} month${i.service_every_months == 1 ? '' : 's'}${s.serviceDue ? ` · next ${readable(s.serviceDue.toISOString())}` : ''}` : 'No schedule set')}
    ${row('Last serviced', i.last_serviced_on ? readable(i.last_serviced_on) : '')}${row('Goes with it', e(i.accessories || ''))}${row('Notes', e(i.notes || ''))}
   </tbody></table></div>
   <section class="panel"><div class="panel-heading"><h2>🛠 Service and repair log</h2><span class="subtle-label">${svc.length}</span></div>${svc.length ? `<div class="alert-list">${svc.map(x => `<div class="alert plain"><b>${readable(x.serviced_on)} · ${x.kind === 'repair' ? 'Repair' : 'Service'}</b>${e(x.work_done || '')}${x.done_by ? ' · by ' + e(x.done_by) : ''}${m && x.cost ? ' · ' + money(x.cost) : ''}</div>`).join('')}</div>` : '<p class="muted small-note calm">Nothing logged yet.</p>'}</section>
   <section class="panel"><div class="panel-heading"><h2>🚚 Where it has been</h2></div>${hist.length ? `<div class="alert-list">${hist.map(c => `<button class="alert ${c.returned_at ? 'plain' : 'amber'}" data-job="${c.job_id}"><b>${e(job(c.job_id).reference || 'Job')}</b>${e(c.custodian_name)} · out ${readable(c.checked_out_at || c.created_at)}${c.returned_at ? ` · back ${readable(c.returned_at)} (${e(c.condition_in || '')})` : ' · still out'}</button>`).join('')}</div>` : '<p class="muted small-note calm">Not used on a job yet.</p>'}</section>`;
}

function itemForm(cur, ctx, m) {
  const cats = allCats(ctx.items);
  return `<form id="item-form" class="record-form" data-id="${cur?.id || ''}"><div class="form-title span-2"><div><p class="eyebrow">${cur ? 'EDIT ITEM' : 'NEW ITEM'}</p><h2>${cur ? e(cur.name) : 'Register an item'}</h2></div></div>
   ${field('name', 'Name (e.g. Sony FX6 #1, Extension cable 20m #2)', cur?.name, { required: true })}
   ${selectField('category', 'Category', cur?.category || CATS[0], cats.map(c => [c, `${CAT_ICON[c] || '📦'} ${c}`]).concat([['__new', '+ New category…']]))}
   <label class="span-2" data-newcat hidden>New category name<input name="new_category" placeholder="e.g. Drones, Teleprompters"></label>
   ${field('serial_number', 'Serial number', cur?.serial_number)}${field('asset_label', 'Sticker / asset number', cur?.asset_label)}
   ${selectField('condition', 'Condition', cur?.condition || 'Good', COND.map(c => [c, c]))}${selectField('ownership', 'Owned or hired', cur?.ownership || 'owned', [['owned', 'Owned by Sembule'], ['external_hire', 'Hired from a supplier']])}
   ${field('supplier_name', 'Supplier (if hired)', cur?.supplier_name)}${field('purchase_date', 'Date bought', cur?.purchase_date || '', { type: 'date' })}
   ${m ? field('purchase_price', 'Price paid (UGX)', cur?.purchase_price ?? '', { type: 'number', extra: 'min="0"' }) : ''}
   ${selectField('service_every_months', 'Service every', String(cur?.service_every_months || ''), [['', 'No schedule'], ['1', 'Month'], ['3', '3 months'], ['6', '6 months'], ['12', 'Year']])}
   ${field('last_serviced_on', 'Last serviced', cur?.last_serviced_on || '', { type: 'date' })}
   ${textArea('accessories', 'Goes with it (battery, charger, cables, bag)', cur?.accessories)}${textArea('notes', 'Notes', cur?.notes)}
   <label class="check-label span-2"><input type="checkbox" name="active" ${cur?.active === false ? '' : 'checked'}> In use (untick if sold, lost or retired)</label>
   <div class="form-actions span-2"><button class="button primary" type="submit">Save</button><button class="button secondary" type="button" data-cancel>Cancel</button>${cur && ctx.identity.role === 'owner' ? '<button class="button danger" type="button" data-delitem>Delete</button>' : ''}</div></form>`;
}

function bulkForm(ctx) {
  const cats = allCats(ctx.items);
  return `<form id="bulk-form" class="record-form"><div class="form-title span-2"><div><p class="eyebrow">ADD SEVERAL</p><h2>Type a list, one item per line</h2></div></div>
   ${selectField('category', 'Category for all of them', CATS[0], cats.map(c => [c, `${CAT_ICON[c] || '📦'} ${c}`]))}
   <label class="span-2">Items<textarea name="lines" rows="8" placeholder="Extension cable 20m, SN12345&#10;Extension cable 10m&#10;Power strip 6-way, SN 778&#10;Or: Extension cable 10m x 4"></textarea><small class="muted">Name, then a comma and the serial number if it has one. Add “x 4” to create 4 numbered copies.</small></label>
   <div class="form-actions span-2"><button class="button primary" type="submit">Add them all</button><button class="button secondary" type="button" data-cancel>Cancel</button></div></form>`;
}

// ---------- Out now (check out and check in) ----------
function outTab(ctx) {
  const open = ctx.checkouts.filter(c => !c.returned_at).sort((a, b) => new Date(a.due_back_at) - new Date(b.due_back_at));
  const item = id => ctx.items.find(i => i.id === id) || {}, job = id => ctx.jobs.find(j => j.id === id) || {};
  const late = open.filter(c => new Date(c.due_back_at) < new Date()).length;
  const jobs = ctx.jobs.filter(j => !['Delivered and paid'].includes(j.stage) && new Date(j.ends_at) > new Date(Date.now() - 7 * DAY));
  const outIds = new Set(open.map(c => c.equipment_id));
  const avail = ctx.items.filter(i => i.active);
  return `<div class="module-toolbar"><div><strong>${open.length} item${open.length === 1 ? '' : 's'} out</strong><span>${late ? `${late} overdue for return` : 'Nothing overdue'}</span></div></div>
   ${open.length ? `<form id="in-form"><div class="table-wrap"><table class="data-table"><thead><tr><th><input type="checkbox" data-allin aria-label="Select all"></th><th>Item</th><th>With</th><th>Project</th><th>Due back</th></tr></thead><tbody>${open.map(c => { const lateRow = new Date(c.due_back_at) < new Date(); return `<tr><td><input type="checkbox" name="co" value="${c.id}"></td><td><strong>${e(item(c.equipment_id).name || '')}</strong><small>${e(short(item(c.equipment_id).category))}${item(c.equipment_id).serial_number ? ' · SN ' + e(item(c.equipment_id).serial_number) : ''}${c.accessories_out ? ' · ' + e(c.accessories_out) : ''}</small></td><td>${e(c.custodian_name)}</td><td><button type="button" class="text-button" data-job="${c.job_id}">${e(job(c.job_id).reference || '')}</button></td><td>${readable(c.due_back_at)} ${hm(c.due_back_at)}${lateRow ? '<small class="override">Overdue</small>' : ''}</td></tr>`; }).join('')}</tbody></table></div>
    <div class="form-actions"><button class="button primary" type="submit">Check in ticked items</button></div></form>` : empty('All equipment is in the store.')}
   <form id="out-form" class="record-form line-form"><div class="form-title span-2"><div><p class="eyebrow">CHECK OUT</p><h2>Send gear to a project</h2></div></div>
    ${selectField('job_id', 'Project', '', [['', 'Choose a project']].concat(jobs.map(j => [j.id, `${j.reference} · ${j.title}`])))}${selectField('kit_id', 'Whole kit (optional)', '', [['', 'No kit, tick items below']].concat(ctx.kits.filter(k => k.active).map(k => [k.id, k.name])))}
    ${selectField('custodian', 'Responsible person', '', [['', 'Choose who carries it']].concat(ctx.crew.filter(c => c.active).map(c => [c.id, c.name])).concat([['__other', 'Someone else (type name)']]))}${field('custodian_name', 'Name (if someone else)', '')}
    ${field('due_back_at', 'Due back', localDT(new Date(Date.now() + 2 * DAY).toISOString()), { type: 'datetime-local', required: true })}${selectField('condition_out', 'Condition going out', 'Good', COND.map(c => [c, c]))}
    <div class="span-2"><p class="eyebrow skills-head">TICK THE ITEMS</p><p class="muted small-note">Items already out or needing repair cannot be ticked.</p>${groupedItems(avail, 'item', i => outIds.has(i.id) ? ' <small class="override">out</small>' : BAD.includes(i.condition) ? ` <small class="override">${e(i.condition)}</small>` : '', [], i => outIds.has(i.id) || BAD.includes(i.condition)) || '<p class="muted small-note">Register items in the Items tab first.</p>'}</div>
    ${field('accessories_out', 'Accessories going with it (batteries, cables, bags)', '')}
    <div class="form-actions span-2"><button class="button primary" type="submit">Check out</button></div></form>`;
}

// ---------- Kits ----------
function kitsTab(ctx) {
  const inKit = k => new Set(ctx.kitItems.filter(x => x.kit_id === k).map(x => x.equipment_id));
  const items = ctx.items.filter(i => i.active);
  return `<div class="module-toolbar"><div><strong>${ctx.kits.length} kits</strong><span>Group items that always travel together, then check out the whole kit in one tap</span></div></div>
   ${ctx.kits.map(k => { const set = inKit(k.id); return `<div class="check-group" data-kit="${k.id}"><h3>${e(k.name)} <small class="muted">${set.size} item${set.size === 1 ? '' : 's'}</small></h3>${k.description ? `<p class="muted small-note">${e(k.description)}</p>` : ''}
     ${allCats(items).map(c => { const l = items.filter(i => (i.category || 'Other') === c); return l.length ? `<details class="gear-cat" ${l.some(i => set.has(i.id)) ? 'open' : ''}><summary>${CAT_ICON[c] || '📦'} ${e(short(c))} <small>${l.filter(i => set.has(i.id)).length} of ${l.length}</small></summary><div class="skill-grid">${l.map(i => `<label class="skill"><input type="checkbox" data-kit-item="${i.id}" ${set.has(i.id) ? 'checked' : ''}><span>${e(i.name)}</span></label>`).join('')}</div></details>` : ''; }).join('')}</div>`; }).join('')}
   <form id="kit-form" class="record-form line-form"><div class="form-title span-2"><p class="eyebrow">NEW KIT</p></div>${field('name', 'Kit name (e.g. Livestream kit 1)', '', { required: true })}${field('description', 'Description', '')}<div class="form-actions span-2"><button class="button primary" type="submit">Create kit</button></div></form>`;
}

// ---------- Servicing ----------
function serviceTab(ctx) {
  const m = canViewMoney(ctx.identity.role);
  const items = ctx.items.filter(i => i.active).map(i => ({ i, s: state(i, ctx) }));
  const broken = items.filter(x => x.s.broken), due = items.filter(x => x.s.dueDays != null && x.s.dueDays <= 30 && !x.s.broken).sort((a, b) => a.s.dueDays - b.s.dueDays);
  const noSched = items.filter(x => !x.i.service_every_months).length;
  const recent = [...ctx.services].sort((a, b) => new Date(b.serviced_on) - new Date(a.serviced_on)).slice(0, 15);
  const spend = ctx.services.filter(x => String(x.serviced_on).slice(0, 4) === String(new Date().getFullYear())).reduce((s, x) => s + Number(x.cost || 0), 0);
  const name = id => ctx.items.find(i => i.id === id)?.name || 'Item';
  return `<div class="module-toolbar"><div><strong>${broken.length} need repair · ${due.length} service due</strong><span>${noSched ? `${noSched} items have no service schedule yet (set it on the item)` : 'Every item has a schedule'}${m && spend ? ` · ${money(spend)} spent this year` : ''}</span></div></div>
   <section class="panel"><div class="panel-heading"><h2>🔧 Needs repair</h2></div><div class="alert-list">${broken.map(x => `<div class="alert red svc-row" data-svc="${x.i.id}"><b>${e(x.i.name)}</b>${e(x.i.condition)}${x.i.serial_number ? ' · SN ' + e(x.i.serial_number) : ''}<button type="button" class="button secondary small" data-fix>Mark repaired</button></div>`).join('') || '<p class="muted small-note calm">Nothing broken. Good.</p>'}</div></section>
   <section class="panel"><div class="panel-heading"><h2>🗓 Service due (next 30 days)</h2></div><div class="alert-list">${due.map(x => `<div class="alert ${x.s.dueDays < 0 ? 'red' : 'amber'} svc-row" data-svc="${x.i.id}"><b>${e(x.i.name)}</b>${x.s.dueDays < 0 ? `${-x.s.dueDays} days overdue` : `due in ${x.s.dueDays} days`} · every ${x.i.service_every_months} months<button type="button" class="button secondary small" data-done>Mark serviced</button></div>`).join('') || '<p class="muted small-note calm">Nothing due.</p>'}</div></section>
   <section class="panel"><div class="panel-heading"><h2>📒 Recent work</h2></div>${recent.length ? `<div class="alert-list">${recent.map(x => `<div class="alert plain"><b>${readable(x.serviced_on)} · ${e(name(x.equipment_id))}</b>${x.kind === 'repair' ? 'Repair' : 'Service'}${x.work_done ? ': ' + e(x.work_done) : ''}${x.done_by ? ' · ' + e(x.done_by) : ''}${m && x.cost ? ' · ' + money(x.cost) : ''}</div>`).join('')}</div>` : '<p class="muted small-note calm">No services logged yet.</p>'}</section>`;
}

// Log a service or repair, update the item.
async function logService(client, item, kind, m) {
  const a = await askForm({ title: `${kind === 'repair' ? 'Repair' : 'Service'}: ${item.name}`, submit: 'Save', fields: [
    { name: 'kind', label: 'What was it?', type: 'select', value: kind, options: [['service', 'Routine service / cleaning'], ['repair', 'Repair']] },
    { name: 'on', label: 'Date', type: 'date', value: today() },
    { name: 'work', label: 'What was done', value: '' },
    { name: 'by', label: 'Done by (person or shop)', value: '' },
    ...(m ? [{ name: 'cost', label: 'Cost (UGX)', type: 'number', min: 0, value: '' }] : []),
    { name: 'cond', label: 'Condition now', type: 'select', value: 'Good', options: COND.map(c => [c, c]) }] });
  if (!a) return false;
  await saveRow(client, 'equipment_service', { equipment_id: item.id, kind: a.kind, serviced_on: a.on || today(), work_done: a.work || null, done_by: a.by || null, cost: m ? num(a.cost) : null }, null);
  await saveRow(client, 'equipment', { condition: a.cond, last_serviced_on: a.on || today() }, item.id);
  return true;
}

async function draw(context) {
  const { client, host } = context;
  host.innerHTML = '<div class="module-loading">Loading equipment…</div>';
  try {
    const safe = async (t, o, asc = true) => { try { return await listRows(client, t, o, asc); } catch { return []; } };
    const [items, kits, kitItems, checkouts, jobs, crew, reserved, services] = await Promise.all([listRows(client, 'equipment', 'name', true), safe('kits', 'name'), safe('kit_items', 'kit_id'), safe('checkouts', 'due_back_at'), safe('jobs', 'starts_at'), safe('crew', 'name'), safe('job_equipment', 'starts_at'), safe('equipment_service', 'serviced_on', false)]);
    context.ctx = { ...context, items, kits, kitItems, checkouts, jobs, crew, reserved, services };
    const ctx = context.ctx, outN = checkouts.filter(c => !c.returned_at).length;
    const svcN = items.filter(i => i.active).filter(i => { const s = state(i, ctx); return s.broken || (s.dueDays != null && s.dueDays <= 30); }).length;
    host.innerHTML = `<div class="tab-row">${[['items', `Items (${items.filter(i => i.active).length})`], ['out', `Out now (${outN})`], ['kits', 'Kits'], ['service', `Servicing${svcN ? ` (${svcN})` : ''}`]].map(([k, l]) => `<button class="tab${tab === k ? ' active' : ''}" data-tab="${k}">${l}</button>`).join('')}</div>` + (tab === 'items' ? itemsTab(ctx) : tab === 'kits' ? kitsTab(ctx) : tab === 'service' ? serviceTab(ctx) : outTab(ctx));
    bind(context);
  } catch (err) { context.ctx = null; host.innerHTML = `<div class="error-panel"><strong>Equipment could not be loaded.</strong><p>${e(err.message)}</p><button class="button secondary" data-retry>Try again</button></div>`; bind(context); }
}

function bind(context) {
  const { host, client, notify, identity } = context, ctx = context.ctx;
  const m = canViewMoney(identity.role);
  const run = async (fn, ok) => { try { await fn(); if (ok) notify(ok); await draw(context); } catch (err) { notify(err.message); } };
  host.querySelector('[data-retry]')?.addEventListener('click', () => draw(context));
  if (!ctx) return;
  host.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => { tab = b.dataset.tab; selected = null; draw(context); }));
  host.querySelector('[data-new]')?.addEventListener('click', () => { selected = 'new'; draw(context); });
  host.querySelector('[data-bulk]')?.addEventListener('click', () => { selected = 'bulk'; draw(context); });
  host.querySelectorAll('[data-row]').forEach(b => b.addEventListener('click', () => { selected = b.dataset.row; draw(context); }));
  host.querySelectorAll('[data-cancel]').forEach(b => b.addEventListener('click', () => { selected = selected === 'edit' ? editId : null; draw(context); }));
  host.querySelectorAll('[data-job]').forEach(b => b.addEventListener('click', () => { if (!b.dataset.job) return; openJob(b.dataset.job); location.hash = '#jobs'; }));
  const qi = host.querySelector('[data-q]'); qi?.addEventListener('change', () => { q = qi.value; draw(context); });
  host.querySelector('[data-fcat]')?.addEventListener('change', ev => { fCat = ev.target.value; draw(context); });
  host.querySelector('[data-fstate]')?.addEventListener('change', ev => { fState = ev.target.value; draw(context); });

  const cur = ctx.items.find(i => i.id === selected);
  if (cur) {
    host.querySelector('[data-edit]')?.addEventListener('click', () => { editId = cur.id; selected = 'edit'; draw(context); });
    host.querySelector('[data-service]')?.addEventListener('click', async () => { try { if (await logService(client, cur, BAD.includes(cur.condition) ? 'repair' : 'service', m)) { notify('Logged.'); await draw(context); } } catch (err) { notify(err.message); } });
  }

  const itf = host.querySelector('#item-form');
  itf?.querySelector('[name=category]')?.addEventListener('change', ev => { const box = itf.querySelector('[data-newcat]'); box.hidden = ev.target.value !== '__new'; if (!box.hidden) box.querySelector('input').focus(); });
  itf?.addEventListener('submit', ev => { ev.preventDefault(); const fd = new FormData(itf);
    const name = txt(fd.get('name')); if (!name) { notify('Type the item name.'); return; }
    const sn = txt(fd.get('serial_number'));
    if (sn && ctx.items.some(i => i.id !== itf.dataset.id && (i.serial_number || '').toLowerCase() === sn.toLowerCase())) { notify('Another item already has that serial number.'); return; }
    const v = { name, category: fd.get('category') === '__new' ? (txt(fd.get('new_category')) || 'Other') : fd.get('category'), serial_number: sn, asset_label: txt(fd.get('asset_label')), condition: fd.get('condition'), ownership: fd.get('ownership'), supplier_name: txt(fd.get('supplier_name')), purchase_date: fd.get('purchase_date') || null, service_every_months: num(fd.get('service_every_months')) || null, last_serviced_on: fd.get('last_serviced_on') || null, accessories: txt(fd.get('accessories')), notes: txt(fd.get('notes')), active: fd.get('active') === 'on' };
    if (m) v.purchase_price = num(fd.get('purchase_price'));
    setBusy(itf, true);
    run(async () => { const s = await saveRow(client, 'equipment', v, itf.dataset.id || null); selected = s.id; editId = null; }, 'Item saved.'); });
  host.querySelector('[data-delitem]')?.addEventListener('click', () => { if (!confirm('Delete this item for good? Better: untick "In use" to retire it and keep its history.')) return; run(async () => { await deleteRow(client, 'equipment', itf.dataset.id); selected = null; }, 'Item deleted.'); });

  const bf = host.querySelector('#bulk-form');
  bf?.addEventListener('submit', ev => { ev.preventDefault(); const fd = new FormData(bf), cat = fd.get('category');
    const rows = String(fd.get('lines') || '').split('\n').map(l => l.trim()).filter(Boolean).flatMap(l => { const mx = l.match(/^(.*?)\s*[x×]\s*(\d+)\s*$/i); if (mx && !l.includes(',')) { const n = Math.min(50, Number(mx[2])); return Array.from({ length: n }, (_, k) => ({ name: `${mx[1].trim()} #${k + 1}`, serial_number: null })); } const [nm, ...rest] = l.split(','); return [{ name: nm.trim(), serial_number: rest.join(',').replace(/^\s*(SN|S\/N)\s*/i, '').trim() || null }]; });
    if (!rows.length) { notify('Type at least one item.'); return; }
    setBusy(bf, true);
    run(async () => { for (const r of rows) await saveRow(client, 'equipment', { ...r, category: cat, condition: 'Good', ownership: 'owned', active: true }, null); selected = null; }, `${rows.length} item${rows.length === 1 ? '' : 's'} added.`); });

  const kf = host.querySelector('#kit-form');
  kf?.addEventListener('submit', ev => { ev.preventDefault(); const fd = new FormData(kf); run(() => saveRow(client, 'kits', { name: fd.get('name').trim(), description: txt(fd.get('description')) }, null), 'Kit created. Tick the items that belong in it.'); });
  host.querySelectorAll('[data-kit]').forEach(g => g.querySelectorAll('[data-kit-item]').forEach(i => i.addEventListener('change', async () => {
    try { const qq = client.from('kit_items'); const { error } = await withTimeout(i.checked ? qq.insert({ kit_id: g.dataset.kit, equipment_id: i.dataset.kitItem }) : qq.delete().eq('kit_id', g.dataset.kit).eq('equipment_id', i.dataset.kitItem)); if (error) throw new Error(error.message); }
    catch (err) { i.checked = !i.checked; notify(err.message); }
  })));

  const of = host.querySelector('#out-form');
  of?.addEventListener('submit', ev => {
    ev.preventDefault(); const fd = new FormData(of);
    const job = ctx.jobs.find(j => j.id === fd.get('job_id')); if (!job) { notify('Choose the project.'); return; }
    const who = fd.get('custodian'), crew = ctx.crew.find(c => c.id === who);
    const name = crew ? crew.name : txt(fd.get('custodian_name')); if (!name) { notify('Every item needs a responsible person.'); return; }
    const out = new Set(ctx.checkouts.filter(c => !c.returned_at).map(c => c.equipment_id));
    let ids = fd.getAll('item');
    if (fd.get('kit_id')) ids = [...new Set(ids.concat(ctx.kitItems.filter(k => k.kit_id === fd.get('kit_id')).map(k => k.equipment_id)))];
    const busy = ids.filter(id => out.has(id)); ids = ids.filter(id => !out.has(id));
    if (!ids.length) { notify(busy.length ? 'Those items are already out.' : 'Tick items or choose a kit.'); return; }
    run(async () => { for (const id of ids) await saveRow(client, 'checkouts', { job_id: job.id, equipment_id: id, custodian_crew_id: crew?.id || null, custodian_name: name, due_back_at: fromLocal(fd.get('due_back_at')), condition_out: fd.get('condition_out'), accessories_out: txt(fd.get('accessories_out')) }, null); },
      `${ids.length} item${ids.length === 1 ? '' : 's'} checked out to ${name}.${busy.length ? ` ${busy.length} skipped (already out).` : ''}`);
  });

  const inf = host.querySelector('#in-form');
  inf?.querySelector('[data-allin]')?.addEventListener('change', ev => inf.querySelectorAll('[name=co]').forEach(x => { x.checked = ev.target.checked; }));
  inf?.addEventListener('submit', async ev => {
    ev.preventDefault(); const ids = [...inf.querySelectorAll('[name=co]:checked')].map(x => x.value);
    if (!ids.length) { notify('Tick the items that came back.'); return; }
    const a = await askForm({ title: `Check in ${ids.length} item${ids.length === 1 ? '' : 's'}`, submit: 'Check in', fields: [{ name: 'cond', label: 'Condition coming back', type: 'select', value: 'Good', options: COND.map(c => [c, c]) }, { name: 'notes', label: 'Notes (missing cable, damage…)', type: 'textarea' }] }); if (!a) return;
    run(async () => { for (const id of ids) { const co = ctx.checkouts.find(c => c.id === id); await saveRow(client, 'checkouts', { returned_at: new Date().toISOString(), condition_in: a.cond, return_notes: a.notes || null, returned_to: identity.id }, id); if (a.cond !== 'Good' && co) await saveRow(client, 'equipment', { condition: a.cond }, co.equipment_id); } },
      a.cond === 'Good' ? `${ids.length} checked in.` : `${ids.length} checked in and flagged for repair.`);
  });

  host.querySelectorAll('[data-svc]').forEach(row => { const it = ctx.items.find(i => i.id === row.dataset.svc); if (!it) return;
    row.querySelector('[data-fix]')?.addEventListener('click', async () => { try { if (await logService(client, it, 'repair', m)) { notify('Repair logged.'); await draw(context); } } catch (err) { notify(err.message); } });
    row.querySelector('[data-done]')?.addEventListener('click', async () => { try { if (await logService(client, it, 'service', m)) { notify('Service logged.'); await draw(context); } } catch (err) { notify(err.message); } });
  });
}


export async function mountEquipment(context) { selected = null; await draw(context); }
