// Odlomci punog teksta za jedan AI zadatak (EvidenceSnapshot u ugovoru /api/chat). Isti put koriste
// preglednik (autopilot) i benchmark (lib/quality/obranjeni), pa uputa modelu dobiva iste odlomke.
// Bez uputa modelu: pravila citiranja iz odlomaka žive na serveru (lib/server/writing-engine).
import type { EvidenceSnapshot } from '../manuscript/ai-task-contract'
import { WRITING_TASK_LIMITS } from '../manuscript/ai-task-contract'
import { planChapterFor, type AutopilotPlan } from '../manuscript/autopilot'
import type { ManuscriptSectionV1 } from '../manuscript/types'
import { rankPassages } from './rank'
import { clipAtWord, looksLikeHeading, tokenize } from './text'
import type { EvidencePassage, EvidenceSourceRecord } from './types'

/** Odlomak u uputi: server ga ionako skraćuje na 700 znakova, pa se dulji ne šalje. */
export const SNAPSHOT_PASSAGE_CHARS = 700
/** Odlomak u koraku plana: dovoljno da se vidi o čemu izvor govori (jedan po izvoru). */
export const PLAN_SNAPSHOT_CHARS = 300
/**
 * Najviše odlomaka iz jednog izvora, da jedan izvor ne istisne ostale. Pet od granice ulaza od 60.000 znakova (prije 3):
 * više građe po izvoru, a zbroj i dalje drži WRITING_TASK_LIMITS.evidenceChars.
 */
export const SNAPSHOT_PER_SOURCE = 5

export interface EvidenceFocus {
  /** Naslov dijela koji se piše (dvostruka težina). */
  title?: string
  /** Plan dijela, tema rada i upiti pretrage. */
  text?: string
}

export interface EvidenceForSectionInput {
  records: readonly EvidenceSourceRecord[]
  /** Id-ovi izvora na popisu rada: odlomci uklonjenih izvora ne idu modelu. */
  sourceIds: Iterable<string>
  focus: EvidenceFocus
  maxPassages?: number
  maxChars?: number
  perSource?: number
}

const YEAR = /\b(?:19|20)\d{2}[a-z]?\b/g

/** Popis literature: puno godina i DOI-ja u jednom odlomku. Nije dokaz za tvrdnju, samo naslovi. */
export function looksLikeReferences(text: string): boolean {
  const years = text.match(YEAR)?.length ?? 0
  const dois = text.match(/doi\.org|\bdoi:/gi)?.length ?? 0
  const words = text.split(/\s+/).length || 1
  return dois >= 2 || (years >= 4 && years / words > 0.04)
}

function clipPassage(text: string): string {
  return clipAtWord(text, SNAPSHOT_PASSAGE_CHARS)
}

/**
 * Najrelevantniji odlomci za dio rada: najbolji odlomak svakog izvora prvi (server uzima prve kao
 * evidenceTop), zatim ostali redom ranga. Samo izvori
 * s popisa rada, najviše `perSource` po izvoru i unutar granica zahtjeva (broj i zbroj znakova).
 */
