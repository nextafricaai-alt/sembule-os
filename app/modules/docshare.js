// Sending a quote or invoice to a client: the big buttons, the phone number check and the short polite messages.
// Pure text and HTML, no screen code, so it is tested in plain Node. Nothing is sent from here: the buttons open
// the PDF share sheet or a prepared WhatsApp message and a person taps send.
import { e } from './records.js';

// "0700 000 101", "+256 700 000 101" and "256700000101" all become 256700000101. Anything too short is not a number.
export function waNumber(phone) {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('0')) d = '256' + d.slice(1);
  return d.length >= 11 ? d : '';
}
export const hasPhone = client => !!waNumber(client?.phone);
export const waLink = (phone, text) => `https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(text || '')}`;
const firstName = name => String(name || '').trim().split(/\s+/)[0] || 'there';

export const invoiceMessage = ({ client, company = 'Sembule Media', reference, totalText }) =>
  `Hello ${firstName(client?.name)}, thank you for choosing ${company}. Please find invoice ${reference} for ${totalText} attached. The payment details are on the invoice. Please reply if you have any questions.`;
export const quoteMessage = ({ client, company = 'Sembule Media', reference, totalText, validText }) =>
  `Hello ${firstName(client?.name)}, thank you for considering ${company}. Please find quotation ${reference} for ${totalText} attached${validText ? `, valid until ${validText}` : ''}. Please let me know if you have any questions.`;

// "No deposit yet" message: asks politely for the suggested deposit to secure the date. Shown first, sent only when a person taps send.
export const depositMessage = ({ client, company = 'Sembule Media', projectTitle, amountText, percent }) =>
  `Hello ${firstName(client?.name)}, thank you for booking ${projectTitle || 'your project'} with ${company}. To secure your date, we ask for a deposit of ${amountText}${percent ? ` (${percent}%)` : ''}. Please reply if you have any questions.`;

// Payment reminder and quote follow-up (one wording each, used by the project banner, the Money tab and the dashboard).
export const paymentReminderMessage = ({ client, company = 'Sembule Media', reference, amountText, link }) =>
  `Hello ${firstName(client?.name)}, a gentle reminder from ${company}: ${amountText} is still due on invoice ${reference}.${link ? ` You can see how to pay here: ${link}` : ''} Please use ${reference} as the payment reference. Thank you.`;
export const quoteFollowUpMessage = ({ client, company = 'Sembule Media', reference, link }) =>
  `Hello ${firstName(client?.name)}, a quick follow-up from ${company} on quotation ${reference}.${link ? ` You can view it here: ${link}` : ''} Please let me know if you have any questions or would like anything changed.`;

// The three big buttons. Without a phone number only Download PDF is offered, with a clear reason.
// kind: 'invoice' | 'quote'. includeLink: also offer the client link message.
export function sendButtonsHTML({ client, kind, includeLink = true }) {
  const ok = hasPhone(client), name = client?.name ? e(client.name) : 'this client';
  const pdf = `<button type="button" class="button secondary send-big" data-dlpdf><b>Download PDF</b><small>Save the ${kind} as a PDF file</small></button>`;
  if (!ok) return `<div class="send-actions span-2" data-send-actions><p class="send-warn" role="alert"><b>No phone number for ${name}.</b> Add it on the Clients screen to send on WhatsApp. You can still download the PDF.</p>${pdf}</div>`;
  return `<div class="send-actions span-2" data-send-actions>
    <button type="button" class="button primary send-big" data-sendpdf><b>Send PDF on WhatsApp</b><small>Share the PDF, ready to send to ${name}</small></button>
    ${pdf}
    ${includeLink ? `<button type="button" class="button secondary send-big" data-link><b>Send client link</b><small>A WhatsApp message with the online ${kind} page</small></button>` : ''}</div>`;
}

// Shown once, right after Issue invoice succeeds.
export function issuedPanelHTML({ client, reference }) {
  return `<div class="issued-panel span-2" role="status" data-issued-panel><div class="issued-head"><span class="issued-tick" aria-hidden="true">✓</span><div><h3>Invoice issued</h3><p>${e(reference)} is final. Next, send it to ${client?.name ? e(client.name) : 'the client'}.</p></div></div>${sendButtonsHTML({ client, kind: 'invoice' })}<button type="button" class="button secondary" data-issued-ok>Done</button></div>`;
}
