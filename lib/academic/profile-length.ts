// Opseg rada koji profil fakulteta navodi samo tekstom (napomene `facts` i `submissionFacts`), a ne
// strukturiranim poljima (`wordMin`, `wordMax`, `pageMin`, `pageMax`). Čisto i determinističko.
// Pretvorba: 1 kartica = 1800 znakova s razmacima = 300 riječi = 1 stranica (KAKO_NASTAJE_RAD.md).
import { CHARS_PER_CARD, CHARS_PER_WORD, WORDS_PER_PAGE } from './length-units'

export type LengthUnit = 'rijeci' | 'znakovi' | 'stranice'

export interface StatedLength {
  /** Riječi, već pretvorene; donja ili gornja granica može nedostajati. */
  min?: number
  max?: number
  /** Približna vrijednost ("oko 50 kartica"): raspon 90 do 110 posto, cilj točno ta vrijednost. */
  approx?: number
  unit: LengthUnit
  /** Izvorni izraz iz profila, za `totalWords.basis`. */
  quote: string
}

const NUM = String.raw`\d{1,3}(?:[.  ]\d{3})+(?!\d)|\d+`
const UNIT = String.raw`(riječi|rijeci|words?|kartic\w*|slovnih znakova|slovnih mjesta|znakova|characters?|stranic\w*|str\.|pages?)`
const ADJ = String.raw`(?:\s+numeriranih)?`
const RANGE = new RegExp(String.raw`(?:od\s+|izme\S{0,2}u\s+)?(${NUM})\s*(?:-|–|—|do|i)\s*(${NUM})${ADJ}\s+${UNIT}`, 'giu')
const MIN_MAX = new RegExp(String.raw`(?:najmanje|minimalno|minimum)\s+(${NUM})\s*(?:,\s*a|i)\s+(?:najviše|maksimalno|maksimum)\s+(${NUM})${ADJ}\s+${UNIT}`, 'giu')
const SINGLE = new RegExp(String.raw`(${NUM})${ADJ}\s+${UNIT}`, 'giu')

/** Dio rečenice koji govori o sažetku, životopisu, citatu ili ključnim riječima nije opseg rada. */
const NOT_TOTAL = /sažet|sazet|sažec|sazec|abstract|summary|životopis|zivotopis|biografij|citat|referenc|ključn|kljucn|kratki sadržaj/i
/**
 * Opseg koji ovisi o odsjeku, smjeru, modelu ili varijanti rada nije jedan broj za ovaj profil: ne bira se
 * nijedan (npr. audiovizualni završni rad s napomenom o opsegu tekstualne varijante).
 */
const VARIES = /razlikuj|po odsjecima|ovisi o (odsjeku|smjeru|modelu|studiju)|varijant|inačic/i
/** Definicija kartice ("1 kartica = 1800 znakova", "jedna kartica je 1800 znakova ... oko 300 riječi") nije opseg. */
const CARD_DEFINITION = /(?:\b1|\bjedna)?\s*kartic\w*\s*(?:=|je|iznosi)\s*\d[\d . ]*\s*(?:slovnih\s+)?(?:znakova|mjesta)[^,;)]*/giu
const MIN_CUE = /(najmanje|minimal\w*|minimum|barem|ne manj\w* od|manj\w* od)\s*\S*\s*\S*\s*\S*\s*\S*\s*$/i
const MAX_CUE = /(najviše|maksimal\w*|maksimum|\bdo)\s*$/i

const toNumber = (raw: string): number => Number(raw.replace(/[.  ]/g, ''))

function unitOf(raw: string): { unit: LengthUnit; factor: (value: number) => number } {
  const word = raw.toLowerCase()
  if (/^(riječi|rijeci|word)/.test(word)) return { unit: 'rijeci', factor: (value) => value }
  if (/^kartic/.test(word)) return { unit: 'znakovi', factor: (value) => (value * CHARS_PER_CARD) / CHARS_PER_WORD }
  if (/^(slovnih|znakova|character)/.test(word)) return { unit: 'znakovi', factor: (value) => value / CHARS_PER_WORD }
  return { unit: 'stranice', factor: (value) => value * WORDS_PER_PAGE }
}

/** Dubina zagrada na položaju: izraz unutar zagrada je napomena ili inačica, izraz izvan njih je glavni. */
function inParens(text: string, index: number): boolean {
  let depth = 0
  for (let i = 0; i < index; i += 1) {
    if (text[i] === '(') depth += 1
    else if (text[i] === ')') depth = Math.max(0, depth - 1)
  }
  return depth > 0
}

