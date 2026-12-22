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

/**
 * Vancouver "(3, 4)" u tekstu. Nije citat: nabrajanje "(1) prvi razlog, (2) drugi", godina "(2019)", postotak "(5 %)" ni zagrada
 * priljubljena uz riječ ili broj ("f(2)", "34(2)").
 */
export function parenthesizedNumbers(text: string): Array<{ raw: string; at: number; inner: string }> {
  return Array.from(text.matchAll(PAREN_NUMBERS), (match) => ({ raw: match[0], at: match.index ?? 0, inner: match[1] })).filter(({ raw, at, inner }) => {
    const before = text.slice(0, at)
    if (/[\p{L}\p{N}]$/u.test(before)) return false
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

/**
 * Tekst za čitatelja: ključevi postaju brojevi brojčanog stila, a u autor-godina stilu (student je promijenio stil) "(Horvat, 2020)".
 * Zagrada s ključem kojeg nema među izvorima ostaje kakva jest: vidljiv nedostatak je bolji od krivog broja.
 */
export function renderCitationKeys(text: string, sources: readonly KeySource[], numbers: ReadonlyMap<number, number>, style: string | null | undefined): string {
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
        const head = [authorKey(familyNames(normalizeAuthorList(source.authors)), /^fpzg/i.test(style ?? '')) ?? source.title, source.year?.trim() || 'b.g.'].join(', ')
        return item.locator ? `${head}${colon ? `: ${item.locator.replace(/^str\.\s*/i, '')}` : `, ${item.locator}`}` : head
      }).join('; ')
    out += text.slice(last, group.at) + (family === 'ieee' ? `[${inner}]` : `(${inner})`)
    last = group.at + group.raw.length
  }
  return out + text.slice(last)
}
