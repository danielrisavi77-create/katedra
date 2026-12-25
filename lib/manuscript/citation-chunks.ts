/**
 * Provjera citata dugog poglavlja u dijelovima. Jedan poziv provjere ima ulaz ograničen na
 * TASK_INPUT_CAP (granica ulaza od 60000 znakova od odluke vlasnika 2026-12-12 umanjena za system, oko 58500,
 * s uputom i popisom izvora), a poglavlje
 * od 8000 i više riječi ima oko 56000 znakova. Poglavlje se zato dijeli na granicama odlomaka; svaki dio je zaseban
 * naplaćeni poziv provjere, a nalazi se spajaju deterministički u jedan CITATI:JSON blok koji
 * studio čita istim parserom kao i odgovor jednog poziva.
 *
 * Čisto i bez serverskih uvoza: dijele ga preglednik (autopilot u studiju), autopilot na serveru i
 * benchmark u načinu datoteka, pa svi dijele poglavlje na iste dijelove.
 */
import { AI_PROBLEMS, CITATION_JSON_CLOSE, CITATION_JSON_OPEN, extractCitationJson, relationForProblem } from './citation-check'

/**
 * Veličina dijela za provjeru citata prati izlaz, ne ulaz: model prije nalaza razmišlja razmjerno tekstu koji provjerava.
 * Proba 2026-12-25 (Haiku 5.5, nizak napor, granica 14.336 tokena): dio od 8.400 do 11.000 znakova trošio je 11.000 do 26.000
 * tokena i često ostao odrezan, a dio od 4.200 znakova 7.000 do 8.000. Uz dijelove od 5.000 znakova i građu punu propisa jedan je
 * dio od njih šest ipak ostao odrezan, a odrezan dio obara provjeru cijelog poglavlja. Granicu izlaza ne diže dnevni strop
 * rezervacije (output-cap.ts), pa je dio manji. Ukupno vrijeme i izlaz poglavlja ostaju približno isti.
 */
export const CITATION_SINGLE_MAX_CHARS = 5_000
/** Najveći dio duljeg poglavlja; ostatak upute do granice ulaza nosi građu citiranih izvora. */
export const CITATION_CHUNK_CHARS = 4_000

interface Span { start: number; end: number }

