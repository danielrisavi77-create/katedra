// Što rad kaže o sebi prema onome što aplikacija zna: koliko izvora doista citira, kojih vrsta i iz kojeg razdoblja, što od njih ima
// puni tekst na uređaju i postoji li prikaz na koji se tekst poziva. Sudac je u sva četiri probna rada našao takvu netočnu rečenicu
// (2026-12-24: "Građu čini 30 izvora" uz popis od 22). Nalaz daje točne podatke i pitanje; tekst mijenja student.
import { MARKERS } from '../../academic/markers'
import { withoutApparatus } from '../../academic/section-roles'
import { firstAuthorLabel } from '../../academic/author-names'
import type { EvidenceSourceRecord } from '../../evidence/types'
import { citationUsage } from '../../manuscript/citation-check'
import { citedReferenceList } from '../../manuscript/reference-list'
import type { ManuscriptSourceV1 } from '../../manuscript/types'
import { flat, placeOf, type ReviewPlace, type TextBlock } from './blocks'
import { sentences } from '../style/text'
import { clip } from './text'

export interface SelfReportIssue {
  priority: 'visok' | 'srednji'
  code: string
  question: string
  advice: string
  places: ReviewPlace[]
}

export interface SelfReportInput {
  blocks: readonly TextBlock[]
  sources: readonly ManuscriptSourceV1[]
  records: readonly EvidenceSourceRecord[] | null
  /** Prikazi koje tekst najavljuje, a u rukopisu ih nema (missingDisplays u lib/manuscript/displays.ts). */
  missingDisplays?: readonly string[]
  /** Prikazi koji imaju natpis u rukopisu (captionedDisplays). */
  captions?: readonly string[]
  style?: string | null
}

const UNITS = 'nula jedan dva tri četiri pet šest sedam osam devet deset jedanaest dvanaest trinaest četrnaest petnaest šesnaest sedamnaest osamnaest devetnaest'.split(' ')
const TENS = ' deset dvadeset trideset četrdeset pedeset šezdeset sedamdeset osamdeset devedeset'.split(' ')
const WORD_VALUE = new Map<string, number>([...UNITS.map((word, n) => [word, n] as const), ...TENS.flatMap((word, n) => (n > 1 ? [[word, n * 10] as const] : [])), ['dvije', 2], ['dvaju', 2], ['dviju', 2], ['triju', 3], ['četiriju', 4]])
const NUMBER = String.raw`(\d{1,3}|(?:${TENS.slice(2).join('|')})(?:\s+i)?\s+(?:${[...UNITS.slice(1, 10), 'dvije'].join('|')})|${[...WORD_VALUE.keys()].sort((a, b) => b.length - a.length).join('|')})`

/** "30", "osam", "dvadeset i dva"; null kad nije broj. */
export function croatianCount(text: string): number | null {
  const value = text.trim().toLocaleLowerCase('hr')
  if (/^\d+$/.test(value)) return Number(value)
  const parts = value.split(/\s+/).filter((word) => word !== 'i').map((word) => WORD_VALUE.get(word))
  return parts.length && parts.every((part) => part !== undefined) ? parts.reduce<number>((sum, part) => sum + (part as number), 0) : null
}

/** Broj uz imenicu, s najviše dva pridjeva između ("osam ocjenskih radova"). */
const counted = (noun: string) => new RegExp(String.raw`(?<![\p{L}\d.,–-])${NUMBER}\s+(?:(?!od(?![\p{L}])|i(?![\p{L}]))\p{L}+\s+){0,2}?(?:${noun})(?!\p{L})`, 'giu')
const TOTAL = counted('izvor(?:a|i)?|jedinic[ae] literature|bibliografsk(?:ih|e) jedinic[ae]')
const KINDS: ReadonlyArray<{ type: string; label: string; stated: RegExp }> = [
  { type: 'article', label: 'članci', stated: counted('član(?:ak|ka|aka)') },
  { type: 'book', label: 'knjige', stated: counted('knjig[ae]?') },
  { type: 'thesis', label: 'ocjenski radovi', stated: new RegExp(String.raw`(?<![\p{L}\d.,–-])${NUMBER}\s+(?:ocjensk|diplomsk|završn|kvalifikacijsk)\p{L}*(?:\s+i\s+\p{L}+)?\s+rad(?:ova|a)?(?!\p{L})`, 'giu') },
]
const OTHER_KINDS: Readonly<Record<string, string>> = { chapter: 'poglavlja', report: 'izvještaji', conference: 'konferencijski radovi', preprint: 'preprinti', legal: 'propisi i odluke' }

