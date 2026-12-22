// Pravila za ono što se podijeli u Katedru. Funkcija je namjerno samostalna (bez importa i vanjskih
// referenci): isti izvorni kod ulazi u service worker (lib/share/sw-source.js) i u stranicu /podijeli.
// Isto kao DOCX_LIMITS.maxBytes (test to čuva). lib/docx/validation.js uvozi node:zlib pa ne smije u preglednik.
export const SHARE_MAX_BYTES = 20 * 1024 * 1024

export function createShareRules(maxBytes) {
  const PDF = 'application/pdf'
  const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  const db = 'katedra-share'
  const items = 'items'
  const maxItems = 5
  const maxAgeMs = 24 * 60 * 60 * 1000

  function checkFile(name, type, size, head) {
    const extension = String(name || '').toLowerCase().split('.').pop()
    const expected = extension === 'pdf' ? PDF : extension === 'docx' ? DOCX : ''
    if (!expected || (type && type !== expected && type !== 'application/octet-stream')) return 'vrsta'
    if (!size) return 'prazno'
    if (size > maxBytes) return 'velicina'
    const signature = expected === PDF ? [0x25, 0x50, 0x44, 0x46] : [0x50, 0x4b, 0x03, 0x04]
    if (!head || signature.some((byte, index) => head[index] !== byte)) return 'vrsta'
    return ''
  }

  // Android poveznicu često pošalje u polju text, a ne url.
  function readLink(url, text, title) {
    for (const value of [url, text, title]) {
      const match = /https?:\/\/[^\s<>"']+/i.exec(String(value || ''))
      if (!match) continue
      const candidate = match[0].replace(/[.,;)\]]+$/, '')
      try {
        const parsed = new URL(candidate)
        if (candidate.length <= 2000 && !parsed.username && !parsed.password) {
          const label = String(title || '').trim()
          return { url: candidate, title: (label && !/^https?:\/\//i.test(label) ? label : parsed.hostname + parsed.pathname).slice(0, 300) }
        }
      } catch { /* sljedeće polje */ }
    }
    return null
  }

  return { db, items, maxItems, maxAgeMs, maxBytes, PDF, DOCX, checkFile, readLink }
}
