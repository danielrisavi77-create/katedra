// Simulirani AI provider "simulacija" (samo server, samo staging; nacin rada odlucuje simulation.ts).
// Odgovara na razini mreze: lazni fetch prima isti zahtjev koji bi otisao Anthropicu, OpenAI-ju ili
// Googleu i vraca SSE tok u formatu tog providera, s potrosnjom tokena i zavrsnim dogadajem. Zato
// postojeci adapteri (providers.ts, lib/agents/anthropic-provider.ts), failover, rezervacija i naplata
// rade jednako kao s pravim providerom, a nijedan bajt ne napusta proces.
//
// Odgovori su deterministicki (ista uputa daje isti odgovor) i prepoznaju vrstu zadatka po uputama iz
// lib/server/writing-engine. Svaki tekst rada pocinje vidljivom oznakom SIMULATION_MARKER, a nacrti
// citiraju iskljucivo izvore iz upute (kljuc autor i godina te id odlomka).
import { MARKERS } from '../../academic/markers'
import { AUDIT_JSON_CLOSE, AUDIT_JSON_OPEN, PLAN_JSON_CLOSE, PLAN_JSON_OPEN } from '../../manuscript/autopilot'
import { CITATION_JSON_CLOSE, CITATION_JSON_OPEN } from '../../manuscript/citation-check'
import { TYPOGRAPHY_PROMPT_LINE } from '../../language/prompt-line'
import { DATA_CLOSE, DATA_OPEN } from '../writing-engine/fence'
import { ACTION_INSTRUCTIONS, ENGLISH_TYPOGRAPHY_PROMPT_LINE } from '../writing-engine/section-prompt'
import { ENGLISH_WORK_MARK } from '../writing-engine/english-work'
import { DIAGRAM_TASK_LINE } from '../writing-engine/diagram-prompt'
import { CONCEPT_TASK_LINE, SCREEN_TASK_LINE } from '../sources/screen-prompt'
import { WEB_SEARCH_TASK_LINE } from '../sources/web-search'
import { ABSTRACT_NOT_SHOWN, METADATA_ONLY, PASSAGES_NOT_SHOWN } from '../writing-engine/source-context'
import { CITATION_REVIEW_TASK_LINE } from '../writing-engine/citation-review-prompt'
import { SOURCE_REPAIR_TASK_LINE } from '../writing-engine/source-repair'
import { MENTOR_PHOTO_TASK_LINE } from '../writing-engine/mentor-photo'
import { currentAiSimulation, SIMULATION_MARKER, type AiSimulationMode } from './simulation'

type FetchImpl = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

export type SimulatedTaskKind =
  | 'plan'
  | 'chapter_draft'
  | 'expand'
  | 'improve'
  | 'shorten'
  | 'summary'
  | 'summary_en'
  | 'citation_check'
  | 'final_review'
  | 'ai_statement'
  | 'query_expansion'
  | 'section_help'
  | 'diagram'
  | 'source_concepts'
  | 'source_screen'
  | 'source_web_search'
  | 'mentor_photo'
  | 'source_repair'
  | 'citation_review'

export interface SimulationInput {
  system: string
  /** Tekst svih poruka redom (blokovi slika i dokumenata se preskacu). */
  prompt: string
  maxOutputTokens: number
}

export interface SimulatedCompletion {
  kind: SimulatedTaskKind
  text: string
  usage: { inputTokens: number; outputTokens: number }
  /** Web pretraga (samo Anthropic okviri): upit i lazni rezultati alata web_search prije teksta. */
  webSearch?: { query: string; results: Array<{ url: string; title: string }> }
}

/** Simulirana potrošnja: 4 znaka po tokenu, ispod procjene rezervacije (lib/ai/cost-policy.ts, 3 znaka po tokenu), pa simulirana naplata nikad ne prelazi rezervaciju. */
const CHARS_PER_TOKEN = 4
const tokens = (chars: number) => Math.ceil(Math.max(0, chars) / CHARS_PER_TOKEN)

// ---------- prepoznavanje zadatka ----------

const PLAN_REVISION = 'STUDENT TRAŽI PROMJENU PLANA'
const STATEMENT = 'PRIJEDLOG izjave o korištenju AI alata'
const SUMMARY_EN = 'Prevedi ovaj hrvatski sažetak na engleski'
const SUMMARY = 'Napiši sažetak rada'
const EXPAND_SYSTEM = 'pomocnik za pretrazivanje znanstvenih baza'

