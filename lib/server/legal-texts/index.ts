// Službeni tekst članaka pravnih izvora kao građa u uputi modelu (samo server). Izvor teksta je snimka
// eu-treaties-hr-2016.json koju generira scripts/legal-texts/eu-treaties.mjs iz službenog XHTML-a Ureda za
// publikacije (Cellar), s podrijetlom (poveznica, verzija, datum preuzimanja, uvjeti ponovne uporabe). Tekst se
// nikad ne piše rukom ni po sjećanju; akt bez snimke ne dobiva odlomke (model tada ne tvrdi što članak kaže).
//
// Odlomak ima lokator "čl. N" (pageKind `article`), pa ga model citira člankom, a provjera citata uspoređuje
// tvrdnju s tekstom članka. Dug stavak dijeli se na granici rečenice da stane u izvadak odlomka upute.
import { legalActOf, type LegalSourceLike } from '../../academic/legal-source'
import type { EvidenceSnapshot } from '../../manuscript/ai-task-contract'
import { rankPassages } from '../../evidence/rank'
import { foldDiacritics, tokenize } from '../../evidence/text'
import snapshot from './eu-treaties-hr-2016.json'

export interface LegalTextParagraph { n: number | null; text: string }
export interface LegalTextArticle { number: number; former?: string; paragraphs: LegalTextParagraph[] }
export interface LegalTextAct {
  celex: string
  key: string
  title: string
  language: string
  version: string
  manifestation: string | null
  sourceUrl: string
  eurlexUrl: string
  obtainedAt: string
  licence: string
  attribution: string
  articles: LegalTextArticle[]
}

export const LEGAL_TEXTS: readonly LegalTextAct[] = (snapshot as { acts: LegalTextAct[] }).acts

/** Najviše znakova u jednom odlomku (izvadak odlomka u uputi je 700 znakova, source-context PASSAGE_QUOTE_CHARS). */
export const LEGAL_PASSAGE_CHARS = 650
/** Najviše odlomaka službenog teksta po zadatku pisanja kad dio nije pravno težak (rangirani po dijelu). */
export const LEGAL_PASSAGES_MAX = 4
/** Najviše odlomaka kad je dio pravna analiza (plan ili fokus imenuje više članaka ili odlučivanje). */
export const LEGAL_PASSAGES_HEAVY_MAX = 12
/** Najviše članaka po zadatku pisanja (običan, pravno težak dio). */
export const LEGAL_ARTICLES_MAX = 4
export const LEGAL_ARTICLES_HEAVY_MAX = 8
/** Najviše odlomaka članaka koje poglavlje citira (provjera citata); svaki citirani članak dobiva prvi odlomak prije ostalih. */
export const LEGAL_CITED_MAX = 40

export function legalTextFor(source: LegalSourceLike): LegalTextAct | null {
  const act = legalActOf(source)
  return act?.celex ? LEGAL_TEXTS.find((item) => item.celex === act.celex) ?? null : null
}

