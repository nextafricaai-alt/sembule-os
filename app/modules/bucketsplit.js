// Shared profit-split maths: tithe on net profit, then the buckets. Used by a project's Money tab and the Buckets page.
import { withTimeout } from '../utils.js';
import { splitJob } from './moneymath.js';

// The bucket names and percentages are NOT kept here: they are read from the money_buckets table (Tithe 10, Tony's Pay 30, Business Savings 30, Equipment Fund 25, Operations 15 on Tony's say-so).
export const ICON = { tithe: '🙏', owner_pay: '👤', savings: '🏦', equipment: '🎛️', operations: '⚙️' };

// Loads quietly: if the buckets tables are not there yet (or the user is not the owner) it falls back, never breaks the page.
export async function loadBuckets(client) {
  try { const { data, error } = await withTimeout(client.from('money_buckets').select('*').order('sort')); if (error || !data?.length) return { buckets: [], ready: false }; return { buckets: data, ready: true }; }
  catch { return { buckets: [], ready: false }; }
}
export async function loadDistributions(client, jobId) {
  try { let q = client.from('distributions').select('*'); if (jobId) q = q.eq('job_id', jobId); const { data, error } = await withTimeout(q); return error ? [] : data || []; } catch { return []; }
}

// The split itself lives in moneymath.js (splitJob): tithe first, then the buckets read from money_buckets, whole shillings, leftover to the last bucket.
// Kept as a thin wrapper so existing screens keep working. It returns just the rows.
export const splitProfit = (profit, buckets) => splitJob(profit, buckets).rows;
