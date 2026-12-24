// Preklapanje teksta rada s izvorima (katedra-pkg originality_check.py, slicnost.py, check_overlap.py): usporedba n-gramima nad
// riječima, deterministički i u pregledniku. Uspoređuje se SAMO s odlomcima i sažecima koji su već dohvaćeni za ovaj rad, nikad s
// internetom ni s tuđim radovima. Nalaz je mjesto za pregled, ne presuda, i ne nosi postotak sigurnosti. Tekst pod navodnicima
// (najmanje tri riječi) i blok citati su označeno preuzimanje i ne ulaze.
import { sectionRole, type SectionRole } from '../../academic/section-roles'
import { foldDiacritics } from '../../evidence/text'
import type { EvidenceSourceRecord } from '../../evidence/types'
import { documentText } from '../../manuscript/model'
import type { ManuscriptSourceV1, ManuscriptV1, TiptapNode } from '../../manuscript/types'

export interface OverlapSource {
  sourceId: string
  label: string
  /** Odlomci istog izvora redom; `where` je ljudski lokator ("str. 12", "sažetak"). */
  passages: Array<{ where: string; text: string }>
}

export interface OverlapFinding {
  /** `doslovno`: niz od najmanje osam istih riječi. `slicno`: rečenica s većinom istih skupina od tri riječi. */
  kind: 'doslovno' | 'slicno'
  sectionId: string
  section: string
  /** Redni broj odlomka u poglavlju, od 1. */
  paragraph: number
  /** Mjesto u radu, doslovno. */
  text: string
  /** Broj riječi preuzetog niza, odnosno rečenice. */
  words: number
  sourceId: string
  source: string
  where: string
  sourceText: string
}

export interface OverlapReport {
  findings: OverlapFinding[]
  sources: number
  paragraphs: number
}

export const MIN_RUN = 8
const SIMILAR_MIN_WORDS = 10
/** Udio trojki riječi rečenice koje stoje u istom izvoru; prag odluke, ne prikazuje se. */
const SIMILAR_SHARE = 0.6
const MIN_QUOTED_WORDS = 3
const EXCERPT = 320

interface Token { key: string; stem: string; start: number; end: number }

const tokens = (text: string): Token[] => Array.from(text.matchAll(/[\p{L}\p{N}]+/gu), (match) => {
  const key = foldDiacritics(match[0])
  return { key, stem: key.slice(0, 6), start: match.index, end: match.index + match[0].length }
})

const blank = (value: string) => ' '.repeat(value.length)
/** Citatne zagrade s godinom, brojčane uputnice i tijela fusnota nisu preuzete riječi; pomaci ostaju isti. */
const withoutReferences = (text: string) => text
  .replace(/\^\[(?:[^[\]]|\[[^\]]*\])*\]/g, blank)
  .replace(/\([^()]*\b(?:1[89]|20)\d{2}[a-z]?\b[^()]*\)/g, blank)
  .replace(/\[\d{1,3}(?:\s*[,–-]\s*\d{1,3})*[^\]]{0,20}\]/g, blank)

export const QUOTED = /„([^„“”"]+)[“”"]|“([^“”]+)”|«([^«»]+)»|»([^«»]+)«|"([^"]+)"/g

/** Dijelovi odlomka izvan navodnika; niz riječi ne prelazi preko navoda. */
function unquoted(text: string): Array<{ text: string; offset: number }> {
  const out: Array<{ text: string; offset: number }> = []
  let from = 0
  for (const match of text.matchAll(QUOTED)) {
    const inner = match.slice(1).find((value) => value !== undefined) ?? ''
    if (tokens(inner).length < MIN_QUOTED_WORDS) continue
    out.push({ text: text.slice(from, match.index), offset: from })
    from = match.index + match[0].length
  }
  out.push({ text: text.slice(from), offset: from })
  return out
}

interface Indexed { source: OverlapSource; tokens: Token[]; passageOf: number[]; raw: string[] }

