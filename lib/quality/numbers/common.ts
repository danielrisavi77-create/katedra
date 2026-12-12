// Zajednicki dio determinističkih provjera brojki (RP6): nalaz, pomocne funkcije i port `rad-audit/scripts/common.py`
// (`sentences`, `LIT_HEADING_RE`). Bez modela, mreze i stanja. Pragovi i uzorci su iz paketa katedra-pkg bez izmjena.
//
// Razina nalaza prema `prioriteti.md`: SIGNAL je heuristika koja traži pregled i sama ne blokira predaju (zadano za sve
// provjere u RP6); HARD je samo ono sto je dokazivo krivo bez prosudbe (v. `docs` uz pojedinu provjeru).

import { py, pyRound } from '../style/text'
import type { StyleLevel, StyleSeverity } from '../style/types'

export type { StyleLevel as QualityLevel, StyleSeverity as QualitySeverity }

/** Stanje dimenzije/nalaza iz izvornih skripti: OK (zeleno), upozorenje (zuto), greska (crveno). */
export type QualityState = 'ok' | 'upozorenje' | 'greska'

export interface QualityFinding {
  /** Stabilan strojni identitet provjere (npr. `statistika-proturjecje`). */
  id: string
  /** Skripta paketa iz koje provjera dolazi (npr. `check_statistika`). */
  check: string
  level: StyleLevel
  severity: StyleSeverity
  message: string
  advice?: string
  /** Kratak isjecak teksta (do 220 znakova) kad nalaz ima mjesto. */
  excerpt?: string
  chapter?: string
}

export const STATE_SEVERITY: Record<QualityState, StyleSeverity> = { ok: 'info', upozorenje: 'upozorenje', greska: 'greska' }

/** Python `s[:n]` po kodnim tockama. */
export function cut(s: string, n: number): string {
  const a = Array.from(s)
  return a.length <= n ? s : a.slice(0, n).join('')
}

/** Python `len(s)` po kodnim tockama. */
export function plen(s: string): number {
  return Array.from(s).length
}

/** Python usporedba nizova (po kodnim tockama). */
export function cmp(a: string, b: string): number {
  const x = Array.from(a)
  const y = Array.from(b)
  const n = Math.min(x.length, y.length)
  for (let i = 0; i < n; i++) {
    const p = x[i].codePointAt(0)!
    const q = y[i].codePointAt(0)!
    if (p !== q) return p < q ? -1 : 1
  }
  return x.length === y.length ? 0 : x.length < y.length ? -1 : 1
}

export function sortedStrings(values: Iterable<string>): string[] {
  return Array.from(values).sort(cmp)
}

/** Python `sum()` nad floatovima (CPython 3.12+: kompenzirano zbrajanje), da granicne usporedbe daju iste bitove. */
export function pySum(values: readonly number[]): number {
  let result = 0
  let c = 0
  for (const x of values) {
    const t = result + x
    if (!Number.isFinite(t)) {
      result = t
      continue
    }
    if (Math.abs(result) >= Math.abs(x)) c += result - t + x
    else c += x - t + result
    result = t
  }
  if (c !== 0 && Number.isFinite(c)) result += c
  return result
}

/** Python `float(x)` prikaz u nizu (`62.0`, `0.5`). */
export function pyFloatStr(n: number): string {
  return Number.isInteger(n) ? n.toFixed(1) : String(n)
}

/** Python `f"{x:.Nf}"`: tocne polovine se zaokruzuju prema parnom (JS `toFixed` ih zaokruzuje gore). */
export function fixed(n: number, digits: number): string {
  return pyRound(n, digits).toFixed(digits)
}

// ---------- hr_text.bez_dijakritika ----------

const PREDFOLD: Record<string, string> = {
  'đ': 'd', 'Đ': 'D', 'ø': 'o', 'Ø': 'O', 'ł': 'l', 'Ł': 'L', 'ß': 'ss', 'æ': 'ae', 'Æ': 'Ae', 'œ': 'oe', 'Œ': 'Oe', 'ð': 'd', 'Ð': 'D',
}

/** `hr_text.bez_dijakritika`: predfold znakova bez NFD dekompozicije, zatim NFD bez kombinirajucih oznaka (Mn). */
export function bezDijakritika(s: string): string {
  const pre = Array.from(s).map((c) => PREDFOLD[c] ?? c).join('')
  return pre.normalize('NFD').replace(/\p{Mn}/gu, '')
}

/** `unicodedata.normalize('NFKD', s)` bez kombinirajucih oznaka (`consistency_check._ascii`, `provjeri_sazetak._bez_dijakritika`). */
export function asciiFold(s: string): string {
  return s.normalize('NFKD').replace(/\p{M}/gu, '')
}

