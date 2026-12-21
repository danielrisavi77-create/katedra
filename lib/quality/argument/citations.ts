// Port citatnog dijalekta autor-godina iz `katedra-lite/scripts/citation_dialects.py` (`parse_author_year`, `bez_lokatora`,
// `kljuc_prvog_autora`): zagradni "(Autor, 2020)" i narativni "Autor (2020)" citati. Brojcani dijalekti (ieee, vancouver)
// i pravne fusnote NISU preneseni (vidi `CITATION_STYLES`): provjere koje ovise o njima se preskacu otvoreno, ne tiho.

import { py } from '../style/text'

export const CITATION_STYLES = ['autor-godina', 'apa', 'apa-hr', 'harvard', 'ieee', 'vancouver', 'legal-footnote'] as const
export type CitationStyleName = (typeof CITATION_STYLES)[number]
export type CitationDialect = 'author-year' | 'ieee' | 'vancouver' | 'legal-footnote'

export const STYLE_TO_DIALECT: Record<CitationStyleName, CitationDialect> = {
  'autor-godina': 'author-year',
  apa: 'author-year',
  'apa-hr': 'author-year',
  harvard: 'author-year',
  ieee: 'ieee',
  vancouver: 'vancouver',
  'legal-footnote': 'legal-footnote',
}

export function resolveDialect(style?: string | null): CitationDialect {
  const value = (style || 'autor-godina').trim().toLowerCase()
  if (!(value in STYLE_TO_DIALECT)) throw new Error(`nepoznat citatni stil: ${style}; dopušteno: ${CITATION_STYLES.join(', ')}`)
  return STYLE_TO_DIALECT[value as CitationStyleName]
}

const KOAUTOR_SEP = String.raw`(?:\s*,\s*|\s+(?:i|te|and)\s+|\s*&\s*)`
const ET_AL = String.raw`(?:\s+et\s+al\.)`
const PARTIKULA = String.raw`(?:v[ao]n|der|den|dell[aeio]|degli|dei|del|de|di|du|dalla|dal|da|la|le|lo|do|dos|das|ter|ten|bin|ibn)`
const PREZIME = String.raw`(?:\b${PARTIKULA}\b\s+)*[A-ZČĆŽŠĐ][\p{L}\p{N}_À-ɏ'’\-]+`
const KOAUTORI = String.raw`(?:${KOAUTOR_SEP}(?:sur\.|dr\.|${PREZIME})|${ET_AL})*`

const PAREN_DETAIL = py(
  // Godina iza zareza ili samo razmaka: "(Horvat, 2020)" i "(Plantić Tadić, Ivanković i Džajić 2024)".
  String.raw`\(([^()]{2,200}?(?:,\s*|\s+)\d{4}\.?[a-z]?(?:\s*;\s*[^()]{2,200}?(?:,\s*|\s+)\d{4}\.?[a-z]?)*)(?:\s*[,:]\s*(?:str|s|p|pp|ss)\.?\s*[\dIVXivx][^()]{0,24})?\s*\)`,
  'g',
)
const NARRATIVE_DETAIL = py(String.raw`(${PREZIME}${KOAUTORI})\s*\((\d{4})(\.?)([a-z]?)\)`, 'g')

const LOK_BROJ = String.raw`(?:\d+(?:\s*[–—-]\s*\d+)?|\[PROVJERI STR\.?\])`
const LOK_REP = String.raw`(?:\s*\.?\s*(?:i|te)\s*${LOK_BROJ})?\s*\.?`
const LOKATOR = py(String.raw`((?:1[89]|20)\d{2}\.?[a-z]?)\s*(?:,\s*(?:str|ss|pp|s|p)\.?\s*${LOK_BROJ}${LOK_REP}|:\s*${LOK_BROJ}${LOK_REP}|,\s*\[PROVJERI STR\.?\])`, 'g')
const DVOSTRUKA_TOCKA = /((?:1[89]|20)\d{2}\.[a-z]?)\.+/gu

const KOAUTOR_SEP_RE = py(KOAUTOR_SEP.replace(String.raw`\s*,\s*`, String.raw`\s*[,;]\s*`), 'i')
const ITD_RE = py(String.raw`\s*(?:et\s+al\.?|i\s+sur\.?|i\s+dr\.?)\s*$`, 'i')
const VODECE_CESTICE_RE = py(String.raw`^(?:\b${PARTIKULA}\b\s+)+`, 'i')

/** Zapis bez zareza vrijedi samo kad su prije godine imena i veznici ("U listopadu 2020" nije citat). */
const NAME_TOKEN = /^(?:\p{Lu}[\p{L}'’.-]*,?|i|te|and|&|et|al\.,?|sur\.,?|dr\.,?|van|von|de|del|di|da|le|la|ten|ter|bin|ibn)$/u
function withoutComma(part: string): RegExpExecArray | null {
  const found = /^\s*(\p{Lu}.*?)\s+((?:1[89]|20)\d{2})(\.?)([a-z]?)\s*$/u.exec(part)
  return found && found[1].split(/\s+/).every((token) => NAME_TOKEN.test(token)) ? found : null
}

export function withoutLocators(text: string): string {
  return (text ?? '').replace(LOKATOR, '$1')
}

/** Prezime prvog autora ("Müller & Schmidt" daje "müller"; "de Vries" daje "vries"). */
export function firstAuthorKey(autori: string): string {
  const s = String(autori ?? '').trim().replace(ITD_RE, '')
  const prvi = (s.split(KOAUTOR_SEP_RE)[0] ?? '').replace(ITD_RE, '').trim().toLowerCase()
  const jezgra = prvi.replace(VODECE_CESTICE_RE, '').trim()
  return jezgra || prvi
}

export interface CitationRef {
  dialect: 'author-year'
  key: string
  raw: string
  source_type: string
  year: string
  author: string
  year_has_dot: boolean
}

export function parseAuthorYear(text: string): CitationRef[] {
  const refs: Array<[number, CitationRef]> = []
  const cleaned = withoutLocators(text ?? '').replace(DVOSTRUKA_TOCKA, '$1')
  for (const m of cleaned.matchAll(PAREN_DETAIL)) {
    for (const seg of m[1].split(';')) {
      const part = seg.trim()
      const mm = /^\s*(.+?),\s*(\d{4})(\.?)([a-z]?)\s*$/u.exec(part) ?? withoutComma(part)
      if (!mm) continue
      const [, author, year, dot, suffix] = mm
      const first = firstAuthorKey(author)
      const y = year + suffix
      refs.push([m.index, { dialect: 'author-year', key: `${first}:${y}`, raw: m[0], source_type: 'unknown', year: y, author: first, year_has_dot: Boolean(dot) }])
    }
  }
  for (const m of cleaned.matchAll(NARRATIVE_DETAIL)) {
    const [, authors, year, dot, suffix] = m
    const first = firstAuthorKey(authors)
    const y = year + suffix
    refs.push([m.index, { dialect: 'author-year', key: `${first}:${y}`, raw: m[0], source_type: 'unknown', year: y, author: first, year_has_dot: Boolean(dot) }])
  }
  refs.sort((a, b) => a[0] - b[0])
  return refs.map(([, r]) => r)
}
