// "What do I do next?" in one pure, tested place (Node-testable, no screen code).
// nextAction() picks the ONE next step for a project. needsToday() lists what needs the owner across all projects.
// Rules are in priority order; the first that applies wins. Money items are skipped when the person may not see money.
import { FULL_PATH, SHORT_PATH, pathFor } from './jobpath.js';
export const STAGE_LIST = [...FULL_PATH];
const n = v => Number(v) || 0;
const ugx = v => 'UGX ' + Math.round(n(v)).toLocaleString('en-GB');
export const QUOTE_FOLLOW_UP_DAYS = 3;

// What happens at each stage when no money step is waiting. [label, why, kind, argument]
const STAGE_STEP = {
  Enquiry: ['Send a quote', 'Make the quote so the client can accept it.', 'new_quote'],
  Quoted: ['Confirm the booking', 'The client has agreed. A deposit is helpful but never required to confirm.', 'stage', 'Confirmed'],
  Confirmed: ['Start planning', 'Send the brief, assign the team and reserve the kit.', 'stage', 'Planning'],
  Planning: ['Ready for the event day', 'Team confirmed and kit packed. Moves the job to Production.', 'stage', 'Production'],
  Production: ['Complete shoot', 'Shoot done, gear back. Moves the job to Editing.', 'stage', 'Editing'],
  Editing: ['Send for client review', 'Share the preview. Moves the job to Review.', 'stage', 'Review'],
  Review: ['Mark job done', 'One tap. It records the job as completed today. Anything still unpaid or unreturned stays on the list.', 'stage', 'Delivered and paid']
};
// Without post-production the event is the last stage before closing.
const SHORT_STEP = { Production: ['Mark job done', 'One tap. It records the job as completed today. Anything still unpaid or unreturned stays on the list.', 'stage', 'Delivered and paid'] };

// job: { stage, delivered_at }          quote: { id, reference, status, daysSent } | null
// invoice: null (this person cannot see money) or [{ id, reference, status, total, received, due }] for the live (not void) UGX invoices
// crew: [{ id, name, owed }] (people on this job)      costs: { complete }
// split: { migrated, locked, ready }   (ready = every blocker on the Money tab is clear)
export function nextAction(job, quote, invoice, crew, costs, split) {
  const stage = job?.stage || 'Enquiry', path = pathFor(job), short = path === SHORT_PATH, idx = Math.max(0, path.indexOf(stage)), steps = path.length;
  const out = (key, label, why, extra = {}) => ({ key, label, why, stage, step: idx + 1, steps, ...extra });
  const money = Array.isArray(invoice);
  const eventOver = !!job?.ends_at && new Date(job.ends_at) < new Date();
  // the work is done, so the balance is due now: at Editing or later, or once the event day has passed
  const delivered = stage === 'Delivered and paid' || !!job?.delivered_at || ['Editing', 'Review'].includes(stage) || (stage === 'Production' && eventOver);
  if (split?.locked) return out('done', null, 'This project is delivered, paid and its split is applied. Nothing is left to do.', { tone: 'done' });
  if (money) {
    const live = invoice.filter(i => i.status !== 'void'), owedPeople = (crew || []).filter(p => n(p.owed) > 0.5);
    const clientDue = live.filter(i => i.status === 'issued').reduce((s, i) => s + Math.max(0, n(i.due)), 0);
    const hasInvoice = live.length > 0;
    if (split?.ready) return out('apply_split', 'Apply split', 'Everything is settled and the costs are marked complete. Applying shares the profit into the buckets and locks the job.', { tone: 'go' });
    if (!hasInvoice && quote?.status === 'sent') {
      const d = n(quote.daysSent);
      return d > QUOTE_FOLLOW_UP_DAYS
        ? out('remind_quote', 'Remind client', `Quote ${quote.reference} went out ${d} days ago and has no answer yet.`, { quoteId: quote.id })
        : out('mark_accepted', 'Mark accepted', `Quote ${quote.reference} is with the client${d ? ` (sent ${d} day${d === 1 ? '' : 's'} ago)` : ''}. Press this when they say yes.`, { quoteId: quote.id });
    }
    if (!hasInvoice && quote?.status === 'draft') return out('open_quote', 'Finish and send the quote', `Quote ${quote.reference} is still a draft. The client cannot see it.`, { quoteId: quote.id });
    if (!hasInvoice && quote?.status === 'accepted') return out('make_invoice', 'Make invoice', `Quote ${quote.reference} is accepted and nothing has been invoiced yet.`, { quoteId: quote.id });
    const draft = live.find(i => i.status === 'draft');
    if (draft) return out('issue_invoice', 'Issue invoice', `Invoice ${draft.reference} is a draft. The client cannot see it until you issue it.`, { invoiceId: draft.id });
    const waiting = live.filter(i => i.status === 'issued' && n(i.due) > 0.5 && (delivered || n(i.received) <= 0));
    if (waiting.length) {
      const amount = waiting.reduce((s, i) => s + n(i.due), 0), inv = waiting[0];
      return delivered
        ? out('remind_client', `Remind client for ${ugx(amount)}`, `The work is delivered and ${ugx(amount)} is still unpaid on ${inv.reference}.`, { invoiceId: inv.id, amount })
        : out('remind_client', 'Remind client', `Invoice ${inv.reference} (${ugx(amount)}) has not been paid yet.`, { invoiceId: inv.id, amount });
    }
    if (owedPeople.length && delivered) {
      const p = owedPeople[0], rest = owedPeople.length - 1;
      return out('pay_crew', `Pay ${p.name} ${ugx(p.owed)}`, `${p.name} is still owed for this job${rest ? `, plus ${rest} more ${rest === 1 ? 'person' : 'people'}` : ''}. Send the money first, then record it.`, { crewPayId: p.id, amount: n(p.owed) });
    }
    if (hasInvoice && clientDue <= 0.5 && !owedPeople.length && !costs?.complete && delivered && (short || idx >= path.indexOf('Review')))
      return out('mark_costs', 'Mark job costs complete', 'The client has paid and the team is paid. Confirm no more costs are coming so the profit can be shared.', { tone: 'go' });
  }
  const s = (short && SHORT_STEP[stage]) || STAGE_STEP[stage];
  if (!s) return out('done', null, split?.migrated === false ? 'This job is done.' : 'This job is done. The profit split waits until the client and the team are paid and the kit is back: check the Money tab for what is missing.', { tone: 'done' });
  return out(s[2], s[0], s[1], s[3] ? { to: s[3] } : {});
}

