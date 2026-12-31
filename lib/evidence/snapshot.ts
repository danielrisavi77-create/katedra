// Odlomci punog teksta za jedan AI zadatak (EvidenceSnapshot u ugovoru /api/chat). Isti put koriste
// preglednik (autopilot) i benchmark (lib/quality/obranjeni), pa uputa modelu dobiva iste odlomke.
// Bez uputa modelu: pravila citiranja iz odlomaka žive na serveru (lib/server/writing-engine).
import type { EvidenceSnapshot } from '../manuscript/ai-task-contract'
import { WRITING_TASK_LIMITS } from '../manuscript/ai-task-contract'
import { planChapterFor, type AutopilotPlan } from '../manuscript/autopilot'
import type { ManuscriptSectionV1 } from '../manuscript/types'
import { capPerSource, caseMaterial, focusTokens, interleave, leadPassages, mainFindings, CASE_FLOOR, rankForFocus, relevantOnly, withCompanions, type PassageFocus } from './focus'
import { looksLikeReferences, looksLikeStudyMethod, materialPassages } from './passages'
import { clipAtWord } from './text'
import { withPrintedPages } from './page-labels'
import { pointLabel } from './points'
import type { EvidencePassage, EvidenceSourceRecord } from './types'

export { looksLikeReferences }

/** Odlomak u uputi: server ga ionako skraćuje na 700 znakova, pa se dulji ne šalje. */
export const SNAPSHOT_PASSAGE_CHARS = 700
/** Odlomak u koraku plana: dovoljno da se vidi o čemu izvor govori (jedan po izvoru). */
export const PLAN_SNAPSHOT_CHARS = 300
/**
 * Najviše odlomaka iz jednog izvora, da jedan izvor ne istisne ostale. Pet od granice ulaza od 60.000 znakova (prije 3):
 * više građe po izvoru, a zbroj i dalje drži WRITING_TASK_LIMITS.evidenceChars.
 */
export const SNAPSHOT_PER_SOURCE = 5

/** Potpoglavlje kao fokus izbora, s izvorima koje mu plan dodjeljuje (id izvora). */
export type EvidencePart = PassageFocus

export interface EvidenceForSectionInput {
  records: readonly EvidenceSourceRecord[]
  /** Id-ovi izvora na popisu rada: odlomci uklonjenih izvora ne idu modelu. */
  sourceIds: Iterable<string>
  focus: PassageFocus
  /** Potpoglavlja poglavlja redom plana; svako bira svoje odlomke, naizmjence, iz istog proračuna. */
  parts?: readonly EvidencePart[]
  /** Izvori koje plan dodjeljuje poglavlju: svaki s punim tekstom dobiva barem jedan odlomak. */
  planned?: readonly string[]
  /** Uvod i Zaključak: bez odlomaka o tome kako je tuđe istraživanje provedeno (uzorak, upitnik). */
  withoutStudyMethod?: boolean
  maxPassages?: number
  maxChars?: number
  perSource?: number
}

/** Zapis odlomka za zahtjev; broj točke ide uz odlomak kad ga tekst izvora pouzdano nosi (presude). */
export function snapshotOf(records: readonly EvidenceSourceRecord[], passage: EvidencePassage, text: string): EvidenceSnapshot {
  const record = records.find((item) => item.sourceId === passage.sourceId)
  const points = record ? pointLabel(record, passage, text) : null
  const proof = record?.materialProofs?.[passage.charStart]
  return { ...(proof ? { passageProof: proof } : {}), sourceId: passage.sourceId, pageLabel: passage.pageLabel, pageKind: passage.pageKind, passage: passage.passage, ...(passage.part ? { part: passage.part } : {}), ...(points ? { points } : {}), ...(passage.webSection !== undefined ? { webSection: passage.webSection } : {}), text }
}

