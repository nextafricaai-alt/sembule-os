// New invoice builder (a direct invoice, no quote): pick the client and project, tap packages to add lines,
// edit them, add a custom line, see the total, create a DRAFT invoice. Same picker and rules as the quote builder
// (modules/linepicker.js): only the owner can price a custom line or change a price. Nothing is sent to the client.
import { e, field } from './records.js';
import { money, today } from '../refs.js';
import { nz, unitOf, lineTotal, linesTotal, linesBlocker, linesPanelHTML, bindLinesPanel } from './linepicker.js';
import { invoiceLineDescription, planBlocker, defaultDueDate, documentTotals } from './moneymath.js';
import { planFieldsHTML, bindPlanFields, newPlan } from './planfields.js';

export const newInvoiceState = () => ({ client_id: '', job_id: '', nj_title: '', nj_date: today(), lines: [], search: '', cat: 'all', nc: { name: '', org: '', phone: '' }, wht: false, vat: false, plan: newPlan({ due: defaultDueDate({ eventDate: '', today: today(), issuedOn: today() }) }) });

// One builder line as an invoice_lines row. Days are folded into the quantity and the wording carries them.
export const invoiceRowFromLine = l => {
  const qty = nz(l.qty), days = nz(l.days) || 1, price = unitOf(l);
  const details = [nz(l.crew) > 0 ? nz(l.crew) + ' crew' : '', String(l.desc || '').trim()].filter(Boolean).join('\n') || null;
  return { description: invoiceLineDescription(String(l.name).trim(), qty, days), details, quantity: qty * days, unit_price: price, line_total: lineTotal(l) };
};

// Why Create is locked, or '' when it can go.
export function invoiceBlocker(st) {
  if (!st.client_id) return 'Choose a client to unlock Create.';
  if (st.client_id === '__new' && !st.nc.name.trim()) return 'Type the new client\'s name to unlock Create.';
  if (!st.job_id) return 'Choose a project, or create one.';
  if (st.job_id === '__new' && !st.nj_title.trim()) return 'Name the new project.';
  return linesBlocker(st.lines, 'invoice') || planBlocker(st.plan);
}

const jobOptions = (ctx, clientId) => {
  const jobs = ctx.jobs.filter(j => j.client_id === clientId && j.stage !== 'Delivered and paid');
  return [['', jobs.length ? 'Choose a project' : 'No open project yet'], ...jobs.map(j => [j.id, `${j.reference} · ${j.title}`]), ['__new', '+ Create a new project for this invoice']];
};
const optionsHTML = (opts, sel) => opts.map(([v, t]) => `<option value="${e(v)}"${v === sel ? ' selected' : ''}>${e(t)}</option>`).join('');