function indexSources(sources: readonly OverlapSource[]) {
  const indexed: Indexed[] = []
  const grams = new Map<string, Array<{ source: number; at: number }>>()
  const triples = new Map<string, Set<number>>()
  for (const source of sources) {
    const entry: Indexed = { source, tokens: [], passageOf: [], raw: [] }
    source.passages.forEach((passage, index) => {
      entry.raw.push(passage.text)
      for (const token of tokens(withoutReferences(passage.text))) { entry.tokens.push(token); entry.passageOf.push(index) }
    })
    const s = indexed.push(entry) - 1
    // Niz se gradi preko granica odlomaka istog izvora: prijelom stranice ne smije sakriti prepisivanje.
    for (let at = 0; at + MIN_RUN <= entry.tokens.length; at += 1) {
      const key = entry.tokens.slice(at, at + MIN_RUN).map((token) => token.key).join(' ')
      const list = grams.get(key)
      if (list) list.push({ source: s, at })
      else grams.set(key, [{ source: s, at }])
    }
    for (let at = 0; at + 3 <= entry.tokens.length; at += 1) {
      const key = entry.tokens.slice(at, at + 3).map((token) => token.stem).join(' ')
      const set = triples.get(key)
      if (set) set.add(s)
      else triples.set(key, new Set([s]))
    }
  }
  return { indexed, grams, triples }
}

const clipped = (text: string) => {
  const value = text.replace(/\s+/g, ' ').trim()
  return value.length <= EXCERPT ? value : `${value.slice(0, EXCERPT - 1).replace(/\s+\S*$/, '')}…`
}

/** Mjesto u izvoru: od prve do zadnje riječi preklapanja unutar odlomka u kojem ono počinje. */
function sourcePlace(entry: Indexed, first: number, last: number) {
  const passage = entry.passageOf[first]
  let end = Math.min(last, entry.tokens.length - 1)
  while (entry.passageOf[end] !== passage) end -= 1
  const raw = entry.raw[passage]
  return {
    sourceId: entry.source.sourceId, source: entry.source.label, where: entry.source.passages[passage].where,
    sourceText: clipped(raw.slice(entry.tokens[first].start, entry.tokens[end].end)),
  }
}

type Place = Pick<OverlapFinding, 'sectionId' | 'section' | 'paragraph'>

function verbatim(segment: string, place: Place, index: ReturnType<typeof indexSources>) {
  const own = tokens(withoutReferences(segment))
  const findings: OverlapFinding[] = []
  const covered: Array<[number, number]> = []
  let run: { from: number; to: number; hits: Map<number, Set<number>> } | null = null
  const flush = () => {
    if (!run) return
    const [source, ats] = [...run.hits].sort((a, b) => b[1].size - a[1].size || a[0] - b[0])[0]
    const first = Math.min(...ats)
    covered.push([own[run.from].start, own[run.to].end])
    findings.push({
      kind: 'doslovno', ...place, text: segment.slice(own[run.from].start, own[run.to].end).trim(), words: run.to - run.from + 1,
      ...sourcePlace(index.indexed[source], first, Math.max(...ats) + MIN_RUN - 1),
    })
    run = null
  }
  for (let at = 0; at + MIN_RUN <= own.length; at += 1) {
    const found = index.grams.get(own.slice(at, at + MIN_RUN).map((token) => token.key).join(' '))
    if (!found) continue
    if (run && at > run.to + 1) flush()
    run ??= { from: at, to: at, hits: new Map() }
    run.to = at + MIN_RUN - 1
    for (const hit of found) {
      const set = run.hits.get(hit.source)
      if (set) set.add(hit.at)
      else run.hits.set(hit.source, new Set([hit.at]))
    }
  }
  flush()
  return { findings, covered }
}

const sentenceSpans = (text: string) => Array.from(text.matchAll(/[^.!?…]+(?:[.!?…]+(?!\s+\p{Lu})[^.!?…]*)*[.!?…]*/gu), (match) => ({ start: match.index, end: match.index + match[0].length }))

