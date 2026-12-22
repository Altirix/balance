/*
 * Notifications (D61), added to the service worker (pwa.config.ts). The message is what the
 * worker made (apps/worker/src/push/messages.ts), decrypted by the browser.
 */
// A service worker's own `self`; TypeScript only knows that this runs in some worker.
const worker = /** @type {ServiceWorkerGlobalScope} */ (/** @type {unknown} */ (self));

worker.addEventListener('push', (event) => {
  const message = event.data?.json();
  if (!message) return;
  const { title, body, open, group } = message;
  event.waitUntil(
    worker.registration.showNotification(title, {
      body,
      icon: '/icon-192.png',
      data: `/open/${group}?${new URLSearchParams({ to: open })}`,
    }),
  );
});

worker.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(openApp(event.notification.data));
});

/**
 * Shows `path` in the window used last, which goes there itself (`watchNotificationTaps`).
 * @param {string} path
 */
async function openApp(path) {
  const [open] = await worker.clients.matchAll({ type: 'window', includeUncontrolled: true });
  if (open === undefined) return worker.clients.openWindow(path);
  await open.focus();
  open.postMessage({ open: path });
}