/** Rečenica govori o građi ovoga rada, a ne o pojedinom istraživanju. */
const ABOUT_MATERIAL = /(?<!\p{L})(?:građ(?:a|u|e|i|om)|korpus\p{L}*|popis literature|(?:rad|pregled)(?:\s+\p{L}+)?\s+(?:temelji|oslanja|obuhvaća|uključuje)|(?:temelji|oslanja)\s+se)(?!\p{L})/iu
/** Glagol neposredno ispred broja: "građu čini 30 izvora", a ne "kad se dva izvora iz građe razilaze". */
const COUNTS = /(?<!\p{L})(?:čin[ie]|sadrž|ima|obuhva[ćt]|uključ|temelji se|oslanja se|se temelji|se oslanja|korišten|odabran|pregledan|analiziran|citira)\p{L}*\s+(?:\p{L}+\s+){0,3}$/iu
/** Rečenica koja opisuje građu ovoga rada; "definiranje se temelji na promatranju" to nije. */
const DESCRIBES = /(?<!\p{L})(?:(?:građ[ue]|korpus)\s+(?:\p{L}+\s+){0,2}čin[ie]|(?:rad|pregled)\s+(?:(?!ne\s)\p{L}+\s+){0,2}(?:temelji|oslanja)|(?:temelji|oslanja)\s+se\s+(?:\p{L}+\s+)?(?:rad|pregled)(?!\p{L})|građa je\s+(?:\p{L}+\s+)?(?:odabran|biran))/iu
const LITERATURE = /(?<!\p{L})(?:izvor|literatur|rad(?:ov|u|a(?!\p{L}))|član(?:ak|ci|k)|knjig|publikacij|studij|istraživanj)/iu
const FULL_TEXT = /(?<!\p{L})(?:pun(?:i|og|oga|om|ome|im|ih)|cjelovit\p{L}*)\s+tekst\p{L}*|(?<!\p{L})u cijelosti (?:pročitan|dostup)|pročitan\p{L}* u cijelosti/iu
/** "samo sažetak", "preko sažetka", "prema dostupnim sažecima"; "sažeti prikaz" nije sažetak. */
const ABSTRACT_ONLY = /(?<!\p{L})saž(?:etak|etk\p{L}+|eci\p{L}*|etaka)(?!\p{L})/iu
const PERIOD = /objavljen\p{L}*\s+(?:\p{L}+\s+)?(?:između|od)\s+((?:19|20)\d{2})\.?\s*(?:godine\s+)?(?:do|i)\s+((?:19|20)\d{2})/iu

const LEFT_OUT = /(?<!\p{L})(?:izostavlj\p{L}*|isključen\p{L}*|nisu\s+(?:\p{L}+\s+)?(?:uključ|uvršt|korišt|navede)\p{L}*|ne\s+(?:navode|koriste|rabe)\s+se)/iu
const UNREADABLE = /(?<!\p{L})(?:(?:otvoriti|pronaći|pročitati|dohvatiti)(?!\p{L})|nedostup\p{L}*|bibliografsk\p{L}*\s+(?:zapis|podat)\p{L}*|bez\s+pun\p{L}*\s+tekst\p{L}*)/iu
const ALL_READ = /(?<!\p{L})sv(?:i|e|aki|ih)\s+(?:\p{L}+\s+){0,3}(?:izvor\p{L}*|radovi|rad|člancima?|članci)(?!\p{L})/iu