// ---------- rad-audit/common.py ----------

const ABBREVIATIONS = [
  'npr.', 'tzv.', 'd.o.o.', 'j.d.o.o.', 'god.', 'str.', 'sl.', 'itd.', 'itsl.', 'tj.', 'odn.', 'br.', 'prof.', 'doc.', 'dr.', 'mr.', 'sc.', 'ing.',
  'vol.', 'gl.', 'čl.', 'st.', 'sur.', 'ur.', 'izd.', 'nakl.', 'i.e.', 'e.g.',
]
const PH = '\u0001'
const ABBR_RE = new RegExp(
  `(?<![\\p{L}\\p{N}_])(${[...ABBREVIATIONS].sort((a, b) => b.length - a.length).map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`,
  'giu',
)
const PRAVNA_REFERENCA = py(
  String.raw`\b(?:čl|st|t|toč|točk\w*|član\w*|stav\w*|alinej\w*|paragraf\w*|odjelj\w*|redak|retku)\.?\s*\d+[a-z]?\.(?=\s+[A-ZČĆŽŠĐ])`,
  'gi',
)

function protectInParens(t: string): string {
  let depth = 0
  let out = ''
  for (const ch of t) {
    if (ch === '(') depth++
    else if (ch === ')') depth = Math.max(0, depth - 1)
    out += ch === '.' && depth > 0 ? PH : ch
  }
  return out
}

/** `rad-audit/scripts/common.py::sentences`: grubo dijeljenje na recenice uz zastitu kratica, rednih brojeva i tocaka u zagradi. */
export function commonSentences(text: string): string[] {
  const flat = text.replace(/\s+/gu, ' ')
  let protectedText = flat.replace(ABBR_RE, (m) => m.split('.').join(PH))
  protectedText = protectedText.replace(/(\d)\.(?=\s*[a-zčćžšđ(\d–—-])/gu, `$1${PH}`)
  protectedText = protectedText.replace(PRAVNA_REFERENCA, (m) => m.slice(0, -1) + PH)
  protectedText = protectInParens(protectedText)
  return protectedText
    .split(/(?<=[.!?])\s+/u)
    .map((p) => p.split(PH).join('.'))
    .map((s) => s.trim())
    .filter((s) => plen(s) > 3)
}

export const LIT_HEADING_RE = py(
  String.raw`^\s*(?:\d+\.?\s*)?(?:POPIS\s+)?(?:CITIRANE\s+|KORI[ŠS]TENE\s+|KORI[ŠS]TENIH\s+)?` +
    String.raw`(?:LITERATURA|LITERATURE|POPIS LITERATURE|REFERENCE|BIBLIOGRAFIJA|POPIS IZVORA|IZVORI|IZVORI I LITERATURA|LITERATURA I IZVORI)\s*:?\s*$`,
  'gim',
)

/** Tijelo rada iznad zadnjeg naslova popisa literature (`body[:m[-1].start()] if m else body`). */
export function bodyBeforeLiterature(body: string): string {
  const matches = Array.from(body.matchAll(new RegExp(LIT_HEADING_RE.source, 'gimu')))
  const last = matches[matches.length - 1]
  return last ? body.slice(0, last.index) : body
}

/** Ulaz provjera koje u izvorniku citaju .docx: tekst odlomaka spojen novim redom i tekst celija tablica. */
export interface PaperText {
  body: string
  cells?: string[]
  /** Tekst fusnota (samo `check_statistika`). */
  footnotes?: string
}

/** Odlomci kakve bi `python-docx` dao iz markdowna: bez praznih redaka i bez redaka tablica, naslovi bez znakova `#`. */
export function docParagraphs(text: string): string[] {
  const out: string[] = []
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const t = line.trim()
    if (!t || t.startsWith('|')) continue
    out.push(t.replace(/^#+\s*/, ''))
  }
  return out
}

/** Celije tablica iz markdowna (bez retka razdjelnika), kao `[c.text for c in row.cells]` spojeno u jedan niz. */
export function markdownCells(text: string): string[] {
  const cells: string[] = []
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const t = line.trim()
    if (!t.startsWith('|') || /^\|[\s:|-]+\|$/.test(t)) continue
    cells.push(...t.replace(/^\|+|\|+$/g, '').split('|').map((c) => c.trim()))
  }
  return cells
}

export function paperTextFromMarkdown(text: string): PaperText {
  return { body: docParagraphs(text).join('\n'), cells: markdownCells(text) }
}
