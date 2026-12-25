// Shelfmates & Me: lets the app open offline. Always tries the network first,
// so new versions you upload show up straight away.
const CACHE = 'shelfmates-v26';
const CDN = ['cdn.jsdelivr.net', 'unpkg.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];
const SHELL = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png', './icon-180.png', './caveat-600.woff2'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // the sign-in library and fonts: use the saved copy, refresh it in the background
  if (CDN.includes(url.hostname)) {
    e.respondWith(caches.open(CACHE).then(c => c.match(e.request).then(hit => {
      const net = fetch(e.request).then(res => { if (res.ok || res.type === 'opaque') c.put(e.request, res.clone()); return res; }).catch(() => hit);
      return hit || net;
    })));
    return;
  }
  if (url.origin !== location.origin) return;   // never touch Supabase or book search
  e.respondWith(fetch(e.request).then(res => {
    const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return res;
  }).catch(() => caches.match(e.request).then(r => r || caches.match('./index.html'))));
});

// a reading or listening session, as the app last saved it (so notifications can wait until you finish)
const STATE = 'sm-state', SESS_TAG = 'sm-session';
const readJSON = (key, dflt) => caches.open(STATE).then(c => c.match(key)).then(r => r ? r.json() : dflt).catch(() => dflt);
const writeJSON = (key, v) => caches.open(STATE).then(c => c.put(key, new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } })));
const sessOn = st => !!(st && st.active && Date.now() - (st.at || 0) < 8 * 3600e3);
function sessShow(st, waiting) {
  const paused = !!st.paused;
  return self.registration.showNotification(st.title, {
    body: (paused ? 'Paused' : 'Timer running since ' + st.since) + (st.extra ? ' · ' + st.extra : '') + (waiting ? ` · ${waiting} club ${waiting === 1 ? 'update' : 'updates'} waiting` : ''),
    tag: SESS_TAG, renotify: false, silent: true, requireInteraction: true, icon: './icon-192.png', badge: './icon-192.png',
    actions: [{ action: paused ? 'resume' : 'pause', title: paused ? 'Resume' : 'Pause' }, { action: 'done', title: st.audio ? 'Done listening' : 'Done reading' }],
    data: { url: './?sess=open' }
  });
}

// 📖 reminders and club news: show the notification, and open the right screen when it's tapped
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (er) { d = { body: e.data && e.data.text() }; }
  e.waitUntil(readJSON('/state', null).then(st => {
    if (sessOn(st)) {   // mid-session: keep it quiet, deliver after "Done"
      const tag = d.tag || 'read-reminder';
      if (tag === 'read-reminder' || tag.startsWith('remind')) return sessShow(st, st.waiting || 0);   // a reminder to read while reading: drop it
      return readJSON('/held', []).then(h => { h = [...h.filter(x => x.tag !== tag), { title: d.title, body: d.body, tag, url: d.url }].slice(-20); st.waiting = h.length;
        return Promise.all([writeJSON('/held', h), writeJSON('/state', st)]).then(() => sessShow(st, h.length)); });
    }
    return self.registration.showNotification(d.title || 'Time to read 📖', {
      body: d.body || 'Your book is waiting for you', tag: d.tag || 'read-reminder', renotify: false,
      icon: './icon-192.png', badge: './icon-192.png', data: { url: d.url || './?open=today' }
    });
  }));
});
self.addEventListener('notificationclick', e => {
  const tag = e.notification.tag || '';
  if (tag === SESS_TAG) {   // Pause / Resume / Done on the session notification
    const act = e.action || 'open';
    if (act !== 'pause' && act !== 'resume') e.notification.close();
    e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      const open = list.find(c => c.url.startsWith(self.registration.scope));
      if (open) { open.postMessage({ type: 'sess', act }); return act === 'pause' || act === 'resume' ? null : open.focus(); }
      return clients.openWindow('./?sess=' + act);
    }));
    return;
  }
  e.notification.close();
  // tagged so the app can note which kind of notification was tapped (admin Usage view)
  const u = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope);
  u.searchParams.set('from', 'push');
  u.searchParams.set('pt', tag.startsWith('crmsg-') ? 'clubread_msg' : tag.startsWith('crmeet-') ? 'meetup' : tag.startsWith('cr-') ? 'clubread'
    : tag.startsWith('mates-') ? 'clubmates' : tag.startsWith('news-') ? 'news' : tag.startsWith('club-') ? 'club' : tag === 'held' ? 'club' : 'reminder');
  const url = u.href;
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const open = list.find(c => c.url.startsWith(self.registration.scope));
    if (open) { open.postMessage({ type: 'open', url }); return open.focus(); }
    return clients.openWindow(url);
  }));
});
