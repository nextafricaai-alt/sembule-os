// Standalone review page: one link per project (the project's private token). Works for any job that is marked done.
// The review waits for the owner's approval before it can appear anywhere public. It carries no amounts.
import { getClient } from './db.js';

const e = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const root = document.getElementById('page');
const token = new URLSearchParams(location.search).get('t') || '';
const card = (d, body) => {
  root.innerHTML = `<header class="pp-head"><img src="./assets/brand/logo-white.png" alt="${e(d?.company?.name || 'Sembule Media')}"><span>YOUR REVIEW</span></header><div class="pp-card">${body}</div>
   <footer class="pp-foot">${[d?.company?.name, d?.company?.phone, d?.company?.website].filter(Boolean).map(e).join(' · ')}<br><b>THE GIANTS OF MULTIMEDIA</b></footer>`;
};
const invalid = msg => { root.innerHTML = `<div class="pp-card"><h1>This link is not available</h1><p>${e(msg)}</p></div>`; };

function render(d, client) {
  const first = String(d.contact || d.client || '').split(' ')[0];
  if (d.rating) return card(d, `<h1>Thank you</h1><p>We have your ${Number(d.rating)}-star review for ${e(d.title)}. It means a lot to the team.</p>`);
  if (!d.done) return card(d, `<h1>${e(d.title)}</h1><p>Hello ${e(first)}, this page opens for your review once your project is complete. Please check back soon.</p>`);
  card(d, `<p class="pp-eyebrow">${e(d.client)}</p><h1>How did we do?</h1><p>Hello ${e(first)}, thank you for choosing us for <b>${e(d.title)}</b>. Your honest words help us improve and help other clients decide.</p>
   <form id="review" class="hub-form"><div class="hub-stars" role="radiogroup" aria-label="Rating out of 5">${[1, 2, 3, 4, 5].map(s => `<label><input type="radio" name="rating" value="${s}" required><span>★</span></label>`).join('')}</div>
    <label>Your name, as you would like it shown<input name="name" maxlength="120" autocomplete="name" value="${e(first)}"></label>
    <label>A few words about your experience<textarea name="comment" rows="4" maxlength="3000"></textarea></label>
    <label class="hub-check"><input type="checkbox" name="publish"> ${e(d.company?.name || 'Sembule Media')} may share my review publicly. It is shown only after the team approves it.</label>
    <button class="pp-btn" type="submit">Send review</button></form>`);
  root.querySelector('#review').addEventListener('submit', async ev => {
    ev.preventDefault(); const f = ev.target, b = f.querySelector('button'); b.disabled = true; b.textContent = 'Sending…';
    const { data, error } = await client.rpc('review_submit', { p_token: token, p_rating: Number(new FormData(f).get('rating')), p_name: f.name.value.trim(), p_comment: f.comment.value, p_publish: f.publish.checked });
    if (error || !data) { b.disabled = false; b.textContent = 'Send review'; alert('Could not send. Please check your connection and try again.'); return; }
    card(d, '<h1>Thank you</h1><p>Your review has been sent to the team.</p>');
  });
}

(async () => {
  if (!/^[0-9a-f-]{36}$/i.test(token)) return invalid('Please use the link we sent you.');
  try {
    const client = await getClient();
    const { data, error } = await client.rpc('review_page', { p_token: token });
    if (error || !data) return invalid('This page is not available or the link has changed. Please contact us for a new link.');
    render(data, client);
  } catch { invalid('We could not load this page. Please check your connection and try again.'); }
})();
