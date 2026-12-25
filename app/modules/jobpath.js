// The stage path of a job. Live events (screens, LED, sound) skip Editing and Review; a job with post-production
// (documentaries, music videos) uses the full path. Stage NAMES never change (the database and config.js keep all eight).
// Pure, Node-testable. Before migration 027 the column does not exist: every job then keeps the full path as before.
export const FULL_PATH = Object.freeze(['Enquiry', 'Quoted', 'Confirmed', 'Planning', 'Production', 'Editing', 'Review', 'Delivered and paid']);
export const SHORT_PATH = Object.freeze(['Enquiry', 'Quoted', 'Confirmed', 'Planning', 'Production', 'Delivered and paid']);
export const POST_STAGES = Object.freeze(['Editing', 'Review']);

export const hasPostProduction = job => !job ? true : ('post_production' in job ? !!job.post_production : true);
// A job that is already in Editing or Review always uses the full path, whatever the switch says (nothing moves or breaks).
export const pathFor = job => (hasPostProduction(job) || POST_STAGES.includes(job?.stage)) ? FULL_PATH : SHORT_PATH;
// The stage after this one on the job's own path, or null at the end.
export const nextStage = job => { const p = pathFor(job), i = p.indexOf(job?.stage); return i >= 0 && i < p.length - 1 ? p[i + 1] : null; };
// The switch can only be turned OFF while the job is not in Editing or Review.
export const canTurnOffPost = job => !POST_STAGES.includes(job?.stage);
