// Odabir odlomaka izvora za potpoglavlje (BM25 nad tokenima) i formatiranje konteksta za model.
import type { ManuscriptV1, TiptapNode } from '../manuscript/types'
import type { EvidencePassage } from './types'
import { clipAtWord, looksLikeHeading, tokenize } from './text'
import { rankPassages } from './rank'

export { rankPassages, type ScoredPassage } from './rank'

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
  '- Lokator "odl. N" je interni broj odlomka izvora bez paginacije: ne pise se u citatu; umjesto stranice ide [PROVJERI STR.].',
].join('\n')

export function selectEvidenceForSection({ manuscript, sectionId, passages, plan, limit = 8 }: SelectEvidenceInput): SelectEvidenceResult {
  const section = manuscript.sections.find((s) => s.id === sectionId)
  const title = tokenize(section?.title ?? '')
  const query = [...title, ...title, ...title, ...tokenize(plan ?? ''), ...tokenize(flatten(section?.content))]
  const ranked = rankPassages(query, passages.filter((passage) => !looksLikeHeading(passage.text)))
  const lines: string[] = []
  const selected: EvidencePassage[] = []
  let used = EVIDENCE_RULES.length + 2
  for (const { passage } of ranked) {
    if (selected.length >= Math.max(1, limit)) break
    const text = clipAtWord(passage.text, PASSAGE_QUOTE_CHARS)
    const line = `[${evidenceLocator(passage)}] "${text}"`
    if (used + line.length + 1 > EVIDENCE_CONTEXT_CHAR_CAP) break
    lines.push(line)
    selected.push(passage)
    used += line.length + 1
  }
  const body = lines.length ? lines.join('\n') : '(Nema odlomaka izvora za ovo potpoglavlje; svaka cinjenicna tvrdnja nosi [TREBA IZVOR].)'
  return { context: `${EVIDENCE_RULES}\n\n${body}`, selected }
}
