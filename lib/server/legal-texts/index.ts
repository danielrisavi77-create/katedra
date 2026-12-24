// Službeni tekst članaka pravnih izvora kao građa u uputi modelu (samo server). Izvor teksta je snimka
// eu-treaties-hr-2016.json koju generira scripts/legal-texts/eu-treaties.mjs iz službenog XHTML-a Ureda za
// publikacije (Cellar), s podrijetlom (poveznica, verzija, datum preuzimanja, uvjeti ponovne uporabe). Tekst se
// nikad ne piše rukom ni po sjećanju; Opća uredba o zaštiti podataka i Povelja su u eu-acts-hr.json (isti postupak,
// scripts/legal-texts/eu-acts.mjs); akt bez snimke ne dobiva odlomke (model tada ne tvrdi što članak kaže).
//
// Hrvatski propisi su u nn-acts-hr.json (scripts/legal-texts/narodne-novine.mjs). Narodne novine ne objavljuju važeći pročišćeni
// tekst, pa svaki odlomak propisa RH počinje oznakom u uglatim zagradama: broj NN iz kojeg je tekst, a za članak koji je novela
// djelomično mijenjala i popis izmjena s uputom da se ne navodi kao važeći (nnLabel). Ni jedan članak se ovdje ne spaja s novelom.
//
// Odlomak ima lokator "čl. N" (pageKind `article`), pa ga model citira člankom, a provjera citata uspoređuje
// tvrdnju s tekstom članka. Dug stavak dijeli se na granici rečenice da stane u izvadak odlomka upute.
import { legalActOf, type LegalSourceLike } from '../../academic/legal-source'
import type { EvidenceSnapshot } from '../../manuscript/ai-task-contract'
import { rankPassages } from '../../evidence/rank'
import { foldDiacritics, tokenize } from '../../evidence/text'
import { footnotePieces, inlineFootnotes, matchFootnoteSource } from '../../manuscript/footnote-citations'
import acts from './eu-acts-hr.json'
import nnActs from './nn-acts-hr.json'
import snapshot from './eu-treaties-hr-2016.json'

export interface LegalTextParagraph { n: number | null; text: string }
/** Izmjena koja nije unesena u tekst članka: doslovna uputa novele ili izreka Ustavnog suda; `from` je budući dan stupanja na snagu. */
export interface LegalTextChange { nn: string; article: number | null; text: string; from?: string }
export interface LegalTextArticle {
  number: number
  /** Slovo dodanog članka ("17.a"). */
  letter?: string
  former?: string
  heading?: string
  paragraphs: LegalTextParagraph[]
  /** Broj NN iz kojeg je tekst članka (osnovni tekst ili novela koja je članak zamijenila ili dodala). Samo propisi RH. */
  nn?: string
  changes?: LegalTextChange[]
  /** Broj NN kojim je članak brisan. */
  repealed?: string
  /** Članak koji još nije na snazi: dan stupanja na snagu. */
  future?: string
}
export interface LegalTextAct {
  celex?: string
  key: string
  title: string
  language: string
  version: string
  manifestation?: string | null
  sourceUrl: string
  eurlexUrl?: string
  /** Propisi RH: dan do kojeg je popis novela provjeren, broj NN osnovnog teksta i popis novela. */
  checkedAt?: string
  baseNn?: string
  novels?: Array<{ nn: string; url: string; published: string; kind?: string }>
  obtainedAt: string
  licence: string
  attribution: string
  articles: LegalTextArticle[]
}

export const LEGAL_TEXTS: readonly LegalTextAct[] = [...(snapshot as { acts: LegalTextAct[] }).acts, ...(acts as { acts: LegalTextAct[] }).acts, ...(nnActs as unknown as { acts: LegalTextAct[] }).acts]

