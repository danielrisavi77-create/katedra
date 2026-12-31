// Cijeli rad iz jednog razgovora (pipelineVersion 3) kako putuje uz prvi korak pisanja: tekstovi poglavlja, literatura i izvještaj
// provjere. Datoteka je sigurna za preglednik; zapis nastaje samo na serveru (lib/agents/whole-paper.ts).
import type { ManuscriptSourceV1 } from './types'

export interface WholePaperV1 {
  schemaVersion: 1
  /** Pružatelj modela koji je rad napisao; nose ga i koraci koji iz rada preuzimaju svoje poglavlje. */
  provider: string
  /** checked: provjera prema izvorima je dovršena; unchecked: rad je cijel, provjera nije; incomplete: pisanje je prekinuto. */
  status: 'checked' | 'unchecked' | 'incomplete'
  texts: Array<{ sectionId: string; text: string }>
  /** Literatura redom upisa; djela kojih nema u `sources` stoje nepromijenjena u rukopisu. */
  sourceIds: string[]
  /** Djela koja je pisac dodao ili kojima je ispravio podatke. */
  sources: ManuscriptSourceV1[]
  changes: Array<{ before: string; after: string; why: string }>
  unchecked: Array<{ place: string; reason: string }>
}

export const WHOLE_PAPER_LIMITS = { texts: 60, text: 400_000, sources: 150, field: 4_000, changes: 300, unchecked: 200 } as const
const STATUSES: ReadonlySet<unknown> = new Set<WholePaperV1['status']>(['checked', 'unchecked', 'incomplete'])
const SOURCE_FIELDS = ['authors', 'year', 'urlOrDoi', 'notes', 'venue', 'type', 'abstract', 'firstPage', 'volume', 'issue', 'pages', 'place', 'retrievedAt'] as const

const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max
const id = (value: unknown): value is string => text(value, 200) && value.length > 0
const list = (value: unknown, max: number, guard: (item: unknown) => boolean): boolean => Array.isArray(value) && value.length <= max && value.every(guard)

function isSource(value: unknown): boolean {
  return record(value) && id(value.id) && text(value.title, WHOLE_PAPER_LIMITS.field) && value.origin === 'registry' && value.verified === false
    && value.screening === undefined && value.sourceProof === undefined
    && SOURCE_FIELDS.every((field) => value[field] === undefined || text(value[field], WHOLE_PAPER_LIMITS.field))
}

export function isWholePaper(value: unknown): value is WholePaperV1 {
  if (!record(value) || value.schemaVersion !== 1 || !id(value.provider) || !STATUSES.has(value.status)) return false
  const { field, ...limits } = WHOLE_PAPER_LIMITS
  return list(value.texts, limits.texts, (item) => record(item) && id(item.sectionId) && text(item.text, limits.text) && item.text.trim().length > 0)
    && list(value.sourceIds, limits.sources, id) && list(value.sources, limits.sources, isSource)
    && list(value.changes, limits.changes, (item) => record(item) && text(item.before, field) && text(item.after, field) && text(item.why, field))
    && list(value.unchecked, limits.unchecked, (item) => record(item) && text(item.place, field) && text(item.reason, field))
}
