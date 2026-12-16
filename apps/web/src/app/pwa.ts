import { pwaState, setApplyUpdate } from '../state/pwa';

/**
 * Register the service worker (production builds only).
 * Update flow: a new worker installs and waits. We tell the member and do nothing else.
 * Only when they tap "Update now" do we ask the waiting worker to take over, then reload once.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;

  const sw = navigator.serviceWorker;
  let applying = false;

  sw.addEventListener('controllerchange', () => {
    // Reload only after the member asked for the update.
    if (applying) window.location.reload();
  });

  const watch = (reg: ServiceWorkerRegistration) => {
    const announceIfWaiting = () => {
      if (reg.waiting && sw.controller) {
        setApplyUpdate(() => {
          applying = true;
          reg.waiting?.postMessage({ type: 'SKIP_WAITING' });
        });
        pwaState.set((s) => ({ ...s, updateReady: true }));
      }
    };
    announceIfWaiting();
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      worker?.addEventListener('statechange', () => {
        if (worker.state !== 'installed') return;
        if (sw.controller) announceIfWaiting();
        else pwaState.set((s) => ({ ...s, offlineReady: true }));
      });
    });
  };

  window.addEventListener('load', () => {
    sw.register('/sw.js', { scope: '/' })
      .then(watch)
      .catch(() => {
        // Offline support is optional. The app still works online.
      });
  });
}
