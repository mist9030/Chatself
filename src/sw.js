import { precacheAndRoute } from 'workbox-precaching'
import { registerRoute } from 'workbox-routing'
import { NetworkFirst, CacheFirst } from 'workbox-strategies'
import { ExpirationPlugin } from 'workbox-expiration'

precacheAndRoute(self.__WB_MANIFEST)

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

// Web Share Target: POST /share -> GET /share?title=&text=&url=
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (url.pathname === '/share' && event.request.method === 'POST') {
    event.respondWith((async () => {
      const formData = await event.request.formData()
      const redirect = new URL('/share', self.location.origin)
      redirect.searchParams.set('title', formData.get('title') || '')
      redirect.searchParams.set('text', formData.get('text') || '')
      redirect.searchParams.set('url', formData.get('url') || '')
      return Response.redirect(redirect.toString(), 303)
    })())
  }
})