export function classifySimulationTask(input: Pick<SimulationInput, 'system' | 'prompt'>): SimulatedTaskKind {
  const { system, prompt } = input
  if (system.includes(EXPAND_SYSTEM)) return 'query_expansion'
  if (prompt.includes(WEB_SEARCH_TASK_LINE)) return 'source_web_search'
  if (prompt.includes(MENTOR_PHOTO_TASK_LINE)) return 'mentor_photo'
  if (prompt.includes(SOURCE_REPAIR_TASK_LINE)) return 'source_repair'
  if (prompt.includes(CITATION_REVIEW_TASK_LINE)) return 'citation_review'
  if (prompt.includes(SCREEN_TASK_LINE)) return 'source_screen'
  if (prompt.includes(CONCEPT_TASK_LINE)) return 'source_concepts'
  if (prompt.includes(DIAGRAM_TASK_LINE)) return 'diagram'
  if (prompt.includes(PLAN_JSON_OPEN)) return 'plan'
  if (prompt.includes(AUDIT_JSON_OPEN)) return 'final_review'
  if (prompt.includes(CITATION_JSON_OPEN)) return 'citation_check'
  if (prompt.includes(STATEMENT)) return 'ai_statement'
  if (prompt.includes(SUMMARY_EN)) return 'summary_en'
  if (prompt.includes(SUMMARY)) return 'summary'
  const task = taskBlock(prompt)
  // Pisanje (nacrt, razrada, poboljsanje) nosi crtu tipografije; pitanja i recenzija je nemaju.
  if (prompt.includes(TYPOGRAPHY_PROMPT_LINE) || prompt.includes(ENGLISH_TYPOGRAPHY_PROMPT_LINE)) {
    if (task.startsWith(ACTION_INSTRUCTIONS.expand)) return 'expand'
    if (task.startsWith(ACTION_INSTRUCTIONS.improve)) return 'improve'
    return 'chapter_draft'
  }
  if (task.startsWith(ACTION_INSTRUCTIONS.shorten)) return 'shorten'
  return 'section_help'
}

/** Tekst iza zadnjeg "ZADATAK:" (uputa zadatka u poruci za sekciju). */
function taskBlock(prompt: string): string {
  const at = prompt.lastIndexOf('\nZADATAK:\n')
  return at < 0 ? '' : prompt.slice(at + '\nZADATAK:\n'.length).trim()
}

/** Sadrzaj ograde podataka s danim nazivom (fence.ts), ili ''. */
export function fencedData(prompt: string, label: string): string {
  const open = `${DATA_OPEN}: ${label}>>>\n`
  const start = prompt.indexOf(open)
  if (start < 0) return ''
  const from = start + open.length
  const end = prompt.indexOf(`\n${DATA_CLOSE}`, from)
  return end < 0 ? '' : prompt.slice(from, end)
}

function lineValue(prompt: string, prefix: string): string {
  for (const line of prompt.split('\n')) if (line.startsWith(prefix)) return line.slice(prefix.length).trim()
  return ''
}

// ---------- izvori iz upute ----------

export interface SimulatedSource {
  key: string
  author: string
  year: string
  title: string
  /** Oznaka [@...] iz retka izvora, kad rad citira brojevima. */
  citeKey: string | null
  /** Izvor ima izvadak sazetka ili odlomke; inace se smije samo spomenuti. */
  readable: boolean
  passages: Array<{ id: string; page: string | null }>
}

const HEAD = /^\[(I\d+)\] (.+?) \(([^()]*)\) \| (.*)$/
const CITE_KEY = /ključ za citat: (\[@[^\]\s]+\])(?: \| )?/
const PASSAGE = /^\s+\[(I\d+)\.(\d+), (.+?)\] "/

/** Izvori iz bloka "izvori rada" (source-context.ts). Izvor bez autora ili godine se ne citira. */
export function parseSimulationSources(prompt: string): SimulatedSource[] {
  const block = fencedData(prompt, 'izvori rada') || fencedData(prompt, 'popis izvora')
  const sources: SimulatedSource[] = []
  let current: SimulatedSource | null = null
  for (const line of block.split('\n')) {
    const head = HEAD.exec(line)
    if (head) {
      current = { key: head[1], author: head[2].trim(), year: head[3].trim(), title: clean(head[4].replace(CITE_KEY, '').split(' | ')[0].replace(/[[\]]/g, '')), citeKey: CITE_KEY.exec(head[4])?.[1] ?? null, readable: !head[4].includes(METADATA_ONLY) && !head[4].includes(ABSTRACT_NOT_SHOWN) && !head[4].includes(PASSAGES_NOT_SHOWN), passages: [] }
      sources.push(current)
      continue
    }
    if (!current) continue
    const passage = PASSAGE.exec(line)
    if (passage && passage[1] === current.key) {
      const label = passage[3].trim()
      const page = /^str\. [^,\s]+$/.test(label) ? label : null
      current.passages.push({ id: `${passage[1]}.${passage[2]}`, page })
    }
  }
  return sources.filter((source) => source.author !== 'autor nepoznat' && /^(1[5-9]|20)\d{2}[a-z]?$/.test(source.year))
}

// ---------- dijagram ----------

/** Koraci su prve rijeci prvih recenica sekcije, pa prolaze provjeru prema tekstu; za druge vrste nema gradje. */
function diagramRows(prompt: string): string {
  const kind = /\{"kind":"([a-z]+)/.exec(prompt)?.[1] ?? 'tijek'
  const text = /<<<PODACI: tekst sekcije [^\n]*\n([\s\S]*?)\n<<<KRAJ/.exec(prompt)?.[1] ?? ''
  const steps = text.split(/[.!?]\s+/).map((sentence) => sentence.trim().split(/\s+/).slice(0, 5).join(' ')).filter((step) => step.length > 8)
  return JSON.stringify({ kind, caption: prompt.includes(ENGLISH_WORK_MARK) ? 'Simulated diagram proposal' : 'Simulirani prijedlog dijagrama', rows: kind === 'tijek' ? steps.slice(0, 4).map((step) => [step, '']) : [] })
}

// ---------- deterministicki tekst ----------

function hash(text: string): number {
  let value = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index)
    value = Math.imul(value, 16777619)
  }
  return value >>> 0
}

