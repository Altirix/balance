/*
 * Notifications (D61), added to the service worker (pwa.config.ts). The message is what the
 * worker made (apps/worker/src/push/messages.ts), decrypted by the browser.
 */
self.addEventListener('push', (event) => {
  const message = event.data?.json();
  if (!message) return;
  const { title, body, open, group } = message;
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/icon-192.png',
      data: `/open/${group}?${new URLSearchParams({ to: open })}`,
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(event.notification.data));
});