export function invoiceBuilderHTML(ctx, st) {
  const clientOpts = [['', 'Choose a client'], ['__new', '+ Add a new client'], ...ctx.clients.map(c => [c.id, c.organisation ? `${c.name} (${c.organisation})` : c.name])];
  return `<form id="ib" class="record-form qb" novalidate>
   <div class="form-title span-2"><div><p class="eyebrow">NEW INVOICE</p><h2>Build an invoice</h2></div></div>
   <div class="span-2 qb-client"><label>Client<select name="client_id">${optionsHTML(clientOpts, st.client_id)}</select></label><button type="button" class="button secondary" data-ib-newclient-btn>+ New client</button></div>
   <div class="new-client span-2" data-ib-newclient ${st.client_id === '__new' ? '' : 'hidden'}><div class="form-grid">${field('nc_name', 'Contact name', st.nc.name)}${field('nc_org', 'Organisation (optional)', st.nc.org)}${field('nc_phone', 'Phone / WhatsApp', st.nc.phone)}</div></div>
   <label class="span-2">Project<select name="job_id" data-ib-job>${optionsHTML(st.client_id && st.client_id !== '__new' ? jobOptions(ctx, st.client_id) : [['', 'Choose a client first'], ['__new', '+ Create a new project for this invoice']], st.job_id)}</select><small class="muted">Every invoice belongs to a project so money and profit add up.</small></label>
   <div class="new-client span-2" data-ib-newjob ${st.job_id === '__new' ? '' : 'hidden'}><div class="form-grid">${field('nj_title', 'Project name (e.g. Annual conference livestream)', st.nj_title)}${field('nj_date', 'Event date', st.nj_date, { type: 'date' })}</div></div>
   ${linesPanelHTML(ctx, st, { noun: 'invoice' })}
   ${planFieldsHTML(st.plan, linesTotal(st.lines))}
   ${ctx.fs && 'vat_rate' in ctx.fs ? `<label class="check-label span-2"><input type="checkbox" name="inv_vat" ${st.vat ? 'checked' : ''}> Add VAT (${Number(ctx.fs.vat_rate)}%). VAT is shown as its own line. The rate is set by Tony's accountant.</label>` : ''}
   ${ctx.fs && 'wht_rate' in ctx.fs ? `<label class="check-label span-2"><input type="checkbox" name="inv_wht" ${st.wht ? 'checked' : ''}> Client withholds tax (WHT ${Number(ctx.fs.wht_rate)}%). The invoice shows the deduction and the net amount.</label>` : ''}${ctx.fs && ('wht_rate' in ctx.fs || 'vat_rate' in ctx.fs) ? '<p class="muted small-note span-2" data-ib-wht hidden></p>' : ''}
   <div class="span-2 qb-total"><div class="qb-total-row"><span>Total</span><strong data-ib-total>${money(linesTotal(st.lines))}</strong></div><small class="muted">This creates a draft. Check it, then issue it from the invoice screen. Nothing goes to the client yet.</small></div>
   <div class="form-actions span-2 qb-send"><p class="muted small-note" data-ib-why></p><button class="button primary" type="submit" data-ib-create>Create draft invoice</button><button class="button secondary" type="button" data-cancel>Close</button></div>
  </form>`;
}

// hooks: { create(st), notify }
export function bindInvoiceBuilder(host, ctx, st, hooks) {
  const form = host.querySelector('#ib'); if (!form) return;
  const jobSel = form.querySelector('[data-ib-job]');
  let plan = null;
  const eventDate = () => st.job_id === '__new' ? st.nj_date : (ctx.jobs.find(j => j.id === st.job_id)?.starts_at || '').slice(0, 10);
  const setDue = () => plan?.setDefaultDue(defaultDueDate({ eventDate: eventDate(), today: today(), issuedOn: today() }));
  const refresh = () => {
    form.querySelector('[data-ib-total]').textContent = money(linesTotal(st.lines)); plan?.update();
    const wn = form.querySelector('[data-ib-wht]'); if (wn) { const t = documentTotals({ net: linesTotal(st.lines), vatOn: st.vat, vatRate: ctx.fs.vat_rate, whtOn: st.wht, whtRate: ctx.fs.wht_rate }), on = st.vat || st.wht; wn.hidden = !on; wn.textContent = on ? [st.vat ? `Subtotal ${money(t.subtotal)}. VAT ${Number(ctx.fs.vat_rate)}% ${money(t.vat)}. Total ${money(t.gross)}.` : '', st.wht ? `Less ${Number(ctx.fs.wht_rate)}% withholding tax${st.vat ? ' (on the amount before VAT)' : ''} − ${money(t.wht)}. Net payable by the client ${money(t.payable)}.` : ''].filter(Boolean).join(' ') : ''; }
    const why = invoiceBlocker(st), btn = form.querySelector('[data-ib-create]');
    form.querySelector('[data-ib-why]').textContent = why; btn.disabled = !!why; btn.setAttribute('aria-disabled', why ? 'true' : 'false');
  };
  const syncJobs = () => {
    const opts = st.client_id && st.client_id !== '__new' ? jobOptions(ctx, st.client_id) : [['', 'Choose a client first'], ['__new', '+ Create a new project for this invoice']];
    if (!opts.some(([v]) => v === st.job_id)) st.job_id = opts.length === 2 && st.client_id ? '__new' : '';
    jobSel.innerHTML = optionsHTML(opts, st.job_id);
    form.querySelector('[data-ib-newjob]').hidden = st.job_id !== '__new';
  };
  form.querySelector('[name=client_id]').addEventListener('change', ev => { st.client_id = ev.target.value; form.querySelector('[data-ib-newclient]').hidden = st.client_id !== '__new'; syncJobs(); setDue(); refresh(); });
  jobSel.addEventListener('change', ev => { st.job_id = ev.target.value; form.querySelector('[data-ib-newjob]').hidden = st.job_id !== '__new'; setDue(); refresh(); });
  [['nc_name', 'name'], ['nc_org', 'org'], ['nc_phone', 'phone']].forEach(([n, k]) => form.querySelector(`[name=${n}]`)?.addEventListener('input', ev => { st.nc[k] = ev.target.value; refresh(); }));
  form.querySelector('[name=nj_title]')?.addEventListener('input', ev => { st.nj_title = ev.target.value; refresh(); });
  form.querySelector('[name=nj_date]')?.addEventListener('input', ev => { st.nj_date = ev.target.value; setDue(); });
  form.querySelector('[data-ib-newclient-btn]')?.addEventListener('click', () => { st.client_id = '__new'; form.querySelector('[name=client_id]').value = '__new'; form.querySelector('[data-ib-newclient]').hidden = false; syncJobs(); form.querySelector('[name=nc_name]')?.focus(); refresh(); });
  form.querySelector('[name=inv_wht]')?.addEventListener('change', ev => { st.wht = ev.target.checked; refresh(); });
  form.querySelector('[name=inv_vat]')?.addEventListener('change', ev => { st.vat = ev.target.checked; refresh(); });
  form.addEventListener('submit', ev => { ev.preventDefault(); if (!invoiceBlocker(st)) hooks.create(st); });
  bindLinesPanel(form, ctx, st, { noun: 'invoice', notify: hooks.notify, onChange: refresh });
  plan = bindPlanFields(form, { total: () => linesTotal(st.lines), onChange: p => { st.plan = p; refresh(); } });
  syncJobs(); setDue(); refresh();
}
