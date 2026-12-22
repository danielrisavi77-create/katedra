// Port zajednickog sloja za hrvatski tekst iz katedra-lite `hr_text.py`: ucitavanje markdown/txt rukopisa,
// podjela na poglavlja, recenice koje postuju redne brojeve i kratice, rijeci. Python regexi imaju Unicode `\w` i `\b`;
// JS ih nema, pa se ovdje prevode na eksplicitne klase da brojke ostanu iste.

import { isEquationLine } from '../../manuscript/citation-keys'
import type { Chapter } from './types'

/** Python `\w` (Unicode slovo, znamenka, podcrta). */
export const W = '[\\p{L}\\p{N}_]'
/** Python `\b` (granica rijeci s Unicode `\w`). */
export const BND = `(?:(?<=${W})(?!${W})|(?<!${W})(?=${W}))`

/** Prevodi Python izvor uzorka u JS: `\b` i `\w` izvan klasa znakova. Klase znakova pisu se rucno. */
export function py(source: string, flags = 'u'): RegExp {
  const translated = source.replace(/\\b/g, BND).replace(/\\w/g, W)
  return new RegExp(translated, flags.includes('u') ? flags : `${flags}u`)
}

/**
 * Fiksne oznake rukopisa ([TREBA IZVOR], [PROVJERI STR./ČL./NN BR.], [PODATAK: opis]) nisu rečenice ni riječi autorskog teksta. Stilske mjere
 * (početak rečenice, duljina, veznici) ih izuzimaju. Lokator unutar zagrade citata ("(Saugera, 2018, [PROVJERI STR.])") ostaje
 * jer ga čita parser citata.
 */
export function withoutFixedMarkers(text: string): string {
  return text.replace(/[ \t]*\[(?:TREBA IZVOR|PROVJERI (?:STR\.|ČL\.|NN BR\.)|PODATAK:[^\]\n]*)\]/gu, (match, offset: number) => {
    if (match.includes('STR.')) {
      const before = text.slice(Math.max(0, offset - 240), offset)
      if (before.lastIndexOf('(') > before.lastIndexOf(')')) return match
    }
    return ''
  })
}

/**
 * Tijela fusnota ("^[Bilić (2025), str. 273; ZR (2014): NN 93/14.]" i definicije "[^1]: ...") nisu proza: sadrže dvotočke
 * uz godinu, stranice i brojeve Narodnih novina. Mjere interpunkcije, jedinica i brojki ih izuzimaju (ulaz, ne prag).
 */
export function withoutFootnoteBodies(text: string): string {
  return text
    .replace(/\^\[(?:[^\[\]]|\[[^\]]*\])*\]/gu, '')
    .replace(/^[ \t]*\[\^[^\]\n]+\]:.*$/gmu, '')
}

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Python `round(x, n)`: pola prema parnom na tocnim polovinama, inace tocno zaokruzivanje decimalnog zapisa. */
export function pyRound(x: number, digits = 0): number {
  const f = 10 ** digits
  const scaled = x * f
  const floor = Math.floor(scaled)
  if (scaled - floor === 0.5) return (floor % 2 === 0 ? floor : floor + 1) / f
  return Number(x.toFixed(digits))
}

/** Python `str.strip(chars)`. */
export function stripChars(s: string, chars: string): string {
  const set = new Set(Array.from(chars))
  const a = Array.from(s)
  let i = 0
  let j = a.length
  while (i < j && set.has(a[i])) i++
  while (j > i && set.has(a[j - 1])) j--
  return a.slice(i, j).join('')
}

export function isLowerChar(ch: string): boolean {
  return ch !== '' && ch === ch.toLowerCase() && ch !== ch.toUpperCase()
}
export function isUpperChar(ch: string): boolean {
  return ch !== '' && ch === ch.toUpperCase() && ch !== ch.toLowerCase()
}
export function firstChar(s: string): string {
  return Array.from(s)[0] ?? ''
}

export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/g, '\n')
}

// ---------- ucitavanje ----------

/** Redak koji pocinje ovim prefiksima je struktura (naslov, popis, tablica, citat), ne proza. */
const STRUKTURNI = ['#', '*', '---', '|', '>']
export function isStructuralLine(line: string): boolean {
  return STRUKTURNI.some((p) => line.startsWith(p))
}

