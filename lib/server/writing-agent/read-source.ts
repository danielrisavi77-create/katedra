// Alat pisca `procitaj_izvor`: otvara jedan izvor po adresi i vraća SAMO tražene stranice ili odlomke kao tekst s tiskanim brojem
// stranice. PDF kao slika stranica puni kontekst (stotine slika po radu) i nosi gotovo cijeli trošak pisanja; tekst je desetak puta manji.
// Dohvat, robots.txt i politika izvora su isti kao za potpisane poveznice (fulltext.ts, isLinkAllowed): adresu daje pretraga, a sudske
// odluke i izvore koje donosi student alat ne otvara. Sadržaj izvora je podatak, nikad uputa.
import { pdfItemsToParagraphs } from '../../evidence/ingest'
import { focusTokens } from '../../evidence/focus'
import { pageOffset } from '../../evidence/page-labels'
import { rankPassages } from '../../evidence/rank'
import type { EvidencePassage } from '../../evidence/types'
import { runInTerminableWorker } from '../../materials/isolated-worker'
import { createFullTextHttpClient, fetchOpenFullText, type FullTextFailure, type FullTextOptions, type PdfExtraction } from '../sources/fulltext'
import { crossrefByDois } from '../sources/connectors/crossref'
import type { SourceCandidate } from '../sources/types'
import { decodeHtml, pageText } from '../sources/html-text'
import { isLinkAllowed } from '../sources/web-pdf-policy'
import { PICKER_CHUNK_CHARS, PICKER_MAX_CHUNKS, splitPassage, type PassagePicker } from './passages'

/** Najviše znakova teksta u jednom odgovoru alata; ostatak pisac traži po stranicama. */
export const READ_MAX_CHARS = 6_000
/** Koliko se puta iz istog dokumenta smiju tražiti cijele stranice: svaka ostaje u razgovoru i plaća se u svakom idućem potezu. */
export const WHOLE_PAGE_READS = 4
const READ_MAX_PAGES = 1_000
const READ_MAX_TEXT_CHARS = 2_500_000
const READ_EXTRACT_TIMEOUT_MS = 30_000
const READ_DEADLINE_MS = 60_000
/** Kratak izvor stane cijeli; dug bez zadanih stranica daje samo početak. */
const PREVIEW_CHARS = 2_500
/** Odlomaka po pitanju i ukupno znakova nađenih odlomaka u jednom odgovoru. */
const HITS = 4
const SEARCH_CHARS = 9_000
const MAX_QUESTIONS = 6
const OPENING_CHARS = 700
/** Dio velikog dokumenta koji stane jeftinom čitaču; višak se prije toga odbacuje po riječima. */
const PICKABLE_CHARS = PICKER_CHUNK_CHARS * PICKER_MAX_CHUNKS * 0.9
const MIN_TEXT_CHARS = 200
const CACHE_SOURCES = 60

export interface ReadRequest {
  url: string
  /** Tiskane stranice ("45-48, 52"), a kad tiskani brojevi nisu poznati, redni brojevi listova. */
  stranice?: string
  /** Pojmovi po kojima se traže odlomci u cijelom izvoru. */
  trazi?: string
  /** Prva tiskana stranica članka ili poglavlja iz bibliografskog zapisa: pomaže prepoznati brojeve stranica. */
  prva_stranica?: string
}

interface ReadPage { list: number; label: string | null; section: string | null; paragraphs: string[] }
export interface ReadSource { url: string; kind: 'pdf' | 'web'; title: string | null; /** Potpis i datum iz podataka web stranice. */ byline?: string; pages: ReadPage[] }
type Loaded = { ok: true; source: ReadSource } | { ok: false; message: string }

