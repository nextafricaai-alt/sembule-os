// Shared by the quote builder and the invoice builder: tap packages to add lines, edit them, add a custom line.
// One set of rules for both: only the owner can change a price or add an item that is not in the packages.
// Money sums come from moneymath.js.
import { e } from './records.js';
import { money } from '../refs.js';
import { SERVICE_CATEGORIES, catOf, priceOf } from './servicepicker.js';
import { unitPrice, lineAmount } from './moneymath.js';
import { privateNameHits, privacyWarning } from './privacy.js';

export const nz = v => (v === '' || v == null || isNaN(Number(v))) ? 0 : Number(v);
// A line is {svc|null, name, desc, unit, qty, days, crew, cost, price, base}. price is what the client pays per unit and can be edited by the owner.
export const unitOf = l => unitPrice(l.price);
export const lineTotal = l => lineAmount(l.price, l.qty, l.days);
const autoPrice = l => Math.round(nz(l.cost) * (1 + nz(l.svc?.suggested_markup_percent) / 100));
export const lineFromService = svc => svc.pricing_method === 'fixed'
  ? { svc, name: svc.name, desc: svc.scope_notes || '', unit: svc.unit || 'item', qty: 1, days: 1, crew: '', cost: '', price: String(nz(svc.starting_price_ugx)), base: nz(svc.starting_price_ugx) }
  : { svc, name: svc.name, desc: svc.scope_notes || '', unit: svc.unit || 'item', qty: 1, days: 1, crew: '', cost: '', price: '', base: null };
export const customLine = () => ({ svc: null, name: '', desc: '', unit: 'item', qty: 1, days: 1, crew: '', cost: '', price: '', base: null });
export const linesTotal = lines => lines.reduce((s, l) => s + lineTotal(l), 0);

// Why the lines cannot be used yet, or '' when they are fine.
export function linesBlocker(lines, noun = 'quote') {
  if (!lines.length) return `Tap at least one package to add it to the ${noun}.`;
  if (lines.some(l => !String(l.name || '').trim())) return 'Give every item a name.';
  if (lines.some(l => unitOf(l) <= 0)) return 'Every item needs a price above zero.';
  if (lines.some(l => nz(l.qty) <= 0 || nz(l.days) <= 0)) return 'Check quantity and days: they must be above zero.';
  return '';
}

export const lineHTML = (l, i, owner, noun = 'quote') => {
  const needsCost = l.svc && l.svc.pricing_method !== 'fixed';
  const changed = l.base != null && unitOf(l) !== l.base;
  return `<div class="qb-line" data-li="${i}"><div class="qb-line-top"><label class="qb-name">Item name<input data-qb="name" value="${e(l.name)}" placeholder="What the client is paying for"></label><button type="button" class="qb-x" data-qb-del="${i}" aria-label="Remove this item">×</button></div>
   <label class="qb-desc">What the client gets (one thing per line)<textarea data-qb="desc" rows="2" placeholder="Optional. Printed under the item on the ${noun}.">${e(l.desc)}</textarea></label>
   <div class="qb-nums">${needsCost ? `<label class="${nz(l.cost) > 0 ? '' : 'need'}">Supplier cost<input data-qb="cost" type="number" inputmode="decimal" min="0" step="any" value="${l.cost ?? ''}"></label>` : ''}
    <label class="${unitOf(l) > 0 ? '' : 'need'}">Price each<input data-qb="price" type="number" inputmode="decimal" min="0" step="any" value="${l.price ?? ''}" ${owner ? '' : 'readonly'}></label>
    <label>Qty<input data-qb="qty" type="number" inputmode="decimal" min="0" step="any" value="${l.qty}"></label><label>Days<input data-qb="days" type="number" inputmode="decimal" min="0" step="any" value="${l.days}"></label><label>Crew<input data-qb="crew" type="number" inputmode="numeric" min="0" step="1" value="${l.crew ?? ''}" placeholder="-"></label>
    <div class="qb-amt" data-qb-amt>${money(lineTotal(l))}</div></div>
   <p class="muted small-note qb-note" data-qb-note ${changed ? '' : 'hidden'}>${changed ? 'Price changed from ' + money(l.base) + ` for this ${noun} only. The price list is not changed.` : ''}</p></div>`;
};

