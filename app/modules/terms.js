// "Terms of payment": one short text that prints on every quote and invoice PDF and on the client page.
// The owner edits it in Settings. This default wording is used until then (pending Tony's confirmation).
export const DEFAULT_PAYMENT_TERMS = 'Your date is secured by a deposit. The balance is due before the event.';
export const termsText = v => (String(v ?? '').trim() || DEFAULT_PAYMENT_TERMS);