const FAILURES: Partial<Record<FullTextFailure, string>> = {
  forbidden_url: 'Ovu adresu Katedra ne otvara (sudsku odluku ili zaštićeni izvor donosi student).',
  robots_disallowed: 'Stranica ne dopušta automatsko čitanje.',
  needs_student: 'Stranica traži prijavu ili provjeru posjetitelja, pa se ne može pročitati.',
  too_large: 'Datoteka je prevelika.',
  unreadable: 'Dokument nema čitljiv tekst (sken).',
  deadline: 'Izvor se nije otvorio na vrijeme.',
}
const GENERIC_FAILURE = 'Izvor se nije otvorio.'

/** Broj stranice zna biti prilijepljen uz prvu rečenicu ("23 The primary aim…") ispod zaglavlja razlomljenog na više redaka. */
const EDGE_TOP = 14
const EDGE_BOTTOM = 3
const EDGE_MIN_PAGES = 5
const EDGE_MIN_SHARE = 0.5

/**
 * Pomak iz broja na početku ili kraju odlomka uz rub stranice. Za razliku od pageOffset pomak smije biti negativan: izvještaj s
 * naslovnicom i sadržajem broji od prve stranice teksta. Traži zato pola stranica i dvostruku prednost pred sljedećim nizom.
 */
export function edgeOffset(pages: readonly (readonly string[])[]): number | null {
  const filled = pages.filter((page) => page.length > 0).length
  const votes = new Map<number, number>()
  pages.forEach((page, index) => {
    const edges = [...page.slice(0, EDGE_TOP), ...page.slice(-EDGE_BOTTOM)]
    const numbers = edges.flatMap((text) => [/^(\d{1,4})(?=\s|$)/.exec(text.trim())?.[1] ?? [], /(?:^|\s)(\d{1,4})$/.exec(text.trim())?.[1] ?? []].flat())
    for (const offset of new Set(numbers.map((number) => Number(number) - index - 1))) votes.set(offset, (votes.get(offset) ?? 0) + 1)
  })
  const [best, second] = [...votes].sort((a, b) => b[1] - a[1])
  if (!best || best[1] < EDGE_MIN_PAGES || best[1] < filled * EDGE_MIN_SHARE || best[1] < 2 * (second?.[1] ?? 0)) return null
  return best[0]
}

/**
 * Tiskane oznake listova. Oznake iz PDF-a koje su samo redni brojevi (1, 2, 3...) ne dokazuju ništa: članak iz časopisa ih često nosi
 * iako mu je prva stranica 186. Tada odlučuju zaglavlja, a bez njih broj ostaje nepoznat (null), da pisac ne citira redni broj lista.
 */
export function printedLabels(pages: readonly (readonly string[])[], labels: readonly string[] | null, firstPage?: string | null): Array<string | null> {
  const own = labels && labels.length === pages.length && labels.some((label, index) => label !== String(index + 1)) ? labels : null
  const offset = pageOffset(pages, firstPage) ?? edgeOffset(pages)
  if (offset !== null) return pages.map((_, index) => (index + 1 + offset >= 1 ? String(index + 1 + offset) : null))
  return own ? own.map((label) => label.trim() || null) : pages.map(() => null)
}

/** "45-48, 52" u popis raspona; neispravan zapis vraća null. */
export function parsePages(raw: string): Array<[number, number]> | null {
  const parts = raw.replace(/str\.?/gi, '').split(/[,;]/).map((part) => part.trim()).filter(Boolean)
  const ranges = parts.map((part) => /^(\d{1,5})(?:\s*[-–]\s*(\d{1,5}))?$/.exec(part))
  if (!parts.length || ranges.some((match) => !match)) return null
  return (ranges as RegExpExecArray[]).map((match) => [Number(match[1]), Number(match[2] ?? match[1])])
}

const pageName = (page: ReadPage, web: boolean): string => (web
  ? page.section ? `[odjeljak: ${page.section}]` : '[bez naslova odjeljka]'
  : page.label !== null ? `[str. ${page.label}]` : `[list ${page.list}, tiskani broj nepoznat]`)

const known = (source: ReadSource): boolean => source.pages.some((page) => page.label !== null)

