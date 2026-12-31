// Brojčani stilovi (Vancouver, IEEE): pisac ne može znati konačni poredak, pa u tekst upisuje stabilan ključ izvora
// ("[@horvat2020-a1b2c]"), a broj i poredak popisa dodjeljuje ovaj kod redom prvog pojavljivanja, iznova pri svakom izvozu.
// Premještanje poglavlja, umetanje citata i promjena knjižnice zato ne mogu odvesti broj na krivi izvor. Prije je pisac pisao
// "[3]", provjera je to čitala kao treći izvor knjižnice, a izvoz je popis slagao abecedno: tri različite numeracije.
//
// Rukopis pisan golim brojevima NE prenumerira se: ne zna se na koji je poredak pisac mislio, pa popis ostaje redom
// knjižnice (tako brojeve čita i provjera), a student dobiva napomenu da brojeve provjeri.
import { knownCitationKey } from '../academic/citation-style'
import { foldName } from '../academic/name-fold'
import { authorKey, familyNames } from '../academic/source-names'
import { normalizeAuthorList } from '../academic/author-names'
import type { ManuscriptSourceV1 } from './types'

type KeySource = Pick<ManuscriptSourceV1, 'id' | 'title'> & Partial<Pick<ManuscriptSourceV1, 'authors' | 'year'>>

/** FNV-1a (32 bita) kao pet znakova: potpis id-a izvora, jedini dio ključa po kojem se izvor traži. */
function signature(id: string): string {
  let hash = 0x811c9dc5
  for (const char of id) { hash ^= char.codePointAt(0) as number; hash = Math.imul(hash, 0x01000193) >>> 0 }
  return hash.toString(36).padStart(7, '0').slice(-5)
}

/** "horvat2020-a1b2c": prezime i godina su za čitatelja, potpis za kod. Ispravak autora ili godine ne raskida vezu. */
export function citationKeyFor(source: KeySource): string {
  const name = foldName(familyNames(normalizeAuthorList(source.authors))[0] ?? source.title).replace(/[^a-z]+/g, '').slice(0, 14) || 'izvor'
  return `${name}${/\d{4}/.exec(source.year ?? '')?.[0] ?? ''}-${signature(source.id)}`
}

export const citationKeyTag = (source: KeySource): string => `[@${citationKeyFor(source)}]`

/** Jedna uglata zagrada s ključevima: "[@a2020-x1y2z]", "[@a2020-x1y2z, str. 12; @b2021-q1w2e]". */
const KEY_GROUP = /\[\s*(@[a-z0-9-]+(?:\s*,(?:[^[\];@]|\[PROVJERI STR\.\])*)?(?:\s*[;,]\s*@[a-z0-9-]+(?:\s*,(?:[^[\];@]|\[PROVJERI STR\.\])*)?)*)\s*\]/gi

export interface KeyCitation { key: string; index: number | null; locator: string }
export interface KeyGroup { raw: string; at: number; items: KeyCitation[] }

function resolver(sources: readonly KeySource[]): (key: string) => number | null {
  const bySignature = new Map<string, number[]>()
  sources.forEach((source, index) => { const id = signature(source.id); bySignature.set(id, [...(bySignature.get(id) ?? []), index]) })
  return (key) => {
    const hits = bySignature.get(key.toLowerCase().split('-').pop() ?? '') ?? []
    if (hits.length <= 1) return hits[0] ?? null
    return hits.find((index) => citationKeyFor(sources[index]) === key.toLowerCase()) ?? null
  }
}

/** Sve zagrade s ključevima u tekstu, redom; `index` je null kad ključa nema među izvorima. */
export function keyGroups(text: string, sources: readonly KeySource[]): KeyGroup[] {
  if (!text.includes('[')) return []
  const resolve = resolver(sources)
  return Array.from(text.matchAll(KEY_GROUP), (match) => ({
    raw: match[0], at: match.index ?? 0,
    items: match[1].split(/[;,]\s*(?=@)/).map((part) => {
      const [, key, locator = ''] = /^\s*@([a-z0-9-]+)\s*(?:,\s*([^]*))?$/i.exec(part) ?? []
      return { key: key ?? '', index: key ? resolve(key) : null, locator: locator.trim() }
    }).filter((item) => item.key),
  }))
}

const NUMBER_LIST = String.raw`\d{1,3}(?:\s*[,;–-]\s*\d{1,3})*`
const PAREN_NUMBERS = new RegExp(String.raw`\((${NUMBER_LIST})\)`, 'g')

// ------------------------------------------------------------------ brojevi jednadžbi