const clean = (value: string, max = 160) => {
  const text = value.replace(/\s+/g, ' ').replace(/["\\]/g, '').trim()
  return text.length > max ? text.slice(0, max).trimEnd() : text
}

const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length

const SENTENCES = [
  'Dio "{section}" razrađuje temu "{topic}" i povezuje je s istraživačkim pitanjem rada',
  'Ovdje se pojmovi uvedeni ranije primjenjuju na konkretne primjere iz literature',
  'Takav pristup omogućuje da se tvrdnje rada provjere naspram dostupnih izvora',
  'Rasprava pritom razlikuje opisne nalaze od tumačenja koja autor tek treba potvrditi',
  'Važno je naglasiti da se zaključci izvode samo iz građe koja je navedena u popisu izvora',
  'Usporedba perspektiva pokazuje gdje se literatura slaže, a gdje ostaju otvorena pitanja',
  'Taj korak priprema argument za sljedeći dio rada i ne uvodi nove tvrdnje bez potpore',
  'Autor u konačnoj verziji treba provjeriti svaku tvrdnju i dopuniti je vlastitom analizom',
  'Ovaj odlomak služi kao predložak strukture, a ne kao gotov tekst za predaju',
  'Na taj se način održava veza između teze, metode i nalaza koje rad iznosi',
]

/** Rad na engleskom (english-work.ts): simulacija odgovara engleskim tekstom, kao model koji slijedi uputu. */
const SENTENCES_EN = [
  'The section "{section}" develops the topic "{topic}" and links it to the research question',
  'The concepts introduced earlier are applied here to examples from the literature',
  'This approach allows the claims of the thesis to be checked against the available sources',
  'The discussion separates descriptive findings from interpretations the author has yet to confirm',
  'Conclusions are drawn only from the material listed in the bibliography',
  'A comparison of perspectives shows where the literature agrees and where questions remain open',
  'This step prepares the argument for the next part without introducing unsupported claims',
  'The author should verify every claim in the final version and add an original analysis',
  'This paragraph is a structural template rather than text ready for submission',
  'In this way the thesis, the method and the findings stay connected',
]

type CitationMode = 'zagrada' | 'fusnota' | 'broj'

/** Citatni dijalekt iz pravila za izvore u uputi (source-context.ts), da simulacija prođe isti put kao pravi tekst. */
function citationMode(prompt: string): CitationMode {
  if (prompt.includes('Izvor se navodi u fusnoti ^[')) return 'fusnota'
  return CITE_KEY.test(prompt) ? 'broj' : 'zagrada'
}

function citation(source: SimulatedSource, round: number, mode: CitationMode, english = false): string {
  const passage = source.readable && source.passages.length ? source.passages[round % source.passages.length] : null
  const locator = passage?.page ? `, ${english ? passage.page.replace(/^str\./, 'p.') : passage.page}` : ''
  const name = english ? source.author.replace(/ i dr\.?$/, ' et al.').replace(/ i sur\.$/, ' et al.').replace(/ i /g, ' and ') : source.author
  const author = source.readable ? name : `${english ? 'cf.' : 'usp.'} ${name}`
  const cite = mode === 'fusnota' ? `^[${author}, ${source.title}, ${source.year}${locator}]`
    : mode === 'broj' && source.citeKey ? ` ${source.citeKey.replace(/\]$/, `${locator}]`)}`
    : ` (${author}, ${source.year}${locator})`
  // Ključ odlomka uz citat je namjerna pogreška: model ga ponekad prepiše iako ga uputa zabranjuje, a aplikacija ga mora ukloniti.
  return `${cite}${passage ? ` [${passage.id}]` : ''}${source.readable ? (locator ? '' : ` ${MARKERS.checkPage}`) : ` ${MARKERS.needsSource}`}`
}

/** Tekst zadane duljine: recenice iz predloska, svaka druga citira sljedeci dani izvor. */
function paragraphs(input: { words: number; section: string; topic: string; sources: SimulatedSource[]; seed: number; cite: boolean; mode: CitationMode; english?: boolean }): string {
  const out: string[][] = [[]]
  let words = 0
  let index = 0
  let cited = 0
  while (words < input.words) {
    const template = (input.english ? SENTENCES_EN : SENTENCES)[(input.seed + index) % SENTENCES.length]
    let sentence = template.replace('{section}', clean(input.section, 80)).replace('{topic}', clean(input.topic, 80))
    if (input.cite && index % 2 === 0) {
      if (input.sources.length) {
        const source = input.sources[cited % input.sources.length]
        sentence += citation(source, Math.floor(cited / input.sources.length), input.mode, input.english)
        cited += 1
      } else {
        sentence += ` ${MARKERS.needsSource}`
      }
    }
    sentence += '.'
    out[out.length - 1].push(sentence)
    words += countWords(sentence)
    index += 1
    if (out[out.length - 1].length >= 6 && words < input.words) out.push([])
  }
  return out.map((paragraph) => paragraph.join(' ')).join('\n\n')
}

/** Rijeci za dio: potpoglavlje, pa specifikacija dijela, pa opseg iz plana, pa zadano. */
function targetWords(prompt: string, fallback: number): number {
  // Potpoglavlje ima svoj opseg; specifikacija u istoj uputi vrijedi za cijelo poglavlje.
  const part = /PISANJE PO POTPOGLAVLJU[^\n]*\(najviše (\d+) riječi/.exec(prompt)
  if (part) return Math.round(Number(part[1]) * 0.9)
  const spec = /SPECIFIKACIJA ZA OVAJ DIO[^\n]*cilj oko (\d+) riječi/.exec(prompt)
  if (spec) return Number(spec[1])
  const plan = /Opseg prema planu: oko [\d.,]+ stranic\S* \(oko (\d+) riječi\)/.exec(prompt)
  if (plan) return Number(plan[1])
  const summary = /Napiši sažetak rada \(oko (\d+) riječi/.exec(prompt)
  if (summary) return Number(summary[1])
  return fallback
}

/** Skrati tekst na cijele recenice tako da izlaz stane u granicu tokena (kao max_tokens kod providera). */
function fitTokens(text: string, maxOutputTokens: number): string {
  if (tokens(text.length) <= maxOutputTokens) return text
  const limit = Math.max(1, maxOutputTokens) * CHARS_PER_TOKEN
  const cut = text.slice(0, limit)
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('.\n'))
  return end > 0 ? cut.slice(0, end + 1) : cut
}

function writing(kind: SimulatedTaskKind, prompt: string, maxOutputTokens: number): string {
  const topic = lineValue(prompt, 'RAD: ') || 'rad bez konačnog naslova'
  const section = lineValue(prompt, 'AKTIVNA SEKCIJA: ') || 'poglavlje'
  const sources = parseSimulationSources(prompt)
  const seed = hash(`${kind}|${topic}|${section}`)
  const fallback = kind === 'chapter_draft' ? 450 : 180
  // Najvise onoliko rijeci koliko stane u granicu izlaza (oko 9 znakova po rijeci s citatima).
  const words = Math.max(40, Math.min(targetWords(prompt, fallback), Math.floor((maxOutputTokens * CHARS_PER_TOKEN) / 9)))
  const body = paragraphs({ words, section, topic, sources, seed, cite: kind !== 'summary', mode: citationMode(prompt), english: prompt.includes(ENGLISH_WORK_MARK) })
  return fitTokens(`${SIMULATION_MARKER}\n\n${body}`, maxOutputTokens)
}

function summaryEn(prompt: string, maxOutputTokens: number): string {
  const croatian = fencedData(prompt, 'hrvatski sažetak')
  const words = Math.max(40, countWords(croatian.replace(SIMULATION_MARKER, '')))
  const english = [
    'This paper examines its research question on the basis of the sources listed in the bibliography',
    'It presents the thesis, the method and the main findings in the same order as the Croatian abstract',
    'The conclusions are limited to what the chapters of the paper actually support',
    'This English version is a placeholder generated without any language model',
  ]
  const out: string[] = []
  let count = 0
  for (let index = 0; count < words; index += 1) {
    const sentence = `${english[index % english.length]}.`
    out.push(sentence)
    count += countWords(sentence)
  }
  return fitTokens(`${SIMULATION_MARKER}\n\n${out.join(' ')}`, maxOutputTokens)
}

function statement(prompt: string, maxOutputTokens: number): string {
  const counts = /ima (\d+) od (\d+)/.exec(prompt)
  const drafted = counts ? counts[1] : '0'
  const total = counts ? counts[2] : '0'
  const lines = prompt.includes(ENGLISH_WORK_MARK) ? [
    SIMULATION_MARKER,
    '',
    `I, [DOPUNI: name], declare that I used the Katedra AI assistant for content and process while writing this thesis. The assistant helped with ${drafted} of ${total} chapter drafts. I read, edited or rejected every proposal and I am responsible for the final content, claims and sources. Date: [DOPUNI: date].`,
  ] : [
    SIMULATION_MARKER,
    '',
    `Ja, [DOPUNI: ime i prezime], izjavljujem da sam pri izradi ovog rada koristio Katedrin AI asistent za sadržaj i proces, za prijedlog plana i nacrta poglavlja te za provjeru potpore citata. Uz asistenta je nastalo ${drafted} od ${total} nacrta poglavlja. Sve prijedloge sam pročitao, uredio ili odbacio i odgovoran sam za konačan sadržaj, tvrdnje i izvore rada. Datum: [DOPUNI: datum].`,
  ]
  if (prompt.includes('Nije poznato traži li fakultet izjavu')) lines.push('', '[PROVJERI: traži li fakultet izjavu o korištenju AI alata; ako traži, vrijedi njegov obrazac]')
  return fitTokens(lines.join('\n'), maxOutputTokens)
}

const PLAN_ROLES = new Set(['uvod', 'cilj', 'teorija', 'pregled_literature', 'metodologija', 'rezultati', 'analiza', 'rasprava', 'zakljucak', 'sazetak', 'summary', 'literatura', 'razrada'])
const SPEC_LINE = /^\d+\. (.+?) \| uloga (\S+) \| (?:(\d+) riječi|bez posebnog opsega)/

const PLAN_ROLES_WITHOUT_SUBCHAPTERS = new Set(['uvod', 'cilj', 'zakljucak', 'sazetak', 'summary', 'literatura'])

/** Dva potpoglavlja s izvorima: bez njih plan gate (plan-gate.ts) ne da odobriti plan, pa staging stane prije pisanja. */
/** Najmanji broj potpoglavlja dugog dijela iz upute za plan (autopilot-prompts, "Dugi dijelovi"); 0 kad ga uputa ne traži. */
function leastSubchapters(prompt: string, title: string): number {
  const line = prompt.split('\n').find((item) => item.startsWith('Dugi dijelovi: ')) ?? ''
  const at = line.indexOf(`"${title}" `)
  return at < 0 ? 0 : Number.parseInt(line.slice(at + title.length + 3), 10) || 0
}

function simulatedSubchapters(chapter: { title: string; role: string; pages: number }, sourceKeys: readonly string[], index: number, least: number, english = false) {
  if (PLAN_ROLES_WITHOUT_SUBCHAPTERS.has(chapter.role) && !least) return {}
  const names = (english
    ? ['Background', 'Argument', 'Application', 'Comparison', 'Limitations', 'Review', 'Context', 'Conditions', 'Consequences', 'Examples', 'Critiques', 'Open Questions']
    : ['Polazišta', 'Razrada', 'Primjena', 'Usporedba', 'Ograničenja', 'Osvrt', 'Kontekst', 'Uvjeti', 'Posljedice', 'Primjeri', 'Kritike', 'Otvorena pitanja']).slice(0, Math.max(2, least))
  const words = Math.max(150, Math.round((chapter.pages * 300) / names.length))
  return {
    subchapters: names.map((name, part) => {
      const key = sourceKeys.length ? sourceKeys[(index * 2 + part) % sourceKeys.length] : null
      return {
        title: `${name}: ${chapter.title}`.slice(0, 120),
        words,
        content: `[SIMULIRANO] ${name} dijela "${chapter.title}".`,
        sources: key ? [key] : [],
        additionalSources: key ? [] : ['[D] izvor koji tek treba naći'],
      }
    }),
  }
}

function plan(prompt: string): string {
  const topic = lineValue(prompt, 'RAD: ').replace(/ \(predloži radni naslov kroz tezu\)$/, '') || 'tema rada'
  const specChapters = prompt.split('\n').map((line) => SPEC_LINE.exec(line)).filter((match): match is RegExpExecArray => Boolean(match))
  let chapters: Array<{ title: string; role: string; pages: number }>
  if (specChapters.length) {
    chapters = specChapters.map((match) => ({
      title: clean(match[1], 120),
      role: PLAN_ROLES.has(match[2]) ? match[2] : 'razrada',
      // Ista pretvorba kao paper-spec/format.ts (wordsToPages): pola stranice, 300 rijeci po stranici.
      pages: match[3] ? Math.max(0.5, Math.round((Number(match[3]) / 300) * 2) / 2) : 0,
    }))
  } else {
    const canonical = lineValue(prompt, 'KANONSKA STRUKTURA STRUKE: ').split(',').map((title) => clean(title, 120)).filter(Boolean)
    const titles = canonical.length >= 2 ? canonical : prompt.includes(ENGLISH_WORK_MARK) ? ['Introduction', 'Discussion', 'Conclusion'] : ['Uvod', 'Razrada', 'Zaključak']
    const total = Number(/CILJANI OPSEG: oko (\d+) stranica/.exec(prompt)?.[1] ?? 10)
    chapters = titles.map((title) => ({ title, role: 'razrada', pages: Math.max(0.5, Math.round((total / titles.length) * 2) / 2) }))
  }
  // Izvor samo s metapodacima ne smije nositi tvrdnju (isto pravilo kao u uputi za plan).
  const sourceKeys = parseSimulationSources(prompt).filter((source) => source.readable).map((source) => source.key)
  const revision = prompt.includes(PLAN_REVISION) ? ' Plan je ponovno složen prema studentovoj promjeni.' : ''
  const english = prompt.includes(ENGLISH_WORK_MARK)
  const body = {
    thesis: english ? `[SIMULACIJA] Working thesis on "${clean(topic, 120)}": a claim the author has to formulate.` : `[SIMULACIJA] Radna teza o temi "${clean(topic, 120)}": tvrdnja koju autor mora sam formulirati.`,
    question: english ? `[SIMULACIJA] How do the listed sources explain "${clean(topic, 120)}"?` : `[SIMULACIJA] Kako izvori iz popisa rada objašnjavaju temu "${clean(topic, 120)}"?`,
    perspectives: [
      { label: 'Prva perspektiva', position: '[SIMULACIJA] Opis perspektive koji autor mora zamijeniti stvarnim stajalištem iz literature.', why: '[SIMULACIJA] Razlog zašto je ta perspektiva važna za istraživačko pitanje.' },
      { label: 'Druga perspektiva', position: '[SIMULACIJA] Suprotno stajalište koje autor mora potkrijepiti izvorima.', why: '[SIMULACIJA] Razlog zašto suprotno stajalište mijenja odgovor.' },
    ],
    chapters: chapters.map((chapter, index) => ({
      title: chapter.title,
      role: chapter.role,
      pages: chapter.pages,
      // Bez riječi "Simulacija": to je prezime simuliranog autora, pa bi pokrivenost opis pročitala kao naveden izvor.
      content: `[SIMULIRANO] Sadržaj dijela "${chapter.title}" prema specifikaciji rada.${revision}`,
      ...simulatedSubchapters(chapter, sourceKeys, index, leastSubchapters(prompt, chapter.title), english),
      visuals: [],
    })),
    visuals: [],
  }
  return `${PLAN_JSON_OPEN}\n${JSON.stringify(body)}\n${PLAN_JSON_CLOSE}`
}

/** Recenice teksta (bez oznake simulacije i naslova), doslovno kako stoje u tekstu. */
function sentencesOf(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && line !== SIMULATION_MARKER && !line.startsWith('#'))
    .flatMap((line) => line.match(/[^.!?]+[.!?]+(?=\s|$)/g) ?? [line])
    .map((sentence) => sentence.trim())
    .filter(Boolean)
}

const quoteOf = (sentence: string) => (sentence.length > 200 ? sentence.slice(0, 200) : sentence)

function citationCheck(prompt: string): string {
  const findings: Array<Record<string, string>> = []
  for (const sentence of sentencesOf(fencedData(prompt, 'tekst poglavlja'))) {
    if (findings.length >= 3) break
    if (sentence.includes(MARKERS.needsSource)) findings.push({ quote: quoteOf(sentence), problem: 'bez_izvora', note: '[SIMULACIJA] Tvrdnja nosi oznaku da nedostaje izvor; dodaj izvor ili ukloni tvrdnju.', severity: 'kriticno' })
    else if (sentence.includes(MARKERS.checkPage)) findings.push({ quote: quoteOf(sentence), problem: 'provjeri_stranicu', note: '[SIMULACIJA] Stranicu treba provjeriti u izvoru.', severity: 'sitno' })
  }
  return `${CITATION_JSON_OPEN}\n${JSON.stringify({ findings })}\n${CITATION_JSON_CLOSE}`
}

function finalReview(prompt: string): string {
  const sentences = sentencesOf(fencedData(prompt, 'poglavlja rada'))
  const findings: Array<Record<string, string>> = []
  const marked = sentences.find((sentence) => sentence.includes(MARKERS.needsSource))
  if (marked) findings.push({ severity: 'vazno', place: 'poglavlje s oznakom', quote: quoteOf(marked), note: '[SIMULACIJA] Tvrdnja još nema izvor; autor je mora potkrijepiti ili ukloniti.', fix: 'treba_autora' })
  if (sentences[0]) findings.push({ severity: 'sitno', place: 'prvi odlomak', quote: quoteOf(sentences[0]), note: '[SIMULACIJA] Simulirani nalaz za provjeru prikaza završnog pregleda.', fix: 'mehanicki' })
  const summary = sentences.length
    ? '[SIMULACIJA] Simulirani sadržajni pregled: tekst nije ocijenio AI.'
    : '[SIMULACIJA] Nema teksta za pregled.'
  return `${AUDIT_JSON_OPEN}\n${JSON.stringify({ summary, findings })}\n${AUDIT_JSON_CLOSE}`
}

function queryExpansion(prompt: string): string {
  const topic = fencedData(prompt, 'tema').replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/\s+/).filter((word) => word.length > 2).slice(0, 4)
  const base = topic.length >= 2 ? topic : ['akademski', 'rad']
  const hr = [base.slice(0, 3).join(' '), `${base.slice(0, 2).join(' ')} analiza`]
  const en = [`${base.slice(0, 2).join(' ')} literature review`, `${base.slice(0, 2).join(' ')} empirical study`]
  return JSON.stringify({ hr, en })
}

