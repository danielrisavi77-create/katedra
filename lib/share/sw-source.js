import { createShareRules, SHARE_MAX_BYTES } from './rules.js'

export const SHARE_ACTION = '/podijeli/primi'

// Jedini posao workera: primiti POST iz sustavskog izbornika "Dijeli" i spremiti ga na uređaju dok student
// ne potvrdi. Ne presreće ništa drugo i nema Cache API-ja, pa ne može zadržati staru verziju aplikacije.
function shareWorker(self, indexedDB, rules, action) {
  const done = (query) => Response.redirect(new URL('/podijeli' + query, self.location.origin).href, 303)

  const open = () => new Promise((resolve, reject) => {
    const request = indexedDB.open(rules.db, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(rules.items, { keyPath: 'id' })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

  const save = async (item) => {
    const db = await open()
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(rules.items, 'readwrite')
        const store = tx.objectStore(rules.items)
        let full = false
        const all = store.getAll()
        all.onsuccess = () => {
          const fresh = all.result.filter((entry) => Date.now() - entry.createdAt < rules.maxAgeMs)
          all.result.filter((entry) => !fresh.includes(entry)).forEach((entry) => store.delete(entry.id))
          if (fresh.length >= rules.maxItems) full = true
          else store.put(item)
        }
        tx.oncomplete = () => resolve(!full)
        tx.onerror = tx.onabort = () => reject(tx.error)
      })
    } finally { db.close() }
  }

  const receive = async (request) => {
    // Sustavsko dijeljenje nema referrera; obrazac s tuđe stranice ga u pravilu ima. Glavna obrana je potvrda studenta.
    if (request.referrer && request.referrer !== 'about:client' && new URL(request.referrer).origin !== self.location.origin) return done('?greska=izvor')
    try {
      if (Number(request.headers.get('content-length') || 0) > rules.maxBytes + 1024 * 1024) return done('?greska=velicina')
      const form = await request.formData()
      const files = form.getAll('file').filter((value) => value && typeof value !== 'string')
      const base = { id: self.crypto.randomUUID(), createdAt: Date.now() }
      let item
      if (files.length > 1) return done('?greska=vise')
      if (files.length === 1) {
        const file = files[0]
        const head = new Uint8Array(await file.slice(0, 4).arrayBuffer())
        const problem = rules.checkFile(file.name, file.type, file.size, head)
        if (problem) return done('?greska=' + problem)
        item = { ...base, kind: 'file', name: String(file.name).slice(0, 300), type: file.type, size: file.size, bytes: await file.arrayBuffer() }
      } else {
        const link = rules.readLink(form.get('url'), form.get('text'), form.get('title'))
        if (!link) return done('?greska=poveznica')
        item = { ...base, kind: 'link', url: link.url, title: link.title }
      }
      return done((await save(item)) ? '' : '?greska=puno')
    } catch {
      return done('?greska=nespremljeno')
    }
  }

  self.addEventListener('install', () => self.skipWaiting())
  self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url)
    if (event.request.method !== 'POST' || url.origin !== self.location.origin || url.pathname !== action) return
    event.respondWith(receive(event.request))
  })
}

export function shareWorkerSource({ disabled = false } = {}) {
  if (disabled) {
    return "self.addEventListener('install', () => self.skipWaiting())\nself.addEventListener('activate', (event) => event.waitUntil(self.registration.unregister()))\n"
  }
  return `;(${shareWorker.toString()})(self, indexedDB, (${createShareRules.toString()})(${SHARE_MAX_BYTES}), ${JSON.stringify(SHARE_ACTION)})\n`
}