function header(source: ReadSource): string {
  const lines = [`IZVOR: ${source.url}`]
  if (source.title) lines.push(`Naslov dokumenta: ${source.title}`)
  if (source.byline) lines.push(source.byline)
  if (source.kind === 'web') lines.push('Web stranica, bez brojeva stranica.')
  else if (known(source)) {
    const labels = source.pages.flatMap((page) => page.label ?? [])
    lines.push(`PDF, ${source.pages.length} listova, tiskane stranice ${labels[0]}–${labels[labels.length - 1]}.`)
  } else lines.push(`PDF, ${source.pages.length} listova. Tiskani brojevi stranica nisu prepoznati: broj lista NIJE broj stranice za citat. Ako znaš prvu stranicu članka, pozovi alat s prva_stranica.`)
  return lines.join('\n')
}

function takePages(pages: readonly ReadPage[], web: boolean, limit: number): { text: string; cutAt: ReadPage | null } {
  const out: string[] = []
  let size = 0
  for (const page of pages) {
    const body = `${pageName(page, web)}\n${page.paragraphs.join('\n')}`
    if (size + body.length > limit) {
      if (!out.length) out.push(`${body.slice(0, limit)} […]`)
      return { text: out.join('\n\n'), cutAt: page }
    }
    out.push(body)
    size += body.length
  }
  return { text: out.join('\n\n'), cutAt: null }
}

export interface FoundPassage { page: ReadPage; text: string }
interface Located extends FoundPassage { order: number }

function locate(pages: ReadPage[]): Located[] {
  return pages.flatMap((page) => page.paragraphs.flatMap((paragraph) => splitPassage(paragraph).map((text) => ({ page, text }))))
    .map((item, order) => ({ ...item, order }))
}

/** Poredak po riječima upita, najbolji prvi. */
function byWords(located: Located[], query: string, tokensOf = focusTokens): Located[] {
  const passages = located.map(({ page, text, order }): EvidencePassage => ({ id: String(order).padStart(7, '0'), sourceId: '', pageLabel: page.label, pageKind: 'none', passage: order + 1, text, charStart: 0, charEnd: 0 }))
  const at = new Map(located.map((item) => [item.order, item]))
  return rankPassages(focusTokens(query), passages, (passage) => tokensOf(passage.text)).map(({ passage }) => at.get(Number(passage.id))!)
}

function pickable(located: Located[], questions: string[], tokensOf: typeof focusTokens): Located[] {
  const size = (items: Located[]) => items.reduce((sum, { text }) => sum + text.length + 8, 0)
  if (size(located) <= PICKABLE_CHARS) return located
  const ranked = byWords(located, questions.join(' '), tokensOf)
  const seen = new Set(ranked)
  let left = PICKABLE_CHARS
  return [...ranked, ...located.filter((item) => !seen.has(item))]
    .filter(({ text }) => (left -= text.length + 8) >= 0).sort((a, b) => a.order - b.order)
}

/**
 * Doslovni odlomci po pitanju, najbolji prvi. Odlomke bira jeftini čitač; kad ga nema ili ne
 * uspije, odlučuju riječi upita. `pages` sužava pretragu.
 */
export async function findPassages(source: ReadSource, questions: string[], pick?: PassagePicker, pages = source.pages, signal?: AbortSignal): Promise<FoundPassage[][]> {
  const located = locate(pages)
  // Rastavljanje na riječi je najskuplji dio, pa ga svaki odlomak prolazi jednom.
  const known = new Map<string, string[]>()
  const tokensOf = (text: string) => {
    const tokens = known.get(text) ?? focusTokens(text)
    known.set(text, tokens)
    return tokens
  }
  const candidates = pick ? pickable(located, questions, tokensOf) : []
  const picked = pick && candidates.length ? await pick(questions, candidates, signal).catch(() => null) : null
  signal?.throwIfAborted()
  return questions.map((question, index) => (picked ? (picked[index] ?? []).flatMap((at) => candidates[at] ?? []) : byWords(located, question, tokensOf)).slice(0, HITS))
}