/**
 * Simulirani probir (staging): svaki dani kandidat dobiva "da" s oznakom simulacije, da se tok (spremanje izvora,
 * puni tekst, naplata) moze provjeriti. Id-ovi su samo oni iz ograde kandidata; nijedan novi izvor.
 */
function sourceScreen(prompt: string): string {
  const ocjene = fencedData(prompt, 'kandidati (jedan JSON po retku)').split('\n').flatMap((line) => {
    try { const row = JSON.parse(line) as { id?: unknown }; return typeof row.id === 'string' ? [{ id: row.id, ocjena: 'da', razlog: 'Simulirana ocjena (staging), nije ocjena modela.' }] : [] } catch { return [] }
  })
  return JSON.stringify({ ocjene })
}

/**
 * Simulirana web pretraga (staging): jedna pretraga s tri lazna rezultata na rezerviranoj domeni `.invalid` (nikad
 * stvarna adresa, nikad mreza) i JSON koji ih navodi. Naslovi nose oznaku simulacije i temu, da tok (provjera poveznica,
 * filtar relevantnosti, probir, naplata pretrage) radi kao s pravim alatom, a student vidi da izvor nije stvaran.
 */
export const SIMULATED_WEB_HOST = 'simulacija.katedra.invalid'
function webSearch(prompt: string): { text: string; webSearch: NonNullable<SimulatedCompletion['webSearch']> } {
  const topic = fencedData(prompt, 'tema').replace(/\s+/g, ' ').trim().slice(0, 160) || 'tema rada'
  const results = [1, 2, 3].map((n) => ({ url: `https://${SIMULATED_WEB_HOST}/izvor/${n}`, title: `[SIMULACIJA] ${topic} (${n})` }))
  const kandidati = results.map((r, i) => ({ url: r.url, naslov: r.title, autori: ['Simulacija, Ana'], godina: 2024, izvor: 'Simulirani časopis', doi: null, jezik: 'hr', vrsta: i === 2 ? 'ocjenski_rad' : 'clanak', zasto: 'Simulirani pogodak (staging), nije stvaran izvor.' }))
  return { text: JSON.stringify({ kandidati }), webSearch: { query: topic, results } }
}

