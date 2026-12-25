// Drugi pogled na tvrdnje bez izvora. Provjera citata čita cijeli dio poglavlja i često kao "bez izvora" prijavi autorov
// zaključak iz upravo citiranih rečenica. Ovdje se prijavljene rečenice, svaka sa svojim odlomkom, pitaju još jednom: traži li
// rečenica vlastiti izvor. Nalaz nestaje samo uz izričit odgovor da ga ne traži; nečitljiv odgovor i neuspio poziv ostavljaju sve.
// Mjereno 2026-12-25 na tri probna rada (Haiku 5.5, nizak napor): od 69 pregleda takvih nalaza maknuto 37, a od 42 podmetnute
// tvrdnje bez izvora zadržane sve.
import { CITATION_JSON_CLOSE, CITATION_JSON_OPEN, extractCitationJson, parseCitationCheckResponse } from './citation-check'

export const CITATION_REVIEW_LIMITS = { sentences: 10, sentenceChars: 1_200, calls: 3, paragraphChars: 12_000 } as const

export interface CitationReviewRequest {
  /** Odlomci u kojima rečenice stoje, svaki u svom retku. */
  chapterText: string
  /** Prijavljene rečenice, doslovno iz odlomaka. */
  reviewSentences: string[]
}

interface Target { sentence: string; paragraph: string; quote: string }

const flat = (value: string): string => value.replace(/\s+/g, ' ').trim()

/** Tvrdnje bez izvora koje se pregledavaju. Nalaz s osloncem dobiva citat u popravku izvora, a oznaka [TREBA IZVOR] je već priznanje. */
function targets(raw: string, text: string): Target[] {
  const parsed = parseCitationCheckResponse(raw, text)
  if (!parsed.ok) return []
  const lines = text.split('\n')
  const out = new Map<string, Target>()
  for (const finding of parsed.findings) {
    const sentence = finding.sentence
    if (finding.problem !== 'bez_izvora' || finding.supportKey || !sentence || out.has(sentence)) continue
    if (/\[TREBA IZVOR\]/i.test(sentence) || sentence.length > CITATION_REVIEW_LIMITS.sentenceChars) continue
    const homes = lines.filter((line) => line.includes(sentence))
    if (homes.length === 1 && homes[0].length <= CITATION_REVIEW_LIMITS.paragraphChars) out.set(sentence, { sentence, paragraph: homes[0], quote: flat(finding.quote) })
  }
  return [...out.values()]
}

/** Zahtjevi redom rečenica: do deset rečenica, a isti odlomak ide jednom. */
function batches(list: readonly Target[]): Target[][] {
  const out: Target[][] = []
  for (const target of list) {
    const last = out.at(-1)
    const chars = last ? [...new Set([...last, target].map((item) => item.paragraph))].join('').length : Infinity
    if (last && last.length < CITATION_REVIEW_LIMITS.sentences && chars <= CITATION_REVIEW_LIMITS.paragraphChars) last.push(target)
    else if (out.length < CITATION_REVIEW_LIMITS.calls) out.push([target])
    else break
  }
  return out
}

/** Redni brojevi (od 1) rečenica za koje odgovor izričito kaže da izvor ne traže. */
export function parseCitationReview(raw: string, count: number): Set<number> {
  const dismissed = new Set<number>()
  try {
    const data = JSON.parse(/\{[\s\S]*\}/.exec(raw)?.[0] ?? '') as { ocjene?: unknown }
    if (!Array.isArray(data.ocjene)) return dismissed
    const kept = new Set<number>()
    for (const item of data.ocjene as Array<{ n?: unknown; izvor?: unknown } | null>) {
      const n = item?.n
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > count) continue
      if (item?.izvor === 'nije_potreban') dismissed.add(n)
      else kept.add(n)
    }
    // Dvije suprotne ocjene iste rečenice: nalaz ostaje.
    for (const n of kept) dismissed.delete(n)
  } catch { dismissed.clear() }
  return dismissed
}

const NUMBER = /\d+(?:[.,]\d+)*/g
const LABEL = /(?<!\p{L})(?:tablic|dijagram|grafikon|slik|shem|prilog|potpoglavlj|poglavlj)\p{L}*\s+\d+(?:\.\d+)*/giu

/** Brojka koje nema nigdje drugdje u poglavlju je nov podatak: takav nalaz ne miče ni izričit odgovor. */
function bringsNumber(sentence: string, text: string): boolean {
  const rest = new Set(text.replace(sentence, ' ').match(NUMBER) ?? [])
  return (sentence.replace(LABEL, ' ').match(NUMBER) ?? []).some((number) => !rest.has(number))
}

/**
 * Odgovor provjere citata bez nalaza koji to nisu. `ask` je jedan poziv iste provjere (citation_check) s rečenicama za pregled.
 * Pregled je dodatak dovršenoj provjeri, pa njegova greška nikad ne ruši provjeru; prekid provjerava pozivatelj.
 */
export async function reviewCitationCheck(raw: string, text: string, ask: (request: CitationReviewRequest, index: number) => Promise<string>): Promise<string> {
  const dismissed = new Set<string>()
  for (const [index, batch] of batches(targets(raw, text)).entries()) {
    let answer: string
    try { answer = await ask({ chapterText: [...new Set(batch.map((item) => item.paragraph))].join('\n\n'), reviewSentences: batch.map((item) => item.sentence) }, index) } catch { break }
    for (const n of parseCitationReview(answer, batch.length)) if (!bringsNumber(batch[n - 1].sentence, text)) dismissed.add(batch[n - 1].quote)
  }
  if (!dismissed.size) return raw
  const data = extractCitationJson(raw)
  const rows = (Array.isArray(data) ? data : (data as { findings: unknown[] }).findings) as Array<{ quote?: unknown; problem?: unknown } | null>
  const findings = rows.filter((row) => !(row?.problem === 'bez_izvora' && typeof row.quote === 'string' && dismissed.has(flat(row.quote))))
  return `${CITATION_JSON_OPEN}${JSON.stringify({ findings })}${CITATION_JSON_CLOSE}`
}