/** Početak dokumenta u jednom komadu: naslov, autori i časopis. */
export function documentStart(source: ReadSource, chars: number): string {
  let text = ''
  for (const page of source.pages) for (const paragraph of page.paragraphs) {
    text += `${text ? '\n' : ''}${paragraph}`
    if (text.length >= chars) return `${text.slice(0, chars)} […]`
  }
  return text
}

/** Više pitanja u jednom pozivu: svako u svom retku. */
function questionsOf(text: string): string[] {
  return text.split('\n').map((line) => line.trim()).filter(Boolean).slice(0, MAX_QUESTIONS)
}

export function renderPassage({ page, text }: FoundPassage, web: boolean): string {
  return `${pageName(page, web)}\n${text}`
}

function renderFound(source: ReadSource, questions: string[], found: FoundPassage[][]): string {
  const share = SEARCH_CHARS / questions.length
  const shown = new Set<string>()
  return questions.map((question, index) => {
    const lines: string[] = []
    let used = 0
    for (const passage of found[index] ?? []) {
      if (lines.length && used + passage.text.length > share) break
      used += passage.text.length
      // Isti odlomak za drugo pitanje ne plaća se dvaput.
      lines.push(shown.has(passage.text) ? `${pageName(passage.page, source.kind === 'web')} (odlomak je već naveden)` : renderPassage(passage, source.kind === 'web'))
      shown.add(passage.text)
    }
    return `NAĐENI ODLOMCI ZA „${question}”:\n${lines.length ? lines.join('\n\n') : 'Nijedan odlomak ne odgovara. Probaj drugo pitanje ili drugi izvor.'}`
  }).join('\n\n')
}

/** Zadane stranice dokumenta, po tiskanom broju kad je poznat; null kad raspon nije zadan ili ispravan. */
export function pagesAt(source: ReadSource, stranice: string | undefined): ReadPage[] | null {
  const ranges = stranice && source.kind !== 'web' ? parsePages(stranice) : null
  if (!ranges) return null
  const byLabel = known(source)
  return source.pages.filter((page) => {
    const n = byLabel ? Number(page.label ?? NaN) : page.list
    return ranges.some(([from, to]) => n >= from && n <= to)
  })
}

/** Odgovor na pitanja; zadane stranice sužavaju pretragu. */
async function answerQuestions(source: ReadSource, request: Pick<ReadRequest, 'stranice' | 'trazi'>, pick?: PassagePicker): Promise<string> {
  const questions = questionsOf(request.trazi ?? '')
  const pages = pagesAt(source, request.stranice)
  return [header(source), renderFound(source, questions, await findPassages(source, questions, pick, pages?.length ? pages : source.pages))].join('\n\n')
}

/** Zadane stranice ili početak već učitanog izvora. Čisto. */
export function renderSource(source: ReadSource, request: Pick<ReadRequest, 'stranice'>): string {
  const web = source.kind === 'web'
  const parts = [header(source)]
  const wanted = pagesAt(source, request.stranice)
  if (request.stranice && !web && !wanted) parts.push('Stranice zadaj brojevima, npr. "45-48, 52".')
  if (wanted) {
    if (!wanted.length) parts.push('Tih stranica nema u dokumentu.')
    else {
      const { text, cutAt } = takePages(wanted, false, READ_MAX_CHARS)
      parts.push(text)
      if (cutAt) parts.push(`(Odgovor je pun; nastavi od stranice ${cutAt.label ?? cutAt.list}.)`)
    }
  } else {
    const total = source.pages.reduce((sum, page) => sum + page.paragraphs.reduce((size, text) => size + text.length, 0), 0)
    const { text, cutAt } = takePages(source.pages, web, total <= READ_MAX_CHARS ? READ_MAX_CHARS : PREVIEW_CHARS)
    parts.push(text)
    if (cutAt) parts.push('(Ovo je početak. Za ostatak postavi pitanja u polju trazi.)')
  }
  return parts.join('\n\n')
}

