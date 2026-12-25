// New quote builder: pick the client, tap packages to add lines, adjust days/crew/qty,
// see the total live, then one Send button.
// Owner and director only (the Quotes route is hidden from everyone else).
import { e, field } from './records.js';
import { money } from '../refs.js';
import { nz, unitOf, lineTotal, lineFromService, customLine, linesTotal, linesPanelHTML, bindLinesPanel } from './linepicker.js';
import { documentTotals } from './moneymath.js';
export { unitOf, lineTotal, lineFromService, customLine };

export const builderTotal = st => linesTotal(st.lines);
export const newBuilder = fs => ({ client_id: '', lines: [], search: '', cat: 'all', book: nz(fs.booking_percent) || 40, pre: nz(fs.preproduction_percent) || 40, nc: { name: '', org: '', phone: '', email: '' }, wht: false, vat: false });

// Why Send is locked, or '' when it can go.
export function previewBlocker(st) {
  if (!st.client_id) return 'Choose a client first.';
  if (st.client_id === '__new' && !st.nc.name.trim()) return 'Type the new client\'s name first.';
  if (!st.lines.length) return 'Add at least one item first.';
  return '';
}
export function sendBlocker(st) {
  if (!st.client_id) return 'Choose a client to unlock Send.';
  if (st.client_id === '__new' && !st.nc.name.trim()) return 'Type the new client\'s name to unlock Send.';
  if (!st.lines.length) return 'Tap at least one package to unlock Send.';
  if (st.lines.some(l => !String(l.name || '').trim())) return 'Give every item a name.';
  if (st.lines.some(l => unitOf(l) <= 0)) return 'Every item needs a price above zero.';
  if (st.lines.some(l => nz(l.qty) <= 0 || nz(l.days) <= 0)) return 'Check quantity and days: they must be above zero.';
  return '';
}

export function builderHTML(ctx, st) {
  const clientOpts = [['', 'Choose a client'], ['__new', '+ Add a new client']].concat(ctx.clients.map(c => [c.id, c.organisation ? `${c.name} (${c.organisation})` : c.name]));
  return `<form id="qb" class="record-form qb" novalidate>
   <div class="form-title span-2"><div><p class="eyebrow">NEW QUOTE</p><h2>Build a quote</h2></div></div>
   <div class="span-2 qb-client"><label>Client<select name="client_id">${clientOpts.map(([v, t]) => `<option value="${e(v)}"${v === st.client_id ? ' selected' : ''}>${e(t)}</option>`).join('')}</select></label><button type="button" class="button secondary" data-qb-newclient-btn>+ New client</button></div>
   <div class="new-client span-2" data-qb-newclient ${st.client_id === '__new' ? '' : 'hidden'}><div class="form-grid">${field('nc_name', 'Contact name', st.nc.name)}${field('nc_org', 'Organisation (optional)', st.nc.org)}${field('nc_phone', 'Phone / WhatsApp', st.nc.phone)}${field('nc_email', 'Email', st.nc.email, { type: 'email' })}</div></div>
   ${linesPanelHTML(ctx, st, { noun: 'quote' })}
   <div class="span-2 qb-total"><div class="qb-total-row"><span>Total</span><strong data-qb-total>${money(builderTotal(st))}</strong></div>${ctx.fs && 'vat_rate' in ctx.fs ? `<label class="check-label"><input type="checkbox" name="quote_vat" ${st.vat ? 'checked' : ''}> Add VAT (${Number(ctx.fs.vat_rate)}%). VAT is shown as its own line. The rate is set by Tony's accountant.</label>` : ''}${ctx.fs && 'wht_rate' in ctx.fs ? `<label class="check-label"><input type="checkbox" name="quote_wht" ${st.wht ? 'checked' : ''}> Client withholds tax (WHT ${Number(ctx.fs.wht_rate)}%). The quote shows the deduction and the net amount.</label>` : ''}${ctx.fs && ('wht_rate' in ctx.fs || 'vat_rate' in ctx.fs) ? '<p class="muted small-note" data-qb-wht hidden></p>' : ''}<small class="muted">Check this is fair. The payment plan is set later, when the client agrees.</small></div>
   <div class="form-actions span-2 qb-send"><p class="muted small-note" data-qb-why></p><button class="button primary" type="submit" data-qb-send>Send quote</button><button class="button secondary" type="button" data-qb-preview>Preview PDF</button><button class="button secondary" type="button" data-qb-draft>Save as draft</button><button class="button secondary" type="button" data-cancel>Close</button></div>
  </form>`;
}

// hooks: { send(st), draft(st), notify }. All screen updates happen in place so typing and scroll survive.
export function bindBuilder(host, ctx, st, hooks) {
  const form = host.querySelector('#qb'); if (!form) return;
  const refresh = () => {
    form.querySelector('[data-qb-total]').textContent = money(builderTotal(st));
    const wn = form.querySelector('[data-qb-wht]'); if (wn) { const t = documentTotals({ net: builderTotal(st), vatOn: st.vat, vatRate: ctx.fs.vat_rate, whtOn: st.wht, whtRate: ctx.fs.wht_rate }), on = st.vat || st.wht; wn.hidden = !on; wn.textContent = on ? [st.vat ? `Subtotal ${money(t.subtotal)}. VAT ${Number(ctx.fs.vat_rate)}% ${money(t.vat)}. Total ${money(t.gross)}.` : '', st.wht ? `Less ${Number(ctx.fs.wht_rate)}% withholding tax${st.vat ? ' (on the amount before VAT)' : ''} − ${money(t.wht)}. Net payable by the client ${money(t.payable)}.` : ''].filter(Boolean).join(' ') : ''; }
    const why = sendBlocker(st), send = form.querySelector('[data-qb-send]');
    form.querySelector('[data-qb-why]').textContent = why; send.disabled = !!why; send.setAttribute('aria-disabled', why ? 'true' : 'false');
    form.querySelector('[data-qb-draft]').disabled = !st.client_id || (st.client_id === '__new' && !st.nc.name.trim());
    form.querySelector('[data-qb-preview]').disabled = !!previewBlocker(st);
  };
  form.querySelector('[name=client_id]').addEventListener('change', ev => { st.client_id = ev.target.value; form.querySelector('[data-qb-newclient]').hidden = st.client_id !== '__new'; refresh(); });
  [['nc_name', 'name'], ['nc_org', 'org'], ['nc_phone', 'phone'], ['nc_email', 'email']].forEach(([n, k]) => form.querySelector(`[name=${n}]`)?.addEventListener('input', ev => { st.nc[k] = ev.target.value; refresh(); }));
  form.querySelector('[data-qb-newclient-btn]')?.addEventListener('click', () => { st.client_id = '__new'; form.querySelector('[name=client_id]').value = '__new'; form.querySelector('[data-qb-newclient]').hidden = false; form.querySelector('[name=nc_name]')?.focus(); refresh(); });
  form.querySelector('[data-qb-preview]')?.addEventListener('click', () => { if (!previewBlocker(st)) hooks.preview(st); });
  form.addEventListener('submit', ev => { ev.preventDefault(); if (!sendBlocker(st)) hooks.send(st); });
  form.querySelector('[data-qb-draft]').addEventListener('click', () => hooks.draft(st));
  form.querySelector('[name=quote_wht]')?.addEventListener('change', ev => { st.wht = ev.target.checked; refresh(); });
  form.querySelector('[name=quote_vat]')?.addEventListener('change', ev => { st.vat = ev.target.checked; refresh(); });
  bindLinesPanel(form, ctx, st, { noun: 'quote', notify: hooks.notify, onChange: refresh });
  refresh();
}