const STUDY = String.raw`(?:istraživanj\p{L}*|studij\p{L}+|rad(?:a|u|ova|ovima)?|pregled(?:a|u|ima|nih radova)?|izvor(?:a|u|ima)?|član(?:ak|ka|ku|aka|cima)|ispitivanj\p{L}*|metaanaliz\p{L}*)`
const NONE = String.raw`(?:nijed(?:an|no|na|nom|noga?|nome|noj)|ni\s+(?:u|kod)\s+jedn(?:om|ome|oj|oga?))`
/** "nijedno (od tih četiriju) istraživanje", ili "nijedno od njih" i "ni u jednom" čija je imenica u istom odlomku. */
const NONE_NAMED = new RegExp(String.raw`(?<!\p{L})${NONE}\s+(?:od\s+)?(?:\p{L}+\s+){0,2}?${STUDY}(?!\p{L})`, 'iu')
const NONE_BARE = new RegExp(String.raw`(?<!\p{L})(?:ni\s+u\s+jednom(?!\s+(?:od\s+)?\p{L}*\s*(?:trenutk|slučaj|razdoblj|skupin|uzork|primjer))|nijedno\s+od\s+njih)(?!\p{L})`, 'iu')
/** Tvrdnja da nešto nije istraživano ili nađeno; "nijedan izvor nije besplatan" to nije. */
const NOT_DONE = /(?<!\p{L})(?:nije|nisu|ne)(?!\p{L})(?:\s+\p{L}+){0,6}?\s+(?:is)?(?:mjer|pit|prat|istraž|uspore|provjer|obuhva|izvje|navod|naved|nala|naš|utvr|potvr|prikaz|pokaz|mijenj|promatr|analiz|razma)\p{L}*/iu
const NOT_DONE_AFTER = /(?<!\p{L})(?:mjeri|ispitan|ispitiva|uspoređ|istraž|praćen|mijenja|navodi)(?!ivanj)\p{L}*\s+(?:\p{L}+\s+){0,2}(?:nije|nisu)(?!\p{L})/iu
const LIMITED = /(?<!\p{L})(?:prema\s+(?:\p{L}+\s+)?saž|sudeći|koliko\s+(?:je|se)\s+(?:poznato|vidi)|u\s+dostupn\p{L}+\s+saž)/iu
/** Tvrdnja o skupu koji rečenica sama imenuje ("nijedno od tih dvaju"): mjerodavni su izvori odlomka, ne cijeli popis. */
const NARROW = new RegExp(String.raw`(?<!\p{L})(?:${NONE}\s+od|ni\s+u\s+jednom)(?!\p{L})`, 'iu')

/** "nijedno od (tih) dvaju istraživanja": koliko ih rečenica obuhvaća. */
const STATED_SET = new RegExp(String.raw`(?<!\p{L})${NONE}\s+od\s+(?:tih|ovih|navedenih)?\s*${NUMBER}(?!\p{L})`, 'iu')

const label = (source: ManuscriptSourceV1): string => {
  const people = source.authors?.split(';').map((item) => item.trim()).filter(Boolean) ?? []
  const first = firstAuthorLabel(source.authors)
  return first ? `${first}${people.length > 1 ? ' i sur.' : ''}${source.year ? `, ${source.year}` : ''}` : clip(source.title, 60)
}
const listed = (sources: readonly ManuscriptSourceV1[], max = 5): string => `${sources.slice(0, max).map(label).join('; ')}${sources.length > max ? ` i još ${sources.length - max}` : ''}`
const yearsOf = (sources: readonly ManuscriptSourceV1[]): number[] => sources.map((source) => Number(/\d{4}/.exec(source.year ?? '')?.[0])).filter((year) => year > 1500)

/** "Slika 1, Slika 2, Slika 3, Tablica 4" kao "Slika 1 do 3, Tablica 4". */
function ranges(names: readonly string[]): string {
  const out: Array<{ kind: string; from: string; to: string }> = []
  const kinds = [...new Set(names.map((name) => name.split(' ')[0]))]
  const sorted = kinds.flatMap((kind) => names.filter((name) => name.startsWith(`${kind} `)).sort((a, b) => a.localeCompare(b, 'hr', { numeric: true })))
  for (const name of sorted) {
    const [kind, number] = name.split(' ')
    const last = out.at(-1)
    if (last?.kind === kind && /^\d+$/.test(number) && Number(number) === Number(last.to) + 1) last.to = number
    else out.push({ kind, from: number, to: number })
  }
  return out.map(({ kind, from, to }) => (from === to ? `${kind} ${from}` : `${kind} ${from} do ${to}`)).join(', ')
}