function shorten(prompt: string, maxOutputTokens: number): string {
  const sentences = sentencesOf(fencedData(prompt, 'označeni tekst') || fencedData(prompt, 'tekst aktivne sekcije'))
  const kept = sentences.slice(0, Math.max(1, Math.ceil(sentences.length * 0.6)))
  return fitTokens(`${SIMULATION_MARKER}\n\n${kept.join(' ') || 'Nema teksta za skraćivanje.'}`, maxOutputTokens)
}

function sectionHelp(prompt: string, maxOutputTokens: number): string {
  const section = lineValue(prompt, 'AKTIVNA SEKCIJA: ') || 'ovaj dio rada'
  const text = [
    SIMULATION_MARKER,
    '',
    `Simulirani odgovor za dio "${clean(section, 80)}". Pravi asistent ovdje bi odgovorio na tvoje pitanje ili dao sadržajnu recenziju. Na stagingu odgovor ne piše AI, pa ga koristi samo za provjeru toka: prikaz, spremanje i naplatu.`,
  ].join('\n')
  return fitTokens(text, maxOutputTokens)
}

/** Deterministicki odgovor za jednu uputu. */
export function simulateCompletion(input: SimulationInput): SimulatedCompletion {
  const kind = classifySimulationTask(input)
  const max = Math.max(1, Math.floor(input.maxOutputTokens))
  const web = kind === 'source_web_search' ? webSearch(input.prompt) : null
  const text = (() => {
    switch (kind) {
      case 'source_web_search': return web!.text
      case 'plan': return plan(input.prompt)
      case 'final_review': return finalReview(input.prompt)
      case 'citation_check': return citationCheck(input.prompt)
      case 'ai_statement': return statement(input.prompt, max)
      case 'summary_en': return summaryEn(input.prompt, max)
      case 'query_expansion': return queryExpansion(input.prompt)
      case 'source_screen': return sourceScreen(input.prompt)
      // Bez prijedloga pojmova vrijedi deterministicki rjecnik (concepts.ts).
      case 'source_concepts': return JSON.stringify({ pojmovi: [] })
      case 'diagram': return diagramRows(input.prompt)
      case 'mentor_photo': return JSON.stringify({ primjedbe: [{ tekst: `${SIMULATION_MARKER} Ovdje treba izvor.`, uz_tekst: null, dio: 'P1', zadatak: 'Dodaj izvor.', sigurnost: 'srednja' }], ima_jos: false })
      // Simulacija ne prosuđuje potporu: nijedan prijedlog, tekst ostaje kakav jest.
      case 'source_repair': return JSON.stringify({ popravci: [] })
      // Simulacija ne prosuđuje rečenice: svi nalazi ostaju.
      case 'citation_review': return JSON.stringify({ ocjene: [] })
      case 'shorten': return shorten(input.prompt, max)
      case 'section_help': return sectionHelp(input.prompt, max)
      default: return writing(kind, input.prompt, max)
    }
  })()
  return {
    kind,
    text,
    usage: {
      inputTokens: tokens(input.system.length + input.prompt.length),
      outputTokens: Math.max(1, Math.min(max, tokens(text.length))),
    },
    ...(web ? { webSearch: web.webSearch } : {}),
  }
}