const pickHTML = (ctx, st) => {
  const list = ctx.services.filter(s => s.active).sort((a, b) => (a.sort ?? 999) - (b.sort ?? 999) || a.name.localeCompare(b.name));
  const cats = SERVICE_CATEGORIES.filter(([k]) => list.some(s => catOf(s) === k));
  const count = id => st.lines.filter(l => l.svc?.id === id).reduce((s, l) => s + nz(l.qty), 0);
  return { cats, html: `<div class="svc-list qb-pick-list" data-qb-list>${cats.map(([k, label]) => `<div class="qb-group" data-qb-group="${k}"><p class="eyebrow">${e(label)}</p>${list.filter(s => catOf(s) === k).map(s => `<button type="button" class="svc-item" data-qb-add="${s.id}" data-pcatof="${k}" data-ptext="${e((s.name + ' ' + (s.scope_notes || '') + ' ' + label).toLowerCase())}"><span><b>${e(s.name)}</b><small>${e(s.scope_notes || '')}</small></span><span class="svc-price">${priceOf(s)}<em>per ${e(s.unit)}${s.price_status === 'suggested' ? ' · suggested' : ''}</em><em class="qb-count" data-qb-count="${s.id}">${count(s.id) ? '✓ added ' + count(s.id) : '+ tap to add'}</em></span></button>`).join('')}</div>`).join('')}</div>` };
};

// The package picker plus the list of lines. `noun` is "quote" or "invoice" and only changes the wording.
export function linesPanelHTML(ctx, st, { noun = 'quote' } = {}) {
  const owner = ctx.identity.role === 'owner';
  const { cats, html } = pickHTML(ctx, st);
  return `<div class="span-2 svc-pick"><p class="eyebrow">TAP PACKAGES TO ADD</p>
    <div class="svc-pick-top"><input type="search" class="svc-search" value="${e(st.search)}" placeholder="Search: livestream, wedding, LED, burial, zoom…" data-qb-search></div>
    <div class="chip-row svc-cats"><button type="button" class="chip${st.cat === 'all' ? ' on' : ''}" data-qb-cat="all">All</button>${cats.map(([k, l]) => `<button type="button" class="chip${st.cat === k ? ' on' : ''}" data-qb-cat="${k}">${e(l)}</button>`).join('')}</div>
    ${html}</div>
   <div class="span-2 qb-lines-wrap"><p class="eyebrow">ON THIS ${noun.toUpperCase()}</p><div id="qb-lines" data-qb-lines>${st.lines.map((l, i) => lineHTML(l, i, owner, noun)).join('')}</div><p class="muted small-note" data-qb-empty ${st.lines.length ? 'hidden' : ''}>Nothing yet. Tap a package above, or add your own item below.</p>
    <button type="button" class="button secondary qb-add-custom" data-qb-custom ${owner ? '' : 'disabled'}>+ Add an item that is not in the packages</button>${owner ? '' : '<p class="muted small-note">Only the owner can price items that are not in the price list.</p>'}<p class="alert amber" data-qb-privacy role="alert" hidden></p></div>`;
}