interface Line { block: TextBlock; text: string }

/** Točan opis citiranih izvora, da ga student može prepisati. */
function described(cited: readonly ManuscriptSourceV1[], full: number | null): string {
  const kinds = new Map<string, number>()
  for (const source of cited) { const name = KINDS.find((kind) => kind.type === source.type)?.label ?? OTHER_KINDS[source.type ?? ''] ?? 'ostalo'; kinds.set(name, (kinds.get(name) ?? 0) + 1) }
  const years = yearsOf(cited)
  return `Tekst citira ${cited.length} izvora (${[...kinds].sort((a, b) => b[1] - a[1]).map(([name, n]) => `${name}: ${n}`).join(', ')})${years.length ? `, objavljenih od ${Math.min(...years)}. do ${Math.max(...years)}.` : '.'}${full === null ? '' : ` Puni tekst na ovom uređaju ima ${full}.`}`
}

function countIssue(lines: readonly Line[], cited: readonly ManuscriptSourceV1[], full: number | null, certain: boolean): SelfReportIssue | null {
  const statutes = cited.filter((source) => source.type === 'legal').length
  const wrong: Line[] = []
  for (const line of lines.filter(({ text }) => ABOUT_MATERIAL.test(text) || FULL_TEXT.test(text))) {
    const totals = [...line.text.matchAll(TOTAL)].map((match) => ({ n: croatianCount(match[1]), counts: COUNTS.test(line.text.slice(0, match.index)), read: FULL_TEXT.test(line.text.slice(Math.max(0, match.index - 60), match.index)) }))
    const all = totals.filter((item) => !item.read && item.counts && ABOUT_MATERIAL.test(line.text))
    let off = all.some((item) => item.n !== null && item.n !== cited.length && item.n !== cited.length - statutes)
    // Vrste se broje samo uz ukupan broj: "pet knjiga" samo za sebe može biti dio nabrajanja.
    if (all.length) off ||= KINDS.some((kind) => [...line.text.matchAll(kind.stated)].some((match) => croatianCount(match[1]) !== cited.filter((source) => source.type === kind.type).length))
    const period = ABOUT_MATERIAL.test(line.text) ? PERIOD.exec(line.text) : null
    const years = yearsOf(cited)
    if (period && years.length) off ||= Number(period[1]) !== Math.min(...years) || Number(period[2]) !== Math.max(...years)
    if (full !== null) off ||= totals.some((item) => item.read && item.n !== null && item.n !== full)
    if (off) wrong.push(line)
  }
  if (!wrong.length) return null
  return {
    priority: certain ? 'visok' : 'srednji', code: 'opis:broj-izvora', question: 'Koliko izvora rad stvarno navodi?',
    advice: `Podaci u rečenici ne odgovaraju citatima u tekstu. ${described(cited, full)}${certain ? '' : ' Neki citati u tekstu nemaju izvor na popisu, pa broj može biti i veći.'} Izvori koje rad ne citira nisu dio popisa literature.`,
    places: wrong.slice(0, 3).map(({ block, text }) => placeOf(block, clip(text), text)),
  }
}