// ---------- mrezni sloj: SSE u formatu providera ----------

type Obj = Record<string, unknown>
const obj = (value: unknown): Obj => (value && typeof value === 'object' && !Array.isArray(value) ? value as Obj : {})
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

function blockText(content: unknown): string {
  if (typeof content === 'string') return content
  return list(content).map(obj).map((block) => (typeof block.text === 'string' ? block.text : '')).filter(Boolean).join('\n\n')
}

type WireProvider = 'anthropic' | 'openai' | 'google'

function wireProvider(url: string): WireProvider | null {
  let host = ''
  try { host = new URL(url).hostname } catch { return null }
  if (host === 'api.anthropic.com') return 'anthropic'
  if (host === 'api.openai.com') return 'openai'
  if (host === 'generativelanguage.googleapis.com') return 'google'
  return null
}

function readRequest(provider: WireProvider, body: Obj): SimulationInput {
  if (provider === 'anthropic') {
    const system = typeof body.system === 'string' ? body.system : blockText(body.system)
    return { system, prompt: list(body.messages).map((message) => blockText(obj(message).content)).join('\n\n'), maxOutputTokens: Number(body.max_tokens) || 1024 }
  }
  if (provider === 'openai') {
    return {
      system: typeof body.instructions === 'string' ? body.instructions : '',
      prompt: list(body.input).map((message) => blockText(obj(message).content)).join('\n\n'),
      maxOutputTokens: Number(body.max_output_tokens) || 1024,
    }
  }
  return {
    system: blockText(obj(body.systemInstruction).parts),
    prompt: list(body.contents).map((message) => blockText(obj(message).parts)).join('\n\n'),
    maxOutputTokens: Number(obj(body.generationConfig).maxOutputTokens) || 1024,
  }
}