/** Znak odnosa (=, ≈, ≤ ...) bez kojeg redak s brojem na kraju nije jednadžba nego rečenica s citatom. */
const RELATION = /[=≈≅≤≥<>∝≡→]/
const EQUATION_LABEL = /^(?!\s*\|)(.*\S)[ \t]+\((\d{1,3}(?:\.\d{1,3})?[a-z]?)\)[.,;]?[ \t]*$/gmu
/** Poziv na jednadžbu: "izraz (4)", "jednadžbama (24) do (26)", "izrazi (4), (5) i (6)", "eq. (3)". */
const EQUATION_CALL = /(?<!\p{L})(?:jednadžb|izraz|formul|relacij|nejednadžb|nejednakost|equation|eq)\p{L}*\.?\s+\(\d{1,3}[a-z]?\)(?:(?:\s*,\s*|\s*[–-]\s*|\s+(?:i|te|do|ili|odnosno|and|to|or)\s+)\(\d{1,3}[a-z]?\))*/giu

/** Redak jednadžbe s brojem na kraju: "BPFO = (z/2) · f_r · (1 − γ) (4)". Odlomak proze s citatom na kraju to nije. */
export function isEquationLine(line: string): boolean {
  const match = /^(?!\s*\|)(.*\S)[ \t]+\(\d{1,3}(?:\.\d{1,3})?[a-z]?\)[.,;]?[ \t]*$/u.exec(line)
  // Formula smije nositi nekoliko riječi ("pri čemu je"), rečenica s "p < 0,05" ih ima više.
  return Boolean(match) && RELATION.test((match as RegExpExecArray)[1]) && ((match as RegExpExecArray)[1].match(/(?<![\p{L}_])\p{L}{3,}(?![\p{L}_(])/gu) ?? []).length <= 4
}

/**
 * Tekst iste duljine u kojem brojevi jednadžbi (oznaka na kraju retka i poziv "izraz (4)") nemaju oblik citata: zagrade
 * postaju znakovi \uE000 i \uE001. Traži se nad cijelim tekstom, dok redci još postoje; `unmaskEquationNumbers` ih vraća.
 */
export function maskEquationNumbers(text: string): string {
  const hide = (value: string) => value.replace(/\((\d{1,3}(?:\.\d{1,3})?[a-z]?)\)/g, '\uE000$1\uE001')
  return text
    .replace(EQUATION_LABEL, (line: string) => (isEquationLine(line) ? line.replace(/\((\d{1,3}(?:\.\d{1,3})?[a-z]?)\)([.,;]?[ \t]*)$/u, '\uE000$1\uE001$2') : line))
    .replace(EQUATION_CALL, hide)
}
export const unmaskEquationNumbers = (text: string): string => text.replace(/\uE000/g, '(').replace(/\uE001/g, ')')

/** Ispred zagrade stoji statistika ili raspon: "t (91,84)", "F (2, 45)", "95 % IP [2,87; 3,12]". */
const VALUE_LEAD = /(?:(?<![\p{L}])(?:IP|CI|[tFzrdχ]²?)|interval\p{L}*(?:\s+pouzdanosti)?|raspon\p{L}*)\s*(?:od\s*)?[=:]?\s*$/u

/**
 * Jesu li brojevi u zagradi redni brojevi izvora, a ne vrijednost. Pravilo je po obliku, ne po struci: decimala "(1,994)",
 * "(0,35)" i "(5,3)", par decimala "[2,87; 3,12]", stupnjevi slobode "t (91,84) = ...", svezak "18 (1-2): 97" i raspon koji
 * pada "(10-3)" nisu popis izvora. "(3, 4)", "[7,11]" i "[2-5]" jesu. `count` je broj izvora rada kad je poznat.
 */
export function areReferenceNumbers(inner: string, around: { before?: string; after?: string; open?: string; count?: number } = {}): boolean {
  const { before = '', after = '', open = '(', count } = around
  if (/(?:^|\D)0/.test(inner)) return false
  if ((/[,;–-]/.test(inner) && VALUE_LEAD.test(before.slice(-40))) || /^\s*[=≈<>≤≥]/.test(after)) return false
  if (/\d\s*$/.test(before) && /^\s*:\s*\d/.test(after)) return false
  if (/;/.test(inner) && /\d,\d/.test(inner)) return false
  const decimal = /^(\d{1,3}),(\d{1,3})$/.exec(inner.trim())
  if (decimal) {
    const [first, second] = [Number(decimal[1]), Number(decimal[2])]
    if (decimal[2].length > 2 && (second <= first || second - first > 20)) return false
    if (count && second > count) return false
    if (open === '(' && second <= first) return false
  }
  return !Array.from(inner.matchAll(/(\d{1,3})\s*[–-]\s*(\d{1,3})/g)).some((range) => Number(range[2]) < Number(range[1]))
}

const SQUARE_NUMBERS = new RegExp(String.raw`\[(${NUMBER_LIST})(?:,\s*(?:str|s|pp?)\.[^\]]*)?\]`, 'g')

/** IEEE "[3, 4]" u tekstu: uglata zagrada s rednim brojevima izvora, bez intervala i decimala. */
export function squareNumbers(text: string, count?: number): Array<{ raw: string; at: number; inner: string }> {
  return Array.from(text.matchAll(SQUARE_NUMBERS), (match) => ({ raw: match[0], at: match.index ?? 0, inner: match[1] }))
    .filter(({ raw, at, inner }) => areReferenceNumbers(inner, { before: text.slice(Math.max(0, at - 40), at), after: text.slice(at + raw.length, at + raw.length + 8), open: '[', count }))
}

/**
 * Vancouver "(3, 4)" u tekstu. Nije citat: nabrajanje "(1) prvi razlog, (2) drugi", godina "(2019)", postotak "(5 %)", zagrada
 * priljubljena uz riječ ili broj ("f(2)", "34(2)") ni broj jednadžbe.
 */
export function parenthesizedNumbers(text: string, count?: number): Array<{ raw: string; at: number; inner: string }> {
  return Array.from(maskEquationNumbers(text).matchAll(PAREN_NUMBERS), (match) => ({ raw: match[0], at: match.index ?? 0, inner: match[1] })).filter(({ raw, at, inner }) => {
    const before = text.slice(0, at)
    if (/[\p{L}\p{N}]$/u.test(before) || !areReferenceNumbers(inner, { before: before.slice(-40), after: text.slice(at + raw.length, at + raw.length + 8), count })) return false
    const opens = /(?:^|[\n:;,]|(?<!\p{L})(?:i|te|ili|a|and))\s*$/u.test(before)
    return !(opens && /^\d{1,2}$/.test(inner) && /^\s+\p{L}/u.test(text.slice(at + raw.length)))
  })
}

export type NumericFamily = 'ieee' | 'vancouver'
export function numericFamily(style: string | null | undefined): NumericFamily | null {
  const key = knownCitationKey(style)
  return key === 'ieee' || key === 'vancouver' ? key : null
}

/** Izvori redom prvog pojavljivanja ključa u tekstu (indeksi); to je i redoslijed popisa i broj minus jedan. */
export function keyOrder(text: string, sources: readonly KeySource[]): number[] {
  return Array.from(new Set(keyGroups(text, sources).flatMap((group) => group.items.map((item) => item.index)).filter((index): index is number => index !== null)))
}

/** Broj u popisu po indeksu izvora. */
export const numbersFrom = (order: readonly number[]): Map<number, number> => new Map(order.map((index, position) => [index, position + 1]))

/** Isto pravilo kao authorKey (lib/academic/source-names.ts), s engleskim veznikom i kraticom. */
function englishAuthorKey(families: readonly string[]): string | null {
  if (families.length >= 3) return `${families[0]} et al.`
  return families.length ? families.join(' and ') : null
}

/**
 * Tekst za čitatelja: ključevi postaju brojevi brojčanog stila, a u autor-godina stilu (student je promijenio stil) "(Horvat, 2020)".
 * Zagrada s ključem kojeg nema među izvorima ostaje kakva jest: vidljiv nedostatak je bolji od krivog broja.
 */
export function renderCitationKeys(text: string, sources: readonly KeySource[], numbers: ReadonlyMap<number, number>, style: string | null | undefined, language?: 'en'): string {
  const family = numericFamily(style)
  const colon = /^(?:fpzg|autor-godina|pravo-social-author)$/.test(knownCitationKey(style) ?? 'fpzg')
  let out = ''
  let last = 0
  for (const group of keyGroups(text, sources)) {
    if (group.items.some((item) => item.index === null || (family && !numbers.has(item.index)))) continue
    const inner = family
      ? group.items.map((item) => ({ number: numbers.get(item.index as number) as number, locator: item.locator }))
        .filter((item, at, all) => all.findIndex((other) => other.number === item.number && other.locator === item.locator) === at)
        .sort((a, b) => a.number - b.number).map((item) => (item.locator ? `${item.number}, ${item.locator}` : String(item.number)))
        .join(group.items.some((item) => item.locator) ? '; ' : ', ')
      : group.items.map((item) => {
        const source = sources[item.index as number]
        const families = familyNames(normalizeAuthorList(source.authors))
        const names = language === 'en' ? englishAuthorKey(families) : authorKey(families, /^fpzg/i.test(style ?? ''))
        const head = [names ?? source.title, source.year?.trim() || (language === 'en' ? 'n.d.' : 'b.g.')].join(', ')
        return item.locator ? `${head}${colon ? `: ${item.locator.replace(/^(?:str|pp?)\.\s*/i, '')}` : `, ${item.locator}`}` : head
      }).join('; ')
    out += text.slice(last, group.at) + (family === 'ieee' ? `[${inner}]` : `(${inner})`)
    last = group.at + group.raw.length
  }
  return out + text.slice(last)
}
