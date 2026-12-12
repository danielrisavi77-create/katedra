// Web pretraga izvora u datoteke-nacinu benchmarka (zadatak source_web_search iz produkcije).
// Produkcija: Anthropic API alat `web_search` (max_uses 5), a Katedra iz odgovora uzima samo kandidate cija je poveznica medu
// stvarnim rezultatima alata (lib/server/sources/web-search.ts, validateWebSearchAnswer). U benchmarku pretragu radi agent petlje
// (model claude-haiku-5-5 po routeru) PRETPLATNICKIM alatom WebSearch, pa rezultate pretrage ne vidi API nego ih agent upisuje u
// odgovor u jednostavnom formatu (dolje). Parsirani REZULTAT blokovi igraju ulogu blokova web_search_tool_result: kandidat bez
// poveznice medu njima se odbacuje istom produkcijskom provjerom. Provjera je jednako dobra koliko je agent vjeran pri prepisu
// rezultata (nema potpisa providera); zato izvjesce nosi oznaku nacina (WEB_SEARCH_MODE_LABEL).
import { cleanWebText, WEB_HIT_LIMITS, webUrl, webUrlKey, type WebSearchAnswer } from '../../manuscript/source-web'
import {
  buildWebSearchPrompt, validateWebSearchAnswer, WEB_SEARCH_MAX_USES, type WebSearchPromptInput, type WebSearchResultRecord,
} from '../../server/sources/web-search'

export const WEB_STEP = 'web-pretraga'
/** Datoteka nosi rezultate pretrage i JSON kandidata (oko 10 rezultata po upitu), pa je granica veca od API-jeve (4096). */
export const WEB_FILE_MAX_OUTPUT_TOKENS = 8_000

/** Oznaka u izvjescu: pretraga NIJE ista kao produkcijska. */
export const WEB_SEARCH_MODE_LABEL = 'Web pretraga u benchmarku ide kroz pretplatnički alat WebSearch agenta petlje (model claude-haiku-5-5), NE kroz API alat web_search: nema max_uses, blocked_domains ni user_location na razini alata (blokirane domene i provjera poveznica primjenjuju se nakon odgovora), a rezultate pretrage upisuje agent.'

export const WEB_FILE_FORMAT = [
  'UPIT: <upit koji si poslao alatu WebSearch>        (jedan redak po pretrazi, najviše 5)',
  'REZULTAT: <poveznica TOČNO kako ju je vratila pretraga>',
  'NASLOV: <naslov rezultata kako ga je vratila pretraga>',
  'ISJECAK: <isječak ili početak teksta, jedan redak>',
  '(REZULTAT, NASLOV i ISJECAK se ponavljaju za svaki rezultat svake pretrage)',
  'KANDIDATI:',
  '{"kandidati":[{"url":"...","naslov":"...","autori":["Prezime, Ime"],"godina":2020,"izvor":"časopis ili izdavač","doi":null,"jezik":"hr","vrsta":"clanak","zasto":"..."}]}',
].join('\n')

/** Uputa agentu petlje; ide ispred produkcijske upute i u pitanjima formata ima prednost nad njom. */
export const WEB_FILE_INSTRUCTIONS = [
  'NAČIN DATOTEKE (benchmark): ovaj korak traži STVARNU web pretragu. Odgovaraš samo ako si agent za model iz polja "model" ovog zahtjeva.',
  `1. Izvedi najviše ${WEB_SEARCH_MAX_USES} pretraga svojim alatom WebSearch (po jedan upit po pozivu). Ne koristi WebFetch, ne otvaraj stranice, ne pretražuj izvan WebSearch alata i ne nadomještaj rezultate znanjem iz sjećanja. Ne koristi nijedan alat s imenom koje počinje s mcp__remote-devices__.`,
  '2. Odgovor je JEDNA tekstualna datoteka u ovom formatu (kodiranje UTF-8, bez ograde ```):',
  WEB_FILE_FORMAT,
  '3. Za SVAKI rezultat koji ti WebSearch vrati upiši blok REZULTAT/NASLOV/ISJECAK. Poveznicu prepiši znak po znak kako ju je vratila pretraga; nikad je ne sastavljaj, ne skraćuj i ne popravljaj. Rezultate koje alat nije vratio ne upisuj.',
  '4. Pod KANDIDATI: daj JSON kao što traži produkcijska uputa niže (najviše 12 kandidata), a "url" svakog kandidata mora biti doslovno jedan od upisanih REZULTAT URL-ova. Kandidat bez takve poveznice se odbacuje. Tu uputu o JSON-u čitaj kao opis sadržaja nakon retka KANDIDATI:; zadnji redak produkcijske upute ("ISKLJUČIVO JSON-om") ovdje zamjenjuje format iz točke 2.',
  '5. Pretražuj prema pravilima produkcijske upute niže (hrvatska literatura prvo, pojmovi na hrvatskom i engleskom, bez enciklopedija, blogova i seminarskih stranica).',
  '=== PRODUKCIJSKA UPUTA ===',
].join('\n')

