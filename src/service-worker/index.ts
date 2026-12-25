/**
 * Service Worker — Push Notifications (Phase E-1)
 *
 * Handles:
 *  - `push` event: shows a notification using the payload body
 *  - `notificationclick` event: focuses the app or opens a new window
 *
 * SvelteKit automatically registers this file as the service worker when
 * it exists at src/service-worker/index.ts. The VitePWA plugin handles its own
 * workbox service worker separately; this file adds push support on top.
 *
 * Types come from ./tsconfig.json, and `self` is typed by `$app/service-worker`.
 */

import { self } from '$app/service-worker';

// ── Skip waiting (PWA update prompt) ─────────────────────────────────────────
// vite-plugin-pwa sends a SKIP_WAITING message when the user clicks "Reload".
// Without this handler the new SW sits in "waiting" forever and the page
// never reloads.
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// ── Push event ────────────────────────────────────────────────────────────────

self.addEventListener('push', (event) => {
  let body = 'Norskeord reminder 🇳🇴';

  if (event.data) {
    try {
      const payload = event.data.json() as { body?: string };
      if (payload.body) body = payload.body;
    } catch {
      body = event.data.text() || body;
    }
  }

  const options: NotificationOptions = {
    body,
    icon: '/android-chrome-192x192.png',
    badge: '/android-chrome-192x192.png',
    tag: 'norskeord-daily-reminder', // Collapses duplicate notifications
    data: { url: '/' }
  };

  event.waitUntil(self.registration.showNotification('Norskeord', options));
});

// ── Notification click event ───────────────────────────────────────────────────

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const targetUrl: string = (event.notification.data as { url?: string })?.url ?? '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      // Focus an already-open window if one exists
      for (const client of clientList) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          return client.focus();
        }
      }
      // Otherwise open a new window
      return self.clients.openWindow(targetUrl);
    })
  );
});