/**
 * Najrelevantniji odlomci za dio rada: najbolji odlomak svakog izvora prvi (server uzima prve kao evidenceTop), zatim
 * ostali. Poglavlje s potpoglavljima bira po potpoglavlju (naslov, sadržaj i imena iz plana), naizmjence, da nijedno ne
 * ostane bez svoje građe. Samo izvori s popisa rada, uz granicu po izvoru i unutar granica zahtjeva (broj i zbroj znakova).
 */
export function evidenceForSection(input: EvidenceForSectionInput): EvidenceSnapshot[] {
  const allowed = new Set(input.sourceIds)
  const maxPassages = Math.min(input.maxPassages ?? WRITING_TASK_LIMITS.evidencePassages, WRITING_TASK_LIMITS.evidencePassages)
  const maxChars = Math.min(input.maxChars ?? WRITING_TASK_LIMITS.evidenceChars, WRITING_TASK_LIMITS.evidenceChars)
  const perSource = Math.max(1, input.perSource ?? SNAPSHOT_PER_SOURCE)
  const records = input.records.filter((record) => allowed.has(record.sourceId)).map((record) => withPrintedPages(record))
  const passages: EvidencePassage[] = records.flatMap(materialPassages).filter((passage) => !input.withoutStudyMethod || (passage.part !== 'metoda' && !looksLikeStudyMethod(passage.text)))
  const chosen = new Map<EvidencePassage, EvidenceSnapshot>()
  let used = 0
  /** Uzmi odlomak ako stane u proračun; već uzet ne troši ništa. */
  const take = (passage: EvidencePassage): boolean => {
    if (chosen.has(passage)) return true
    const text = clipAtWord(passage.text, SNAPSHOT_PASSAGE_CHARS)
    if (!text || chosen.size >= maxPassages || used + text.length > maxChars) return false
    used += text.length
    chosen.set(passage, snapshotOf(records, passage, text))
    return true
  }
  const wholeRanked = rankForFocus(input.focus, passages)
  const whole = wholeRanked.map(({ passage }) => passage)
  const parts = input.parts ?? []
  for (const id of new Set(input.planned ?? [])) {
    for (const lead of leadPassages(wholeRanked, passages, id, input.focus.role).slice(0, 1)) take(lead)
  }
  if (parts.length) {
    const queues = parts.map((part) => partQueue(part, passages))
    for (let round = 0; queues.some((queue) => round < queue.length); round += 1) for (const queue of queues) if (round < queue.length) take(queue[round])
  } else {
    const count = new Map<string, number>()
    for (const passage of chosen.keys()) count.set(passage.sourceId, 1)
    for (const passage of whole) {
      const n = count.get(passage.sourceId) ?? 0
      if (n >= perSource || chosen.has(passage) || !take(passage)) continue
      count.set(passage.sourceId, n + 1)
    }
  }
  // Server uvijek zadrži prvih nekoliko (evidenceTop), a ostatak reže kad uputa ne stane: najbolji
  // odlomak svakog izvora ide naprijed, da i kratka uputa vidi više izvora, a ne tri odlomka jednog.
  const out = [...chosen.values()]
  const seen = new Set<string>()
  const leads = out.filter((item) => !seen.has(item.sourceId) && seen.add(item.sourceId))
  return [...leads, ...out.filter((item) => !leads.includes(item))]
}

/** Odlomci za jedno potpoglavlje: najbolji svakog planiranog izvora, zatim redom ranga uz granicu po izvoru. */
function partQueue(part: EvidencePart, passages: EvidencePassage[]): EvidencePassage[] {
  const planned = new Set(part.planned ?? [])
  const all = rankForFocus(part, passages)
  const relevant = relevantOnly(all).map(({ passage }) => passage)
  const ranked = withCompanions([...new Set([...interleave(capPerSource(relevant, planned, SNAPSHOT_PER_SOURCE), [...mainFindings(planned, passages), ...caseMaterial(part, all.filter(({ score }) => score >= (all[0]?.score ?? 0) * CASE_FLOOR).map(({ passage }) => passage))])])], passages, part)
  // Najbolji odlomak potpoglavlja ide ispred svega: presuda iz naslova ne čeka vodeće odlomke ostalih izvora.
  const leads = [...planned].map((id) => leadPassages(all, passages, id, part.role))
  return [...new Set([...ranked.slice(0, 1), ...leads.flatMap((own) => own.slice(0, 1)), ...leads.flatMap((own) => own.slice(1)), ...ranked])]
}

