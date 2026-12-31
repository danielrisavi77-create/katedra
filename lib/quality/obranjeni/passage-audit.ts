import { numericReasons } from '../numbers/numeric-context'
import { paraphraseReasons } from '../paraphrase'
import { createHash } from 'node:crypto'
import type { ClaimEvidence } from '../../agents/contracts'
import { citationUsage } from '../../manuscript/citation-check'
import type { ManuscriptV1 } from '../../manuscript/types'

/** Offline review queue only. A matching annotation never upgrades production evidence. */
export function passageInventory(manuscript: Pick<ManuscriptV1, 'sources'> & { sections: { role: string; text: string }[] }) {
  const lines = manuscript.sections
    .filter(section => ['uvod', 'teorija', 'metodologija', 'analiza', 'rezultati', 'rasprava', 'zakljucak'].includes(section.role))
    .flatMap(section => section.text.split(/\r?\n/).map(line => line.trim()).filter(Boolean))
  return lines.map((text, i) => {
    const usage = citationUsage(text, manuscript.sources)
    return { p: i + 1, text, ids: usage.cited.map(n => manuscript.sources[n].id), unmatched: usage.unmatched }
  })
}

type Inventory = ReturnType<typeof passageInventory>
type Annotation = { p: number; text: string; id: string; locator: string; note: string }

/** After an edit, queue each changed passage and each new citation for fresh reading. */
export function missingReviews(lines: Inventory, annotations: Annotation[]) {
  const indexed = new Map<number, Annotation[]>()
  for (const a of annotations) {
    if (!a.note.trim() || !a.locator.trim()) continue
    const bucket = indexed.get(a.p) ?? []
    bucket.push(a)
    indexed.set(a.p, bucket)
  }
  return lines.flatMap(line => {
    const entries = indexed.get(line.p) ?? []
    return line.ids.filter(id => !entries.some(a => a.id === id && a.text === line.text))
      .map(id => ({ p: line.p, id }))
  })
}

export interface LocalPassage {
  p: number
  id: string
  paragraphHash: string
  claim?: string
  sha256?: string
  excerpt: string
  reasons?: string[]
  raw_excerpt?: string
  excerptHash?: string
  locator: string
  status: 'unresolved' | 'located' | 'review'
  inference: { label: string }
  secondInference?: { label: string }
  triage?: { label: string; semantic_verified: false }
}

const digest = (s: string) => createHash('sha256').update(s).digest('hex')
const compact = (s: string) => s.replace(/\s+/gu, ' ').trim()

/** Rebind local suggestions to current evidence, never trusting a cached decision.
 * Preserve every citation on the original claim. An unlocated source stays missing. */
export function reviewQueue(lines: Inventory, checks: LocalPassage[],
  documents: Map<string, { text: string; sha256: string; textSha256?: string }>) {
  // Keep the duplicate check, even for large imported bibliographies.
  const byPassage = new Map<number, Map<string, LocalPassage | null>>()
  for (const check of checks) {
    const byId = byPassage.get(check.p) ?? new Map<string, LocalPassage | null>()
    byId.set(check.id, byId.has(check.id) ? null : check)
    byPassage.set(check.p, byId)
  }
  const validated = new Map<string, string>()
  for (const [id, doc] of documents) {
    if (doc.textSha256 && doc.textSha256 === digest(doc.text)) validated.set(id, doc.text)
  }
  return lines.map(line => {
    const hash = digest(line.text)
    const flags = new Set<string>()
    const searchLeadIds: string[] = []
    const claim: ClaimEvidence = { id: 'p' + line.p + '-' + hash.slice(0, 16), text: line.text, citationIds: line.ids, support: [] }
    if (line.unmatched.length) flags.add('unmatched')
    if (!line.ids.length) {
      const factual = /\d|\b(?:utvrđeno|dokazuje|navodi|pokazuje|uvijek|održan\w*|većina|postotak|izmjereno)\b/iu.test(line.text)
      flags.add(factual ? 'uncited_risk' : 'uncited')
    }
    for (const id of line.ids) {
      const c = byPassage.get(line.p)?.get(id)
      if (!c || c.paragraphHash !== hash || !c.sha256 || c.sha256 !== documents.get(id)?.sha256) {
        flags.add('missing_or_stale')
        continue
      }
      const raw = c.raw_excerpt ?? c.excerpt
      const quote = compact(raw)
      if (c.reasons?.includes('unlocated_search')) {
        if (quote && validated.get(id)?.includes(raw) && c.excerptHash === digest(raw)) {
          searchLeadIds.push(id)
          flags.add('inspect_search_lead')
        }
        flags.add('missing_passage')
        continue
      }
      if (!quote || !c.locator.trim() || !validated.get(id)?.includes(raw) || (c.excerptHash && digest(raw) !== c.excerptHash) || c.status === 'unresolved') {
        flags.add('missing_passage')
        continue
      }
      if (c.claim) {
        for (const reason of [...numericReasons(c.claim, quote), ...paraphraseReasons(c.claim, quote)]) flags.add(reason)
      }
      if (c.status === 'review') flags.add('inspect_locator_or_scope')
      // A single multilingual model raised false alarms on negation and translations.
      if (c.inference.label === 'contradiction' && c.secondInference?.label === 'contradiction') flags.add('possible_contradiction')
      else if ([c.inference.label, c.secondInference?.label].includes('contradiction')) flags.add('inspect_context')
      if (c.triage?.label === 'priority_review') flags.add('priority_review')
      claim.support?.push({ citationId: id, quote, locator: c.locator })
    }
    return { p: line.p, claim, searchLeadIds, flags: [...flags], requiresIndependentReview: true }
  })
}
