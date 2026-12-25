// Project board: every project as a card in its stage column, like the Charis pipeline. Move a card with the arrows.
import { listRows, saveRow } from '../data.js';
import { withTimeout } from '../utils.js';
import { CONFIG } from '../config.js';
import { canViewMoney } from '../roles.js';
import { e } from './records.js';
import { money, readable } from '../refs.js';
import { openJob } from './jobs.js';

const STAGES = CONFIG.stages;
let showDone = false;

export async function mountBoard(context) {
  const { client, host, identity, notify } = context;
  host.innerHTML = '<div class="module-loading">Loading the board…</div>';
  const m = canViewMoney(identity.role);
  try {
    const [jobs, clients] = await Promise.all([listRows(client, 'jobs', 'starts_at', true), listRows(client, 'clients', 'name', true)]);
    let inv = [], bal = [];
    if (m) { try { inv = await listRows(client, 'invoices'); bal = (await withTimeout(client.from('invoice_balances').select('*'))).data || []; } catch { inv = []; bal = []; } }
    const owed = jobId => inv.filter(i => i.job_id === jobId && i.status === 'issued').reduce((s, i) => s + Math.max(0, Number((bal.find(b => b.invoice_id === i.id) || {}).balance_due || 0)), 0);
    const hasInv = jobId => inv.some(i => i.job_id === jobId && i.status !== 'void');
    const cname = id => { const c = clients.find(x => x.id === id); return c?.organisation || c?.name || ''; };
    const cols = STAGES.filter(s => showDone || s !== STAGES[STAGES.length - 1]);
    const card = j => { const i = STAGES.indexOf(j.stage), due = m ? owed(j.id) : 0;
      return `<div class="bd-card" data-job="${j.id}"><button type="button" class="bd-open" data-open="${j.id}"><b>${e(j.title)}</b><small>${e(cname(j.client_id))}</small><small>${j.starts_at ? readable(j.starts_at) : 'No date'}</small></button>
       <div class="bd-foot"><span class="ref-chip">${e(j.reference)}</span>${m ? (due > 0 ? `<em class="override">Owes ${money(due)}</em>` : !hasInv(j.id) ? '<em class="muted">No invoice yet</em>' : '<em class="bd-ok">Invoiced</em>') : ''}
       <span class="bd-move"><button type="button" class="button secondary tiny" data-mv="-1" ${i <= 0 ? 'disabled' : ''} title="Move back a stage">‹</button><button type="button" class="button secondary tiny" data-mv="1" ${i >= STAGES.length - 1 ? 'disabled' : ''} title="Move forward a stage">›</button></span></div></div>`; };
    host.innerHTML = `<div class="module-toolbar"><div><strong>${jobs.filter(j => j.stage !== STAGES[STAGES.length - 1]).length} projects in progress</strong><span>Tap a card to open it. Use the arrows to move it to the next stage.</span></div><label class="check-label"><input type="checkbox" data-done ${showDone ? 'checked' : ''}> Show delivered</label></div>
     <div class="bd-board">${cols.map(s => { const list = jobs.filter(j => j.stage === s); return `<section class="bd-col"><h3>${e(s)} <span>${list.length}</span></h3>${list.map(card).join('') || '<p class="muted small-note">Empty</p>'}</section>`; }).join('')}</div>`;
    host.querySelector('[data-done]')?.addEventListener('change', ev => { showDone = ev.target.checked; mountBoard(context); });
    host.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => { openJob(b.dataset.open); location.hash = '#jobs'; }));
    host.querySelectorAll('[data-mv]').forEach(b => b.addEventListener('click', async () => { const id = b.closest('[data-job]').dataset.job, j = jobs.find(x => x.id === id), to = STAGES[STAGES.indexOf(j.stage) + Number(b.dataset.mv)]; if (!to) return;
      try { await saveRow(client, 'jobs', { stage: to }, id); notify(`${j.title} moved to ${to}.`); await mountBoard(context); } catch (err) { notify(err.message); } }));
  } catch (err) { host.innerHTML = `<div class="error-panel"><strong>The board could not be loaded.</strong><p>${e(err.message)}</p></div>`; }
}