export function evidenceForSection(input: EvidenceForSectionInput): EvidenceSnapshot[] {
  const allowed = new Set(input.sourceIds)
  const maxPassages = Math.min(input.maxPassages ?? WRITING_TASK_LIMITS.evidencePassages, WRITING_TASK_LIMITS.evidencePassages)
  const maxChars = Math.min(input.maxChars ?? WRITING_TASK_LIMITS.evidenceChars, WRITING_TASK_LIMITS.evidenceChars)
  const perSource = Math.max(1, input.perSource ?? SNAPSHOT_PER_SOURCE)
  const passages: EvidencePassage[] = input.records
    .filter((record) => allowed.has(record.sourceId))
    .flatMap((record) => record.passages.filter((passage) => passage.sourceId === record.sourceId && !looksLikeReferences(passage.text) && !looksLikeHeading(passage.text)))
  const title = tokenize(input.focus.title ?? '')
  const query = [...title, ...title, ...tokenize(input.focus.text ?? '')]
  const out: EvidenceSnapshot[] = []
  const perSourceCount = new Map<string, number>()
  let used = 0
  for (const { passage } of rankPassages(query, passages)) {
    if (out.length >= maxPassages) break
    const count = perSourceCount.get(passage.sourceId) ?? 0
    if (count >= perSource) continue
    const text = clipPassage(passage.text)
    if (!text || used + text.length > maxChars) continue
    used += text.length
    perSourceCount.set(passage.sourceId, count + 1)
    out.push({ sourceId: passage.sourceId, pageLabel: passage.pageLabel, pageKind: passage.pageKind, passage: passage.passage, text })
  }
  // Server uvijek zadrži prvih nekoliko (evidenceTop), a ostatak reže kad uputa ne stane: najbolji
  // odlomak svakog izvora ide naprijed, da i kratka uputa vidi više izvora, a ne tri odlomka jednog.
  const seen = new Set<string>()
  const leads = out.filter((item) => !seen.has(item.sourceId) && seen.add(item.sourceId))
  return [...leads, ...out.filter((item) => !leads.includes(item))]
}

/**
 * Jedan odlomak po izvoru za korak plana: plan tako zna koji izvori imaju pročitan puni tekst. Bira se unutar svakog
 * izvora; izvor čiji odlomci ne dijele riječ s naslovom rada (npr. engleski tekst uz hrvatski naslov) daje prvi odlomak,
 * jer bi ga inače plan vodio kao "samo metapodaci".
 */
export function planEvidence(input: { records: readonly EvidenceSourceRecord[]; sourceIds: Iterable<string>; workTitle?: string; queries?: readonly string[] }): EvidenceSnapshot[] {
  const allowed = new Set(input.sourceIds)
  const focus = { title: input.workTitle, text: (input.queries ?? []).join(' ') }
  const out: EvidenceSnapshot[] = []
  for (const record of input.records) {
    if (!allowed.has(record.sourceId) || out.some((item) => item.sourceId === record.sourceId) || out.length >= WRITING_TASK_LIMITS.evidencePassages) continue
    const [best] = evidenceForSection({ records: [record], sourceIds: [record.sourceId], focus, perSource: 1, maxPassages: 1 })
    const first = record.passages.find((passage) => passage.sourceId === record.sourceId && passage.text.trim() && !looksLikeReferences(passage.text) && !looksLikeHeading(passage.text))
    const chosen = best ?? (first ? { sourceId: first.sourceId, pageLabel: first.pageLabel, pageKind: first.pageKind, passage: first.passage, text: first.text } : null)
    if (chosen) out.push({ ...chosen, text: clipAtWord(chosen.text, PLAN_SNAPSHOT_CHARS) })
  }
  return out
}

/** Zapis punog teksta pod id-om izvora iz rada (server ga vraća pod vlastitim id-om datoteke). */
export function recordForSource(record: EvidenceSourceRecord, sourceId: string): EvidenceSourceRecord {
  return {
    ...record,
    sourceId,
    passages: record.passages.map((passage) => ({ ...passage, sourceId, id: `${sourceId}#${passage.id}` })),
  }
}

/**
 * Odlomci za poglavlje rada: fokus su naslov dijela, plan tog dijela, tema rada, istraživačko pitanje
 * i upiti pretrage. Jedna funkcija za preglednik (autopilot) i benchmark, da mjerenje vidi isto.
 */
export function sectionEvidence(input: {
  records: readonly EvidenceSourceRecord[]
  sourceIds: Iterable<string>
  section: Pick<ManuscriptSectionV1, 'id' | 'title' | 'kind'>
  plan: AutopilotPlan | null | undefined
  workTitle?: string
  queries?: readonly string[]
}): EvidenceSnapshot[] {
  if (!input.records.length) return []
  const chapter = planChapterFor(input.plan, input.section)
  return evidenceForSection({
    records: input.records,
    sourceIds: input.sourceIds,
    focus: { title: input.section.title, text: [chapter?.content, input.workTitle, input.plan?.question, ...(input.queries ?? [])].filter(Boolean).join(' ') },
  })
}