/**
 * Jedan odlomak po izvoru za korak plana: plan tako zna koji izvori imaju pročitan puni tekst. Bira se unutar svakog
 * izvora; izvor čiji odlomci ne dijele riječ s naslovom rada (npr. engleski tekst uz hrvatski naslov) daje prvi odlomak,
 * jer bi ga inače plan vodio kao "samo metapodaci".
 */
export function planEvidence(input: { records: readonly EvidenceSourceRecord[]; sourceIds: Iterable<string>; workTitle?: string; queries?: readonly string[] }): EvidenceSnapshot[] {
  const allowed = new Set(input.sourceIds)
  const focus = { title: input.workTitle, context: (input.queries ?? []).join(' ') }
  const out: EvidenceSnapshot[] = []
  for (const record of input.records.map((item) => withPrintedPages(item))) {
    if (!allowed.has(record.sourceId) || out.some((item) => item.sourceId === record.sourceId) || out.length >= WRITING_TASK_LIMITS.evidencePassages) continue
    const [best] = evidenceForSection({ records: [record], sourceIds: [record.sourceId], focus, perSource: 1, maxPassages: 1 })
    const first = materialPassages(record)[0]
    const chosen = best ?? (first ? snapshotOf([record], first, first.text) : null)
    if (chosen) out.push({ ...chosen, text: clipAtWord(chosen.text, PLAN_SNAPSHOT_CHARS) })
  }
  return out
}

/** Zapis punog teksta pod id-om izvora iz rada (server ga vraća pod vlastitim id-om datoteke). */
export function recordForSource(record: EvidenceSourceRecord, sourceId: string): EvidenceSourceRecord {
  const printed = withPrintedPages(record)
  return {
    ...printed,
    sourceId,
    passages: printed.passages.map((passage) => ({ ...passage, sourceId, id: `${sourceId}#${passage.id}` })),
  }
}

/** Id-ovi planiranih izvora: zapis plana je id ili ključ iz konteksta ("I3", "[I3]") prema redu popisa izvora. */
export function plannedSourceIds(planned: readonly string[] | undefined, sourceIds: readonly string[]): string[] {
  return [...new Set((planned ?? []).map((item) => {
    const key = /^\[?I(\d+)\]?$/.exec(item.trim())
    return key ? sourceIds[Number(key[1]) - 1] ?? item.trim() : item.trim()
  }))]
}

/** Cilj, problem i hipoteze pozivaju se na nekoliko ranijih nalaza, a ne na građu cijelog rada. */
const GOAL_PASSAGES = 10
const GOAL_PER_SOURCE = 3

/**
 * Prikazi poglavlja raspoređeni po potpoglavljima: svaki ide onomu s čijim naslovom i sadržajem dijeli najviše riječi (naslov
 * vrijedi dvostruko), a uz jednak broj ranijemu. Isti raspored vide izbor odlomaka i uputa piscu, pa građa tablice stiže u dio
 * koji je piše (test engina 2026-12-22: granice Bradenove ljestvice stigle su u 3.1, a tablica se pisala u 3.2).
 */