/** Komadi teksta kao delte (cijeli znakovi, nikad pola UTF-16 para). */
function chunks(text: string, size = 48): string[] {
  const characters = Array.from(text)
  const out: string[] = []
  for (let index = 0; index < characters.length; index += size) out.push(characters.slice(index, index + size).join(''))
  return out
}

const frame = (data: unknown, event?: string) => `${event ? `event: ${event}\n` : ''}data: ${JSON.stringify(data)}\n\n`

/** Svi okviri odgovora redom, ukljucujuci potrosnju i zavrsni dogadaj providera. */
export function simulatedFrames(provider: WireProvider, completion: SimulatedCompletion, model: string): string[] {
  const parts = chunks(completion.text)
  const { inputTokens, outputTokens } = completion.usage
  if (provider === 'anthropic') {
    const web = completion.webSearch
    // Isti oblik kao stvarni alat web_search: server_tool_use, web_search_tool_result, pa tekst; potrosnja javlja pretragu.
    const tool = web ? [
      frame({ type: 'content_block_start', index: 0, content_block: { type: 'server_tool_use', id: 'srvtoolu_simulacija', name: 'web_search', input: {} } }, 'content_block_start'),
      frame({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ query: web.query }) } }, 'content_block_delta'),
      frame({ type: 'content_block_stop', index: 0 }, 'content_block_stop'),
      frame({ type: 'content_block_start', index: 1, content_block: { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_simulacija', content: web.results.map((r) => ({ type: 'web_search_result', url: r.url, title: r.title, encrypted_content: 'simulacija', page_age: null })) } }, 'content_block_start'),
      frame({ type: 'content_block_stop', index: 1 }, 'content_block_stop'),
    ] : []
    const at = web ? 2 : 0
    return [
      frame({ type: 'message_start', message: { id: 'msg_simulacija', type: 'message', role: 'assistant', model, content: [], usage: { input_tokens: inputTokens, output_tokens: 1 } } }, 'message_start'),
      ...tool,
      frame({ type: 'content_block_start', index: at, content_block: { type: 'text', text: '' } }, 'content_block_start'),
      ...parts.map((text) => frame({ type: 'content_block_delta', index: at, delta: { type: 'text_delta', text } }, 'content_block_delta')),
      frame({ type: 'content_block_stop', index: at }, 'content_block_stop'),
      frame({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: outputTokens, ...(web ? { server_tool_use: { web_search_requests: 1 } } : {}) } }, 'message_delta'),
      frame({ type: 'message_stop' }, 'message_stop'),
    ]
  }
  if (provider === 'openai') {
    return [
      frame({ type: 'response.created', response: { id: 'resp_simulacija', model } }),
      ...parts.map((delta) => frame({ type: 'response.output_text.delta', delta })),
      frame({ type: 'response.completed', response: { id: 'resp_simulacija', model, usage: { input_tokens: inputTokens, input_tokens_details: { cached_tokens: 0 }, output_tokens: outputTokens } } }),
    ]
  }
  const last = parts.length - 1
  return (parts.length ? parts : ['']).map((text, index) => frame({
    candidates: [{ content: { role: 'model', parts: [{ text }] }, ...(index === Math.max(0, last) ? { finishReason: 'STOP' } : {}) }],
    ...(index === Math.max(0, last) ? { usageMetadata: { promptTokenCount: inputTokens, candidatesTokenCount: outputTokens, totalTokenCount: inputTokens + outputTokens } } : {}),
  }))
}

