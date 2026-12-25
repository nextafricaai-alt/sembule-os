// Step 4 of the project Money tab (owner only): the profit split. A PREVIEW until the owner presses "Apply this job split".
// Apply is allowed only when the job is Delivered and paid, the client has paid everything, the team is paid and the owner has
// marked "job costs complete". After Apply the split is locked; only a visible, reasoned reversal can undo it (database functions).
import { withTimeout } from '../utils.js';
import { e } from './records.js';
import { money, readable, askForm } from '../refs.js';
import { ICON } from './bucketsplit.js';
import { splitJob, splitBlockers } from './moneymath.js';

export const LOCK_MESSAGE = "This job's split is applied. Reverse the split first to change it.";
const sure = (title, intro, submit) => askForm({ title, intro, fields: [], submit });

export async function loadSplits(client, jobId) {
  try { const { data, error } = await withTimeout(client.from('job_splits').select('*').eq('job_id', jobId).order('applied_at', { ascending: false })); if (error) return { ready: false, rows: [] }; return { ready: true, rows: data || [] }; }
  catch { return { ready: false, rows: [] }; }
}
// The state of the split for one project, from plain rows (also used by tests).
export function splitState({ job, splits, dists }) {
  const migrated = !!splits?.ready && !!job && 'costs_complete_at' in job;
  const rows = splits?.rows || [], applied = rows.find(r => r.status === 'applied') || null;
  const legacy = !applied && (dists || []).length > 0;
  return { migrated, applied, legacy, locked: !!applied || legacy, history: rows.filter(r => r.status === 'reversed') };
}

const rowsTable = (rows, note) => `<div class="table-wrap flat"><table class="data-table"><thead><tr><th>Where it goes</th><th class="num">Share</th><th class="num">Amount</th></tr></thead><tbody>
  ${rows.map(r => `<tr data-bk="${e(r.key)}" data-amt="${r.amount}"><td><strong>${ICON[r.key] || '•'} ${e(r.label || r.key)}</strong>${r.key === 'tithe' ? '<small>given first</small>' : ''}</td><td class="num">${r.pct != null ? Number(r.pct) + '%' : ''}${r.key === 'tithe' || r.pct == null ? '' : ' of the rest'}</td><td class="num"><strong>${money(r.amount)}</strong></td></tr>`).join('')}</tbody><tfoot><tr><td colspan="2"><strong>Total</strong></td><td class="num"><strong>${money(rows.reduce((s, r) => s + Number(r.amount), 0))}</strong></td></tr></tfoot></table></div>${note || ''}`;

