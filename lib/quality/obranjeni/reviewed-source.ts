// Trusted offline receipts only. The caller supplies source.work and a byte-pinned
// snapshot. Matching evidence does not authenticate reviewers or approve claims.
import { createHash } from 'node:crypto'

type Result = { status: 'invalid' | 'reviewed' | 'partial' | 'conflict'; reasons: string[] }
const invalid = (reason: string): Result => ({ status: 'invalid', reasons: [reason] })
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)
const normalized = (v: unknown) => typeof v === 'string' ? v.replace(/\s+/gu, ' ').trim() : ''
const digest = (v: string) => createHash('sha256').update(v).digest('hex')

function doi(v: unknown) {
  if (typeof v !== 'string') return ''
  return /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,9}\/\S+)$/i.exec(v)?.[1]?.toLowerCase() ?? ''
}

function validAnchors(anchors: unknown, text: string) {
  if (!Array.isArray(anchors) || anchors.length < 2 || anchors.length > 5) return false
  const values = Array.from(anchors, normalized)
  if (values.some(x => [...x].length < 8 || [...x].length > 380 || !/\p{L}/u.test(x))) return false
  const body = normalized(text)
  const occupied: { start: number; end: number; value: string }[] = []
  for (const value of values.sort((a, b) => [...b].length - [...a].length)) {
    if (occupied.some(o => o.value.includes(value))) return false
    let start = body.indexOf(value)
    while (start >= 0 && occupied.some(o => start < o.end && start + value.length > o.start)) {
      start = body.indexOf(value, start + 1)
    }
    if (start < 0) return false
    occupied.push({ start, end: start + value.length, value })
  }
  return true
}

export function reviewedSource(source: unknown, doc: unknown, receipt: unknown): Result {
  if (!record(source) || !record(doc) || !record(receipt)) return invalid('missing_input')
  if (['work', 'id', 'title', 'authors', 'urlOrDoi'].some(k => !normalized(source[k]))) {
    return invalid('missing_source_field')
  }
  const { year } = source
  if (!(normalized(year) || (typeof year === 'number' && Number.isInteger(year) && year >= 1000 && year <= 2999))) {
    return invalid('missing_source_field')
  }
  if (['venue', 'doi'].some(k => source[k] != null && typeof source[k] !== 'string')) return invalid('invalid_source_field')
  if (source.work !== receipt.work || source.id !== receipt.id) return invalid('scope_mismatch')
  const { url, text } = doc
  if (typeof url !== 'string' || !/^https?:\/\/[^/\s@]+(?:[/?#]\S*)?$/.test(url) || receipt.documentUrl !== url) {
    return invalid('document_url_mismatch')
  }
  if (typeof text !== 'string' || !text.trim()) return invalid('missing_text')
  for (const key of ['sha256', 'textSha256', 'sourceHash']) {
    const value = receipt[key]
    if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) return invalid('invalid_hash')
    if (key !== 'sourceHash' && value !== doc[key]) return invalid('document_hash_mismatch')
  }
  const scope = [source.id, source.title, source.authors, String(year), source.urlOrDoi, source.venue || '', source.doi || '']
  if (digest(text) !== receipt.textSha256) return invalid('text_hash_mismatch')
  if (digest(JSON.stringify(scope)) !== receipt.sourceHash) return invalid('source_hash_mismatch')
  const { status, fields } = receipt
  if (status !== 'confirmed' && status !== 'partial' && status !== 'conflict') return invalid('invalid_status')
  const keys = ['title', 'author', 'year']
  if (!record(fields) || Object.keys(fields).length !== keys.length ||
      keys.some(k => !Object.hasOwn(fields, k) || typeof fields[k] !== 'boolean')) return invalid('invalid_fields')
  if (status === 'confirmed' && keys.some(k => !fields[k])) return invalid('inconsistent_fields')
  if ([...normalized(receipt.note)].length < 20 || !normalized(receipt.locator)) return invalid('missing_review_detail')
  if (!validAnchors(receipt.anchors, text)) return invalid('invalid_anchors')

  const linked = doi(source.urlOrDoi)
  const direct = doi(source.doi)
  if (source.doi && !direct) return invalid('invalid_doi')
  if (!linked && source.urlOrDoi !== url) return invalid('source_url_mismatch')
  const metadata = doc.metadata ?? {}
  if (!record(metadata)) return invalid('invalid_metadata')
  const identifiers = new Set([linked, direct, doi(url)])
  for (const key of ['citation_doi', 'prism.doi', 'doi']) {
    for (const value of String(metadata[key] ?? '').split('; ')) identifiers.add(doi(value.trim()))
  }
  identifiers.delete('')
  if (identifiers.size > 1) return { status: 'conflict', reasons: ['doi_conflict'] }
  if (status === 'conflict') return { status, reasons: ['review_conflict'] }
  if (status === 'partial') return { status, reasons: ['partial_review', ...keys.filter(k => !fields[k])] }
  return { status: 'reviewed', reasons: [] }
}