function abortError(): Error {
  const error = new Error('Zahtjev je prekinut.')
  error.name = 'AbortError'
  return error
}

/**
 * Lazni fetch simuliranog providera. Prima samo adrese triju dopustenih providera; sve ostalo dobiva
 * 404 bez mreznog poziva. Kasnjenje se primjenjuje prije prvog i izmedu okvira; prekid (signal) se postuje.
 */
export function createSimulatedFetch({ latencyMs }: { latencyMs: number }): FetchImpl {
  const wait = (signal?: AbortSignal | null) => new Promise<void>((resolve, reject) => {
    if (signal?.aborted) { reject(abortError()); return }
    if (latencyMs <= 0) { resolve(); return }
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve() }, latencyMs)
    const onAbort = () => { clearTimeout(timer); reject(abortError()) }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const provider = wireProvider(url)
    if (!provider) return new Response(JSON.stringify({ error: 'Simulacija ne poznaje ovu adresu.' }), { status: 404 })
    let body: Obj
    try { body = obj(JSON.parse(typeof init?.body === 'string' ? init.body : '')) } catch { return new Response(JSON.stringify({ error: 'Neispravan zahtjev.' }), { status: 400 }) }
    const signal = init?.signal
    await wait(signal)
    const model = typeof body.model === 'string' ? body.model : decodeURIComponent(/models\/([^:]+):/.exec(url)?.[1] ?? 'simulacija')
    const frames = simulatedFrames(provider, simulateCompletion(readRequest(provider, body)), model)
    const encoder = new TextEncoder()
    let index = 0
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (index >= frames.length) { controller.close(); return }
        if (index > 0) {
          try { await wait(signal) } catch (error) { controller.error(error); return }
        }
        controller.enqueue(encoder.encode(frames[index]))
        index += 1
      },
    })
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream', 'x-katedra-ai-simulation': 'active' } })
  }
}

/** Odgovor na svaki poziv dok je simulacija odbijena: nikad mreza, ni prema pravom provideru. */
const refusedFetch: FetchImpl = async () => new Response(JSON.stringify({ error: 'AI simulacija je odbijena za ovaj deploy.' }), { status: 503 })

/**
 * Zadani fetch prema AI providerima: simulacija kad je aktivna, odbijanje kad je odbijena, inace pravi
 * fetch (citan u trenutku poziva, da testovi koji zamijene globalni fetch i dalje rade).
 */
export function providerFetch(mode: AiSimulationMode = currentAiSimulation()): FetchImpl {
  if (mode.mode === 'active') return createSimulatedFetch({ latencyMs: mode.latencyMs })
  if (mode.mode === 'refused') return refusedFetch
  return (input, init) => globalThis.fetch(input, init)
}