export interface WebFilePrompt { system: string; messages: Array<{ role: 'user'; content: string }>; maxOutputTokens: number }

export function buildWebSearchFilePrompt(input: WebSearchPromptInput): WebFilePrompt {
  const prompt = buildWebSearchPrompt(input)
  return { system: `${WEB_FILE_INSTRUCTIONS}\n${prompt.system}`, messages: prompt.messages, maxOutputTokens: WEB_FILE_MAX_OUTPUT_TOKENS }
}

export interface ParsedWebFile {
  queries: string[]
  /** Rezultati pretrage po kljucu poveznice (webUrlKey), kao collector.results() u produkciji. */
  results: Map<string, WebSearchResultRecord>
  /** Tekst nakon retka KANDIDATI: (JSON kandidata); prazno kad retka nema. */
  candidatesText: string
  /** Blokovi REZULTAT s neispravnom poveznicom (ne ulaze medu rezultate). */
  malformed: number
}

const MARK = /^\s*(UPIT|REZULTAT|NASLOV|ISJECAK|ISJEČAK|KANDIDATI)\s*:\s*(.*)$/i

export function parseWebSearchFile(text: string): ParsedWebFile {
  const queries: string[] = []
  const results = new Map<string, WebSearchResultRecord>()
  let malformed = 0
  let current: { url: string; title: string } | null = null
  const flush = () => {
    if (!current) return
    const key = webUrlKey(current.url)
    const url = webUrl(current.url)
    if (!key || !url) malformed += 1
    else if (!results.has(key)) results.set(key, { url, title: cleanWebText(current.title, WEB_HIT_LIMITS.titleChars), pageAge: null })
    current = null
  }
  const lines = text.replace(/\r/g, '').split('\n')
  let candidatesAt = -1
  for (let i = 0; i < lines.length; i += 1) {
    const m = MARK.exec(lines[i])
    if (!m) continue
    const kind = m[1].toUpperCase()
    if (kind === 'KANDIDATI') { flush(); candidatesAt = i; break }
    if (kind === 'UPIT') { flush(); const q = m[2].replace(/\s+/g, ' ').trim().slice(0, WEB_HIT_LIMITS.queryChars); if (q) queries.push(q) }
    else if (kind === 'REZULTAT') { flush(); current = { url: m[2].trim(), title: '' } }
    else if (kind === 'NASLOV' && current) current.title = m[2]
  }
  if (candidatesAt < 0) flush()
  const candidatesText = candidatesAt < 0 ? '' : [lines[candidatesAt].replace(/^\s*KANDIDATI\s*:\s*/i, ''), ...lines.slice(candidatesAt + 1)].join('\n').trim()
  return { queries, results, candidatesText, malformed }
}

export interface WebFileAnswer extends WebSearchAnswer {
  /** Rezultata pretrage koje je agent upisao (jedinstvene poveznice). */
  resultCount: number
  /** Upita preko granice max_uses (alat ih u produkciji ne bi dopustio); izvjesce ih navodi. */
  overLimit: number
  malformed: number
}

/** Isto kao webSearchAnswer u produkciji: samo kandidati cija je poveznica medu rezultatima i domena nije blokirana. */
export function webAnswerFromFile(text: string, now: Date = new Date()): WebFileAnswer {
  const parsed = parseWebSearchFile(text)
  const { hits, rejected } = validateWebSearchAnswer(parsed.candidatesText, parsed.results, now)
  return {
    hits, rejected, searches: Math.min(parsed.queries.length, WEB_SEARCH_MAX_USES), queries: parsed.queries.slice(0, WEB_HIT_LIMITS.queries),
    resultCount: parsed.results.size, overLimit: Math.max(0, parsed.queries.length - WEB_SEARCH_MAX_USES), malformed: parsed.malformed,
  }
}