function similar(segment: string, place: Place, index: ReturnType<typeof indexSources>, covered: Array<[number, number]>) {
  const findings: OverlapFinding[] = []
  const masked = withoutReferences(segment)
  for (const span of sentenceSpans(masked)) {
    if (covered.some(([from, to]) => from < span.end && to > span.start)) continue
    const own = tokens(masked.slice(span.start, span.end))
    if (own.length < SIMILAR_MIN_WORDS) continue
    const keys = own.slice(0, -2).map((_, at) => own.slice(at, at + 3).map((token) => token.stem).join(' '))
    const counts = new Map<number, number>()
    for (const key of keys) for (const source of index.triples.get(key) ?? []) counts.set(source, (counts.get(source) ?? 0) + 1)
    const best = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]
    if (!best || best[1] / keys.length < SIMILAR_SHARE) continue
    const entry = index.indexed[best[0]]
    // Odlomak izvora s najviše zajedničkih trojki te rečenice.
    const wanted = new Set(keys)
    const perPassage = new Map<number, number[]>()
    for (let at = 0; at + 3 <= entry.tokens.length; at += 1) {
      if (!wanted.has(entry.tokens.slice(at, at + 3).map((token) => token.stem).join(' '))) continue
      const passage = entry.passageOf[at]
      perPassage.set(passage, [...(perPassage.get(passage) ?? []), at])
    }
    const ats = [...perPassage.values()].sort((a, b) => b.length - a.length)[0]
    findings.push({
      kind: 'slicno', ...place, text: segment.slice(span.start, span.end).trim(), words: own.length,
      ...sourcePlace(entry, ats[0], ats[ats.length - 1] + 2),
    })
  }
  return findings
}

const SKIP: ReadonlySet<SectionRole> = new Set<SectionRole>(['literatura', 'prilozi'])
const TEXT_BLOCKS: ReadonlySet<string> = new Set(['paragraph', 'table'])

/** Odlomci proze rada; naslovi, blok citati, grafikoni i slike ne ulaze. */
function paragraphs(node: TiptapNode, out: string[] = []): string[] {
  if (node.type === 'blockquote' || node.type === 'heading') return out
  if (TEXT_BLOCKS.has(node.type ?? '')) {
    const text = documentText({ type: 'doc', content: [node] }).trim()
    // Markdown citat (">") iz uvezenog teksta je također blok citat.
    if (text && !text.startsWith('>')) out.push(text)
    return out
  }
  for (const child of node.content ?? []) paragraphs(child, out)
  return out
}

export function findSourceOverlap(manuscript: Pick<ManuscriptV1, 'sections'>, sources: readonly OverlapSource[]): OverlapReport {
  const index = indexSources(sources.filter((source) => source.passages.length))
  const findings: OverlapFinding[] = []
  let count = 0
  for (const section of [...manuscript.sections].sort((a, b) => a.order - b.order)) {
    if (SKIP.has(sectionRole(section.title, section.kind))) continue
    paragraphs(section.content).forEach((paragraph, position) => {
      count += 1
      const place = { sectionId: section.id, section: section.title, paragraph: position + 1 }
      for (const part of unquoted(paragraph)) {
        const exact = verbatim(part.text, place, index)
        findings.push(...exact.findings, ...similar(part.text, place, index, exact.covered))
      }
    })
  }
  return { findings, sources: index.indexed.length, paragraphs: count }
}

/** Izvori za usporedbu: odlomci priloženog ili dohvaćenog teksta i sažeci iz registra. */
export function overlapSources(records: readonly EvidenceSourceRecord[], sources: readonly ManuscriptSourceV1[]): OverlapSource[] {
  const byId = new Map<string, OverlapSource>()
  const named = new Map(sources.map((source) => [source.id, [source.authors?.split(';')[0]?.split(',')[0]?.trim(), source.year, source.title].filter(Boolean).join(', ')]))
  for (const record of records) {
    byId.set(record.sourceId, {
      sourceId: record.sourceId, label: named.get(record.sourceId) || record.hints.title || record.fileName,
      passages: record.passages.map((passage) => ({
        where: passage.pageKind !== 'none' && passage.pageLabel ? `str. ${passage.pageLabel}${passage.pageKind === 'physical' ? ' (redni broj u PDF-u)' : ''}` : passage.webSection ? `odjeljak „${passage.webSection}”` : `odlomak ${passage.passage}`,
        text: passage.text,
      })),
    })
  }
  for (const source of sources) {
    if (!source.abstract?.trim()) continue
    const entry = byId.get(source.id) ?? { sourceId: source.id, label: named.get(source.id) || source.id, passages: [] }
    entry.passages.push({ where: 'sažetak', text: source.abstract })
    byId.set(source.id, entry)
  }
  return [...byId.values()]
}