/** Najviše znakova u jednom odlomku (izvadak odlomka u uputi je 700 znakova, source-context PASSAGE_QUOTE_CHARS). */
export const LEGAL_PASSAGE_CHARS = 650
/** Najviše odlomaka službenog teksta po zadatku pisanja kad dio nije pravno težak (rangirani po dijelu). */
export const LEGAL_PASSAGES_MAX = 8
/** Najviše odlomaka kad je dio pravna analiza (plan ili fokus imenuje više članaka ili odlučivanje). */
export const LEGAL_PASSAGES_HEAVY_MAX = 20
/** Najviše članaka po zadatku pisanja (običan, pravno težak dio). */
export const LEGAL_ARTICLES_MAX = 4
export const LEGAL_ARTICLES_HEAVY_MAX = 8
/** Najrelevantniji članci dijela stižu cijeli, svi stavci redom (test engina 2026-12-22: ZR čl. 29 bez st. 1 do 3, čl. 6 bez st. 1 t. (f)). */
export const LEGAL_WHOLE_ARTICLES = 2
export const LEGAL_WHOLE_ARTICLES_HEAVY = 3
/** Dulji članak (popis definicija, prijelazne odredbe) daje samo najbliže odlomke. */
const LEGAL_WHOLE_ARTICLE_CHARS = 4_500
/** Granica znakova službenog teksta za jedan dio, kroz sve akte: ne smije istisnuti građu iz literature. */
export const LEGAL_PART_CHARS = 14_000
/** Najviše odlomaka članaka koje poglavlje citira (provjera citata); svaki citirani članak dobiva prvi odlomak prije ostalih. */
export const LEGAL_CITED_MAX = 40

export function legalTextFor(source: LegalSourceLike): LegalTextAct | null {
  const act = legalActOf(source)
  if (!act) return null
  return LEGAL_TEXTS.find((item) => (act.celex ? item.celex === act.celex : !item.celex && item.key === act.key)) ?? null
}

// Slovo članka ("17.a") je dio broja: 17 + redni broj slova / 100, da skupovi, rasponi i poredak rade s jednim brojem.
const ARTICLE_LETTERS = ['a', 'b', 'c', 'č', 'ć', 'd', 'dž', 'đ', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'lj', 'm', 'n', 'nj', 'o', 'p', 'q', 'r', 's', 'š', 't', 'u', 'v', 'w', 'x', 'y', 'z', 'ž']
export function articleId(number: number, letter?: string): number {
  return letter ? Math.round(number * 100 + ARTICLE_LETTERS.indexOf(letter.toLowerCase()) + 1) / 100 : number
}
/** Oznaka članka za lokator: 17.01 daje "17.a", 24 daje "24". */
export function articleLabel(id: number): string {
  const letter = ARTICLE_LETTERS[Math.round((id % 1) * 100) - 1]
  return letter ? `${Math.floor(id)}.${letter}` : String(id)
}

const hrDay = (iso: string): string => iso.split('-').reverse().map(Number).join('.') + '.'

/**
 * Oznaka na početku svakog odlomka propisa RH: iz kojeg je broja NN i smije li se navesti kao važeći. Pisac i provjera
 * citata vide samo odlomak, pa upozorenje mora stajati u njemu.
 */
export function nnLabel(act: LegalTextAct, article: LegalTextArticle): string {
  if (!article.nn) return ''
  const list = (changes: readonly LegalTextChange[]) => [...new Set(changes.map((change) => change.nn))].join(', ')
  const now = (article.changes ?? []).filter((change) => !change.from)
  const later = (article.changes ?? []).filter((change) => change.from)
  if (now.length) return `[NN ${article.nn}; MIJENJAN: NN ${list(now)}; ovo nije važeći tekst, provjeri pročišćeni tekst] `
  if (later.length) return `[NN ${article.nn}; izmjena NN ${list(later)} vrijedi tek od ${hrDay(later[0].from ?? '')}] `
  return `[NN ${article.nn}${act.checkedAt ? `; novele provjerene ${hrDay(act.checkedAt)}` : ''}] `
}