export function visualsByPart(chapter: { visuals?: readonly string[]; subchapters?: ReadonlyArray<{ title: string; content?: string }> } | null | undefined): string[][] {
  const subs = chapter?.subchapters ?? []
  const out: string[][] = subs.map(() => [])
  if (!subs.length) return out
  const words = subs.map((sub) => ({ title: new Set(focusTokens(sub.title)), text: new Set(focusTokens(sub.content ?? '')) }))
  for (const visual of chapter?.visuals ?? []) {
    const tokens = [...new Set(focusTokens(visual))]
    const scores = words.map(({ title, text }) => tokens.reduce((sum, token) => sum + (title.has(token) ? 2 : text.has(token) ? 1 : 0), 0))
    const best = Math.max(...scores)
    if (best > 0) out[scores.indexOf(best)].push(visual)
  }
  return out
}

/** Natpisi tablica jednog potpoglavlja kao fokus izbora; bez njih undefined. */
export function tableFocus(visuals: readonly string[] | undefined): string | undefined {
  const tables = (visuals ?? []).filter((visual) => /^\s*tablic/i.test(visual)).map((visual) => visual.replace(/^\s*tablic\p{L}*[\s\d.:]*/iu, ''))
  return tables.length ? tables.join('. ') : undefined
}

/** Rezultati i Zaključak kojima plan ne dodjeljuje nijedan izvor: iznose vlastite podatke ili sud o onome što rad već nosi. */
export function ownMaterial(chapter: ReturnType<typeof planChapterFor>): boolean {
  return (chapter?.role === 'rezultati' || chapter?.role === 'zakljucak') && !chapter.sources?.length && !(chapter.subchapters ?? []).some((sub) => sub.sources?.length)
}

/**
 * Odlomci za poglavlje rada: fokus su potpoglavlja iz plana (naslov, sadržaj, planirani izvori), a bez njih naslov i plan
 * dijela; tema rada, istraživačko pitanje i upiti pretrage su okvir. Jedna funkcija za preglednik (autopilot) i
 * benchmark, da mjerenje vidi isto. `sourceIds` je redom popisa izvora, jer plan izvore imenuje ključem (I1, I2 ...).
 */
export function sectionEvidence(input: {
  records: readonly EvidenceSourceRecord[]
  sourceIds: Iterable<string>
  section: Pick<ManuscriptSectionV1, 'id' | 'title' | 'kind'>
  plan: AutopilotPlan | null | undefined
  workTitle?: string
  queries?: readonly string[]
  /** Naslov po id-u izvora (popis rada). */
  titles?: ReadonlyMap<string, string>
}): EvidenceSnapshot[] {
  if (!input.records.length) return []
  const chapter = planChapterFor(input.plan, input.section)
  const sourceIds = [...input.sourceIds]
  const role = chapter?.role
  // Odlomci tuđih radova uz vlastite rezultate čitali bi se kao građa, a zaključak ne uvodi nove izvore.
  if (ownMaterial(chapter)) return []
  const topic = input.workTitle
  const titlesOf = (ids: readonly string[]) => ids.map((id) => input.titles?.get(id) ?? '').join('. ')
  const planned = plannedSourceIds(chapter?.sources, sourceIds)
  const visuals = visualsByPart(chapter)
  const context = [input.section.title, input.workTitle, input.plan?.question, ...(input.queries ?? [])].filter(Boolean).join(' ')
  return evidenceForSection({
    records: input.records,
    sourceIds,
    focus: { title: input.section.title, text: chapter?.content, context, topic, role, sourceTitles: titlesOf(planned) },
    planned,
    ...(role === 'cilj' && !chapter?.subchapters?.length ? { maxPassages: GOAL_PASSAGES, perSource: GOAL_PER_SOURCE } : {}),
    withoutStudyMethod: chapter?.role === 'uvod' || chapter?.role === 'zakljucak',
    parts: chapter?.subchapters?.map((sub, index) => {
      const own = plannedSourceIds(sub.sources, sourceIds)
      return { title: sub.title, text: sub.content, context, topic, role, sourceTitles: titlesOf(own), planned: own, table: tableFocus(visuals[index]) }
    }),
  })
}
