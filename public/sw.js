// SeatShare service worker: shows trip alerts sent by the server (Web Push) and opens them when tapped.
// Payload: { "title": string, "body": string, "url"?: string } (see src/features/notify/web-push.ts).

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const title = typeof data.title === 'string' && data.title ? data.title : 'SeatShare';
  const url = typeof data.url === 'string' && data.url.startsWith('/') && !data.url.startsWith('//') ? data.url : '/notifications';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof data.body === 'string' ? data.body : '',
      icon: '/favicon.ico',
      data: { url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const asked = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin);
  // Only ever open our own pages.
  const target = asked.origin === self.location.origin ? asked.href : new URL('/notifications', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of open) {
        if (client.url === target && 'focus' in client) return client.focus();
      }
      for (const client of open) {
        if (new URL(client.url).origin === self.location.origin && 'navigate' in client) {
          try {
            const moved = await client.navigate(target);
            return await (moved || client).focus();
          } catch {
            // navigate() rejects for a tab this worker does not control: open a new window instead.
            break;
          }
        }
      }
      return self.clients.openWindow(target);
    })(),
  );
});