/** Stavak u dijelove do `max` znakova, na granici rečenice (rečenica dulja od granice ostaje cijela). */
export function chunkParagraph(text: string, max: number = LEGAL_PASSAGE_CHARS): string[] {
  if (text.length <= max) return [text.replace(/\n/g, ' ')]
  // Redni broj stavka ("1.") na početku nije kraj rečenice: ostaje uz tekst stavka.
  const sentences = text.split(/(?<=[.;:])(?<!^\d{1,3}\.)\s+(?=[\p{Lu}(\d—–-])|\n/u)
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

/** Najveći raspon članaka koji se razlaže ("čl. 15. do 22."). */
const ARTICLE_RANGE_MAX = 40

/** Popis brojeva iza "čl." počevši od `from`: "24", "24. st. 2", "24, 31 i 42", "24. st. 1. i 31", "13., 15. do 22., 35.". */
function articleList(text: string, from: number): { numbers: number[]; end: number } {
  const numbers: number[] = []
  // Četiri znamenke samo do 1199 (Zakon o obveznim odnosima ima 1165 članaka); "2016" je godina. Slovo stoji odmah iza broja.
  const item = /\s*(1[01]\d{2}|\d{1,3})(?!\d)(?:\.?(dž|lj|nj|[a-zčćđšž])(?!\p{L}))?(?:\.?\s*(?:st|t|toč)\.\s*(?:\d+\.?|\(?[a-z]\)?(?![\p{L}])))*/yu
  const separator = /\.?\s*(?:,|;|(?<![\p{L}])(?:i|te|do)(?![\p{L}])|[-–])\s*(?=(?:1[01]\d{2}|\d{1,3})(?!\d))/yu
  let at = from
  let range = false
  for (;;) {
    item.lastIndex = at
    const found = item.exec(text)
    if (!found) break
    const number = articleId(Number(found[1]), found[2])
    const previous = numbers[numbers.length - 1]
    if (range && previous !== undefined && number > previous && number - previous <= ARTICLE_RANGE_MAX) for (let n = Math.floor(previous) + 1; n < number; n += 1) numbers.push(n)
    numbers.push(number)
    at = item.lastIndex
    separator.lastIndex = at
    const sep = separator.exec(text)
    if (!sep) break
    range = /(?:do|[-–])\s*$/.test(sep[0])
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

/** Nazivi akata uz broj članka, redom od određenijeg (Zakon o provedbi Opće uredbe nije Opća uredba). `null`: akt bez snimke. */
const ACT_NAMES: ReadonlyArray<readonly [string | null, string]> = [
  // Članak novele nije članak zakona koji ona mijenja.
  [null, '[Zz]akon\\p{L}* o (?:izmjen|dopun)\\p{L}*(?: i (?:izmjen|dopun)\\p{L}*)? (?:[Zz]akon\\p{L}*(?: o \\p{L}+(?: \\p{L}+){0,2})?|[Kk]aznen\\p{L}+ zakon\\p{L}*)'],
  ['ZR', 'ZR|[Zz]akon\\p{L}* o radu'],
  ['ZKP', 'ZKP|[Zz]akon\\p{L}* o kaznenom postupku'],
  ['KZ', 'KZ|[Kk]aznen\\p{L}+ [Zz]akon\\p{L}*'],
  ['ZPP', 'ZPP|[Zz]akon\\p{L}* o parničnom postupku'],
  ['ZOO', 'ZOO|[Zz]akon\\p{L}* o obveznim odnosima'],
  ['ZUP', 'ZUP|[Zz]akon\\p{L}* o općem upravnom postupku'],
  ['ZUS', 'ZUS|[Zz]akon\\p{L}* o upravnim sporovima'],
  ['ZTD', 'ZTD|[Zz]akon\\p{L}* o trgovačkim društvima'],
  ['Ustav', '[Uu]stav(?:a|u|om)?'],
  ['ZPOUZP', 'ZPOUZP|[Zz]akon\\p{L}* o provedbi [Oo]pće [Uu]redbe'],
  ['OUZP', 'OUZP|GDPR|[Oo]pć\\p{L}+ [Uu]redb\\p{L}+|[Uu]redb\\p{L}+ \\(EU\\) 2016/679'],
  ['Povelja', '[Pp]ovelj\\p{L}+'],
  ['UFEU', 'UFEU'],
  ['UEU', 'UEU'],
  [null, 'EKLJP|[Kk]onvencij\\p{L}+|[Uu]stav\\p{L}*|[Zz]akon\\p{L}*|[Dd]irektiv\\p{L}+|[Uu]redb\\p{L}+|[Pp]ravilnik\\p{L}*'],
]
const ACT_NAME = new RegExp(ACT_NAMES.map(([, source]) => `(?<!\\p{L})(${source})(?!\\p{L})`).join('|'), 'gu')

/** Akti koje isječak imenuje, redom; `undefined` kad ne imenuje nijedan. */
function actsIn(text: string): Array<string | null> {
  return [...text.matchAll(ACT_NAME)].map((match) => ACT_NAMES[match.slice(1, ACT_NAMES.length + 1).findIndex((group) => group !== undefined)][0])
}

/**
 * Članci u tekstu s aktom kojem pripadaju: naziv odmah iza lokatora ("čl. 8. Konvencije", "članak 88. Opće uredbe"), inače
 * zadnji naziv ispred njega u istoj rečenici ili fusnoti ("Uredba (EU) 2016/679, SL L 119, čl. 5."). `undefined`: akt nije
 * imenovan. Bez ovoga bi članak 8. Konvencije povukao članak 8. Opće uredbe.
 */
function attributedArticles(text: string): Array<{ numbers: number[]; act: string | null | undefined }> {
  const out: Array<{ numbers: number[]; act: string | null | undefined }> = []
  for (const match of text.matchAll(/(?:čl\.|član(?:c[a-zčćšđž]*|ak|k[a-zčćšđž]*))\s*(?=\d)/giu)) {
    const { numbers, end } = articleList(text, match.index + match[0].length)
    if (!numbers.length) continue
    const after = text.slice(end, end + 70).split(/[\];(]|(?:čl\.|član)/u, 1)[0]
    const before = text.slice(Math.max(0, match.index - 90), match.index).split(/[\];]|\.\s+(?=\p{Lu})/u).pop() ?? ''
    // Naziv iza lokatora vrijedi samo odmah iza njega (počinje unutar tri riječi, a može biti dulji: "Zakona o općem upravnom postupku"), da sljedeći akt u nabrajanju ne preuzme članak.
    const near = after.split(/\s+/).slice(0, 4).join(' ').length
    const next = [...after.replace(/\s+/g, ' ').matchAll(ACT_NAME)].find((item) => item.index < near)
    const named = next ? actsIn(next[0])[0] : actsIn(before).pop()
    out.push({ numbers, act: named })
  }
  return out
}

/** Članci zadanog akta u planu i fokusu: imenovani uz taj akt ili bez akta, nikad uz drugi akt. */
export function namedArticlesOf(text: string, key: string): number[] {
  return [...new Set(attributedArticles(text).filter((item) => item.act === key || item.act === undefined).flatMap((item) => item.numbers))]
}

/**
 * Članci akta koje poglavlje citira: uz kraticu u zagradi (citedArticles), uz naziv akta u rečenici i u fusnotama
 * ("^[Uredba (EU) 2016/679, čl. 13., 15. do 22.]"), gdje akt prepoznaje isti par bilješke i izvora kao provjera citata.
 */
export function citedArticlesOf(text: string, source: LegalSourceLike, key: string): number[] {
  const out = new Set(citedArticles(text, key))
  for (const item of attributedArticles(text)) if (item.act === key) item.numbers.forEach((n) => out.add(n))
  for (const piece of inlineFootnotes(text).flatMap(footnotePieces)) if (matchFootnoteSource(piece, source) === 'ok') namedArticles(piece.effective).forEach((n) => out.add(n))
  return [...out]
}

/** Teme dijela koje određuju članke ugovora neovisno o broju u planu (ključ akta -> uzorak na tekstu bez dijakritika). */
const TOPIC_ARTICLES: Readonly<Record<string, ReadonlyArray<readonly [RegExp, readonly number[]]>>> = {
  // Naslovi članaka provjereni u snimci (nn-acts-hr.json, 2026-12-22); ostale teme pokriva rang po naslovu i tekstu članka.
  ZR: [
    [/osobn\w* pod|zastit\w* podataka|privatnost|nadzor\w* (?:nad )?(?:radni|zaposlen)|nadzor\w* na radn/, [29, 151]],
    [/redovit\w* otkaz|otkaz\w* ugovor|prestan\w* ugovor|nedopusten\w* otkaz/, [115, 116, 119, 120]],
    [/izvanredn\w* otkaz/, [116, 117]],
    [/dostojanstv|uznemirav|mobing/, [134]],
    [/diskriminac|nejednak\w* postupanj/, [7]],
    [/izdvojen\w* mjest|rad\w* na daljinu|rad\w* od kuce/, [17, articleId(17, 'a'), articleId(17, 'b'), articleId(17, 'c')]],
    [/radnick\w* vijec|suodluciv/, [148, 150, 151]],
    [/kolektivn\w* ugovor/, [192, 194]],
    [/odredeno vrijeme/, [12, 13]],
    [/prekovremen|radn\w* vrijem/, [60, 65]],
  ],
  ZPOUZP: [
    [/videonadzor|video nadzor|snimanj/, [30, 25, 26, 27]],
    [/nadzor\w* (?:nad )?(?:radni|zaposlen)|radn\w* (?:mjest|prostor)/, [30, 25]],
    [/biometrij/, [21, 22, 23]],
    [/genetsk/, [20]],
    [/djec|djetet|maloljetn/, [19]],
    // Ustroj i ovlasti Agencije samo kad je dio o njima; "praksa AZOP-a" traži odredbe o nadzoru, a ne o ravnatelju.
    [/(?:ovlast|zadac|ustroj|nadleznost|polozaj)\w* (?:\w+ ){0,3}(?:azop|agencij|nadzorn\w* tijel)/, [4, 6, 36]],
    [/novcan\w* kazn|sankcij/, [44, 45, 47]],
  ],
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
  OUZP: [
    [/zaposlen|radni(?:k|c)|poslodav|radn\w* (?:odnos|mjest)/, [88, 6]],
    [/privol|suglasnost/, [7, 6, 4]],
    [/nacel|zakonitost|razmjern|nuznost|svrh|ogranicenje pohrane|smanjenje kolicine/, [5, 6]],
    [/legitimn\w* interes|pravn\w* osnov|pravn\w* temelj/, [6]],
    [/transparentn|informira|obavjest|obavijest/, [12, 13, 14]],
    [/prav\w* ispitanik|pristup podacima|ispravak|brisanj|zaborav|prigovor/, [15, 17, 21, 12]],
    [/automatizir|profilir|algorit|umjetn\w* inteligenc/, [22, 35]],
    [/posebn\w* kategorij|biometrij|zdravstven|osjetljiv/, [9]],
    [/procjen\w* ucinka|visok\w* rizik|videonadzor|video nadzor/, [35, 6]],
    [/voditelj\w* obrade|izvrsitelj|odgovornost/, [24, 28, 5]],
    [/sigurnost obrade|povred\w* osobnih|curenj/, [32, 33, 34]],
    [/sluzbenik\w* za zastitu/, [37, 38, 39]],
    [/(?:ovlast|zadac|ustroj|nadleznost|polozaj)\w* (?:\w+ ){0,3}(?:azop|agencij|nadzorn\w* tijel)/, [51, 57, 58]],
    [/naknad\w* stet|upravn\w* novcan|kazn|sankcij/, [82, 83, 84]],
    [/trec\w* zemlj|prijenos/, [44, 45, 46]],
    [/definicij|pojam|pojmov/, [4]],
  ],
  Povelja: [
    [/privatn|dopisivanj|komunikacij/, [7]],
    [/osobn\w* podat|osobn\w* podac|zastit\w* podataka/, [8]],
    [/ogranicenj|razmjern|proporcionaln|granic/, [52]],
    [/diskriminac|jednakost/, [21, 20]],
    [/radni(?:k|c)|zaposlen|radn\w* uvjet/, [31, 30]],
    [/sudsk\w* zastit|djelotvor|posten\w* suden/, [47]],
    [/izrazavanj|informiranj/, [11]],
  ],
}

function topicArticles(key: string, text: string): { articles: number[]; hits: number } {
  const folded = foldDiacritics(text)
  const articles: number[] = []
  let hits = 0
  for (const [pattern, list] of TOPIC_ARTICLES[key] ?? []) if (pattern.test(folded)) { articles.push(...list); hits += 1 }
  return { articles, hits }
}

/** Članak o ustroju tijela ili postupku njegova rada: BM25 ga nudi uz svako spominjanje Agencije, a ne uređuje temu. */
const ORGANIZATION = /\b(?:ravnatelj|zamjenik\w* ravnatelja|sjedist|proracun|godisnj\w* izvjesc|izvjesc\w* o radu|strucn\w* sluzb|imenovanj\w*|tajnistv|clanov\w* nadzornog tijela)/

interface Candidate { snapshot: EvidenceSnapshot; article: number; heading: string; amendment: boolean }

/** Tekst odlomka članka: stavci s oznakom izvora, pa izmjene koje u tekst nisu unesene; brisan članak daje samo tu činjenicu. */
function passagesOf(act: LegalTextAct, article: LegalTextArticle): Array<{ text: string; amendment: boolean }> {
  const label = nnLabel(act, article)
  const name = articleLabel(articleId(article.number, article.letter))
  if (article.repealed) return [{ text: `[NN ${article.repealed}; BRISAN] Članak ${name}. više nije na snazi. Ne navodi ga kao važeći.`, amendment: false }]
  if (article.future) return (article.changes ?? []).flatMap((change) => chunkParagraph(change.text, LEGAL_PASSAGE_CHARS - 70).map((text) => ({ text: `[NN ${change.nn}; JOŠ NIJE NA SNAZI, vrijedi od ${hrDay(article.future ?? '')}] ${text}`, amendment: false })))
  return [
    ...article.paragraphs.flatMap((paragraph) => chunkParagraph(paragraph.text, LEGAL_PASSAGE_CHARS - label.length).map((text) => ({ text: `${label}${text}`, amendment: false }))),
    ...(article.changes ?? []).flatMap((change) => {
      const prefix = `[izmjena iz NN ${change.nn}${change.article ? `, čl. ${change.article}. novele` : ''}${change.from ? `, vrijedi od ${hrDay(change.from)}` : ''}] `
      return chunkParagraph(change.text, LEGAL_PASSAGE_CHARS - prefix.length).map((text) => ({ text: `${prefix}${text}`, amendment: true }))
    }),
  ]
}

function candidatesOf(sourceId: string, act: LegalTextAct): Candidate[] {
  const out: Candidate[] = []
  let passage = 0
  for (const article of act.articles) {
    const id = articleId(article.number, article.letter)
    for (const { text, amendment } of passagesOf(act, article)) {
      passage += 1
      out.push({ article: id, heading: article.nn ? article.heading ?? '' : '', amendment, snapshot: { sourceId, pageLabel: articleLabel(id), pageKind: 'article', passage, text } })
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
    const have = new Set(act.articles.map((article) => articleId(article.number, article.letter)))
    const missing = citedArticlesOf(text, source, act.key).filter((n) => !have.has(n))
    if (missing.length) out.push({ key: act.key, missing: missing.sort((a, b) => a - b) })
  }
  return out
}

/** Bilješka za provjeru citata: citirani članak izvan snimke ne smije šutke nestati. */
export function legalMissingNote(missing: ReadonlyArray<{ key: string; missing: number[] }>): string {
  if (!missing.length) return ''
  return `Službeni tekst nije u građi za: ${missing.map((item) => `${item.key} čl. ${item.missing.map(articleLabel).join(', ')}`).join('; ')}. Tvrdnju o sadržaju tih članaka ne procjenjuj (relation unknown) i ne potvrđuj iz sjećanja.`
}

/**
 * Odlomci službenog teksta za izvore s poznatim aktom u snimci.
 * Provjera citata: svi odlomci svakog članka koji tekst citira uz ključ akta, kružno po člancima (do LEGAL_CITED_MAX),
 * neovisno o odabiru za pisanje.
 * Pisanje: članci po prioritetu (1. imenovani ili tematski u fokusu dijela, 2. imenovani ili tematski u planu poglavlja,
 * 3. članci koje izvor navodi za temu, 4. ostali po BM25), najviše LEGAL_ARTICLES_MAX članaka i LEGAL_PASSAGES_MAX odlomaka;
 * najrelevantniji članci dijela stižu cijeli (svi stavci), a zbroj svih akata drži LEGAL_PART_CHARS;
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
      const byArticle = citedArticlesOf(input.cited, source, act.key).map((n) => all.filter((item) => item.article === n).map((item) => item.snapshot)).filter((group) => group.length)
      perSource.push(roundRobin(byArticle))
      continue
    }
    const have = new Set(act.articles.map((article) => articleId(article.number, article.letter)))
    // Brisan i budući članak ulazi samo kad ga plan izričito imenuje, da pisac sazna da ne vrijedi.
    const outOfForce = new Set(act.articles.filter((article) => article.repealed || article.future).map((article) => articleId(article.number, article.letter)))
    const focus = input.focus ?? ''
    const tierOf = new Map<number, number>()
    const mark = (articles: readonly number[], tier: number) => { for (const n of articles) if (have.has(n) && !tierOf.has(n)) tierOf.set(n, tier) }
    const focusTopics = topicArticles(act.key, focus)
    const named = new Set([...namedArticlesOf(focus, act.key), ...namedArticlesOf(input.query, act.key)].filter((n) => have.has(n)))
    mark([...namedArticlesOf(focus, act.key), ...focusTopics.articles], 1)
    mark([...namedArticlesOf(input.query, act.key), ...topicArticles(act.key, input.query).articles], 2)
    mark(abstractArticles(source.abstract), 3)
    // Pravna analiza: plan ili fokus izričito imenuje barem dva članka ili fokus dotiče barem dvije teme ugovora.
    const heavy = named.size >= 2 || focusTopics.hits >= 2
    const maxArticles = heavy ? LEGAL_ARTICLES_HEAVY_MAX : LEGAL_ARTICLES_MAX
    const maxPassages = input.max ?? (heavy ? LEGAL_PASSAGES_HEAVY_MAX : LEGAL_PASSAGES_MAX)
    const query = tokenize(`${focus} ${input.query}`)
    if (!query.length) continue
    const ranked = rankPassages(query, all.map((item, index) => ({ id: String(index).padStart(6, '0'), sourceId: item.snapshot.sourceId, pageLabel: item.snapshot.pageLabel, pageKind: 'none' as const, passage: item.snapshot.passage, text: item.heading ? `${item.heading}. ${item.snapshot.text}` : item.snapshot.text, charStart: 0, charEnd: 0 })))
    const rank = new Map(ranked.map((item, position) => [Number(item.passage.id), position]))
    const onTopic = [...tierOf.values()].filter((tier) => tier <= 2).length
    const wantsOrganization = ORGANIZATION.test(foldDiacritics(focus))
    const organizational = (n: number) => !wantsOrganization && all.some((item) => item.article === n && ORGANIZATION.test(foldDiacritics(`${item.heading} ${item.snapshot.text}`)))
    // Članci redom: prioritet, pa najbolji odlomak članka u BM25 rangu; članak bez ikakva pogotka i bez prioriteta otpada.
    const best = new Map<number, number>()
    all.forEach((item, index) => { const position = rank.get(index); if (position !== undefined && position < (best.get(item.article) ?? Infinity)) best.set(item.article, position) })
    const articles = [...new Set(all.map((item) => item.article))]
      .filter((n) => (tierOf.has(n) || best.has(n)) && (!outOfForce.has(n) || named.has(n)))
      // Uz barem dva članka iz teme dijela ili plana, sam leksički pogodak ne donosi novi članak; ustroj tijela nikad.
      .filter((n) => tierOf.has(n) || (onTopic < 2 && !organizational(n)))
      .sort((a, b) => (tierOf.get(a) ?? 4) - (tierOf.get(b) ?? 4) || (best.get(a) ?? Infinity) - (best.get(b) ?? Infinity) || a - b)
      .slice(0, maxArticles)
    const whole = heavy ? LEGAL_WHOLE_ARTICLES_HEAVY : LEGAL_WHOLE_ARTICLES
    const groups = articles.map((n, at) => {
      const own = all
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => item.article === n)
        .sort((a, b) => (rank.get(a.index) ?? Infinity) - (rank.get(b.index) ?? Infinity) || a.index - b.index)
      const paragraphs = own.filter(({ item }) => !item.amendment)
      const complete = at < whole && (tierOf.get(n) ?? 4) <= 3 && paragraphs.reduce((sum, { item }) => sum + item.snapshot.text.length, 0) <= LEGAL_WHOLE_ARTICLE_CHARS
      const text = complete ? [...paragraphs].sort((a, b) => a.index - b.index) : paragraphs.slice(0, heavy && (tierOf.get(n) ?? 4) <= 2 ? 2 : 1)
      // Mijenjan članak ide zajedno s najbližom izmjenom, ne samo s upozorenjem.
      return { complete, items: [...text, ...own.filter(({ item }) => item.amendment).slice(0, 1)].map(({ item }) => item.snapshot) }
    })
    // Prvi odlomak svakog članka, zatim ostatak cijelih članaka redom stavaka, pa ostalo: proračun reže od kraja.
    perSource.push([...new Set([
      ...groups.flatMap(({ items }) => items.slice(0, 1)),
      ...groups.filter(({ complete }) => complete).flatMap(({ items }) => items),
      ...roundRobin(groups.map(({ items }) => items)),
    ])].slice(0, maxPassages))
  }
  const out = roundRobin(perSource)
  if (input.cited !== undefined) return out.slice(0, input.max ?? LEGAL_CITED_MAX)
  let used = 0
  return out.filter((item) => (used += item.text.length) <= LEGAL_PART_CHARS)
}
