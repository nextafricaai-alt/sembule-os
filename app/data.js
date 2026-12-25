import { withTimeout, friendly } from './utils.js';

function fail(error, fallback) {
  if (!error) return;
  throw new Error(friendly(error.message || fallback));
}

// Tables with no created_at column. listRows used to sort every table by created_at, which made these loads fail.
// tests/unit/sort-columns.test.mjs checks every listRows call against the database schema.
export const DEFAULT_ORDER = { job_revisions: ['requested_at', false], expenses: ['incurred_on', false], crew_pay: ['id', true], payments: ['paid_at', false], job_changes: ['occurred_at', false], distributions: ['transferred_at', false] };
export async function listRows(client, table, order, ascending = false) {
  if (order == null) [order, ascending] = DEFAULT_ORDER[table] || ['created_at', false];
  const { data, error } = await withTimeout(client.from(table).select('*').order(order, { ascending }));
  fail(error, `Unable to load ${table}.`);
  return data || [];
}

export async function saveRow(client, table, values, id) {
  const query = id
    ? client.from(table).update(values).eq('id', id).select().single()
    : client.from(table).insert(values).select().single();
  const { data, error } = await withTimeout(query);
  fail(error, `Unable to save ${table}.`);
  return data;
}

export async function deleteRow(client, table, id) {
  const { error } = await withTimeout(client.from(table).delete().eq('id', id));
  fail(error, `Unable to delete ${table}.`);
}

export async function upsertCommercial(client, leadId, values) {
  const { error } = await withTimeout(client.from('lead_commercial_details')
    .upsert({ lead_id: leadId, ...values }, { onConflict: 'lead_id' }));
  fail(error, 'The enquiry was saved, but its private commercial details were not.');
}

export async function commercialByLead(client, leadId) {
  const { data, error } = await withTimeout(client.from('lead_commercial_details')
    .select('lead_id,budget_text,commercial_notes,raw_message').eq('lead_id', leadId).maybeSingle());
  fail(error, 'Unable to load private commercial details.');
  return data;
}
