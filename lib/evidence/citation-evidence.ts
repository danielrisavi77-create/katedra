// Građa za provjeru citata jednog poglavlja. Pisac u kasnijem poglavlju ponavlja primjer iz ranijeg (test engina
// 2026-12-22, francuski: "héliport" i "brunchs" u analizi), a odlomak s primjerom poslan je samo uz ranije poglavlje, pa
// ga je provjera prijavila kao nepotkrijepljen. Zato uz odlomke poglavlja idu i odlomci istih izvora iz ostalih poglavlja.
// Čisto; koriste ga preglednik, server i benchmark.
import type { EvidenceSnapshot } from '../manuscript/ai-task-contract'
import { WRITING_TASK_LIMITS } from '../manuscript/ai-task-contract'
import { CITATION_CHUNK_CHARS, CITATION_SINGLE_MAX_CHARS, citationCheckParts } from '../manuscript/citation-chunks'
import { citedSourceOrder } from '../manuscript/citation-check'
import type { ManuscriptSourceV1 } from '../manuscript/types'
import { claimNumbers, claimSentences, citingNames, numbersIn, orderForClaims } from './focus'
import { withPrintedPages } from './page-labels'
import { materialPassages } from './passages'
import { snapshotOf, SNAPSHOT_PASSAGE_CHARS } from './snapshot'
import { clipAtWord, tokenize } from './text'
import type { EvidencePassage, EvidenceSourceRecord } from './types'

const keyOf = (item: EvidenceSnapshot): string => `${item.sourceId}\n${item.pageLabel ?? ''}\n${item.passage}\n${item.text.slice(0, 60)}`

/** Uz jednu brojku koje nema u uređenim odlomcima (redak tablice): toliko susjednih zapisa čini čitljiv isječak. */
const RAW_NEIGHBOURS = 3
/** Najviše odlomaka s brojkama po izvoru, da jedan statistički odlomak teksta ne istisne ostale izvore. */
const NUMBER_PASSAGES_PER_SOURCE = 14

/** Isječak oko prve tražene brojke, kad odlomak ne stane cijel. */
function around(text: string, wanted: ReadonlySet<number>): string {
  if (text.length <= SNAPSHOT_PASSAGE_CHARS) return text
  const at = [...text.matchAll(/\d+(?:[.,]\d+)*/g)].find((match) => numbersIn(match[0]).some((value) => wanted.has(value)))?.index ?? 0
  const from = Math.max(0, at - SNAPSHOT_PASSAGE_CHARS / 2)
  return clipAtWord(from ? `… ${text.slice(text.indexOf(' ', from) + 1)}` : text, SNAPSHOT_PASSAGE_CHARS)
}

/**
 * Odlomci punog teksta u kojima stoje brojke iz teksta: za svaku rečenicu koja citira izvor i nosi brojku. Provjera je prije
 * vidjela samo odlomke poslane uz pisanje, pa je brojke koje u izvoru postoje prijavila kao nepotkrijepljene.
 */
export function numberEvidence(text: string, records: readonly EvidenceSourceRecord[], sources: readonly ManuscriptSourceV1[]): EvidenceSnapshot[] {
  const names = citingNames(sources)
  const out: EvidenceSnapshot[] = []
  for (const stored of records) {
    if (!sources.some((source) => source.id === stored.sourceId)) continue
    const record = withPrintedPages(stored)
    const material = materialPassages(record).map((passage) => ({ passage, numbers: new Set(numbersIn(passage.text)) }))
    let raw: typeof material | null = null
    const taken = new Set<EvidencePassage>()
    for (const sentence of claimSentences(text, names.get(record.sourceId) ?? '')) {
      const left = new Set(claimNumbers(sentence))
      const words = new Set(tokenize(sentence))
      const pick = (pool: typeof material): boolean => {
        const best = pool.map((item) => ({ ...item, hits: [...left].filter((value) => item.numbers.has(value)).length }))
          .filter((item) => item.hits > 0)
          .map((item) => ({ ...item, overlap: tokenize(item.passage.text).filter((token) => words.has(token)).length }))
          .sort((a, b) => b.hits - a.hits || b.overlap - a.overlap)[0]
        if (!best) return false
        const wanted = new Set(left)
        for (const value of best.numbers) left.delete(value)
        if (!taken.has(best.passage) && taken.size < NUMBER_PASSAGES_PER_SOURCE) { taken.add(best.passage); out.push(snapshotOf([record], best.passage, around(best.passage.text, wanted))) }
        return true
      }
      while (left.size && pick(material)) { /* svaka brojka traži svoj odlomak */ }
      if (!left.size) continue
      // Redci tablica i drugi zapisi izvan uređene građe: isječak iz susjednih zapisa.
      raw ??= record.passages.map((passage, at) => {
        const near = record.passages.slice(Math.max(0, at - RAW_NEIGHBOURS), at + RAW_NEIGHBOURS + 1).filter((item) => item.pageLabel === passage.pageLabel)
        return { passage: { ...passage, text: near.map((item) => item.text).join(' ') }, numbers: new Set(numbersIn(passage.text)) }
      })
      while (left.size && pick(raw)) { /* isto za sirove zapise */ }
    }
  }
  return out
}

