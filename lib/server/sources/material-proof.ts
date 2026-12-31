// Server receipts for public material, separate from a user's signed relevance verdict.
// A receipt binds what discovery/fetch returned. It never certifies a claim in a draft.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { materialPassages } from '../../evidence/passages'
import { withPrintedPages } from '../../evidence/page-labels'
import { snapshotOf, SNAPSHOT_PASSAGE_CHARS } from '../../evidence/snapshot'
import { clipAtWord } from '../../evidence/text'
import type { EvidenceSourceRecord } from '../../evidence/types'
import type { EvidenceSnapshot } from '../../manuscript/ai-task-contract'
import type { ManuscriptSourceV1 } from '../../manuscript/types'
import { candidateToManuscriptSource, type SourceCandidate } from './types'
import { firstPageOf } from './normalize'

function proofKey() {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  return !secret || secret.startsWith('REPLACE_') ? null : createHmac('sha256', secret).update('katedra/material/v1').digest()
}

function mac(key: Buffer, fields: unknown[]) {
  return createHmac('sha256', key).update(JSON.stringify(fields)).digest('base64url')
}

function same(value: string | undefined, expected: string) {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(value) && timingSafeEqual(Buffer.from(value), Buffer.from(expected))
}

interface Resource { doi?: string | null; openalexId?: string | null; webPdfUrl?: string | null }
function address(item: Resource): string {
  const locator = item.doi ? 'doi:' + item.doi.toLowerCase() : item.openalexId ? 'openalex:' + item.openalexId : item.webPdfUrl
  return locator ? createHash('sha256').update(locator).digest('base64url') : '-'
}

function identity(source: ManuscriptSourceV1, ref: string) {
  return ['identity', ref, source.id, source.title, source.authors || '', source.year || '',
    source.urlOrDoi?.trim().slice(0, 1000) || '', source.venue?.trim().slice(0, 1000) || '',
    source.type || '', firstPageOf(source.firstPage), source.origin]
}

export function proveSource<T extends SourceCandidate>(candidate: T): T {
  const key = proofKey()
  if (!key) return candidate
  const source = candidateToManuscriptSource(candidate)
  const ref = address({ doi: candidate.doi, openalexId: candidate.readLink?.openalex ||
    (!candidate.webPdfUrl && !candidate.readLink ? /^openalex:(W\d+)$/.exec(candidate.id)?.[1] : null),
  webPdfUrl: candidate.readLink?.url ?? candidate.webPdfUrl })
  const signature = mac(key, identity(source, ref))
  const abstract = mac(key, ['abstract', signature, source.abstract?.trim() || ''])
  return { ...candidate, sourceProof: ['sm1', ref, signature, abstract].join('.') }
}

export function sourceRef(source: ManuscriptSourceV1): string | null {
  const key = proofKey()
  const parts = source.sourceProof?.split('.')
  if (!key || parts?.length !== 4 || parts[0] !== 'sm1') return null
  const [, ref, signature, abstract] = parts
  if (!same(signature, mac(key, identity(source, ref)))) return null
  if (source.abstract && !same(abstract, mac(key, ['abstract', signature, source.abstract.trim()]))) return null
  return ref
}

function passageMac(key: Buffer, ref: string, p: EvidenceSnapshot) {
  return mac(key, ['passage', ref, p.pageKind, p.pageLabel, p.passage, p.part, p.points,
    p.webSection !== undefined, p.webSection, p.text])
}

export function authenticPassage(ref: string, passage: EvidenceSnapshot) {
  const key = proofKey()
  return !!key && ref !== '-' && same(passage.passageProof, passageMac(key, ref, passage))
}

/** Compute receipts after the same printed-page recovery, line joining and clipping as the client.
 * Passage IDs change on assignment to a manuscript. Offsets index the signatures only. */
export function proveRecord(raw: EvidenceSourceRecord, target: Resource): EvidenceSourceRecord {
  const key = proofKey()
  const ref = address(target)
  if (!key || ref === '-') return raw
  const record = withPrintedPages(raw)
  const materialProofs: Record<string, string> = {}
  for (const p of materialPassages(record)) {
    const snapshot = snapshotOf([record], p, clipAtWord(p.text, SNAPSHOT_PASSAGE_CHARS))
    materialProofs[p.charStart] = passageMac(key, ref, snapshot)
  }
  return { ...record, materialProofs }
}
