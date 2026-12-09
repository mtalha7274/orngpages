// EXPERIENCE-PLAN U5.3: the dashboard's service worker. Lead alerts arrive as web push; tapping one opens the
// lead (focusing an open tab when there is one). No offline caching: the dashboard always talks to the live API.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let alert = { title: 'New lead', body: '', url: '/', tag: undefined };
  try {
    alert = { ...alert, ...event.data.json() };
  } catch {
    // An empty or malformed push still shows something.
  }
  event.waitUntil(
    self.registration.showNotification(alert.title, {
      body: alert.body,
      tag: alert.tag,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      data: { url: alert.url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url ?? '/', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
      if (open) {
        return open.focus().then((client) => client.navigate(url));
      }
      return self.clients.openWindow(url);
    }),
  );
});
