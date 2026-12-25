// Subcontractors (for example Charis Creations) are a private job cost. They must never appear on a quote, invoice, PDF or client page.
// The money side already keeps them away from every client view; this adds a WARNING (never a block) when someone types one of their
// names into a client document line.
import { withTimeout } from '../utils.js';

const KNOWN_PRIVATE = ['Charis'];
export async function loadPrivateNames(client) {
  const names = new Set(KNOWN_PRIVATE);
  try { const { data } = await withTimeout(client.from('expenses').select('supplier').eq('category', 'subcontractor')); (data || []).forEach(r => r.supplier && names.add(String(r.supplier).trim())); } catch { /* owner and director only */ }
  try { const { data } = await withTimeout(client.from('crew').select('name,skills').contains('skills', ['Partner company'])); (data || []).forEach(r => r.name && names.add(String(r.name).trim())); } catch { /* optional */ }
  return [...names].filter(n => n.length >= 3);
}
// Which private names appear in these texts? A name also matches on its first word when that is 4+ letters ("Charis Creations" -> "Charis").
export function privateNameHits(texts, names) {
  const hay = (texts || []).filter(Boolean).join('\n').toLowerCase(), hits = new Set();
  for (const full of names || []) {
    const tokens = [String(full).toLowerCase(), String(full).toLowerCase().split(/\s+/)[0]].filter(t => t.length >= 4 || t === String(full).toLowerCase());
    if (tokens.some(t => t.length >= 3 && new RegExp(`(^|[^a-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`, 'i').test(hay))) hits.add(full);
  }
  return [...hits];
}
export const privacyWarning = hits => hits.length ? `This looks like a subcontractor name (${hits.join(', ')}). Subcontractors must not appear on client documents. You can still save, but please check.` : '';
