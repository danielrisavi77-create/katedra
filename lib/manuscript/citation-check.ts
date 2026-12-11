/**
 * Provjera citata po poglavlju (F5, korak 3). Dva sloja: deterministicko lokalno skeniranje teksta
 * (oznake, citati u tekstu naspram popisa izvora, brojke bez izvora) i AI provjera sadrzajne potpore
 * tvrdnje. Ovo je SADRZAJNA provjera: ne tvrdi nista o bibliografskoj mehanici ni obliku citata,
 * to je iskljucivo posao Lekte.
 */

import { citationLine, DOCTRINE_BY_AGENT, MARKERS, type DoctrineProfileHint } from '../agents/doctrine'
import type { ManuscriptSourceV1, ManuscriptV1 } from './types'

export type CitationProblem =
  | 'bez_izvora'
  | 'izvor_ne_podupire'
  | 'brojka_nije_u_izvoru'
  | 'provjeri_stranicu'
  | 'izvor_nije_na_popisu'
  /** Lokalno: oznaka koju je Katedra ostavila umjesto izmisljanja. */
  | 'oznaka'
  /** Lokalno: brojka ili postotak bez citata u blizini. */
  | 'brojka_bez_izvora'

export type CitationSeverity = 'kriticno' | 'vazno' | 'sitno'
export type CitationOrigin = 'local' | 'ai' | 'both'

export interface CitationFinding {
  id: string
  /** Tocna recenica iz teksta poglavlja (najvise 200 znakova). */
  quote: string
  problem: CitationProblem
  note: string
  severity: CitationSeverity
  origin: CitationOrigin
  /** Citat je pronadjen u tekstu poglavlja pa ga je moguce istaknuti. */
  located: boolean
}

export interface CitationCounts {
  total: number
  kriticno: number
  vazno: number
  sitno: number
  /** Koliko od nalaza su oznake (TREBA IZVOR, PROVJERI ...). */
  markers: number
}

export interface LocalCitationScan {
  findings: CitationFinding[]
  /** Izvori s popisa koje ovo poglavlje nigdje ne citira (informativno). */
  uncitedSources: string[]
  citationsInText: number
}

export const PROBLEM_LABEL: Record<CitationProblem, string> = {
  bez_izvora: 'Bez izvora',
  izvor_ne_podupire: 'Izvor ne podupire tvrdnju',
  brojka_nije_u_izvoru: 'Brojka nije u izvoru',
  provjeri_stranicu: 'Provjeri stranicu',
  izvor_nije_na_popisu: 'Izvor nije na popisu',
  oznaka: 'Oznaka u tekstu',
  brojka_bez_izvora: 'Brojka bez izvora',
}

export const SEVERITY_LABEL: Record<CitationSeverity, string> = { kriticno: 'Kritično', vazno: 'Važno', sitno: 'Sitno' }
const SEVERITY_RANK: Record<CitationSeverity, number> = { kriticno: 0, vazno: 1, sitno: 2 }
const AI_PROBLEMS = new Set<string>(['bez_izvora', 'izvor_ne_podupire', 'brojka_nije_u_izvoru', 'provjeri_stranicu', 'izvor_nije_na_popisu'])
const QUOTE_MAX = 200

export const MARKER_LIST = [MARKERS.needsSource, MARKERS.checkPage, MARKERS.checkArticle, MARKERS.checkGazette] as const
const MARKER_SEVERITY: Record<string, CitationSeverity> = {
  [MARKERS.needsSource]: 'vazno',
  [MARKERS.checkPage]: 'sitno',
  [MARKERS.checkArticle]: 'sitno',
  [MARKERS.checkGazette]: 'sitno',
}
const MARKER_NOTE: Record<string, string> = {
  [MARKERS.needsSource]: 'Tvrdnja čeka izvor. Dodaj izvor koji je doista imaš, ili je ukloni.',
  [MARKERS.checkPage]: 'Stranica nije potvrđena. Provjeri je u samom izvoru prije predaje.',
  [MARKERS.checkArticle]: 'Broj članka nije potvrđen. Provjeri ga u propisu prije predaje.',
  [MARKERS.checkGazette]: 'Broj Narodnih novina nije potvrđen. Provjeri ga prije predaje.',
}

const markerPattern = /\[(?:TREBA IZVOR|PROVJERI STR\.|PROVJERI ČL\.|PROVJERI NN BR\.)\]/g