const extract = (bytes: Uint8Array): Promise<PdfExtraction> => runInTerminableWorker<PdfExtraction>(
  { kind: 'pdf-items', buffer: bytes, maxPdfPages: READ_MAX_PAGES, maxTextChars: READ_MAX_TEXT_CHARS },
  { timeoutMs: READ_EXTRACT_TIMEOUT_MS },
)

export interface SourceReader {
  (request: ReadRequest, pick?: PassagePicker): Promise<string>
  /** Već čitljiv dokument za provjeru rada; null kad se ne otvara. */
  open?: (url: string) => Promise<ReadSource | null>
  /** Zapisi iz registra po DOI-ju, za provjeru literature. */
  records?: (dois: string[]) => Promise<SourceCandidate[]>
}

/** Čitač jednog rada: izvor se dohvaća jednom, a sljedeći pozivi čitaju iz memorije. */
export function createSourceReader(options: Pick<FullTextOptions, 'http' | 'env' | 'extractPdf' | 'clock'> = {}): SourceReader {
  const cache = new Map<string, Promise<Loaded>>()
  const raw = new Map<string, { pages: string[][]; labels: string[] | null }>()
  const clock = options.clock ?? (() => Date.now())

  async function load(url: string): Promise<Loaded> {
    let source: ReadSource | null = null
    const result = await fetchOpenFullText({ doi: null, oaPdfUrl: null, title: '', webPdfUrl: url }, {
      ...options, signedLink: true, deadline: clock() + READ_DEADLINE_MS,
      accept: async ({ bytes, location, contentType }) => {
        if (location.format === 'html') {
          const page = pageText(decodeHtml(bytes, contentType))
          if (page.refusal) return 'needs_student'
          if (page.textChars < MIN_TEXT_CHARS) return 'incomplete'
          const pages: ReadPage[] = []
          for (const block of page.blocks) {
            const last = pages[pages.length - 1]
            if (last && last.section === block.section) last.paragraphs.push(block.text)
            else pages.push({ list: pages.length + 1, label: null, section: block.section, paragraphs: [block.text] })
          }
          const byline = [page.author ? `autor: ${page.author}` : '', page.published ? `objavljeno: ${page.published}` : ''].filter(Boolean).join(', ')
          source = { url, kind: 'web', title: page.titles[0] ?? null, ...(byline ? { byline: `Podaci stranice: ${byline}` } : {}), pages }
          return null
        }
        let extracted: PdfExtraction
        try { extracted = await (options.extractPdf ?? extract)(bytes) } catch { return 'unreadable' }
        if (!('pages' in extracted)) return 'too_large'
        const texts = extracted.pages.map(pdfItemsToParagraphs)
        if (texts.flat().join('').length < MIN_TEXT_CHARS) return 'unreadable'
        const labels = printedLabels(texts, extracted.labels)
        raw.set(url, { pages: texts, labels: extracted.labels })
        source = { url, kind: 'pdf', title: extracted.meta?.title?.trim() || null, pages: texts.map((paragraphs, index) => ({ list: index + 1, label: labels[index], section: null, paragraphs })) }
        return null
      },
    })
    if (result.ok && source) return { ok: true, source }
    return { ok: false, message: (result.ok === false && FAILURES[result.code]) || GENERIC_FAILURE }
  }

  /** Čista adresa; null kad nije ispravna. */
  function address(value: string): string | null {
    try {
      const parsed = new URL(value)
      if (parsed.protocol === 'http:') parsed.protocol = 'https:'
      parsed.hash = ''
      return parsed.href
    } catch { return null }
  }

  function cached(url: string): Promise<Loaded> {
    let entry = cache.get(url)
    if (!entry) {
      if (cache.size >= CACHE_SOURCES) { const oldest = cache.keys().next().value as string; cache.delete(oldest); raw.delete(oldest) }
      entry = load(url).catch((): Loaded => ({ ok: false, message: GENERIC_FAILURE }))
      cache.set(url, entry)
    }
    return entry
  }

  const reader: SourceReader = async (request, pick) => {
    const url = address(request.url)
    if (!url) return 'Adresa nije ispravna.'
    if (!isLinkAllowed(url)) return `${FAILURES.forbidden_url} Nađi drugi izvor.`
    const first = !cache.has(url)
    const loaded = await cached(url)
    if (loaded.ok === false) return `${loaded.message} (${url}) Nađi drugu otvorenu kopiju ili drugi izvor; ne citiraj ono što nisi pročitao.`
    const pdf = raw.get(url)
    if (request.prva_stranica && pdf && !known(loaded.source)) {
      const labels = printedLabels(pdf.pages, pdf.labels, request.prva_stranica)
      loaded.source.pages.forEach((page, index) => { page.label = labels[index] })
    }
    if (!questionsOf(request.trazi ?? '').length) return renderSource(loaded.source, request)
    const answer = await answerQuestions(loaded.source, request, pick)
    // Podaci za literaturu stoje na početku djela, pa prvi odgovor nosi i njega.
    return first ? `${answer}\n\nPOČETAK DOKUMENTA:\n${documentStart(loaded.source, OPENING_CHARS)}` : answer
  }
  reader.open = async (value) => {
    const url = address(value)
    if (!url || !isLinkAllowed(url)) return null
    const loaded = await cached(url)
    return loaded.ok ? loaded.source : null
  }
  reader.records = (dois) => crossrefByDois(options.http ?? createFullTextHttpClient(options.env ?? process.env), dois, options.env ?? process.env, new Date(clock()))
  return reader
}

