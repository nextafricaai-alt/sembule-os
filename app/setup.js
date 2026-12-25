// Set-your-password page for an invited person (crew login or manager). The invite link brings a short-lived session in the address;
// this page uses it once to let the person choose a password, then opens the app. No password is ever shown or stored by us.
import { getClient } from './db.js';

const root = document.getElementById('page');
const e = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const card = body => { root.innerHTML = `<header class="pp-head"><img src="./assets/brand/logo-white.png" alt="Sembule Media"><span>WELCOME</span></header><div class="pp-card">${body}</div>`; };
const fail = msg => card(`<h1>This link is not working</h1><p>${e(msg)}</p>`);

(async () => {
  const p = new URLSearchParams(location.hash.slice(1)), access = p.get('access_token'), refresh = p.get('refresh_token');
  const q = new URLSearchParams(location.search), th = q.get('t'), kind = q.get('k') === 'invite' ? 'invite' : 'recovery';
  history.replaceState(null, '', location.pathname);   // the tokens are not left in the address bar
  if (!th && (!access || !refresh)) return fail('Please open the link you were sent, or ask the office for a new one.');
  try {
    const client = await getClient();
    if (th) {
      // link previews (WhatsApp, email scanners) only fetch the page; the one-time code is used only when the person taps the button
      await new Promise(go => { card(`<h1>Welcome to Sembule Media</h1><p>Tap the button to set up your login.</p><button class="pp-btn" id="go" type="button">Set up my login</button>`); root.querySelector('#go').addEventListener('click', go, { once: true }); });
      const { error } = await client.auth.verifyOtp({ token_hash: th, type: kind });
      if (error) return fail('This link has expired or was already used. Please ask the office for a new one.');
    } else {
      const { error } = await client.auth.setSession({ access_token: access, refresh_token: refresh });
      if (error) return fail('This link has expired. Please ask the office for a new one.');
    }
    card(`<h1>Choose your password</h1><p>Use at least 8 characters. You will use your email and this password to sign in.</p>
      <form id="pw" class="hub-form"><label>New password<input name="p1" type="password" required minlength="8" autocomplete="new-password"></label><label>Type it again<input name="p2" type="password" required minlength="8" autocomplete="new-password"></label><p class="pp-note" id="err" hidden></p><button class="pp-btn" type="submit">Save and open the app</button></form>`);
    root.querySelector('#pw').addEventListener('submit', async ev => {
      ev.preventDefault(); const f = ev.target, err = root.querySelector('#err'), b = f.querySelector('button');
      if (f.p1.value !== f.p2.value) { err.textContent = 'The two passwords are not the same.'; err.hidden = false; return; }
      b.disabled = true; b.textContent = 'Saving…';
      const r = await client.auth.updateUser({ password: f.p1.value });
      if (r.error) { err.textContent = 'Could not save that password. Try a longer one.'; err.hidden = false; b.disabled = false; b.textContent = 'Save and open the app'; return; }
      location.href = './index.html';
    });
  } catch { fail('We could not load this page. Please check your connection and try again.'); }
})();
