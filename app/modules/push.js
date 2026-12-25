// Phone pop-up alerts: asks permission, saves this phone, and shows the "turn on" banner on the dashboard.
import { withTimeout } from '../utils.js';
const PUBLIC_KEY = 'BBMR-wdePnEcxI-YH7jGE0adc-9_sdPj6ShRJDKon59qQ94DapZ_Tdb5j9ZHx_lFxc4TFA09ZNtmM_71PTh4mh8';
const b64 = s => { const p = '='.repeat((4 - s.length % 4) % 4), r = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from([...r].map(c => c.charCodeAt(0))); };
export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
export const isInstalled = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export function pushState() {
  if (isIOS() && !isInstalled()) return 'install';
  if (!pushSupported()) return 'unsupported';
  return Notification.permission; // 'default' | 'granted' | 'denied'
}
export async function enablePush(client) {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Alerts were not allowed. Turn them on in the phone settings for Sembule OS.');
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(PUBLIC_KEY) });
  const j = sub.toJSON();
  const { error } = await withTimeout(client.from('push_subscriptions').upsert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, device: navigator.userAgent.slice(0, 120) }, { onConflict: 'endpoint' }));
  if (error) throw new Error(error.message);
}
// Banner for the dashboard. Returns '' when alerts are already on.
// The owner and a director get a big banner until a phone is registered (a saved row in push_subscriptions), with the iPhone steps.
export function pushBanner(role, registered = true) {
  const s = pushState(), strong = ['owner', 'director'].includes(role) && !registered;
  if (!strong) {
    if (s === 'granted' || s === 'unsupported') return '';
  }
  const steps = isIOS() ? '<ol class="push-steps"><li>Open this page in <b>Safari</b>.</li><li>Tap the <b>Share</b> button, then <b>Add to Home Screen</b>.</li><li>Open Sembule OS from the new icon and tap <b>Turn on alerts</b>.</li></ol>' : '';
  const cls = strong ? 'panel push-banner push-strong' : 'panel push-banner';
  if (s === 'install') return `<section class="${cls}" data-push-banner="install"><div class="money-body"><b>🔔 ${strong ? 'No phone gets your alerts yet' : 'Get alerts on your iPhone'}</b><p class="muted small-note">${strong ? 'You will not hear about payments, overdue invoices or kit that is not back until a phone is set up.' : 'Open this page in Safari, tap the Share button, then <b>Add to Home Screen</b>. Open Sembule OS from the new icon and tap Turn on alerts here.'}</p>${strong ? steps : ''}</div></section>`;
  if (s === 'unsupported') return strong ? `<section class="${cls}" data-push-banner="unsupported"><div class="money-body"><b>🔔 No phone gets your alerts yet</b><p class="muted small-note">This browser cannot show phone alerts. Open Sembule OS on your phone and turn them on there.</p></div></section>` : '';
  if (s === 'denied') return `<section class="${cls}" data-push-banner="denied"><div class="money-body"><b>🔔 Alerts are blocked</b><p class="muted small-note">On iPhone: Settings, Notifications, Sembule OS, Allow Notifications. Then come back here.</p></div></section>`;
  if (s === 'granted') return strong ? `<section class="${cls}" data-push-banner="granted"><div class="money-body"><b>🔔 Save this phone for alerts</b><p class="muted small-note">Alerts are allowed on this phone but it is not saved yet.</p><button type="button" class="button primary" data-pushon>Turn on alerts</button></div></section>` : '';
  return `<section class="${cls}" data-push-banner="ask"><div class="money-body"><b>🔔 Turn on phone alerts</b><p class="muted small-note">Get a pop-up for payments, overdue invoices, a quote accepted or declined, a brief, an enquiry and kit not returned, even when the app is closed.</p>${strong ? steps : ''}<button type="button" class="button primary" data-pushon>Turn on alerts</button></div></section>`;
}
export function bindPushBanner(host, client, notify) {
  host.querySelector('[data-pushon]')?.addEventListener('click', async ev => { ev.target.disabled = true; try { await enablePush(client); notify('Alerts are on for this phone.'); ev.target.closest('.push-banner')?.remove(); } catch (err) { notify(err.message); ev.target.disabled = false; } });
}