/** Stavak u dijelove do `max` znakova, na granici rečenice (rečenica dulja od granice ostaje cijela). */
export function chunkParagraph(text: string, max: number = LEGAL_PASSAGE_CHARS): string[] {
  if (text.length <= max) return [text]
  const sentences = text.split(/(?<=[.;:])\s+(?=[\p{Lu}(\d—–-])/u)
  const out: string[] = []
  let current = ''
  for (const sentence of sentences) {
    if (current && current.length + 1 + sentence.length > max) { out.push(current); current = sentence }
    else current = current ? `${current} ${sentence}` : sentence
  }
  if (current) out.push(current)
  return out
}

/** Članci koje izvadak izvora navodi kao relevantne za temu (primary.ts: "Relevantni članci za temu: 18, 21, ..."). */
function abstractArticles(abstract: string | undefined): number[] {
  const match = /Relevantni članci za temu:\s*([\d,\s]+)/.exec(abstract ?? '')
  return match ? match[1].split(',').map((item) => Number(item.trim())).filter((n) => Number.isInteger(n) && n > 0) : []
}

/** Popis brojeva iza "čl." počevši od `from`: "24", "24. st. 2", "24, 31 i 42", "24. st. 1. i 31". */
function articleList(text: string, from: number): { numbers: number[]; end: number } {
  const numbers: number[] = []
  const item = /\s*(\d{1,3})(?:\.?\s*(?:st|t)\.\s*\d+\.?)*/y
  const separator = /\s*(?:,|;|\bi\b|\bte\b)\s*(?=\d)/y
  let at = from
  for (;;) {
    item.lastIndex = at
    const found = item.exec(text)
    if (!found) break
    numbers.push(Number(found[1]))
    at = item.lastIndex
    separator.lastIndex = at
    const sep = separator.exec(text)
    if (!sep) break
    at = separator.lastIndex
  }
  return { numbers, end: at }
}

/**
 * Članci koje tekst citira uz ključ akta: (UEU, 2016: čl. 24), (UEU, čl. 24. st. 2), UEU (2016: čl. 31),
 * "čl. 24, 31 i 42 UEU", "čl. 40. UEU i čl. 275. st. 2. UFEU". Lokator bez ključa akta se ne broji (nejasan akt).
 */
export function citedArticles(text: string, key: string): number[] {
  const out = new Set<number>()
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const before = new RegExp(`(?<![\\p{L}])${escaped}(?![\\p{L}])[\\s,(]*(?:\\d{4}[a-z]?)?[\\s:,)]*$`, 'u')
  const after = new RegExp(`^\\.?\\s*${escaped}(?![\\p{L}])`, 'u')
  for (const match of text.matchAll(/(?:čl\.|članc[a-zčćšđž]*)\s*(?=\d)/giu)) {
    const start = match.index + match[0].length
    const { numbers, end } = articleList(text, start)
    if (!numbers.length) continue
    if (before.test(text.slice(Math.max(0, match.index - 40), match.index)) || after.test(text.slice(end, end + 12))) numbers.forEach((n) => out.add(n))
  }
  return [...out]
}

/** Članci koje tekst imenuje ("čl. 24, 31 i 42"), bez obzira na akt: samo za plan i fokus dijela, nikad za provjeru citata. */
export function namedArticles(text: string): number[] {
  const out = new Set<number>()
  for (const match of text.matchAll(/(?:čl\.|članc[a-zčćšđž]*)\s*(?=\d)/giu)) articleList(text, match.index + match[0].length).numbers.forEach((n) => out.add(n))
  return [...out]
}

/** Teme dijela koje određuju članke ugovora neovisno o broju u planu (ključ akta -> uzorak na tekstu bez dijakritika). */
const TOPIC_ARTICLES: Readonly<Record<string, ReadonlyArray<readonly [RegExp, readonly number[]]>>> = {
  UEU: [
    [/zvsp|zajednick\w* vanjsk\w* i sigurnosn|csdp|cfsp/, [24, 31, 42]],
    [/jednoglas|konsenz|\bveto|glasovan|kvalificiran|vecinsk|suzdrz|odlucivan|donosenje odluk/, [31, 24]],
    [/zsop|obran|vojn|pesco|strukturirana suradnj|oruzan|misij|vojnih sposobnosti|uzajamn|solidarnost/, [42, 43, 44, 45, 46]],
    [/visok\w* predstavnik|esvd|sluzb\w* za vanjsko|diplomats/, [27, 18]],
    [/europsk\w* vijec|predsjedanj|predsjednik\w* europskog/, [15, 22, 26]],
    [/vijec|ministar/, [16, 24, 26, 31]],
    [/komisij/, [17, 22]],
    [/parlament|savjetovan/, [14, 36]],
    [/strategij|nacel|opci cilj|vanjsko djelovanje|vanjsk\w* politik/, [21, 22]],
    [/sankcij|restriktivn/, [29, 31]],
    [/sud eu|sudski|nadleznost suda|pravn\w* izdvojen/, [24]],
  ],
  UFEU: [
    [/sankcij|restriktivn|mjer\w* prema/, [215]],
    [/sporazum|pregovor|medunarodn/, [218]],
    [/solidarn|terorist|katastrof/, [222]],
    [/zajednicka trgovinsk/, [207]],
    [/razvojn|humanitarn/, [208, 214]],
  ],
}

function topicArticles(key: string, text: string): { articles: number[]; hits: number } {
  const folded = foldDiacritics(text)
  const articles: number[] = []
  let hits = 0
  for (const [pattern, list] of TOPIC_ARTICLES[key] ?? []) if (pattern.test(folded)) { articles.push(...list); hits += 1 }
  return { articles, hits }
}

interface Candidate { snapshot: EvidenceSnapshot; article: number }

function candidatesOf(sourceId: string, act: LegalTextAct): Candidate[] {
  const out: Candidate[] = []
  let passage = 0
  for (const article of act.articles) {
    for (const paragraph of article.paragraphs) {
      for (const text of chunkParagraph(paragraph.text)) {
        passage += 1
        out.push({ article: article.number, snapshot: { sourceId, pageLabel: String(article.number), pageKind: 'article', passage, text } })
      }
    }
  }
  return out
}

export interface LegalEvidenceInput {
  sources: ReadonlyArray<LegalSourceLike & { id: string; abstract?: string }>
  /** Tekst poglavlja iz plana i naslova rada za rangiranje članaka (drugi prioritet). */
  query: string
  /** Naslov i sadržaj dijela koji se piše (prvi prioritet; članci koje imenuje i teme dijela idu prvi). */
  focus?: string
  /** Tekst poglavlja (provjera citata): odlomci članaka koje citira idu prvi. */
  cited?: string
  max?: number
}

/** Poredak odlomaka kružno po člancima: prvi odlomak svakog članka prije drugih, da proračun ne izbaci cijele članke. */
function roundRobin<T>(groups: readonly (readonly T[])[]): T[] {
  const out: T[] = []
  for (let round = 0; groups.some((group) => group.length > round); round += 1) for (const group of groups) if (group.length > round) out.push(group[round])
  return out
}

/** Članci citirani u tekstu koji nisu u snimci akta ("nije u građi"), po aktu s poznatom snimkom. */
export function legalMissingArticles(sources: LegalEvidenceInput['sources'], text: string): Array<{ key: string; missing: number[] }> {
  const out: Array<{ key: string; missing: number[] }> = []
  for (const source of sources) {
    const act = legalTextFor(source)
    if (!act || out.some((item) => item.key === act.key)) continue
    const have = new Set(act.articles.map((article) => article.number))
    const missing = citedArticles(text, act.key).filter((n) => !have.has(n))
    if (missing.length) out.push({ key: act.key, missing: missing.sort((a, b) => a - b) })
  }
  return out
}

/** Bilješka za provjeru citata: citirani članak izvan snimke ne smije šutke nestati. */
export function legalMissingNote(missing: ReadonlyArray<{ key: string; missing: number[] }>): string {
  if (!missing.length) return ''
  return `Službeni tekst nije u građi za: ${missing.map((item) => `${item.key} čl. ${item.missing.join(', ')}`).join('; ')}. Tvrdnju o sadržaju tih članaka ne procjenjuj (relation unknown) i ne potvrđuj iz sjećanja.`
}

/**
 * Odlomci službenog teksta za izvore s poznatim aktom u snimci.
 * Provjera citata: svi odlomci svakog članka koji tekst citira uz ključ akta, kružno po člancima (do LEGAL_CITED_MAX),
 * neovisno o odabiru za pisanje.
 * Pisanje: članci po prioritetu (1. imenovani ili tematski u fokusu dijela, 2. imenovani ili tematski u planu poglavlja,
 * 3. članci koje izvor navodi za temu, 4. ostali po BM25), najviše LEGAL_ARTICLES_MAX članaka i LEGAL_PASSAGES_MAX odlomaka;
 * pravno težak dio (fokus ili plan imenuje barem tri članka) do LEGAL_ARTICLES_HEAVY_MAX i LEGAL_PASSAGES_HEAVY_MAX.
 * Izvor bez snimke ne daje ništa.
 */
export function legalEvidence(input: LegalEvidenceInput): EvidenceSnapshot[] {
  const perSource: EvidenceSnapshot[][] = []
  for (const source of input.sources) {
    const act = legalTextFor(source)
    if (!act) continue
    const all = candidatesOf(source.id, act)
    if (input.cited !== undefined) {
      const byArticle = citedArticles(input.cited, act.key).map((n) => all.filter((item) => item.article === n).map((item) => item.snapshot)).filter((group) => group.length)
      perSource.push(roundRobin(byArticle))
      continue
    }
    const have = new Set(act.articles.map((article) => article.number))
    const focus = input.focus ?? ''
    const tierOf = new Map<number, number>()
    const mark = (articles: readonly number[], tier: number) => { for (const n of articles) if (have.has(n) && !tierOf.has(n)) tierOf.set(n, tier) }
    const focusTopics = topicArticles(act.key, focus)
    const named = new Set([...namedArticles(focus), ...namedArticles(input.query)].filter((n) => have.has(n)))
    mark([...namedArticles(focus), ...focusTopics.articles], 1)
    mark([...namedArticles(input.query), ...topicArticles(act.key, input.query).articles], 2)
    mark(abstractArticles(source.abstract), 3)
    // Pravna analiza: plan ili fokus izričito imenuje barem dva članka ili fokus dotiče barem dvije teme ugovora.
    const heavy = named.size >= 2 || focusTopics.hits >= 2
    const maxArticles = heavy ? LEGAL_ARTICLES_HEAVY_MAX : LEGAL_ARTICLES_MAX
    const maxPassages = input.max ?? (heavy ? LEGAL_PASSAGES_HEAVY_MAX : LEGAL_PASSAGES_MAX)
    const query = tokenize(`${focus} ${input.query}`)
    if (!query.length) continue
    const ranked = rankPassages(query, all.map((item, index) => ({ id: String(index).padStart(6, '0'), sourceId: item.snapshot.sourceId, pageLabel: item.snapshot.pageLabel, pageKind: 'none' as const, passage: item.snapshot.passage, text: item.snapshot.text, charStart: 0, charEnd: 0 })))
    const rank = new Map(ranked.map((item, position) => [Number(item.passage.id), position]))
    // Članci redom: prioritet, pa najbolji odlomak članka u BM25 rangu; članak bez ikakva pogotka i bez prioriteta otpada.
    const best = new Map<number, number>()
    all.forEach((item, index) => { const position = rank.get(index); if (position !== undefined && position < (best.get(item.article) ?? Infinity)) best.set(item.article, position) })
    const articles = [...new Set(all.map((item) => item.article))]
      .filter((n) => tierOf.has(n) || best.has(n))
      .sort((a, b) => (tierOf.get(a) ?? 4) - (tierOf.get(b) ?? 4) || (best.get(a) ?? Infinity) - (best.get(b) ?? Infinity) || a - b)
      .slice(0, maxArticles)
    const groups = articles.map((n) => all
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => item.article === n)
      .sort((a, b) => (rank.get(a.index) ?? Infinity) - (rank.get(b.index) ?? Infinity) || a.index - b.index)
      .slice(0, heavy && (tierOf.get(n) ?? 4) <= 2 ? 2 : 1)
      .map(({ item }) => item.snapshot))
    perSource.push(roundRobin(groups).slice(0, maxPassages))
  }
  const out = roundRobin(perSource)
  return input.cited !== undefined ? out.slice(0, input.max ?? LEGAL_CITED_MAX) : out
}
