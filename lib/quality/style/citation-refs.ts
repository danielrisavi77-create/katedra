// Prepoznavanje citata u obliku autor-godina, port dijela `citation_dialects.py` koji koriste zamke proze (e) i (f).
// Samo prepoznavanje oblika citata u recenici; ne provjerava postoji li izvor ni podrzava li tvrdnju (to je posao
// izvora i Lekte). Numericki (Vancouver, IEEE) i pravni dijalekt citat pisu brojem, kljucem ili fusnotom: `maskCitations` ih svodi na jednu oznaku.

import { keyGroups, maskEquationNumbers, parenthesizedNumbers, unmaskEquationNumbers } from '../../manuscript/citation-keys'
import { py } from './text'
import type { CitationStyle } from './types'

export interface CitationRef {
  key: string
  raw: string
  year: string
  author: string
}

const KOAUTOR_SEP = '(?:\\s*,\\s*|\\s+(?:i|te|and)\\s+|\\s*&\\s*)'
const ET_AL = '(?:\\s+et\\s+al\\.)'
const PARTIKULA = '(?:v[ao]n|der|den|dell[aeio]|degli|dei|del|de|di|du|dalla|dal|da|la|le|lo|do|dos|das|ter|ten|bin|ibn)'
const PREZIME = `(?:\\b${PARTIKULA}\\b\\s+)*[A-ZČĆŽŠĐ][\\p{L}\\p{N}_À-ɏ'’\\-]+`
const KOAUTORI = `(?:${KOAUTOR_SEP}(?:sur\\.|dr\\.|${PREZIME})|${ET_AL})*`

const AUTHOR_YEAR_PAREN = py(
  '\\(([^()]{2,200}?,\\s*\\d{4}\\.?[a-z]?(?:\\s*;\\s*[^()]{2,200}?,\\s*\\d{4}\\.?[a-z]?)*)(?:\\s*[,:]\\s*(?:str|s|p|pp|ss)\\.?\\s*[\\dIVXivx][^()]{0,24})?\\s*\\)',
  'g',
)
const AUTHOR_YEAR_NARRATIVE = py(`(${PREZIME}${KOAUTORI})\\s*\\((\\d{4})(\\.?)([a-z]?)\\)`, 'g')

const LOK_BROJ = '(?:\\d+(?:\\s*[–—-]\\s*\\d+)?|\\[PROVJERI STR\\.?\\])'
const LOK_REP = `(?:\\s*\\.?\\s*(?:i|te)\\s*${LOK_BROJ})?\\s*\\.?`
const LOKATOR = py(`((?:1[89]|20)\\d{2}\\.?[a-z]?)\\s*(?:,\\s*(?:str|ss|pp|s|p)\\.?\\s*${LOK_BROJ}${LOK_REP}|:\\s*${LOK_BROJ}${LOK_REP})`, 'g')
const DVOSTRUKA_TOCKA = py('((?:1[89]|20)\\d{2}\\.[a-z]?)\\.+', 'g')

// Katedrin placeholder ": [PROVJERI STR.]" i lokatori koji nisu stranica ("odj. 4.1", "cl. 12") nisu dijalekt, nego oznaka
// nedovrsenog lokatora; skidaju se prije prepoznavanja da recenica s takvim citatom ne ispadne "bez citata".
const NESTRANICNI_LOKATOR = py(
  '(\\b(?:1[89]|20)\\d{2}\\.?[a-z]?)\\s*:\\s*(?:\\[PROVJERI[^\\]]*\\]|(?:odj|čl|st|t|toč|para|§)\\.?\\s*[^()]*?)(?=\\s*[;)])',
  'g',
)

const KOAUTOR_SEP_RE = py(KOAUTOR_SEP.replace('\\s*,\\s*', '\\s*[,;]\\s*'), 'i')
const ITD_RE = py('\\s*(?:et\\s+al\\.?|i\\s+sur\\.?|i\\s+dr\\.?)\\s*$', 'i')
const VODECE_CESTICE_RE = py(`^(?:\\b${PARTIKULA}\\b\\s+)+`, 'i')

export function withoutLocator(text: string): string {
  return (text ?? '').replace(LOKATOR, '$1')
}

export function withoutPagePlaceholder(text: string): string {
  return text.replace(NESTRANICNI_LOKATOR, '$1')
}