export function splitSection(ctx, jm) {
  const m = ctx.money, j = ctx.job, st = splitState({ job: j, splits: m.splits, dists: m.dists });
  const wrap = body => `<section class="panel money-sec" data-split><div class="panel-heading"><div><p class="eyebrow">STEP 4</p><h2>🪣 Share the profit</h2><small class="muted">Tithe first, then every shilling gets a job</small></div></div><div class="money-body">${body}</div></section>`;
  if (st.locked) {
    const a = st.applied, rows = a ? [{ key: 'tithe', label: 'Tithe', pct: a.tithe_pct, amount: a.tithe_amount }, ...a.buckets.map(b => ({ ...b }))].filter(r => Number(r.amount) > 0) : m.dists.map(d => ({ key: d.bucket, label: (m.buckets.find(b => b.key === d.bucket) || {}).label || d.bucket, amount: d.amount }));
    return wrap(`<p class="alert plain" data-locked><b>🔒 Split applied${a ? ' on ' + readable(a.applied_at) : ''}</b>${LOCK_MESSAGE}</p>
      ${a ? `<div class="table-wrap flat"><table class="data-table"><tbody><tr><td>Money received (cash)</td><td class="num">${money(a.cash_received)}</td></tr><tr><td>Job costs</td><td class="num">− ${money(a.job_costs)}</td></tr><tr><td><strong>Profit shared</strong></td><td class="num"><strong>${money(a.profit)}</strong></td></tr><tr><td>Tax credit (withheld by the client, not spendable)</td><td class="num">${money(a.wht_credit)}</td></tr></tbody></table></div>` : '<p class="muted small-note">This split was applied before split records were kept.</p>'}
      ${rowsTable(rows, a ? `<p class="muted small-note">${e((a.buckets.find(b => b.key === a.rounding_bucket) || {}).label || a.rounding_bucket)} takes any rounding leftover.</p>` : '')}
      <div class="form-actions"><button type="button" class="button secondary danger-text" data-reversesplit>Reverse this split</button></div>${historyHTML(st.history)}`);
  }
  const useActual = jm.fullyPaid, profit = useActual ? jm.profitSoFar : jm.profitWhenPaid;
  const costsComplete = !!j.costs_complete_at;
  const sp = m.bucketsReady ? splitJob(profit, m.buckets) : { rows: [], loss: false };   // the preview needs only the buckets; Apply also needs migration 023
  const blockers = splitBlockers({ bucketsReady: m.bucketsReady, stage: j.stage, hasIssued: jm.hasIssued, owed: jm.owed, teamPaid: jm.teamPaid, costsComplete, profit: jm.profitSoFar });
  if (!st.migrated) blockers.unshift('Not available yet. Ask Hudson to apply database update 023.');
  const c = jm.costs;
  const body = `<div class="table-wrap flat"><table class="data-table"><tbody>
     <tr><td>Money received so far (cash, after tax withheld)</td><td class="num">${money(jm.cash)}</td></tr>
     <tr><td>Job costs: team ${money(c.team)} · other ${money(c.other)}${c.subcontractor ? ` · subcontractors ${money(c.subcontractor)}` : ''}</td><td class="num">− ${money(c.total)}</td></tr>
     <tr><td><strong>Profit on money received so far</strong></td><td class="num"><strong>${money(jm.profitSoFar)}</strong></td></tr>
     <tr><td>Profit when fully paid (projection)</td><td class="num">${money(jm.profitWhenPaid)}</td></tr>
     <tr><td>Tax credit (withheld by the client, shown separately, not spendable)</td><td class="num">${money(jm.taxCredit)}</td></tr></tbody></table></div>
    ${jm.invoiced > 0 && profit <= 0 ? `<p class="alert red" data-loss><b>This job made no profit, so there is nothing to split.</b>${useActual ? 'The money received does not cover the job costs.' : 'Even when fully paid, the job costs are more than the money coming in.'}</p>` : ''}
    ${sp.error ? `<p class="alert red"><b>${e(sp.error)}</b>Fix the bucket percentages first.</p>` : ''}
    ${sp.rows.length ? `<h3 class="money-h">Preview of the split${useActual ? '' : ' (if fully paid)'}</h3><p class="muted small-note">Until you apply it, this profit counts as undistributed business money.</p>${rowsTable(sp.rows, `<p class="muted small-note" data-rounding>${e((sp.rows.find(r => r.key === sp.rounding) || {}).label || '')} also takes any rounding leftover (${sp.leftover >= 0 ? '+' : '−'}${Math.abs(sp.leftover)} shilling${Math.abs(sp.leftover) === 1 ? '' : 's'} this time).</p>`)}` : ''}
    <div class="form-actions" style="flex-wrap:wrap;gap:8px">${costsComplete ? `<span class="status" data-costs-done>✓ Job costs marked complete ${readable(j.costs_complete_at)}</span><button type="button" class="button secondary" data-costs-reopen>Reopen costs</button>` : `<button type="button" class="button secondary" data-costs-complete ${st.migrated ? '' : 'disabled'}>Mark job costs as complete</button>`}</div>
    ${blockers.length ? `<div class="alert amber" data-blockers><b>Not ready to apply yet</b>${blockers.map(b => e(b)).join('<br>')}</div>` : '<div class="alert plain"><b>Ready to apply</b>Send the money first. Applying records it and locks this job\'s money.</div>'}
    <div class="form-actions"><button type="button" class="button primary" data-applysplit ${blockers.length ? 'disabled' : ''}>Apply this job split</button></div>${historyHTML(st.history)}`;
  return wrap(body);
}
const historyHTML = h => h.length ? `<h3 class="money-h">Reversed splits</h3><div class="table-wrap flat" data-split-history><table class="data-table"><thead><tr><th>Applied</th><th>Reversed</th><th>Reason</th><th class="num">Profit</th></tr></thead><tbody>${h.map(r => `<tr><td>${readable(r.applied_at)}</td><td>${readable(r.reversed_at)}</td><td>${e(r.reversal_reason || '')}</td><td class="num">${money(r.profit)}</td></tr>`).join('')}</tbody></table></div>` : '';

export function bindSplit(ctx, host, client, notify, run) {
  const j = ctx.job; if (!j || !ctx.money) return;
  const userId = async () => (await client.auth.getUser()).data?.user?.id || null;
  const rpc = async (fn, args) => { const { error } = await withTimeout(client.rpc(fn, args)); if (error) throw new Error(error.message); };
  host.querySelector('[data-costs-complete]')?.addEventListener('click', () => run(async () => { const { error } = await withTimeout(client.from('jobs').update({ costs_complete_at: new Date().toISOString(), costs_complete_by: await userId() }).eq('id', j.id)); if (error) throw new Error(error.message); }, 'Job costs marked complete.'));
  host.querySelector('[data-costs-reopen]')?.addEventListener('click', () => run(async () => { const { error } = await withTimeout(client.from('jobs').update({ costs_complete_at: null, costs_complete_by: null }).eq('id', j.id)); if (error) throw new Error(error.message); }, 'Costs reopened.'));
  host.querySelector('[data-applysplit]')?.addEventListener('click', async () => {
    if (!await sure('Apply this job split?', 'This records the split in the buckets and locks this job\'s costs, team pay and payments. Send the money first. Only a reasoned reversal can undo it.', 'Apply split')) return;
    run(() => rpc('apply_job_split', { p_job: j.id }), 'Split applied. The buckets are updated and this job is locked.');
  });
  host.querySelector('[data-reversesplit]')?.addEventListener('click', async () => {
    const a = await askForm({ title: 'Reverse this job split?', intro: 'The bucket amounts are taken back out, the job is unlocked, and this reversal stays on record with your reason.', submit: 'Reverse split', fields: [{ name: 'reason', label: 'Reason (required)', required: true }] });
    if (!a || !String(a.reason || '').trim()) return;
    run(() => rpc('reverse_job_split', { p_job: j.id, p_reason: a.reason }), 'Split reversed. You can now change this job and apply it again.');
  });
}
