// Static app assets only. Auth, API calls and user records never enter this cache.
const CACHE_PREFIX = 'sembule-shell-';
const CACHE = CACHE_PREFIX + '1.53.1';
const FILES = [
  "./app.js",
  "./assets/brand/icon-192.png",
  "./assets/brand/icon-512.png",
  "./assets/brand/logo.png",
  "./assets/brand/logo-white.png",
  "./assets/brand/mark.png",
  "./assets/brand/mark-gold.png",
  "./assets/brand/logo-white.png",
  "./assets/vendor/html2canvas-1.4.1.min.js",
  "./assets/vendor/jspdf-2.5.1.umd.min.js",
  "./assets/fonts/Axiforma-Bold.ttf",
  "./assets/fonts/Axiforma-Regular.ttf",
  "./assets/fonts/Axiforma-SemiBold.ttf",
  "./auth.js",
  "./config.js",
  "./db.js",
  "./index.html",
  "./manifest.json",
  "./data.js",
  "./modules/records.js",
  "./modules/jobsound.js",
  "./modules/jobbrief.js",
  "./modules/jobmoney.js",
  "./modules/teampay.js",
  "./modules/buckets.js",
  "./modules/bell.js", "./modules/notifykinds.js",
  "./modules/bills.js",
  "./modules/jobbilling.js",
  "./modules/servicepicker.js",
  "./modules/moneymath.js",
  "./modules/nextaction.js",
  "./modules/jobpath.js",
  "./modules/jobdays.js",
  "./modules/linepicker.js",
  "./modules/docshare.js",
  "./modules/planfields.js",
  "./modules/terms.js",
  "./modules/jobprofit.js",
  "./modules/jobsplit.js",
  "./modules/privacy.js",
  "./modules/invoicebuilder.js",
  "./modules/quotebuilder.js",
  "./modules/push.js",
  "./modules/gearcats.js",
  "./client.html",
  "./setup.html",
  "./setup.js",
  "./modules/staffwork.js",
  "./modules/access.js",
  "./delivery.html",
  "./delivery.js",
  "./modules/deliverynote.js",
  "./review.html",
  "./review.js",
  "./client.js",
  "./packages.html",
  "./packages.js",
  "./links.html",
  "./links.js",
  "./modules/bucketsplit.js",
  "./modules/joblinks.js",
  "./theme.css",
  "./brief.html",
  "./brief.js",
  "./brief.css",
  "./briefdef.js",
  "./assets/brand/orb.svg",
  "./public-pages-dark.css",
  "./modules/leads.js",
  "./modules/clients.js",
  "./modules/holds.js",
  "./modules/quotes.js",
  "./modules/invoices.js",
  "./modules/expenses.js",
  "./modules/jobs.js",
  "./modules/crew.js",
  "./modules/calendar.js",
  "./modules/equipment.js",
  "./modules/delivery.js",
  "./modules/home.js",
  "./modules/settings.js",
  "./modules/reports.js",
  "./modules/reminders.js",
  "./modules/hire.js",
  "./modules/feedback.js",
  "./refs.js",
  "./modules/dashboard.js",
  "./modules/icons.js",
  "./modules/login.js",
  "./modules/placeholder.js",
  "./modules/shell.js",
  "./pwa.js",
  "./roles.js",
  "./styles.css",
  "./records.css",
  "./utils.js"
];
const ALLOWED = new Set(FILES.map(path => new URL(path, self.registration.scope).href));
ALLOWED.add(self.registration.scope);
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE).map(key => caches.delete(key))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || !ALLOWED.has(request.url)) return;
  event.respondWith((async () => {
    const key = request.url === self.registration.scope ? new URL('./index.html', self.registration.scope).href : request.url;
    try {
      const response = await fetch(request, { cache: 'no-cache' });
      if (response.ok && response.type === 'basic') {
        const cache = await caches.open(CACHE);
        await cache.put(key, response.clone());
      }
      return response;
    } catch {
      const cached = await caches.match(key);
      return cached || new Response('Sembule Media is offline. Please reconnect.', { status: 503, headers: { 'Content-Type': 'text/plain' } });
    }
  })());
});

// Phone pop-up alerts from Sembule OS.
self.addEventListener('push', event => {
  let d = {}; try { d = event.data ? event.data.json() : {}; } catch { d = { title: 'Sembule OS', body: event.data?.text() || '' }; }
  event.waitUntil(self.registration.showNotification(d.title || 'Sembule OS', { body: d.body || '', icon: './assets/brand/icon-192.png', badge: './assets/brand/icon-192.png', data: { url: d.url || './index.html' } }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || './index.html', self.registration.scope).href;
  event.waitUntil((async () => { const all = await clients.matchAll({ type: 'window', includeUncontrolled: true }); for (const c of all) { if ('focus' in c) { await c.navigate(url).catch(() => {}); return c.focus(); } } return clients.openWindow(url); })());
});