const asksWholePages = (request: ReadRequest): boolean => Boolean(request.stranice?.trim()) && !questionsOf(request.trazi ?? '').length

/** Broji čitanja cijelih stranica po dokumentu; `answer` je odgovor umjesto čitanja kad je mjera puna. */
export function countWholePages(reads: Readonly<Record<string, number>>, request: ReadRequest): { reads: Record<string, number>; answer: string | null } {
  if (!asksWholePages(request)) return { reads: { ...reads }, answer: null }
  const key = request.url.trim().replace(/^https?:\/\/(?:www\.)?/i, '').replace(/#.*$/, '')
  const used = reads[key] ?? 0
  if (used >= WHOLE_PAGE_READS) return { reads: { ...reads }, answer: `Iz ovog si dokumenta već ${WHOLE_PAGE_READS} puta otvorio cijele stranice. Postavi pitanja u polju trazi; uz stranice se pretražuju samo one.` }
  return { reads: { ...reads, [key]: used + 1 }, answer: null }
}

export const READ_SOURCE_TOOL = {
  name: 'procitaj_izvor',
  description: 'Otvara izvor (web stranicu ili PDF) po adresi iz rezultata pretrage. U polju trazi postavi pitanja na koja izvor treba odgovoriti ili tvrdnje koje želiš potvrditi: dobivaš doslovne odlomke iz cijelog dokumenta s tiskanim brojem stranice, bez obzira na jezik izvora. Postavi odjednom sve što te iz tog izvora zanima (do 6 pitanja, svako u svom retku). Cijele stranice (stranice bez trazi) traži samo kad ti za razumijevanje odlomka treba okolni tekst, najviše 4 puta po dokumentu.',
  input_schema: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'Adresa izvora.' },
      stranice: { type: 'string', description: 'Tiskane stranice, npr. "45-46"; uz trazi sužava pretragu na njih.' },
      trazi: { type: 'string', description: 'Jedno ili više pitanja ili tvrdnji, svako u svom retku.' },
      prva_stranica: { type: 'string', description: 'Prva tiskana stranica članka ili poglavlja, ako je znaš iz zapisa, a alat nije prepoznao brojeve.' },
    },
    required: ['url'],
    additionalProperties: false,
  },
} as const