// Wires the panel inside `root`. onChange() runs after every change so the screen can update its total and buttons.
export function bindLinesPanel(root, ctx, st, { noun = 'quote', notify, onChange }) {
  const owner = ctx.identity.role === 'owner';
  const linesBox = root.querySelector('[data-qb-lines]');
  const counts = () => root.querySelectorAll('[data-qb-count]').forEach(c => { const n = st.lines.filter(l => l.svc?.id === c.dataset.qbCount).reduce((s, l) => s + nz(l.qty), 0); c.textContent = n ? '✓ added ' + n : '+ tap to add'; });
  const changed = () => { root.querySelector('[data-qb-empty]').hidden = st.lines.length > 0; counts();
    const warn = root.querySelector('[data-qb-privacy]'); if (warn) { const msg = privacyWarning(privateNameHits(st.lines.flatMap(l => [l.name, l.desc]), ctx.privateNames)); warn.hidden = !msg; warn.textContent = msg; }
    onChange?.(); };
  const paintLines = () => { linesBox.innerHTML = st.lines.map((l, i) => lineHTML(l, i, owner, noun)).join(''); wireLines(); changed(); };
  const wireLines = () => {
    linesBox.querySelectorAll('[data-qb-del]').forEach(b => b.addEventListener('click', () => { st.lines.splice(Number(b.dataset.qbDel), 1); paintLines(); }));
    linesBox.querySelectorAll('.qb-line').forEach(row => { const l = st.lines[Number(row.dataset.li)];
      row.querySelectorAll('[data-qb]').forEach(inp => inp.addEventListener('input', () => {
        const k = inp.dataset.qb; l[k] = inp.value;
        if (k === 'cost' && l.svc && l.svc.pricing_method !== 'fixed') { l.price = String(autoPrice(l)); const pi = row.querySelector('[data-qb=price]'); if (pi) pi.value = l.price; l.base = autoPrice(l) || null; }
        row.querySelector('[data-qb-amt]').textContent = money(lineTotal(l));
        row.querySelectorAll('label.need').forEach(x => { const i2 = x.querySelector('input'); if (i2 && nz(i2.value) > 0) x.classList.remove('need'); });
        const note = row.querySelector('[data-qb-note]'), diff = l.base != null && unitOf(l) !== l.base;
        note.hidden = !diff; note.textContent = diff ? 'Price changed from ' + money(l.base) + ` for this ${noun} only. The price list is not changed.` : '';
        changed(); })); });
  };
  const filter = () => { const t = st.search.trim().toLowerCase();
    root.querySelectorAll('[data-qb-add]').forEach(b => { b.hidden = !((st.cat === 'all' || b.dataset.pcatof === st.cat) && (!t || t.split(/\s+/).every(w => b.dataset.ptext.includes(w)))); });
    root.querySelectorAll('[data-qb-group]').forEach(g => { g.hidden = ![...g.querySelectorAll('[data-qb-add]')].some(b => !b.hidden); }); };
  root.querySelector('[data-qb-search]').addEventListener('input', ev => { st.search = ev.target.value; filter(); });
  root.querySelectorAll('[data-qb-cat]').forEach(c => c.addEventListener('click', () => { st.cat = c.dataset.qbCat; root.querySelectorAll('[data-qb-cat]').forEach(x => x.classList.toggle('on', x === c)); filter(); }));
  // Tapping a package adds it; tapping the same one again adds one more to its quantity.
  root.querySelectorAll('[data-qb-add]').forEach(b => b.addEventListener('click', () => {
    const svc = ctx.services.find(s => s.id === b.dataset.qbAdd); if (!svc) return;
    const same = st.lines.find(l => l.svc?.id === svc.id);
    if (same) { same.qty = nz(same.qty) + 1; paintLines(); return; }
    if (svc.pricing_method !== 'fixed' && !owner) { notify?.('Only the owner can price a supplier-cost item.'); return; }
    st.lines.push(lineFromService(svc)); paintLines();
    linesBox.lastElementChild?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }));
  root.querySelector('[data-qb-custom]')?.addEventListener('click', () => { if (!owner) return; st.lines.push(customLine()); paintLines(); linesBox.lastElementChild?.querySelector('[data-qb=name]')?.focus(); });
  wireLines(); filter(); counts();
}