/** Razdvaja tekst na dijelove: obicni tekst i oznake, za isticanje u sucelju. */
export function splitMarkers(text: string): Array<{ text: string; marker: boolean }> {
  const parts: Array<{ text: string; marker: boolean }> = []
  let last = 0
  for (const match of text.matchAll(markerPattern)) {
    const index = match.index ?? 0
    if (index > last) parts.push({ text: text.slice(last, index), marker: false })
    parts.push({ text: match[0], marker: true })
    last = index + match[0].length
  }
  if (last < text.length) parts.push({ text: text.slice(last), marker: false })
  return parts
}

function fold(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase()
}
function normalizeQuote(value: string): string { return fold(value).replace(/\s+/g, ' ').trim() }
function trimQuote(value: string): string {
  const clean = value.replace(/\s+/g, ' ').trim()
  return clean.length > QUOTE_MAX ? `${clean.slice(0, QUOTE_MAX - 1).trimEnd()}…` : clean
}

const ABBREVIATION = /(?:\b(?:str|br|npr|tzv|čl|god|usp|vol|izd|ur|prev|sl|tbl|op|cit|itd|itsl|dr|prof|sc|mr|tj|ibid|pp|st|stavak|al|et al)|\b\p{Lu})\.$/iu

/** Recenice s ocuvanim abrevijaturama i citatima ("str. 12", "J. Smith"). */
export function splitSentences(text: string): string[] {
  const rough = text.replace(/\s+/g, ' ').trim().split(/(?<=[.!?…])\s+(?=[\p{Lu}„"“(\[])/u)
  const merged: string[] = []
  for (const piece of rough) {
    const previous = merged[merged.length - 1]
    if (previous && ABBREVIATION.test(previous)) merged[merged.length - 1] = `${previous} ${piece}`
    else merged.push(piece)
  }
  return merged.filter((sentence) => sentence.trim().length > 0)
}

interface ParsedCitation { raw: string; kind: 'author-year' | 'numeric'; author?: string; year?: string; numbers?: number[] }

const YEAR = /(?:1[5-9]|20)\d{2}[a-z]?/
function parseAuthorYear(part: string): ParsedCitation | null {
  const cleaned = part.replace(/^\s*(?:usp\.|vidi|v\.|npr\.|cf\.)\s*/i, '').trim()
  const match = cleaned.match(new RegExp(`^(.*?)[,\\s]+(${YEAR.source})\\.?(?:\\s*[,:]\\s*.*)?$`, 'u'))
  if (!match) return null
  const author = match[1].replace(/\s+(?:et al\.?|i sur\.?|i dr\.?)$/i, '').trim()
  if (!author || !/\p{L}{2}/u.test(author) || /^\d/.test(author)) return null
  return { raw: part.trim(), kind: 'author-year', author, year: match[2].slice(0, 4) }
}

function parseNumbers(inner: string): number[] | null {
  if (!/^\d{1,3}(?:\s*[,;–-]\s*\d{1,3})*$/.test(inner.trim())) return null
  const numbers: number[] = []
  const tokens = inner.split(/[,;]/)
  for (const token of tokens) {
    const range = token.trim().match(/^(\d{1,3})\s*[–-]\s*(\d{1,3})$/)
    if (range) { for (let n = Number(range[1]); n <= Math.min(Number(range[2]), Number(range[1]) + 50); n += 1) numbers.push(n) }
    else if (/^\d{1,3}$/.test(token.trim())) numbers.push(Number(token.trim()))
  }
  return numbers.length ? numbers : null
}

function findCitations(sentence: string, allowParenNumbers: boolean): { citations: ParsedCitation[]; stripped: string } {
  const citations: ParsedCitation[] = []
  let stripped = sentence
  for (const match of sentence.matchAll(/\(([^()]{1,200})\)/g)) {
    const inner = match[1]
    const parts = inner.split(';')
    const parsed = parts.map(parseAuthorYear)
    if (parsed.every(Boolean)) { citations.push(...(parsed as ParsedCitation[])); stripped = stripped.replace(match[0], ' '); continue }
    const numbers = allowParenNumbers ? parseNumbers(inner) : null
    if (numbers) { citations.push({ raw: match[0], kind: 'numeric', numbers }); stripped = stripped.replace(match[0], ' ') }
  }
  for (const match of sentence.matchAll(/\[(\d{1,3}(?:\s*[,;–-]\s*\d{1,3})*)\]/g)) {
    const numbers = parseNumbers(match[1])
    if (numbers) { citations.push({ raw: match[0], kind: 'numeric', numbers }); stripped = stripped.replace(match[0], ' ') }
  }
  return { citations, stripped }
}

// Autor se traži u polju autora; naslov samo kad autor nije upisan (riječ iz naslova nije identitet autora).
function authorHaystack(source: ManuscriptSourceV1): string { return fold(source.authors?.trim() ? source.authors : source.title) }

function matchSource(citation: ParsedCitation, sources: ManuscriptSourceV1[]): { index: number; yearMismatch?: string } | null {
  if (citation.kind === 'numeric') return null
  const surnames = fold(citation.author ?? '').split(/[^\p{L}]+/u).filter((token) => token.length > 1 && !['i', 'et', 'al', 'and', 'te', 'sur', 'dr'].includes(token))
  if (!surnames.length) return null
  let mismatch: { index: number; yearMismatch: string } | null = null
  for (let index = 0; index < sources.length; index += 1) {
    const haystack = authorHaystack(sources[index])
    const hits = surnames.filter((surname) => new RegExp(`(?:^|[^\\p{L}])${surname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:[^\\p{L}]|$)`, 'u').test(haystack))
    if (hits.length === 0) continue
    const year = sources[index].year?.trim().slice(0, 4)
    if (!year || year === citation.year) return { index }
    mismatch = mismatch ?? { index, yearMismatch: year }
  }
  return mismatch
}

const STAT_NUMBER = /(?:\d+(?:[.,]\d+)?\s?(?:%|posto|postotn)|\d[\d.,\s]*\d?\s*(?:milijun|milijard|tisuć|eura|EUR|kuna|kn|€|\$)|\b\d{1,3}(?:\.\d{3})+\b|\b\d+,\d+\b|\b\d{2,}\b)/giu
function hasStatNumber(sentence: string): boolean {
  const cleaned = sentence.replace(markerPattern, ' ').replace(/\b(?:str|čl|br|odl)\.?\s*\d+(?:[–-]\d+)?/gi, ' ')
  const heading = /^\s*\d+(?:\.\d+)*\.?\s+\p{Lu}/u.test(cleaned) && cleaned.length < 80
  if (heading) return false
  for (const match of cleaned.matchAll(STAT_NUMBER)) {
    const token = match[0].trim()
    if (/^(?:1[5-9]|20)\d{2}$/.test(token)) continue
    return true
  }
  return false
}

let findingSeq = 0
function makeFinding(input: Omit<CitationFinding, 'id' | 'located'> & { located?: boolean }): CitationFinding {
  findingSeq += 1
  return { id: `cf-${findingSeq}`, located: input.located ?? true, ...input, quote: trimQuote(input.quote) }
}

function sourceLabel(source: ManuscriptSourceV1): string {
  const author = source.authors?.split(/[;,]/)[0]?.trim()
  return [author, source.year, source.title].filter(Boolean).join(', ') || source.title
}

/** Deterministicko lokalno skeniranje poglavlja. Ne zove model i ne mijenja tekst. */
export function scanChapterCitations(chapterText: string, sources: ManuscriptSourceV1[]): LocalCitationScan {
  const sentences = splitSentences(chapterText)
  const scanned = sentences.map((sentence) => ({ sentence, ...findCitations(sentence, false) }))
  const hasAuthorYear = scanned.some((item) => item.citations.some((citation) => citation.kind === 'author-year'))
  const parsed = hasAuthorYear ? scanned : sentences.map((sentence) => ({ sentence, ...findCitations(sentence, true) }))
  const findings: CitationFinding[] = []
  const cited = new Set<number>()
  let citationsInText = 0

  parsed.forEach((item, position) => {
    const { sentence, citations, stripped } = item
    for (const marker of new Set(sentence.match(markerPattern) ?? [])) {
      findings.push(makeFinding({ quote: sentence, problem: 'oznaka', note: MARKER_NOTE[marker], severity: MARKER_SEVERITY[marker], origin: 'local' }))
    }
    for (const citation of citations) {
      citationsInText += 1
      if (citation.kind === 'numeric') {
        for (const number of citation.numbers ?? []) {
          if (number >= 1 && number <= sources.length) cited.add(number - 1)
          else findings.push(makeFinding({ quote: sentence, problem: 'izvor_nije_na_popisu', note: `Citat ${citation.raw} upućuje na izvor br. ${number}, a na popisu izvora ih je ${sources.length}.`, severity: 'kriticno', origin: 'local' }))
        }
        continue
      }
      const match = matchSource(citation, sources)
      if (!match) findings.push(makeFinding({ quote: sentence, problem: 'izvor_nije_na_popisu', note: `Citat ${citation.raw} nema pripadajući izvor na popisu izvora ovog rada.`, severity: 'kriticno', origin: 'local' }))
      else {
        cited.add(match.index)
        if (match.yearMismatch) findings.push(makeFinding({ quote: sentence, problem: 'izvor_nije_na_popisu', note: `Citat ${citation.raw} navodi godinu ${citation.year}, a izvor na popisu je iz ${match.yearMismatch}. Provjeri na koji se izvor misli.`, severity: 'vazno', origin: 'local' }))
      }
    }
    if (hasStatNumber(stripped) && !sentence.match(markerPattern)) {
      const near = [parsed[position - 1], item, parsed[position + 1]].some((other) => other && other.citations.length > 0)
      if (!near) findings.push(makeFinding({ quote: sentence, problem: 'brojka_bez_izvora', note: 'Brojka ili postotak bez citata u blizini. Dodaj izvor u kojem ta brojka stvarno stoji ili je ukloni.', severity: 'vazno', origin: 'local' }))
    }
  })

  const uncitedSources = sources.map((source, index) => (cited.has(index) ? null : sourceLabel(source))).filter((label): label is string => Boolean(label))
  return { findings: mergeFindings(findings, []), uncitedSources, citationsInText }
}

const ORIGIN_JOIN = (a: CitationOrigin, b: CitationOrigin): CitationOrigin => (a === b ? a : 'both')

/** Spaja nalaze po citatu (recenici): najozbiljniji ostaje, biljeske se zbrajaju. */
export function mergeFindings(local: CitationFinding[], ai: CitationFinding[]): CitationFinding[] {
  const byQuote = new Map<string, CitationFinding>()
  for (const finding of [...local, ...ai]) {
    const key = normalizeQuote(finding.quote)
    const existing = byQuote.get(key)
    if (!existing) { byQuote.set(key, finding); continue }
    const lead = SEVERITY_RANK[finding.severity] < SEVERITY_RANK[existing.severity] ? finding : existing
    const other = lead === existing ? finding : existing
    const note = lead.note.includes(other.note) || other.note.trim() === '' ? lead.note : `${lead.note} ${other.note}`
    byQuote.set(key, { ...lead, note, origin: ORIGIN_JOIN(existing.origin, finding.origin), located: existing.located || finding.located })
  }
  const order = new Map<string, number>()
  Array.from(byQuote.keys()).forEach((key, index) => order.set(key, index))
  return Array.from(byQuote.entries())
    .sort(([keyA, a], [keyB, b]) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || (order.get(keyA) ?? 0) - (order.get(keyB) ?? 0))
    .map(([, finding]) => finding)
}

export function countFindings(findings: CitationFinding[]): CitationCounts {
  return {
    total: findings.length,
    kriticno: findings.filter((finding) => finding.severity === 'kriticno').length,
    vazno: findings.filter((finding) => finding.severity === 'vazno').length,
    sitno: findings.filter((finding) => finding.severity === 'sitno').length,
    markers: findings.filter((finding) => finding.problem === 'oznaka').length,
  }
}

export const CITATION_JSON_OPEN = '<!-- CITATI:JSON -->'
export const CITATION_JSON_CLOSE = '<!-- /CITATI:JSON -->'

/** Poruke za AI provjeru sadrzajne potpore citata u jednom poglavlju (capability contextual_ai). */
export function buildCitationCheckMessages({ manuscript, sectionId, chapterText, profile }: { manuscript: ManuscriptV1; sectionId: string; chapterText: string; profile?: DoctrineProfileHint | null }) {
  const section = manuscript.sections.find((item) => item.id === sectionId)
  if (!section) throw new Error('Aktivna sekcija ne postoji.')
  const sourceList = manuscript.sources.length
    ? manuscript.sources.map((source, index) => `${index + 1}. ${[source.authors, source.year && `(${source.year})`, source.title].filter(Boolean).join(' ')}${source.verified ? ' [korisnik provjerio]' : ' [neprovjereno]'}`).join('\n')
    : '- Nema dodanih izvora.'
  const prompt = [
    DOCTRINE_BY_AGENT.citation,
    '',
    `RAD: ${manuscript.title || 'rad bez konačnog naslova'}`,
    `POGLAVLJE: ${section.title}`,
    citationLine(profile ?? (manuscript.meta.citationStyle ? { citation: manuscript.meta.citationStyle } : null)),
    '',
    'POPIS IZVORA (jedini dopušteni izvori; nemaš pristup njihovu sadržaju, pa potporu procjenjuješ po onome što je u popisu i u tekstu):',
    sourceList,
    '',
    'TEKST POGLAVLJA:',
    chapterText,
    '',
    'ZADATAK:',
    'Prođi tekst rečenicu po rečenicu i izdvoji samo rečenice koje imaju problem s potporom: činjenična tvrdnja bez izvora, izvor koji tvrdnju ne podupire, brojka za koju ne možeš utvrditi da stoji u citiranom izvoru, stranica koju treba provjeriti, citat čiji izvor nije na popisu. Rečenice bez problema ne navodi. Ne dodaješ nove izvore i ne ispravljaš tekst.',
    'Ovo je sadržajna provjera potpore tvrdnje. Ne tvrdi ništa o ispravnosti bibliografske mehanike, oblika citata ni formata dokumenta; to provjerava Lekta.',
    '',
    `Vrati ISKLJUČIVO JSON blok između ${CITATION_JSON_OPEN} i ${CITATION_JSON_CLOSE}, bez ikakva drugog teksta, u obliku:`,
    CITATION_JSON_OPEN,
    '{"findings":[{"quote":"točna rečenica iz teksta, najviše 200 znakova","problem":"bez_izvora|izvor_ne_podupire|brojka_nije_u_izvoru|provjeri_stranicu|izvor_nije_na_popisu","note":"jedna kratka rečenica zašto i što student treba napraviti","severity":"kriticno|vazno|sitno"}]}',
    CITATION_JSON_CLOSE,
    'Ako nema nalaza, vrati {"findings":[]}. "quote" mora biti doslovno kopirana rečenica iz teksta poglavlja.',
  ].join('\n')
  return [{ role: 'user' as const, content: prompt }]
}

export type CitationParseResult = { ok: true; findings: CitationFinding[] } | { ok: false; reason: string }

function extractJson(raw: string): unknown {
  const start = raw.indexOf(CITATION_JSON_OPEN)
  const end = raw.indexOf(CITATION_JSON_CLOSE)
  if (start < 0 || end < 0 || end < start) throw new Error('Nema JSON bloka.')
  let body = raw.slice(start + CITATION_JSON_OPEN.length, end).trim()
  body = body.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  try { return JSON.parse(body) } catch {
    const object = body.match(/\{[\s\S]*\}|\[[\s\S]*\]/)
    if (!object) throw new Error('JSON nije čitljiv.')
    return JSON.parse(object[0].replace(/,(\s*[}\]])/g, '$1'))
  }
}

/** Tolerantno parsira odgovor modela. Nikad ne baca: neuspjeh je vidljiv rezultat. */
export function parseCitationCheckResponse(raw: string, chapterText: string): CitationParseResult {
  let data: unknown
  try { data = extractJson(raw) } catch (error) { return { ok: false, reason: error instanceof Error ? error.message : 'JSON nije čitljiv.' } }
  const list = Array.isArray(data) ? data : data && typeof data === 'object' && Array.isArray((data as { findings?: unknown }).findings) ? (data as { findings: unknown[] }).findings : null
  if (!list) return { ok: false, reason: 'JSON nema popis nalaza.' }
  const haystack = normalizeQuote(chapterText)
  const findings: CitationFinding[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const quote = typeof row.quote === 'string' ? row.quote.trim() : ''
    const problem = typeof row.problem === 'string' ? row.problem : ''
    if (!quote || !AI_PROBLEMS.has(problem)) continue
    const severity: CitationSeverity = row.severity === 'kriticno' || row.severity === 'vazno' || row.severity === 'sitno' ? row.severity : 'vazno'
    const note = typeof row.note === 'string' && row.note.trim() ? row.note.trim().slice(0, 400) : PROBLEM_LABEL[problem as CitationProblem]
    findings.push(makeFinding({ quote, problem: problem as CitationProblem, note, severity, origin: 'ai', located: haystack.includes(normalizeQuote(trimQuote(quote)).replace(/…$/, '')) }))
  }
  // Model je vratio nalaze, ali nijedan nije razumljiv: to nije "bez nalaza", nego neuspjela provjera.
  if (list.length > 0 && findings.length === 0) return { ok: false, reason: 'Nalazi provjere nisu u očekivanom obliku.' }
  return { ok: true, findings }
}

/** Jedna crta ispod poglavlja u traci: "Citati: 2 za provjeru". */
export function citationSummaryLine(input: { status: 'idle' | 'running' | 'done' | 'failed'; counts: CitationCounts; aiFailed?: boolean }): string {
  const { status, counts } = input
  if (status === 'idle') return ''
  if (status === 'running') return 'Citati: provjera u tijeku'
  const base = counts.total === 0 ? 'bez nalaza' : `${counts.total} za provjeru`
  return status === 'failed' || input.aiFailed ? `Citati: ${counts.total === 0 ? 'bez lokalnih nalaza' : `${counts.total} za provjeru`}, AI provjera nije uspjela` : `Citati: ${base}`
}