export function checkSelfReport({ blocks, sources, records, missingDisplays = [], captions = [], style }: SelfReportInput): { issues: SelfReportIssue[]; note?: string } | null {
  const text = blocks.filter((block) => !['literatura', 'prilozi', 'summary', 'sazetak_strani'].includes(block.role))
  // Izjava o samostalnosti i sadržaj ne opisuju građu.
  const kept = new Set(withoutApparatus(text.map((block) => ({ title: block.section, block })), ({ block }) => block.text.length).map(({ block }) => block))
  const body = text.filter((block) => kept.has(block))
  if (!body.length) return null
  const lines = body.filter((block) => block.node.type === 'paragraph').flatMap((block) => sentences(flat(block.text)).map((text) => ({ block, text })))
  const issues: SelfReportIssue[] = []
  if (missingDisplays.length) {
    // Slike iz Worda se ne uvoze, a natpisi i rečenice o njima ostaju. Čim jedna slika ima samo natpis, ne zna se je li neka od ostalih
    // propust ili granica uvoza; isto vrijedi za tablice. Bez ijednog natpisa prikaza doista nema.
    const isTable = (name: string) => name.startsWith('Tablica')
    const leftInWord = (name: string) => missingDisplays.some((other) => isTable(other) === isTable(name) && captions.includes(other))
    const inWord = missingDisplays.filter(leftInWord)
    const absent = missingDisplays.filter((name) => !leftInWord(name))
    const first = (name: string) => lines.find(({ text }) => new RegExp(String.raw`(?<!\p{L})${name.slice(0, 4)}\p{L}*\s+${name.replace(/^\D+/, '').replace(/\./g, '\\.')}(?!\d)`, 'iu').test(text))
    const placesOf = (names: readonly string[]) => names.flatMap((name) => { const line = first(name); return line ? [placeOf(line.block, clip(line.text), line.text)] : [] }).slice(0, 3)
    if (absent.length) issues.push({ priority: 'visok', code: 'opis:prikaz', question: `Gdje je ${ranges(absent)}?`, advice: 'Tekst najavljuje prikaz kojeg u rukopisu nema. Umetni prikaz ili ispravi rečenicu o njemu.', places: placesOf(absent) })
    if (inWord.length) issues.push({ priority: 'srednji', code: 'opis:natpis', question: 'Jesu li svi prikazi u rukopisu?', advice: `Natpis ili rečenica ih spominje, a u rukopisu ih nema: ${ranges(inWord)}. Slike iz Worda se ne uvoze. Ako rad predaješ iz Katedre, umetni ih; ako ga predaješ iz svog Worda, provjeri da su ondje.`, places: placesOf(inWord) })
  }

  const list = citedReferenceList(body.filter((block) => block.role !== 'sazetak').map((block) => block.text).join('\n\n'), sources, style)
  // Goli brojevi (stariji rukopis): popis nije prorijeđen, pa se ne zna što je citirano.
  if (list.legacyNumbers || !list.entries.length) return issues.length ? { issues } : null
  const cited = list.entries
  // Uređaj bez ijednog teksta ne govori da izvori nisu pročitani: tekstovi mogu biti na drugom računalu.
  const known = records?.filter((record) => record.passages.length > 0) ?? []
  const withText = new Set(known.map((record) => record.sourceId))
  const unread = known.length ? cited.filter((source) => source.type !== 'legal' && !withText.has(source.id)) : []
  const bare = unread.filter((source) => !source.abstract?.trim())
  const count = countIssue(lines, cited, known.length ? cited.filter((source) => withText.has(source.id)).length : null, !list.missing.length)
  if (count) issues.push(count)

  const leftOut = bare.length ? lines.find(({ text }) => LEFT_OUT.test(text) && UNREADABLE.test(text)) : undefined
  if (leftOut) {
    issues.push({ priority: 'visok', code: 'opis:odabir', question: 'Jesu li ovi izvori doista otvoreni?', advice: `Rad kaže da takve izvore izostavlja, a citira izvore za koje Katedra nema ni sažetak ni tekst: ${listed(bare)}. Pronađi ih i pročitaj ili ispravi opis odabira.`, places: [placeOf(leftOut.block, clip(leftOut.text), leftOut.text)] })
  }
  const allRead = unread.length ? lines.find(({ text }) => ALL_READ.test(text) && FULL_TEXT.test(text) && !/(?<!\p{L})(?:nije|nisu|osim|većin)/iu.test(text)) : undefined
  if (allRead) {
    issues.push({ priority: 'visok', code: 'opis:puni-tekst', question: 'Jesu li svi izvori pročitani u cijelosti?', advice: `Na ovom uređaju nema punog teksta za: ${listed(unread)}. Pročitaj ih ili napiši da je dio čitan samo kao sažetak.`, places: [placeOf(allRead.block, clip(allRead.text), allRead.text)] })
  }
  const about = lines.filter(({ block, text }) => (block.role === 'metodologija' || block.role === 'uvod' || block.role === 'razrada') && ABOUT_MATERIAL.test(text))
  const material = about.find(({ text }) => DESCRIBES.test(text) && LITERATURE.test(text))
  if (!allRead && unread.length && material && !lines.some(({ block, text }) => block.role !== 'sazetak' && ABSTRACT_ONLY.test(text))) {
    issues.push({ priority: 'srednji', code: 'opis:sazeci', question: 'Zna li čitatelj što je pročitano samo kao sažetak?', advice: `Rad opisuje građu, a ne kaže da puni tekst nije dostupan za: ${listed(unread)}. Napiši to kao granicu rada ili pročitaj cijeli tekst.`, places: [placeOf(material.block, clip(material.text), material.text)] })
  }
  const universal = universalIssue(body, blocks, cited, unread)
  if (universal) issues.push(universal)
  return { issues, ...(known.length ? {} : { note: 'Na ovom uređaju nema teksta izvora, pa nije provjereno što je pročitano u cijelosti.' }) }
}

