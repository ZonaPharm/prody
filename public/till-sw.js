/*
 * Касата без интернет (Prody, касови апарати). Only for a store with a касов апарат:
 * the till registers this worker so the till page opens even when the internet is
 * down (a reload, a closed tab). Everything else in Prody works as before.
 *
 * - The till page (/record-sale, a full page load): from the network; when the
 *   network fails, the last copy that loaded. Products and prices are as they were
 *   then; sales are queued in the page and sent later.
 * - Next.js files (/_next/static/…): they never change under the same name, so a
 *   stored copy is used first.
 * - Pictures (/_next/image): from the network, the stored copy when offline.
 * - Logging out (/auth/signout) forgets the stored till page, so the next person on
 *   this computer does not get it.
 */
const CACHE = 'prody-till-v1'
const TILL = '/record-sale'

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key)
    await self.clients.claim()
  })())
})

// The till page sends the files it loaded before this worker was there.
self.addEventListener('message', event => {
  const data = event.data || {}
  if (data.type !== 'prody-till-cache' || !Array.isArray(data.urls)) return
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE)
    for (const url of data.urls) {
      try {
        const u = new URL(url, self.location.origin)
        if (u.origin !== self.location.origin || !(u.pathname.startsWith('/_next/static/') || u.pathname.startsWith('/_next/image'))) continue
        if (await cache.match(u.href)) continue
        const res = await fetch(u.href, { credentials: 'same-origin' })
        if (res.ok) await cache.put(u.href, res)
      } catch { /* offline or gone: next time */ }
    }
  })())
})

self.addEventListener('fetch', event => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return

  if (url.pathname.startsWith('/auth/signout')) {
    event.waitUntil(caches.delete(CACHE))
    return
  }

  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE)
      const hit = await cache.match(req.url)
      if (hit) return hit
      const res = await fetch(req)
      if (res.ok) cache.put(req.url, res.clone())
      return res
    })())
    return
  }

  // Pictures (logo, product photos): from the network, the stored copy without it.
  if (url.pathname.startsWith('/_next/image')) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE)
      try {
        const res = await fetch(req)
        if (res.ok) cache.put(req.url, res.clone())
        return res
      } catch {
        return (await cache.match(req.url)) || Response.error()
      }
    })())
    return
  }

  if (req.mode === 'navigate' && url.pathname === TILL) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE)
      try {
        const res = await fetch(req)
        // Only a real till page (not a redirect to the login page).
        if (res.ok && !res.redirected) cache.put(TILL + url.search, res.clone())
        return res
      } catch {
        return (await cache.match(TILL + url.search)) || (await cache.match(TILL, { ignoreSearch: true })) || Response.error()
      }
    })())
  }
})
