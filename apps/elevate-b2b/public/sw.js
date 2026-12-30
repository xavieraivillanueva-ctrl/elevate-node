const CACHE_NAME = 'elevate-b2b-v14'

self.addEventListener('install', (event) => {
  self.skipWaiting()
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(['/manifest.webmanifest', '/icon-192.png?v=2', '/icon-512.png?v=2']))
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})

self.addEventListener('push', (event) => {
  let payload = {
    id: undefined,
    type: 'new_booking',
    title: 'Elevate Node Cockpit',
    body: 'Tienes una nueva alerta operativa en tu agenda.',
    url: '/?section=agenda',
  }
  try {
    if (event.data) {
      const parsed = event.data.json()
      payload = {
        id: parsed.id || undefined,
        type: parsed.type || payload.type,
        title: parsed.title || payload.title,
        body: parsed.body || payload.body,
        url: parsed.url || payload.url,
      }
    }
  } catch {
    if (event.data) payload.body = event.data.text()
  }

  const tag = payload.id || payload.type || 'elevate-alert'

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(payload.title, {
        body: payload.body,
        icon: '/icon-192.png?v=2',
        badge: '/icon-192.png?v=2',
        tag,
        renotify: true,
        vibrate: [180, 80, 180],
        data: { url: payload.url, id: payload.id },
      }),
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsArr) => {
        for (const client of clientsArr) {
          client.postMessage({ type: 'ELEVATE_PUSH_RECEIVED', payload })
        }
      }),
    ])
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  let url
  try {
    url = new URL(req.url)
  } catch {
    return
  }
  if (url.origin !== self.location.origin) return
  event.respondWith(
    fetch(req).catch(() => caches.match(req))
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const targetUrl = (event.notification.data && event.notification.data.url) || '/?section=agenda'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsArr) => {
      let safeNext = new URL('/?section=agenda', self.location.origin)
      try {
        const candidate = new URL(targetUrl, self.location.origin)
        if (candidate.origin === self.location.origin) safeNext = candidate
      } catch {
        // ignore URL errors
      }
      for (const client of clientsArr) {
        if ('focus' in client) {
          client.postMessage({ type: 'ELEVATE_NOTIFICATION_CLICK', url: safeNext.pathname + safeNext.search })
          try {
            const current = new URL(client.url)
            if (current.pathname !== safeNext.pathname || current.search !== safeNext.search) {
              client.navigate(safeNext.href)
            }
          } catch {
            // ignore URL errors
          }
          return client.focus()
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(safeNext.href)
      }
    })
  )
})
