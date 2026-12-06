'use client'

import { useEffect } from 'react'

/**
 * Registers the till's offline worker (public/till-sw.js) on a store with a касов
 * апарат, so the till page opens without internet. The page then hands the worker
 * the Next.js files it already loaded, so they are there offline too.
 */
export function useTillOffline(enabled: boolean) {
  useEffect(() => {
    if (!enabled || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
    let cancelled = false
    navigator.serviceWorker.register('/till-sw.js', { scope: '/' })
      .then(() => navigator.serviceWorker.ready)
      .then(reg => {
        if (cancelled) return
        const urls = performance.getEntriesByType('resource')
          .map(e => e.name)
          .filter(u => u.includes('/_next/static/') || u.includes('/_next/image'))
        reg.active?.postMessage({ type: 'prody-till-cache', urls })
        // The page itself, as it is now, for the first offline reload.
        void fetch(location.href, { credentials: 'same-origin', headers: { accept: 'text/html' } })
          .then(res => { if (res.ok && !res.redirected) return caches.open('prody-till-v1').then(c => c.put(location.pathname + location.search, res)) })
          .catch(() => {})
      })
      .catch(err => console.error('till offline worker:', err))
    return () => { cancelled = true }
  }, [enabled])
}