// Status line for the top of the Money tab. Bands are PLACEHOLDERS (pending Tony): loss below 0, tight under 20%, healthy from 20%.
export function moneyStatus(profit, invoiced) {
  if (!(n(invoiced) > 0)) return { tone: 'none', label: 'No invoice yet', pct: 0 };
  const pct = Math.round(n(profit) / n(invoiced) * 100);
  return n(profit) < 0 ? { tone: 'loss', label: 'LOSS', pct } : pct < 20 ? { tone: 'tight', label: 'TIGHT', pct } : { tone: 'healthy', label: 'HEALTHY', pct };
}

// "Needs you today": every project at once, biggest money first. Pure: pass plain rows in, get rows out.
// input: { invoices:[{id,reference,job_id,client_id,status,currency,due,dueDate,overdue}], crew:[{id,name,job_id,owed}], jobs:[{id,title,stage,delivered_at}],
//          quotes:[{id,reference,job_id,client_id,status,daysSent,total}], splits:[{job_id,profit}] }
export function needsToday({ invoices = [], crew = [], jobs = [], quotes = [], splits = [], unfinished = [] } = {}) {
  const jobOf = id => jobs.find(j => j.id === id) || {};
  const items = [];
  invoices.filter(i => i.status === 'issued' && i.overdue && n(i.due) > 0.5).forEach(i => items.push({ kind: 'invoice', amount: n(i.due), invoiceId: i.id, jobId: i.job_id, clientId: i.client_id, button: 'Remind', text: `${i.reference} is overdue`, sub: jobOf(i.job_id).title || '' }));
  crew.filter(p => n(p.owed) > 0.5 && (jobOf(p.job_id).stage === 'Delivered and paid' || jobOf(p.job_id).delivered_at)).forEach(p => items.push({ kind: 'crew', amount: n(p.owed), crewPayId: p.id, jobId: p.job_id, button: `Pay ${p.name}`, text: `${p.name} is owed`, sub: jobOf(p.job_id).title || '' }));
  quotes.filter(q => q.status === 'sent' && n(q.daysSent) > QUOTE_FOLLOW_UP_DAYS && !invoices.some(i => i.job_id && i.job_id === q.job_id && i.status !== 'void')).forEach(q => items.push({ kind: 'quote', amount: n(q.total), quoteId: q.id, clientId: q.client_id, jobId: q.job_id, button: 'Follow up', text: `${q.reference} sent ${q.daysSent} days ago`, sub: '' }));
  splits.forEach(s => items.push({ kind: 'split', amount: n(s.profit), jobId: s.job_id, button: 'Review split', text: 'Ready to split', sub: jobOf(s.job_id).title || '' }));
  unfinished.forEach(u => items.push({ kind: 'finish', amount: n(u.amount), jobId: u.job_id, button: 'Open', text: `${u.title || 'A job'} is done, still to do`, sub: (u.items || []).join(' · ') }));
  items.sort((a, b) => b.amount - a.amount);
  const counts = { invoice: 0, crew: 0, quote: 0, split: 0, finish: 0 }; items.forEach(i => counts[i.kind]++);
  return { items, counts, total: items.length };
}

// What is still unfinished on a job that is marked done, in plain words. Marking done never waits for any of this.
// Money lines are only for people who may see money (owner, director): the production lead sees the kit line only.
export function stillToDo({ role, invoices = [], balances = {}, kitOut = 0, unbilledChanges = 0 } = {}) {
  const out = [], live = invoices.filter(i => i.status !== 'void'), money = ['owner', 'director'].includes(role);
  if (money) {
    const owed = live.filter(i => i.status === 'issued').reduce((s, i) => s + (Number((balances[i.id] || {}).balance_due) || 0), 0);
    if (owed > 0.5) out.push({ key: 'balance', amount: owed, text: `The client still owes ${ugx(owed)}.` });
    else if (owed < -0.5) out.push({ key: 'overpaid', amount: 0, text: `The client has overpaid ${ugx(-owed)}.` });
    if (live.some(i => i.status === 'draft')) out.push({ key: 'draft', amount: 0, text: 'There is a draft invoice. Issue it or delete it.' });
    if (unbilledChanges > 0) out.push({ key: 'changes', amount: 0, text: `${unbilledChanges} change${unbilledChanges === 1 ? ' is' : 's are'} not billed yet.` });
  }
  if (kitOut > 0) out.push({ key: 'kit', amount: 0, text: `${kitOut} kit item${kitOut === 1 ? ' has' : 's have'} not been returned yet.` });
  return out;
}