/** Dijelovi rečenice odvojeni točka-zarezom izvan zagrada (točka-zarez u zagradi ne dijeli). */
function topLevelClauses(text: string): string[] {
  const out: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1
    else if (text[i] === ')') depth = Math.max(0, depth - 1)
    else if (text[i] === ';' && depth === 0) { out.push(text.slice(start, i)); start = i + 1 }
  }
  out.push(text.slice(start))
  return out.map((part) => part.trim()).filter(Boolean)
}

/** `conditional`: izraz vrijedi samo za jednu vrstu rada ("40 kartica za odsječni"). */
interface Mention extends StatedLength { index: number; parens: boolean; conditional: boolean }

function mentionsIn(clause: string): Mention[] {
  const found: Mention[] = []
  const taken: Array<[number, number]> = []
  const free = (start: number, end: number) => taken.every(([a, b]) => end <= a || start >= b)
  const push = (match: RegExpExecArray, mention: Omit<Mention, 'index' | 'parens' | 'quote' | 'conditional'>) => {
    const end = match.index + match[0].length
    taken.push([match.index, end])
    const conditional = /^\s*(?:teksta\s+)?za\s/i.test(clause.slice(end))
    found.push({ ...mention, quote: match[0].trim(), index: match.index, parens: inParens(clause, match.index), conditional })
  }
  for (const re of [MIN_MAX, RANGE]) {
    for (const match of clause.matchAll(re)) {
      if (!free(match.index, match.index + match[0].length)) continue
      const { unit, factor } = unitOf(match[3])
      const a = factor(toNumber(match[1]))
      const b = factor(toNumber(match[2]))
      push(match as RegExpExecArray, { unit, min: Math.round(Math.min(a, b)), max: Math.round(Math.max(a, b)) })
    }
  }
  for (const match of clause.matchAll(SINGLE)) {
    if (!free(match.index, match.index + match[0].length)) continue
    const { unit, factor } = unitOf(match[2])
    const value = Math.round(factor(toNumber(match[1])))
    const before = clause.slice(0, match.index)
    if (MAX_CUE.test(before)) push(match as RegExpExecArray, { unit, max: value })
    else if (MIN_CUE.test(before)) push(match as RegExpExecArray, { unit, min: value })
    else push(match as RegExpExecArray, { unit, approx: value })
  }
  return found.sort((a, b) => a.index - b.index)
}

const UNIT_ORDER: readonly LengthUnit[] = ['rijeci', 'znakovi', 'stranice']

/**
 * Prvi iskaz opsega cijelog rada u tekstu profila. Rečenice redom (napomene `facts`, pa `submissionFacts`);
 * prva rečenica koja daje opseg odlučuje. Unutar nje redom: izraz izvan zagrada pred izrazom u zagradi
 * (inačica ili napomena), puni raspon pred jednom granicom, pa riječi pred znakovima i karticama, a oni
 * pred stranicama (najtočnija mjera teksta); unutar iste jedinice prvi izraz. Dio rečenice o sažetku,
 * životopisu, citatima ili ključnim riječima se preskače. Rečenica u kojoj se opseg razlikuje po odsjeku,
 * modelu ili varijanti, ili navodi dva opsega za različite vrste rada, ne daje ništa. Bez iskaza: null.
 */
export function statedLength(texts: readonly string[]): StatedLength | null {
  for (const text of texts) {
    if (typeof text !== 'string') continue
    for (const sentence of text.split(/\.\s+(?=[A-ZČĆŠŽĐ])/u)) {
      if (VARIES.test(sentence)) continue
      const clean = sentence.replace(CARD_DEFINITION, ' ')
      const clauses = topLevelClauses(clean).filter((clause) => !NOT_TOTAL.test(clause))
      const mentions = mentionsIn(clauses.join('; '))
      if (!mentions.length) continue
      const outside = mentions.filter((mention) => !mention.parens)
      // Dva različita opsega, svaki za svoju vrstu rada ("40 kartica za odsječni, 80 kartica za međuodsječni"):
      // koji vrijedi nije poznato, pa se ne bira nijedan.
      const conditional = new Set(outside.filter((mention) => mention.conditional).map((mention) => `${mention.min}|${mention.max}|${mention.approx}`))
      if (conditional.size > 1) continue
      const pool = outside.length ? outside : mentions
      const complete = pool.filter((mention) => mention.approx !== undefined || (mention.min !== undefined && mention.max !== undefined))
      const ranked = complete.length ? complete : pool
      const chosen = UNIT_ORDER.map((unit) => ranked.find((mention) => mention.unit === unit)).find(Boolean)
      if (chosen) {
        const { index: _index, parens: _parens, conditional: _conditional, ...length } = chosen
        return length
      }
    }
  }
  return null
}
