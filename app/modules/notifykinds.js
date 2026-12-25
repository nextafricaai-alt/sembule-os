// The ONE list of notification kinds: icon, who sees it, and the wording of its label.
// who: 'all' = owner, director and production lead.  'money' = owner and director only (amounts and client money, never the production lead).
// The database keeps the same list in the table notification_kinds (migration 031); a unit test checks the two match.
// The wording of each notification itself is written by the database (migration 031) or by the client pages.
export const NOTIFY_KINDS = Object.freeze({
  opened: { icon: '👀', who: 'all', label: 'Client opened a page' },
  quote_accepted: { icon: '✅', who: 'money', label: 'Quote accepted' },
  terms: { icon: '✍️', who: 'all', label: 'Terms signed' },
  brief: { icon: '📝', who: 'all', label: 'Brief sent' },
  review: { icon: '⭐', who: 'all', label: 'Review received' },
  crew: { icon: '👥', who: 'all', label: 'Crew answer' },
  enquiry: { icon: '📩', who: 'all', label: 'New enquiry' },
  payment_received: { icon: '💰', who: 'money', label: 'Payment received' },
  invoice_viewed: { icon: '🧾', who: 'money', label: 'Invoice viewed' },
  quote_viewed: { icon: '📄', who: 'money', label: 'Quote viewed' },
  split_ready: { icon: '🧮', who: 'money', label: 'Ready to split' },
  invoice_overdue: { icon: '⏰', who: 'money', label: 'Invoice overdue' },
  quote_declined: { icon: '🚫', who: 'money', label: 'Quote declined' },
  crew_declined: { icon: '🙅', who: 'all', label: 'Crew declined' },
  kit_overdue: { icon: '🎛️', who: 'all', label: 'Kit not returned' },
  delivery_received: { icon: '📦', who: 'all', label: 'Delivery note signed' }
});
export const iconFor = kind => NOTIFY_KINDS[kind]?.icon || '•';
// Can this role read a notification of this kind? Unknown kinds are treated as money (hidden from the production lead), like the database.
export const canSeeKind = (role, kind) => ['owner', 'director'].includes(role) || (role === 'production_lead' && (NOTIFY_KINDS[kind]?.who === 'all'));
