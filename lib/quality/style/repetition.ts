// Port `rad-audit/scripts/check_repetition.py` (ponavljanja i ritam) i `fpzg-diplomski/scripts/provjeri_stil.py`
// (dvotocke i duge crtice kao stilske navike). Razina: SIGNAL.
//
// Odstupanje od izvora: provjeri_stil.py ima PRAG_TIRE = 0 za dugu crticu (—), sto je starije od `glas_fpzg.md` §7 i
// odluke vlasnika (najvise 1 do 2 umetnute crtice u cijelom radu). Duga crtica se ovdje samo mjeri; prag za crtice
// provodi `prose-traps.ts` (`spojna-crtica-rad`), pa nalaz nije dvostruk.

import { mostCommon } from './ai-style'
import { escapeRegex, py, pyRound } from './text'
import type { StyleFinding } from './types'

// ---------- recenice iz rad-audit/common.py ----------

const ABBREVIATIONS = [
  'npr.', 'tzv.', 'd.o.o.', 'j.d.o.o.', 'god.', 'str.', 'sl.', 'itd.', 'itsl.',
  'tj.', 'odn.', 'br.', 'prof.', 'doc.', 'dr.', 'mr.', 'sc.', 'ing.', 'vol.',
  'gl.', 'čl.', 'st.', 'sur.', 'ur.', 'izd.', 'nakl.', 'i.e.', 'e.g.',
]
const PLACEHOLDER = '\u0001'
const ABBR_RE = new RegExp(
  `(?<![\\p{L}\\p{N}_čćžšđČĆŽŠĐ])(${[...ABBREVIATIONS].sort((a, b) => b.length - a.length).map(escapeRegex).join('|')})`,
  'giu',
)
const LEGAL_REF = py(
  '\\b(?:čl|st|t|toč|točk\\w*|član\\w*|stav\\w*|alinej\\w*|paragraf\\w*|odjelj\\w*|redak|retku)\\.?\\s*\\d+[a-z]?\\.(?=\\s+[A-ZČĆŽŠĐ])',
  'gi',
)

function protectInBrackets(t: string): string {
  let depth = 0
  let out = ''
  for (const ch of t) {
    if (ch === '(') depth++
    else if (ch === ')') depth = Math.max(0, depth - 1)
    out += ch === '.' && depth > 0 ? PLACEHOLDER : ch
  }
  return out
}