/**
 * "Nijedno istraživanje to nije ispitalo" kad je dio tih istraživanja poznat samo iz sažetka: sažetak ne navodi sve što je rad ispitao.
 * Pitanje, ne tvrdnja da je rečenica netočna.
 */
function universalIssue(body: readonly TextBlock[], blocks: readonly TextBlock[], cited: readonly ManuscriptSourceV1[], unread: readonly ManuscriptSourceV1[]): SelfReportIssue | null {
  if (!unread.length) return null
  const missing = new Set(unread.map((source) => source.id))
  const citedIn = (text: string): ManuscriptSourceV1[] => citationUsage(text, cited as ManuscriptSourceV1[]).cited.map((index) => cited[index])
  const found = new Map<string, ManuscriptSourceV1>()
  const places: ReviewPlace[] = []
  const tables = blocks.filter((block) => block.node.type !== 'paragraph')
  body.forEach((block, at) => {
    if (block.node.type !== 'paragraph' || block.role === 'sazetak') return
    const all = sentences(block.text)
    all.forEach((raw, index) => {
      const text = flat(raw)
      const named = NONE_NAMED.test(text)
      if (!named && !(NONE_BARE.test(text) && new RegExp(STUDY, 'iu').test(`${all[index - 1] ?? ''} ${text}`))) return
      if (LIMITED.test(text) || text.includes(MARKERS.needsSource) || !(NOT_DONE.test(text) || NOT_DONE_AFTER.test(text))) return
      const previous = body[at - 1]?.section === block.section ? body[at - 1].text : ''
      const own = citedIn(raw)
      // "Uspoređuje ih Tablica 2 ... ni u jednom nije ispitano": izvori su u tablici, a ne u odlomku.
      const table = /(?<!\p{L})tablic\p{L}*\s+\d/iu.test(text) ? tables.find((item) => item.section === block.section && item.block > block.block)?.text ?? '' : ''
      const near = own.length ? own : [table, block.text, previous].map(citedIn).find((list) => list.length) ?? []
      // Odlomak ne citira skup o kojem rečenica govori ("nijedan od pregleda" uz jedan citat): u obzir dolazi sve što rad citira.
      const set = NARROW.test(text) && (near.length > 1 || !named) ? near : own.length ? own : cited
      const relevant = set.filter((source) => missing.has(source.id))
      if (!relevant.length) return
      // Odlomak citira i druge radove, a pročitanih je dovoljno za skup o kojem rečenica govori: ne zna se tiče li se tvrdnja sažetaka.
      const stated = croatianCount(STATED_SET.exec(text)?.[1] ?? '')
      if (stated !== null && set.length > stated && set.length - relevant.length >= stated) return
      for (const source of relevant) found.set(source.id, source)
      places.push(placeOf(block, clip(text), text))
    })
  })
  if (!places.length) return null
  return {
    priority: 'srednji', code: 'opis:nijedno', question: 'Vidi li se to iz cijelog teksta tih radova?',
    advice: `Rad tvrdi da nešto nije ispitano ni u jednom radu, a ovi su na uređaju samo kao sažetak ili zapis: ${listed([...found.values()])}. Sažetak ne navodi sve što je ispitano. Provjeri puni tekst ili napiši „prema dostupnim sažecima”.`,
    places: places.slice(0, 5),
  }
}
