import { precacheAndRoute } from 'workbox-precaching'
import { registerRoute } from 'workbox-routing'
import { NetworkFirst, CacheFirst } from 'workbox-strategies'
import { ExpirationPlugin } from 'workbox-expiration'
import { initializeApp } from 'firebase/app'
import { getMessaging, onBackgroundMessage } from 'firebase/messaging/sw'

precacheAndRoute(self.__WB_MANIFEST)

// ── Firebase Cloud Messaging — real background push (works even when the
// app/tab is fully closed, unlike the setTimeout-based alarm below). ────────
try {
  const fbApp = initializeApp({
    apiKey:            import.meta.env.VITE_FIREBASE_API_KEY,
    authDomain:        import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId:         import.meta.env.VITE_FIREBASE_PROJECT_ID,
    storageBucket:     import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId:             import.meta.env.VITE_FIREBASE_APP_ID,
  })
  const messaging = getMessaging(fbApp)
  onBackgroundMessage(messaging, (payload) => {
    self.registration.showNotification(payload.notification?.title || '⏰ Chatself Reminder', {
      body: payload.notification?.body || payload.data?.text || '',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: payload.data?.id ? `reminder-${payload.data.id}` : undefined,
      renotify: true,
      requireInteraction: true,
      data: { url: payload.data?.url || '/' },
    })
  })
} catch (e) {
  // FCM not configured (missing VAPID key etc) — local alarm below still works
}

// Cloudinary images cache
registerRoute(
  ({ url }) => url.hostname === 'res.cloudinary.com',
  new CacheFirst({
    cacheName: 'cloudinary-cache',
    plugins: [new ExpirationPlugin({ maxEntries: 100, maxAgeSeconds: 60 * 60 * 24 * 30 })]
  })
)

// Firestore network first
registerRoute(
  ({ url }) => url.hostname.includes('firestore.googleapis.com'),
  new NetworkFirst({ cacheName: 'firestore-cache' })
)

// Web Share Target: POST /share -> GET /share?title=&text=&url=&shareId=
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (url.pathname === '/share' && event.request.method === 'POST') {
    event.respondWith((async () => {
      const formData = await event.request.formData()
      const redirect = new URL('/share', self.location.origin)
      redirect.searchParams.set('title', formData.get('title') || '')
      redirect.searchParams.set('text',  formData.get('text')  || '')
      redirect.searchParams.set('url',   formData.get('url')   || '')

      // Handle shared files
      const files = formData.getAll('files').filter(f => f && f.size > 0)
      if (files.length > 0) {
        const shareId = Date.now().toString()
        redirect.searchParams.set('shareId', shareId)
        const cache = await caches.open('cs-share-files')
        const fileDataArr = await Promise.all(files.map(async f => {
          const buf = await f.arrayBuffer()
          const bytes = new Uint8Array(buf)
          let binary = ''
          for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i])
          return { name: f.name, type: f.type, size: f.size, base64: btoa(binary) }
        }))
        await cache.put(
          `/share-files/${shareId}`,
          new Response(JSON.stringify(fileDataArr), { headers: { 'Content-Type': 'application/json' } })
        )
      }

      return Response.redirect(redirect.toString(), 303)
    })())
  }
})
// Fix 13: Background reminder notifications via postMessage scheduling

// Listen for reminder scheduling from the app
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SCHEDULE_REMINDER') {
    const { id, text, dueAt, url } = event.data;
    const delay = new Date(dueAt).getTime() - Date.now();
    if (delay > 0) {
      setTimeout(() => {
        self.registration.showNotification('⏰ Chatself Reminder', {
          body: text,
          icon: '/icon-192.png',
          badge: '/icon-192.png',
          tag: `reminder-${id}`,
          renotify: true,
          requireInteraction: true,
          data: { url: url || '/' },
        });
      }, delay);
    }
  }
});

// Handle notification click — open app
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url || '/';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async clientList => {
      for (const client of clientList) {
        if ('focus' in client) {
          await client.focus();
          if ('navigate' in client) { try { await client.navigate(url); } catch {} }
          return;
        }
      }
      return clients.openWindow(url);
    })
  );
});
