// Event days and day-by-day conflicts. Pure, Node-testable (no screen code).
// A job runs on its own days (for example Monday and Friday). Crew and kit are held on those days only.
// Before migration 028 there are no job_days rows: every job then runs on each day from its first to its last day, as it always did.
const KAMPALA = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' });
export const ugDay = iso => iso ? KAMPALA.format(new Date(iso)) : '';
export function rangeDays(startIso, endIso) {
  const a = ugDay(startIso), b = ugDay(endIso || startIso); if (!a) return [];
  const out = [], end = new Date(Math.max(Date.parse(a), Date.parse(b || a)));
  for (let d = new Date(Date.parse(a)); d <= end; d = new Date(d.getTime() + 864e5)) out.push(d.toISOString().slice(0, 10));
  return out;
}
// The days one job runs, sorted. rows = job_days rows (any jobs) or null before migration 028.
export function daysOf(job, rows) {
  const mine = (rows || []).filter(r => r.job_id === job.id).map(r => String(r.day).slice(0, 10));
  return (mine.length ? [...new Set(mine)] : rangeDays(job.starts_at, job.ends_at)).sort();
}
const isOpen = j => !!j && !j.archived_at && j.stage !== 'Delivered and paid';
// First day on which `resourceRows` (job_equipment or job_crew rows) already hold this resource for ANOTHER open job that runs the same day.
// opts: { jobId, days (the days of the job being planned), key: 'equipment_id' | 'crew_id', id, rows, jobs, dayRows, skip (function(row) true to ignore, for example partner crew) }
export function clashFor({ jobId, days, key, id, rows, jobs, dayRows, skip }) {
  if (!id || !days?.length) return null;
  const mine = new Set(days);
  for (const r of rows || []) {
    if (r[key] !== id || r.job_id === jobId || (skip && skip(r))) continue;
    const other = (jobs || []).find(j => j.id === r.job_id); if (!isOpen(other)) continue;
    const theirs = daysOf(other, dayRows), day = theirs.find(d => mine.has(d));
    if (day) return { day, job: other };
  }
  return null;
}
const PARTS = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
// "Mon 3 Nov", the same text in every browser (Intl punctuation differs between engines, so the parts are joined here).
const fmt = d => { const p = Object.fromEntries(PARTS.formatToParts(new Date(d + 'T00:00:00Z')).map(x => [x.type, x.value])); return `${p.weekday} ${p.day} ${p.month}`; };
export const dayLabel = fmt;
// "Mon 3 Nov and Fri 7 Nov", "Mon 3 Nov, Wed 5 Nov and Fri 7 Nov", or "Mon 3 Nov to Wed 5 Nov (3 days)" when the days run on.
export function describeDays(days) {
  const d = [...new Set(days || [])].sort(); if (!d.length) return 'Date not set'; if (d.length === 1) return fmt(d[0]);
  const run = d.every((x, i) => i === 0 || Math.round((Date.parse(x) - Date.parse(d[i - 1])) / 864e5) === 1);
  if (run) return `${fmt(d[0])} to ${fmt(d[d.length - 1])} (${d.length} days)`;
  return d.slice(0, -1).map(fmt).join(', ') + ' and ' + fmt(d[d.length - 1]);
}
// The first and last day a job should show after days were added or removed.
export const spanOf = days => { const d = [...new Set(days)].sort(); return d.length ? { first: d[0], last: d[d.length - 1] } : null; };