/** Prezime prvog autora kao kljuc usporedbe ("de Vries" i "Vries" daju isti kljuc). */
export function firstAuthorKey(authors: string): string {
  const s = String(authors ?? '').trim().replace(ITD_RE, '')
  const first = s.split(KOAUTOR_SEP_RE)[0].replace(ITD_RE, '').trim().toLowerCase()
  const core = first.replace(VODECE_CESTICE_RE, '').trim()
  return core || first
}

/** `parse_author_year`: zagradni ((Prezime, 2020: 14)) i narativni (Prezime (2020.)) citati, po redu pojavljivanja. */
export function parseAuthorYear(text: string): CitationRef[] {
  const refs: Array<{ at: number; ref: CitationRef }> = []
  const cleaned = withoutLocator(text ?? '').replace(DVOSTRUKA_TOCKA, '$1')
  AUTHOR_YEAR_PAREN.lastIndex = 0
  for (const m of cleaned.matchAll(AUTHOR_YEAR_PAREN)) {
    for (const seg of m[1].split(';')) {
      const part = seg.trim()
      const mm = /^\s*(.+?),\s*(\d{4})(\.?)([a-z]?)\s*$/u.exec(part)
      if (!mm) continue
      const first = firstAuthorKey(mm[1])
      const y = mm[2] + mm[4]
      refs.push({ at: m.index ?? 0, ref: { key: `${first}:${y}`, raw: m[0], year: y, author: first } })
    }
  }
  for (const m of cleaned.matchAll(AUTHOR_YEAR_NARRATIVE)) {
    const first = firstAuthorKey(m[1])
    const y = m[2] + m[4]
    refs.push({ at: m.index ?? 0, ref: { key: `${first}:${y}`, raw: m[0], year: y, author: first } })
  }
  return refs.map((r, i) => ({ r, i })).sort((a, b) => a.r.at - b.r.at || a.i - b.i).map((x) => x.r.ref)
}

/** Oznaka citata bez imena i godine; lijepi se uz riječ ispred, pa ne mijenja broj riječi ni granicu rečenice. */
export const CITED_MARK = '\u2045\u2046'
const SQUARE_CITATION = /(?<!(?:IP|CI|pouzdanosti)\s?)\[\d{1,3}(?:\s*[,;–-]\s*\d{1,3})*(?:,\s*(?:str|p|pp)\.\s*\d+(?:\s?[–-]\s?\d+)?)?\]/gu

/** Brojčani citati, ključevi i fusnote dijalekta kao jedna oznaka ispred završne interpunkcije rečenice. */
export function maskCitations(text: string, style: CitationStyle): string {
  let out = maskEquationNumbers(text)
  const cut = (items: ReadonlyArray<{ raw: string; at: number }>) => { for (const { raw, at } of [...items].reverse()) out = out.slice(0, at) + CITED_MARK + out.slice(at + raw.length) }
  cut(keyGroups(out, []))
  out = out.replace(SQUARE_CITATION, (match) => (/(?:^|\D)0(?:\D|$)/.test(match) ? match : CITED_MARK))
  if (style === 'vancouver') cut(parenthesizedNumbers(out))
  if (style === 'legal-footnote') out = out.replace(/\^\[(?:[^[\]]|\[[^\]]*\])*\]|\[\^[^\]\n]+\](?!:)/gu, CITED_MARK)
  return unmaskEquationNumbers(out.replace(new RegExp(`([.!?…]["”)]?)((?:\\s?${CITED_MARK})+)`, 'gu'), `${CITED_MARK}$1`).replace(new RegExp(`\\s+${CITED_MARK}`, 'gu'), CITED_MARK))
}

/** `citati_u` iz zamki proze: citati recenice nakon skidanja placeholdera lokatora. */
export function citationsIn(sentence: string): CitationRef[] {
  const refs = parseAuthorYear(withoutPagePlaceholder(sentence))
  return sentence.includes(CITED_MARK) ? [...refs, { key: 'oznaka', raw: CITED_MARK, year: '', author: '' }] : refs
}

/** Recenica bez citatnih spanova i lokatora, za brojanje brojki i trazenje kvantifikatora. */
export function withoutCitations(sentence: string, refs: CitationRef[]): string {
  let t = withoutLocator(withoutPagePlaceholder(sentence))
  for (const r of refs) {
    if (r.raw) t = t.split(r.raw).join(' ')
  }
  return t
}
