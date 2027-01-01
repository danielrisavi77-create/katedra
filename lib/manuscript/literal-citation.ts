import { familyNames } from '../academic/source-names'
import type { ManuscriptSourceV1 } from './types'

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')

/** Oblik djela u tekstu bez godine: prezimena ili naziv tijela, a djelo bez autora (propis) punim naslovom. */
function label(source: ManuscriptSourceV1): string | null {
  const families = familyNames(source.authors)
  if (!families.length) {
    const title = source.title.replace(/\s*\(pročišćeni tekst\)\s*$/iu, '').trim()
    return title.length > 3 ? escape(title) : null
  }
  const [first, second] = families.map(escape)
  // Naziv s brojkom ("24portal") raščlamba ne vidi ni u padežu ("prema 24portalu"); kod prezimena bi nastavak bio drugo ime.
  if (families.length === 1) return /\d/.test(families[0]) ? `${first}\\p{L}{0,3}` : first
  return families.length === 2 ? `${first}\\s+(?:i|and|&|te)\\s+${second}` : `${first}\\s+(?:i\\s+(?:dr|sur)|et\\s+al)\\b\\.?`
}

/** Iza godine samo kraj navoda, stranica ili iduća godina istog autora: uz nepoznatu oznaku ("2007, NN 72/07") djelo ostaje neprepoznato. */
const END = '(?=\\s*(?:[);]|,\\s*(?:čl\\.|(?:1[5-9]|20)\\d{2}[a-z]?(?!\\d))|:\\s*(?:\\d|čl\\.|st\\.)))'

/** Djelo iza drugih godina istog autora u istoj zagradi: "Grad Karlovac (2021: 5–6; b.g.)", "(Marić, 2020a, 2020b)". */
const EARLIER = '(?:\\d{4}[a-z]?(?::\\s*\\d[\\d\\s,–-]*)?\\s*[;,]\\s*)*'

export interface LiteralCitation { index: number; raw: string }

/**
 * Djela koja tekst navodi doslovno svojim nazivom i godinom, a raščlamba citata ih ne prepoznaje: portal čije ime počinje
 * brojkom, naziv s malim slovima ispred zagrade ("Ministarstvo ... (b.g.)"), propis s vlastitom zagradom u naslovu. Bez toga
 * djelo tiho nestane iz popisa literature. Kad isti naziv i godinu ima djelo koje je već prepoznato, ostaje ta odluka.
 */
export function literalCitations(text: string, sources: readonly ManuscriptSourceV1[], cited: ReadonlySet<number>): LiteralCitation[] {
  const forms = sources.map((source) => {
    const name = label(source)
    const year = source.year?.trim()
    return name ? `(?<![\\p{L}\\p{N}])${name}\\s*,?\\s*\\(?\\s*${EARLIER}${year ? `${escape(year)}[a-z]?(?![\\p{L}\\p{N}])` : '(?:b\\.\\s?g\\.|s\\.\\s?a\\.|n\\.\\s?d\\.)'}${END}` : null
  })
  const taken = new Set(Array.from(cited, (index) => forms[index]))
  return forms.flatMap((form, index) => {
    if (!form || cited.has(index) || taken.has(form)) return []
    const raw = new RegExp(form, 'iu').exec(text)?.[0]
    return raw ? [{ index, raw }] : []
  })
}
