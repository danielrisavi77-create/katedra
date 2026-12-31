import { createHash } from 'node:crypto'
import type { DocumentSnapshot } from './document-identity'
import type { ObranjeniSource } from './checks'

/** Only bind complete extractions to cited keys. Bibliographic identity is checked separately. */
export function mergeFullText(base: DocumentSnapshot, batches: DocumentSnapshot[], sources: ObranjeniSource[]) {
  const docs = { ...base }
  const keys = new Map<string, Set<string>>()
  const normalize = (key: string) => /^https:\/\/doi\.org\/10\.\d{4,9}\//i.test(key) ? key.toLowerCase() : key
  for (const source of sources) {
    const key = source.urlOrDoi || source.url
    if (!key) continue
    const aliases = keys.get(normalize(key)) ?? new Set<string>()
    aliases.add(key)
    keys.set(normalize(key), aliases)
  }
  for (const batch of batches) {
    for (const [key, doc] of Object.entries(batch)) {
      const aliases = keys.get(normalize(key))
      if (!aliases) continue
      const url = new URL(doc.url)
      const pages = (doc as { pages?: string[] }).pages
      if (url.protocol !== 'https:' || url.username || url.password ||
        !/^https:\/\/doi\.org\/10\.\d{4,9}\//i.test(key) && key !== doc.url ||
        !/^[a-f0-9]{64}$/.test(doc.sha256) || !doc.text?.trim() ||
        !Number.isFinite(Date.parse(doc.checkedAt)) ||
        createHash('sha256').update(doc.text).digest('hex') !== doc.textSha256 ||
        (doc.kind === 'PDF' ? !Array.isArray(pages) || pages.join('\f') !== doc.text : doc.kind !== 'HTML' || pages?.length)) {
        throw Error('Invalid full-text snapshot')
      }
      for (const alias of aliases) {
        if (docs[alias] && docs[alias].sha256 !== doc.sha256) throw Error('Conflicting full-text snapshots')
        docs[alias] ??= doc
      }
    }
  }
  return docs
}
