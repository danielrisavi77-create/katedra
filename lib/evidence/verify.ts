// Provjera citata i brojki protiv odlomaka izvora. Leksicka provjera, ne semanticka:
// "supports" znaci da odlomak postoji i pokriva recenicu; odnos (podupire/proturjeci) potvrduje covjek.
import { evidenceLocator } from './select'
import type { EvidencePassage } from './types'
import { extractNumbers, tokenize } from './text'

export type QuoteVerdict = 'supports' | 'weak' | 'not_found'

export interface QuoteVerification {
  verdict: QuoteVerdict
  score: number
  passage: EvidencePassage | null
  locator: string | null
  /** Lokator je s fizickog broja stranice: uz citat ide [PROVJERI STR.]. */
  needsPageCheck: boolean
}

const SUPPORTS_AT = 0.6
const WEAK_AT = 0.3

/** Uklanja citatne oznake i lokatore iz recenice prije usporedbe: (Autor, 2019, str. 12), [1], [TREBA IZVOR]. */
const CITE_YEAR = String.raw`(?:1[5-9]|20)\d{2}[a-z]?`
// Prepoznatljivi oblici: (Prezime, 2020), (Prezime 2020: 12), (Prezime i Drugi, 2020, str. 5), (vidi Prezime 2020), vise navoda s ";".
const AUTHOR = String.raw`(?:vidi\s+|usp\.\s+|v\.\s+)?\p{Lu}[\p{L}'’.-]*(?:\s+(?:i|et al\.?|and|&)\s+\p{Lu}[\p{L}'’.-]*|\s+et al\.?)?`
const ONE_CITE = String.raw`${AUTHOR},?\s+${CITE_YEAR}(?:\s*[:,]\s*(?:str\.?\s*|p\.?\s*|pp\.?\s*)?\d+(?:\s*[-–]\s*\d+)?)?`
const AUTHOR_YEAR_RE = new RegExp(String.raw`\(\s*${ONE_CITE}(?:\s*;\s*${ONE_CITE})*\s*\)`, 'gu')
const NUMERIC_REF_RE = /\(\s*\d{1,3}(?:\s*[-–,]\s*\d{1,3})*\s*\)/g

/** Uklanja samo prepoznatljive citatne oblike i lokatore; cinjenicne zagrade, npr. (n = 2020), ostaju. */
export function stripCitations(sentence: string): string {
  return sentence
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(AUTHOR_YEAR_RE, ' ')
    .replace(NUMERIC_REF_RE, ' ')
    .replace(/\b(?:str|p|pp)\.?\s*\d+(?:\s*[-–]\s*\d+)?/gi, ' ')
}

function bigrams(tokens: string[]): Set<string> {
  const out = new Set<string>()
  for (let i = 0; i + 1 < tokens.length; i += 1) out.add(`${tokens[i]} ${tokens[i + 1]}`)
  return out
}

function quotedFragments(sentence: string): string[] {
  return [...sentence.matchAll(/[„"“»]([^„"“”»«]{12,})[”"“«]/g)].map((m) => m[1])
}

const squash = (s: string) => tokenize(s).join(' ')

function build(passage: EvidencePassage | null, score: number): QuoteVerification {
  const verdict: QuoteVerdict = !passage ? 'not_found' : score >= SUPPORTS_AT ? 'supports' : score >= WEAK_AT ? 'weak' : 'not_found'
  return {
    verdict,
    score: Math.round(score * 1000) / 1000,
    passage: verdict === 'not_found' ? null : passage,
    locator: verdict === 'not_found' || !passage ? null : evidenceLocator(passage),
    needsPageCheck: verdict !== 'not_found' && passage?.pageKind === 'physical',
  }
}

export function verifyQuoteAgainstEvidence(sentence: string, citedSource: string, passages: EvidencePassage[]): QuoteVerification {
  const pool = passages.filter((p) => p.sourceId === citedSource)
  if (!pool.length) return build(null, 0)
  for (const quote of quotedFragments(sentence)) {
    const q = squash(quote)
    if (q.split(' ').length < 3) continue
    const hit = pool.find((p) => squash(p.text).includes(q))
    if (hit) return build(hit, 1)
  }
  const tokens = tokenize(stripCitations(sentence))
  if (tokens.length < 3) return build(null, 0)
  const uniq = new Set(tokens)
  const sentBigrams = bigrams(tokens)
  let best: EvidencePassage | null = null
  let bestScore = 0
  for (const p of pool) {
    const pt = tokenize(p.text)
    const set = new Set(pt)
    let hit = 0
    for (const t of uniq) if (set.has(t)) hit += 1
    const containment = hit / uniq.size
    const pb = bigrams(pt)
    let bh = 0
    for (const g of sentBigrams) if (pb.has(g)) bh += 1
    const bigramContainment = sentBigrams.size ? bh / sentBigrams.size : 0
    const score = 0.6 * containment + 0.4 * bigramContainment
    if (score > bestScore) { best = p; bestScore = score }
  }
  return build(best, bestScore)
}

export interface NumberCheck { value: string; found: boolean; locators: string[] }
export interface NumberVerification {
  verdict: 'no_numbers' | 'all_found' | 'some_missing' | 'none_found'
  numbers: NumberCheck[]
}

export function verifyNumberInSource(sentence: string, passages: EvidencePassage[], opts: { sourceId?: string } = {}): NumberVerification {
  const pool = opts.sourceId ? passages.filter((p) => p.sourceId === opts.sourceId) : passages
  const wanted = [...new Set(extractNumbers(stripCitations(sentence)))]
  if (!wanted.length) return { verdict: 'no_numbers', numbers: [] }
  const index = pool.map((p) => ({ p, nums: new Set(extractNumbers(p.text)) }))
  const numbers = wanted.map((value) => {
    const locators = index.filter((e) => e.nums.has(value)).map((e) => evidenceLocator(e.p))
    return { value, found: locators.length > 0, locators }
  })
  const found = numbers.filter((n) => n.found).length
  return { verdict: found === numbers.length ? 'all_found' : found === 0 ? 'none_found' : 'some_missing', numbers }
}