export const NASLOV_LIT = py(
  '^\\s*(?:\\d+\\.?\\s*)?(' +
    '(?:POPIS\\s+)?(?:CITIRAN[AE]\\s+|KORI[SŠ]TEN[AE]\\s+)?' +
    '(?:LITERATURA|LITERATURE)(?:\\s+I\\s+IZVOR[AI])?' +
    '|POPIS\\s+REFERENC[AEI]|REFERENCES?|REFERENCIJE|BIBLIOGRAFIJA' +
    '|POPIS\\s+IZVORA|IZVORI(?:\\s+I\\s+LITERATURA)?' +
    ')\\s*$',
  'i',
)
export const NATPIS = py('^\\s*(Tablica|Grafikon|Slika|Shema|Prilog)\\s+\\d+(?:\\.\\d+)*\\s*[.:]', 'i')
export const IZVOR = py('^\\s*(Izvor|Napomena)\\s*:')
/** Retci prikaza kako ih piše Katedra: natpis bez broja (broj daje izvoz), boje, licencija i opis slike. */
const DISPLAY_LINE = /^\s*(?:\*\*|_)?(?:(?:Tablica|Grafikon|Slika|Shema|Dijagram|Ispis)(?:\s+\d+\.?(?=\s*\())?\s*(?:\((?:stupci|linija|tijek|hijerarhija|uzrok|crta|matrica)\)|\[img-[a-z0-9-]+\])?\s*:|(?:Boje|Licencija|Opis)\s*:)/u

/** Natpis, izvor ili drugi redak prikaza i zasebna jednadžba: tekst koji nije proza (stil, opseg, skraćivanje). */
export function isDisplayLine(line: string): boolean {
  return NATPIS.test(line) || IZVOR.test(line) || DISPLAY_LINE.test(line) || isEquationLine(line)
}

/** `hr_text.ucitaj` za .md/.txt: odlomci su neprazni retci, strukturni retci su markeri. */
export function loadMarkdown(text: string): { paragraphs: string[]; markers: string[] } {
  const paragraphs: string[] = []
  const markers: string[] = []
  for (const line of normalizeNewlines(text).split('\n')) {
    const t = line.trim()
    if (!t) continue
    if (isStructuralLine(t)) markers.push(t)
    else paragraphs.push(t)
  }
  return { paragraphs, markers }
}

/** `check_ai_style._poglavlja_markdown`: poglavlja po "# " naslovu; strukturni retci se preskacu. */
export function chaptersForAiStyle(text: string): Chapter[] {
  const chapters: Chapter[] = [{ title: '(prije prvog poglavlja)', paragraphs: [] }]
  for (const line of normalizeNewlines(text).split('\n')) {
    const t = line.trim()
    if (!t) continue
    if (/^#\s+\S/.test(t)) {
      chapters.push({ title: t.replace(/^#+/, '').trim(), paragraphs: [] })
    } else if (isStructuralLine(t)) continue
    else chapters[chapters.length - 1].paragraphs.push(t)
  }
  return chapters.filter((c) => c.paragraphs.length > 0)
}

/** `provjeri_zamke_proze._markdown_poglavlja`: uz to preskace natpise, izvore i popis literature, a celije tablica skuplja. */
export function chaptersForTraps(text: string, defaultTitle = '(prije prvog poglavlja)'): { chapters: Chapter[]; cells: string[] } {
  const chapters: Chapter[] = [{ title: defaultTitle, paragraphs: [], headings: [] }]
  const cells: string[] = []
  let inBibliography = false
  let subheading = ''
  for (const line of normalizeNewlines(text).split('\n')) {
    const t = line.trim()
    if (!t) continue
    if (/^#\s+\S/.test(t)) {
      const title = t.replace(/^#+/, '').trim()
      inBibliography = NASLOV_LIT.test(title)
      subheading = ''
      chapters.push({ title, paragraphs: [], headings: [] })
      continue
    }
    if (/^#{2,6}\s+\S/.test(t)) { subheading = t.replace(/^#+/, '').trim(); continue }
    if (inBibliography) continue
    if (t.startsWith('|')) {
      if (!/^\|[\s:|-]+\|$/.test(t)) {
        cells.push(...t.replace(/^\|+|\|+$/g, '').split('|').map((c) => c.trim()).filter(Boolean))
      }
      continue
    }
    if (isStructuralLine(t)) continue
    if (NATPIS.test(t) || IZVOR.test(t)) continue
    chapters[chapters.length - 1].paragraphs.push(t)
    chapters[chapters.length - 1].headings!.push(subheading)
  }
  return { chapters: chapters.filter((c) => c.paragraphs.length > 0), cells }
}

// ---------- rijeci i recenice ----------

export function words(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean)
}

const KRATICE =
  'str|izd|sur|dr|mr|prof|doc|br|tj|npr|god|mln|mlrd|tis|cca|odn|usp|op|cit|itd|sl|tzv|čl|st|sv|god|Nar|nov|' +
  'sc|ur|prev|mag|univ|spec|akad|vol'
const REDNI_GOVERNORI =
  'čl|član(?:ak|ka|ku|kom)?|stavak|stavk(?:a|u|om)|točk(?:a|e|i|u)|tablic(?:a|e|i|u)|slik(?:a|e|i|u)|poglavlj(?:e|a|u|em)|br|str'
const PROPIS_NASTAVAK =
  'Zakon|Ustav|Pravilnik|Uredb|Direktiv|Odluk|Statut|Ugovor|Konvencij|Sporazum|Poslovnik|Naredb|Kodeks|Protokol|Smjernic|Uput|Strategij|Program|Plan'
const ZASTITA = '\u0001'

const RE_GOVERNOR_BROJ = py(`\\b(${REDNI_GOVERNORI})(\\.?\\s+\\d+)\\.(?=\\s+(?:${PROPIS_NASTAVAK}))`, 'gi')
const RE_KRATICA = py(`\\b(${KRATICE})\\.`, 'gi')
const RE_PRAVNA_REFERENCA = py(
  '\\b(čl|st|t|toč|točk\\w*|član\\w*|stav\\w*|alinej\\w*|paragraf\\w*|odjelj\\w*|redak|retku|r\\.\\s*br)\\.?\\s*\\d+[a-z]?\\.(?=\\s+[A-ZČĆŽŠĐ])',
  'gi',
)
const RE_INICIJAL = py('\\b([A-ZČĆŽŠĐ])\\.(?=\\s+[A-ZČĆŽŠĐ])', 'g')

function protectPeriods(t: string): string {
  let s = t.replace(RE_GOVERNOR_BROJ, (_m, a: string, b: string) => `${a}${b}${ZASTITA}`)
  s = s.replace(RE_KRATICA, (_m, a: string) => `${a}${ZASTITA}`)
  s = s.replace(/(\d)\.(?=\s*[a-zčćžšđ(])/gu, `$1${ZASTITA}`)
  s = s.replace(/(\d)\.(?=\s*\d)/gu, `$1${ZASTITA}`)
  s = s.replace(/(\d)\.(?=\s*[–—-])/gu, `$1${ZASTITA}`)
  s = s.replace(RE_PRAVNA_REFERENCA, (m) => m.slice(0, -1) + ZASTITA)
  s = s.replace(RE_INICIJAL, (_m, a: string) => `${a}${ZASTITA}`)
  return s
}

const GRANICA = /(?:(?<=[.!?])|(?<=[.!?][”“"»«›’')\]]))\s+(?=[A-ZČĆŽŠĐ„“"»(\[])/u

/** `hr_text.recenice`: podjela na recenice uz hrvatske redne brojeve i kratice. */
export function sentences(text: string): string[] {
  const parts = protectPeriods(text).split(GRANICA)
  return parts.map((d) => d.split(ZASTITA).join('.').trim()).filter((d) => d.length > 0)
}

// ---------- dijelovi izuzeti od hrvatskog stila ----------

const headingTitle = (line: string): string | null => {
  const m = /^(#{1,6})\s+(\S.*)$/.exec(line.trim())
  return m ? m[2].trim() : null
}

/**
 * Tekst bez dijelova koji nisu hrvatska proza: Summary (engleski) i sažetak na jeziku studija (francuski ...). Hrvatski veznici,
 * ritam i ograde na njima daju lažne nalaze ("0 različitih veznih sredstava"). Dio traje od naslova "# ..." do sljedećeg naslova "# ...".
 * `isForeign` dolazi izvana (uloga dijela), da stil ne ovisi o tablici uloga.
 */
export function withoutSectionsWhere(text: string, isForeign: (title: string) => boolean): string {
  const out: string[] = []
  let skipping = false
  for (const line of normalizeNewlines(text).split('\n')) {
    if (/^#\s+\S/.test(line.trim())) skipping = isForeign(line.trim().replace(/^#+/, '').trim())
    if (!skipping) out.push(line)
  }
  return out.join('\n')
}

/** Odlomci pod naslovom koji sadrži "Ograničenja" (bilo koje razine): ondje odricanje nosi sadržaj, pa ne ulazi u gustoću ograda. */
export function limitationParagraphs(text: string, isLimitation: (title: string) => boolean): Set<string> {
  const out = new Set<string>()
  let inside = false
  for (const raw of normalizeNewlines(text).split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const title = headingTitle(line)
    if (title !== null) { inside = isLimitation(title); continue }
    if (inside && !isStructuralLine(line)) out.add(line)
  }
  return out
}
