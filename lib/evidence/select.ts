// Odabir odlomaka izvora za potpoglavlje (BM25 nad tokenima) i formatiranje konteksta za model.
import type { ManuscriptV1, TiptapNode } from '../manuscript/types'
import type { EvidencePassage } from './types'
import { tokenize } from './text'

export const EVIDENCE_CONTEXT_CHAR_CAP = 12_000
const PASSAGE_QUOTE_CHARS = 700

export function evidenceLocator(p: Pick<EvidencePassage, 'sourceId' | 'pageLabel' | 'pageKind' | 'passage'>): string {
  const where = p.pageLabel === null ? `odl. ${p.passage}` : `str. ${p.pageLabel}${p.pageKind === 'physical' ? ' (fizicka)' : ''}`
  return `src:${p.sourceId} ${where}`
}

function flatten(node: TiptapNode | undefined): string {
  if (!node) return ''
  if (typeof node.text === 'string') return node.text
  return (node.content ?? []).map(flatten).join(' ')
}

export interface ScoredPassage { passage: EvidencePassage; score: number }

export function rankPassages(queryTokens: string[], passages: EvidencePassage[]): ScoredPassage[] {
  if (!queryTokens.length || !passages.length) return []
  const docs = passages.map((p) => tokenize(p.text))
  const avgLen = docs.reduce((s, d) => s + d.length, 0) / docs.length || 1
  const df = new Map<string, number>()
  for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) ?? 0) + 1)
  const n = docs.length
  const k1 = 1.2
  const b = 0.75
  const qWeight = new Map<string, number>()
  for (const t of queryTokens) qWeight.set(t, (qWeight.get(t) ?? 0) + 1)
  const scored: ScoredPassage[] = []
  docs.forEach((doc, i) => {
    const tf = new Map<string, number>()
    for (const t of doc) tf.set(t, (tf.get(t) ?? 0) + 1)
    let score = 0
    for (const [term, qw] of qWeight) {
      const f = tf.get(term)
      if (!f) continue
      const idf = Math.log(1 + (n - (df.get(term) ?? 0) + 0.5) / ((df.get(term) ?? 0) + 0.5))
      score += Math.min(qw, 3) * idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * doc.length) / avgLen)))
    }
    if (score > 0) scored.push({ passage: passages[i], score })
  })
  return scored.sort((a, c) => c.score - a.score || a.passage.id.localeCompare(c.passage.id))
}

export interface SelectEvidenceInput {
  manuscript: ManuscriptV1
  sectionId: string
  passages: EvidencePassage[]
  plan?: string
  limit?: number
}

export interface SelectEvidenceResult {
  context: string
  selected: EvidencePassage[]
}

export const EVIDENCE_RULES = [
  'DOKAZI IZ IZVORA (jedini dopusteni lokatori):',
  '- Citiraj iskljucivo s lokatorima navedenima nize; ne izmisljaj stranice ni izvore.',
  '- Cinjenicna tvrdnja bez odlomka u ovom popisu nosi oznaku [TREBA IZVOR].',
  '- Lokator s "(fizicka)" je redni broj stranice PDF-a, ne tiskana oznaka: uz njega ide [PROVJERI STR.].',
  '- Lokator "odl. N" znaci da izvor nema paginaciju; navedi odlomak, ne izmisljaj stranicu.',
].join('\n')

export function selectEvidenceForSection({ manuscript, sectionId, passages, plan, limit = 8 }: SelectEvidenceInput): SelectEvidenceResult {
  const section = manuscript.sections.find((s) => s.id === sectionId)
  const title = tokenize(section?.title ?? '')
  const query = [...title, ...title, ...title, ...tokenize(plan ?? ''), ...tokenize(flatten(section?.content))]
  const ranked = rankPassages(query, passages)
  const lines: string[] = []
  const selected: EvidencePassage[] = []
  let used = EVIDENCE_RULES.length + 2
  for (const { passage } of ranked) {
    if (selected.length >= Math.max(1, limit)) break
    const text = passage.text.length > PASSAGE_QUOTE_CHARS ? `${passage.text.slice(0, PASSAGE_QUOTE_CHARS).trimEnd()}…` : passage.text
    const line = `[${evidenceLocator(passage)}] "${text}"`
    if (used + line.length + 1 > EVIDENCE_CONTEXT_CHAR_CAP) break
    lines.push(line)
    selected.push(passage)
    used += line.length + 1
  }
  const body = lines.length ? lines.join('\n') : '(Nema odlomaka izvora za ovo potpoglavlje; svaka cinjenicna tvrdnja nosi [TREBA IZVOR].)'
  return { context: `${EVIDENCE_RULES}\n\n${body}`, selected }
}