/** `common.sentences`: gruba podjela na recenice (drugi razdjelnik od `sentences` u text.ts, s popisom kratica). */
export function auditSentences(text: string): string[] {
  const flat = text.replace(/\s+/gu, ' ')
  let p = flat.replace(ABBR_RE, (m) => m.split('.').join(PLACEHOLDER))
  p = p.replace(/(\d)\.(?=\s*[a-zčćžšđ(\d–—-])/gu, `$1${PLACEHOLDER}`)
  p = p.replace(LEGAL_REF, (m) => m.slice(0, -1) + PLACEHOLDER)
  p = protectInBrackets(p)
  return p
    .split(/(?<=[.!?])\s+/u)
    .map((s) => s.split(PLACEHOLDER).join('.').trim())
    .filter((s) => s.length > 3)
}

const LIT_HEADING = py(
  '^\\s*(?:\\d+\\.?\\s*)?(?:POPIS\\s+)?(?:CITIRANE\\s+|KORI[ŠS]TENE\\s+|KORI[ŠS]TENIH\\s+)?' +
    '(?:LITERATURA|LITERATURE|POPIS LITERATURE|REFERENCE|BIBLIOGRAFIJA|POPIS IZVORA|IZVORI|IZVORI I LITERATURA|LITERATURA I IZVORI)\\s*:?\\s*$',
  'gim',
)

// ---------- check_repetition ----------

export interface RepetitionMeasures {
  sentences: number
  mean: number
  median: number
  min: number
  max: number
  shortSentences: number
  shortShare: number
  starts: Array<[string, number]>
  phrases: Array<[string, number]>
  attributionVerbs: Record<string, number>
}

export function measureRepetition(text: string, top = 15): RepetitionMeasures | null {
  let body = text
  const heads = [...body.matchAll(LIT_HEADING)]
  if (heads.length) body = body.slice(0, heads[heads.length - 1].index ?? 0)
  const sents = auditSentences(body)
  if (!sents.length) return null
  const lens = sents.map((s) => s.split(/\s+/u).filter(Boolean).length)
  const short = lens.filter((x) => x <= 8).length
  const starts = new Map<string, number>()
  for (const s of sents) {
    const k = s.split(/\s+/u).filter(Boolean).slice(0, 2).join(' ').toLowerCase()
    starts.set(k, (starts.get(k) ?? 0) + 1)
  }
  const tokens = body.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []
  const grams = new Map<string, number>()
  for (let i = 0; i < tokens.length - 4; i++) {
    const k = tokens.slice(i, i + 4).join('\u0000')
    grams.set(k, (grams.get(k) ?? 0) + 1)
  }
  const phrases: Array<[string, number]> = []
  for (const [k, v] of mostCommon(grams, 60)) {
    const parts = k.split('\u0000')
    if (v >= 4 && !parts.every((w) => /^\p{Nd}+$/u.test(w))) {
      phrases.push([parts.join(' '), v])
      if (phrases.length >= top) break
    }
  }
  const verbs: Record<string, number> = {}
  for (const verb of ['navodi', 'navode', 'opisuje', 'prikazuje']) {
    verbs[verb] = (body.match(py(`\\b${verb}\\b`, 'g')) ?? []).length
  }
  const sorted = [...lens].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return {
    sentences: sents.length,
    mean: pyRound(lens.reduce((a, b) => a + b, 0) / lens.length, 1),
    median: sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2,
    min: sorted[0],
    max: sorted[sorted.length - 1],
    shortSentences: short,
    shortShare: short / lens.length,
    starts: mostCommon(starts, top),
    phrases,
    attributionVerbs: verbs,
  }
}

export function repetitionFindings(m: RepetitionMeasures | null): StyleFinding[] {
  if (!m) return []
  const out: StyleFinding[] = []
  if (m.shortShare > 0.25) {
    out.push({ id: 'staccato-kratke', dimension: 'ponavljanje', level: 'SIGNAL', severity: 'upozorenje',
      message: `vrlo kratke (≤8 riječi): ${m.shortSentences} (${(m.shortShare * 100).toFixed(0)} %): moguć staccato ritam`,
      advice: 'Spoji susjedne rečenice koje izvode isti potez.', measured: pyRound(m.shortShare, 3), threshold: 0.25 })
  }
  for (const [k, v] of m.starts) {
    if (v >= 6) {
      out.push({ id: 'pocetak-cest', dimension: 'ponavljanje', level: 'SIGNAL', severity: 'upozorenje', key: k,
        message: `početak rečenice „${k}" ${v}×`, advice: 'Variraj početke rečenica.', measured: v, threshold: 6 })
    }
  }
  for (const [verb, c] of Object.entries(m.attributionVerbs)) {
    if (c >= 8) {
      out.push({ id: 'glagol-uvoda-izvora', dimension: 'ponavljanje', level: 'SIGNAL', severity: 'upozorenje', key: verb,
        message: `glagol „${verb}": ${c}×`, advice: 'Variraj uvode izvora.', measured: c, threshold: 8 })
    }
  }
  return out
}

// ---------- provjeri_stil (dvotocke i duge crtice, md/txt) ----------

const ENUMERATION = py(
  '(?:dvije|dva|tri|triju|četiri|četiriju|pet|šest|sedam|osam|devet|deset|nekoliko|sljedeć\\w+|ovako|kako slijedi|sastavnic\\w+|kategorij\\w+|varijabl\\w+|cjelin\\w+|dimenzij\\w+|skupin\\w+|razin\\w+|korak\\w*|faz\\w+)[^.:]{0,40}$',
  'i',
)
const COLON_STYLE_THRESHOLD_PER_100 = 4.0

export interface StyleHabitMeasures {
  sentences: number
  colons: number
  enumerationColons: number
  elaborationColons: Array<[string, string]>
  colonsPer100: number
  longDashes: number
  repeatedOpeners: Array<[string, number]>
}

export function measureStyleHabits(text: string): StyleHabitMeasures {
  let t = text.replace(/\r\n?/g, '\n')
  t = t.replace(/^\|[^\n]*$/gmu, '')
  t = t.replace(/^\*\*(Tablica|Grafikon|Slika)[^\n]*$/gmu, '')
  t = t.replace(/^(Izvor|Napomena):[^\n]*$/gmu, '')
  t = t.replace(/^#[^\n]*$/gmu, '')
  t = t.replace(/^\[\^[\p{L}\p{N}_]+\]:/gmu, '')
  const lines = t.split('\n').filter((r) => r.trim())
  const joined = lines.join('\n')
  const sentenceCount = (joined.match(/[.!?](?=\s|$)/gu) ?? []).length
  const elaboration: Array<[string, string]> = []
  let enumerations = 0
  for (const line of lines) {
    for (const m of line.matchAll(/(?<!\d):(?!\s*\d)/gu)) {
      const at = m.index ?? 0
      const before = line.slice(0, at)
      if (ENUMERATION.test(before)) enumerations++
      else elaboration.push([before.slice(-60), line.slice(at + 1, at + 61).trim()])
    }
  }
  const colons = elaboration.length + enumerations
  const openers = new Map<string, number>()
  for (const r of joined.split(/(?<=[.!?])\s+/u)) {
    const w = r.trim().split(/\s+/u).filter(Boolean)
    if (w.length >= 2) {
      const k = w.slice(0, 2).join(' ').toLowerCase()
      openers.set(k, (openers.get(k) ?? 0) + 1)
    }
  }
  return {
    sentences: sentenceCount,
    colons,
    enumerationColons: enumerations,
    elaborationColons: elaboration,
    colonsPer100: (colons / Math.max(sentenceCount, 1)) * 100,
    longDashes: (joined.match(/—/gu) ?? []).length,
    repeatedOpeners: mostCommon(openers, 8).filter(([, v]) => v >= 4),
  }
}

export function styleHabitFindings(m: StyleHabitMeasures): StyleFinding[] {
  if (m.colonsPer100 <= COLON_STYLE_THRESHOLD_PER_100) return []
  return [{
    id: 'dvotocka-na-recenice', dimension: 'interpunkcija', level: 'SIGNAL', severity: 'upozorenje',
    message: `dvotočka ${m.colonsPer100.toFixed(1)} na 100 rečenica (prag ${COLON_STYLE_THRESHOLD_PER_100}): previše`,
    advice: 'Svaku konstrukciju „rečenica: objašnjenje" prepiši kao dvije rečenice, zavisnu surečenicu ili veznik.',
    measured: Number(m.colonsPer100.toFixed(1)), threshold: COLON_STYLE_THRESHOLD_PER_100,
  }]
}