const PARAGRAPH_BREAK = /\r?\n[ \t]*(?:\r?\n[ \t]*)+/g
const SENTENCE_BREAK = /(?<=[.!?…]["”»)]?)\s+(?=[\p{Lu}„"“(\[])/gu

/** Dijelovi raspona [start, end) teksta između razdjelnika, bez praznih. */
function splitSpans(text: string, start: number, end: number, separator: RegExp): Span[] {
  const spans: Span[] = []
  const slice = text.slice(start, end)
  let last = 0
  for (const match of slice.matchAll(separator)) {
    const index = match.index ?? 0
    if (index > last) spans.push({ start: start + last, end: start + index })
    last = index + match[0].length
  }
  if (last < slice.length) spans.push({ start: start + last, end })
  return spans.filter((span) => text.slice(span.start, span.end).trim().length > 0)
}

/** Raspon dulji od `max` reže na zadnjem razmaku prije granice (ili tvrdo kad razmaka nema). */
function hardSplit(text: string, span: Span, max: number): Span[] {
  const out: Span[] = []
  let start = span.start
  while (span.end - start > max) {
    const window = text.slice(start, start + max)
    const space = window.search(/\s\S*$/)
    const cut = space > 0 ? start + space : start + max
    out.push({ start, end: cut })
    start = cut
    while (start < span.end && /\s/.test(text[start])) start += 1
  }
  if (start < span.end) out.push({ start, end: span.end })
  return out
}

/** Jedinice za pakiranje: odlomci; predug odlomak na rečenice; preduga rečenica na riječi. */
function units(text: string, max: number): Span[] {
  const out: Span[] = []
  for (const paragraph of splitSpans(text, 0, text.length, PARAGRAPH_BREAK)) {
    if (paragraph.end - paragraph.start <= max) { out.push(paragraph); continue }
    for (const sentence of splitSpans(text, paragraph.start, paragraph.end, SENTENCE_BREAK)) {
      if (sentence.end - sentence.start <= max) out.push(sentence)
      else out.push(...hardSplit(text, sentence, max))
    }
  }
  return out
}

/**
 * Dijelovi poglavlja za provjeru citata. Kratko poglavlje ostaje jedan dio, cijeli tekst kao i prije.
 * Dugo se pakira pohlepno po odlomcima do `chunk` znakova; svaki dio je doslovni podniz poglavlja
 * (isječak izvornog teksta s razdjelnicima među odlomcima), pa je i svaki citat iz dijela doslovno u poglavlju.
 */
export function citationCheckParts(text: string, options: { single?: number; chunk?: number } = {}): string[] {
  const single = options.single ?? CITATION_SINGLE_MAX_CHARS
  const chunk = options.chunk ?? CITATION_CHUNK_CHARS
  if (!Number.isFinite(chunk) || chunk < 1) throw new Error('citationCheckParts: neispravna veličina dijela')
  if (text.length <= single) return [text]
  const parts: string[] = []
  let current: Span | null = null
  for (const unit of units(text, chunk)) {
    if (current && unit.end - current.start <= chunk) { current = { start: current.start, end: unit.end }; continue }
    if (current) parts.push(text.slice(current.start, current.end))
    current = unit
  }
  if (current) parts.push(text.slice(current.start, current.end))
  return parts
}

export type CitationMergeResult =
  | { ok: true; raw: string; findings: number }
  | { ok: false; reason: string; part: number }

interface Row { quote: string; problem: string; note?: string; severity?: string; relation?: string; source?: string; oslonac?: string }

const dedupeKey = (row: Row) => `${row.problem}|${row.quote.replace(/\s+/g, ' ').trim().toLowerCase()}`

/**
 * Spaja odgovore provjere po dijelovima (redom dijelova) u jedan CITATI:JSON blok. Citat se ne mijenja
 * (ni skraćivanje ni spajanje preko dijelova), duplikati istog citata i problema ostaju jednom (prvi).
 * Nečitljiv odgovor bilo kojeg dijela obara spajanje: djelomična provjera nije "bez nalaza".
 */
export function mergeCitationCheckOutputs(outputs: readonly string[]): CitationMergeResult {
  const seen = new Set<string>()
  const findings: Row[] = []
  for (let index = 0; index < outputs.length; index += 1) {
    let data: unknown
    try { data = extractCitationJson(outputs[index]) } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : 'JSON nije čitljiv.', part: index + 1 }
    }
    const list = Array.isArray(data) ? data : data && typeof data === 'object' && Array.isArray((data as { findings?: unknown }).findings) ? (data as { findings: unknown[] }).findings : null
    if (!list) return { ok: false, reason: 'JSON nema popis nalaza.', part: index + 1 }
    let valid = 0
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      const value = item as Record<string, unknown>
      if (typeof value.quote !== 'string' || !value.quote.trim() || typeof value.problem !== 'string' || !AI_PROBLEMS.has(value.problem)) continue
      valid += 1
      const row: Row = { quote: value.quote, problem: value.problem }
      if (typeof value.note === 'string') row.note = value.note
      if (typeof value.severity === 'string') row.severity = value.severity
      // Odnos izvora prema tvrdnji (RP8) i ključ izvora prolaze spajanje; odnos po istom pravilu kao parser
      // (supports samo uz provjeri_stranicu), da spojeni blok ne nosi proturječan par.
      const relation = relationForProblem(value.problem, value.relation)
      if (relation) row.relation = relation
      if (typeof value.source === 'string') row.source = value.source
      // Bez oslonca popravak ne zna koji izvor nosi tvrdnju, pa bi u podijeljenom poglavlju uvijek ostala otvorena.
      if (typeof value.oslonac === 'string') row.oslonac = value.oslonac
      const key = dedupeKey(row)
      if (seen.has(key)) continue
      seen.add(key)
      findings.push(row)
    }
    if (list.length > 0 && valid === 0) return { ok: false, reason: 'Nalazi provjere nisu u očekivanom obliku.', part: index + 1 }
  }
  return { ok: true, raw: `${CITATION_JSON_OPEN}${JSON.stringify({ findings })}${CITATION_JSON_CLOSE}`, findings: findings.length }
}

/**
 * Provjera citata po dijelovima redom: `check` je jedan naplaćeni poziv provjere za tekst dijela.
 * Kratko poglavlje je jedan poziv i vraća izvorni odgovor nepromijenjen. Greška poziva (naplata,
 * prekid) prekida provjeru odmah, bez poziva za ostale dijelove.
 */
export async function checkCitationsInParts(chapterText: string, check: (partText: string, index: number, total: number) => Promise<string>, parts: readonly string[] = citationCheckParts(chapterText)): Promise<{ ok: true; raw: string } | { ok: false; reason: string; part: number }> {
  const outputs: string[] = []
  for (let index = 0; index < parts.length; index += 1) outputs.push(await check(parts[index], index, parts.length))
  if (outputs.length === 1) return { ok: true, raw: outputs[0] }
  const merged = mergeCitationCheckOutputs(outputs)
  return merged.ok ? { ok: true, raw: merged.raw } : merged
}