/** Znakovi upute provjere za tekst i građu: granica ulaza bez pravila provjere i popisa ostalih izvora. */
const CHECK_ROOM_CHARS = 49_000
/** Redak izvora s izvatkom sažetka i lokator uz odlomak. */
const SOURCE_HEAD_CHARS = 900
const LOCATOR_CHARS = 40
/** Najviše dijelova na koje se poglavlje dijeli zbog građe: svaki je zaseban poziv provjere. */
const CHECK_PARTS_MAX = 2

/**
 * Dijelovi poglavlja za provjeru citata tako da uz svaki stane sva građa koju je pisac za njegove izvore dobio. Test engina
 * 2026-12-22 (sestrinstvo): uz cijelo poglavlje stala su 24 od 62 odlomka, pa je provjera prijavila kao nepotkrijepljene tvrdnje
 * koje u izvoru stoje. Kratko poglavlje s malo građe ostaje jedan poziv.
 */
export function citationParts(text: string, own: readonly EvidenceSnapshot[], sources: readonly ManuscriptSourceV1[], records: readonly EvidenceSourceRecord[] = []): string[] {
  const load = (part: string): number => {
    const cited = new Set(citedSourceOrder(part, sources).map((index) => sources[index].id))
    const seen = new Map([...numberEvidence(part, records.filter((record) => cited.has(record.sourceId)), sources), ...own].filter((item) => cited.has(item.sourceId)).map((item) => [keyOf(item), item]))
    return part.length + cited.size * SOURCE_HEAD_CHARS + [...seen.values()].reduce((sum, item) => sum + item.text.length + LOCATOR_CHARS, 0)
  }
  let parts = citationCheckParts(text)
  for (let count = parts.length + 1; count <= CHECK_PARTS_MAX && parts.some((part) => load(part) > CHECK_ROOM_CHARS); count += 1) {
    const size = Math.ceil((text.length / count) * 1.1)
    parts = citationCheckParts(text, { single: Math.min(size, CITATION_SINGLE_MAX_CHARS), chunk: Math.min(size, CITATION_CHUNK_CHARS) })
  }
  return parts
}

/**
 * Odlomci izvora koje tekst citira: iz ovog poglavlja (`own`) i iz ostalih poglavlja rada (`other`), svaki izvor redom
 * rečenica koje ga citiraju, naizmjence po izvoru, unutar granica zahtjeva. Bez prepoznatog citata ostaju odlomci poglavlja.
 * Uz `records` (puni tekst na uređaju) ulaze i odlomci u kojima stoje brojke iz teksta.
 */
export function citationEvidence(text: string, own: readonly EvidenceSnapshot[], other: readonly EvidenceSnapshot[], sources: readonly ManuscriptSourceV1[], records: readonly EvidenceSourceRecord[] = []): EvidenceSnapshot[] {
  const cited = citedSourceOrder(text, sources).map((index) => sources[index].id)
  const wanted = new Set(cited)
  const pool = new Map<string, EvidenceSnapshot>()
  const numbers = numberEvidence(text, records.filter((record) => wanted.has(record.sourceId)), sources)
  for (const item of [...numbers, ...own, ...other]) if (wanted.has(item.sourceId) && !pool.has(keyOf(item))) pool.set(keyOf(item), item)
  if (!pool.size) return [...own]
  // Što je pisac dobio i odlomci s brojkama iz teksta ulaze svi; odlomci ostalih poglavlja samo dok uputa ima mjesta (rez u uputi ne
  // zna što je pisac vidio, pa bi izbacio baš odlomak iz kojeg tvrdnja dolazi).
  const must = new Set([...numbers, ...own].filter((item) => wanted.has(item.sourceId)).map(keyOf))
  const room = Math.min(WRITING_TASK_LIMITS.evidenceChars, CHECK_ROOM_CHARS - text.length - cited.length * SOURCE_HEAD_CHARS)
  const ordered = orderForClaims(text, [...pool.values()], citingNames(sources))
  const queues = cited.map((id) => ordered.filter((item) => item.sourceId === id))
  const out: EvidenceSnapshot[] = []
  let used = 0
  for (const required of [true, false]) for (let round = 0; queues.some((queue) => round < queue.length); round += 1) {
    for (const queue of queues) {
      const item = queue[round]
      if (!item || must.has(keyOf(item)) !== required || out.length >= WRITING_TASK_LIMITS.evidencePassages) continue
      if (used + item.text.length + LOCATOR_CHARS > (required ? WRITING_TASK_LIMITS.evidenceChars : room)) continue
      used += item.text.length + LOCATOR_CHARS
      out.push(item)
    }
  }
  // Redoslijed i dalje slijedi rečenice koje izvor citiraju, naizmjence po izvoru.
  const turn = new Map(queues.flatMap((queue, source) => queue.map((item, at) => [item, at * queues.length + source] as const)))
  return out.sort((a, b) => (turn.get(a) ?? 0) - (turn.get(b) ?? 0))
}
