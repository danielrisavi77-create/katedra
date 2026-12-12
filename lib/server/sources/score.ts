// Deterministicko bodovanje kandidata (bez modela): preklapanje tokena, svježina, citiranost, recenzija, OA.
import { tokenize } from '../../evidence/text'
import { registryOpen } from './open-access'
import type { SourceCandidate } from './types'

export const WEIGHTS = { relevance: 0.5, recency: 0.15, citations: 0.15, peerReviewed: 0.1, openAccess: 0.1 } as const

export interface ScoreContext { keywords: string[]; now: Date; recencyYears: number }

export interface ScoreParts { relevance: number; recency: number; citations: number; score: number }

const round4 = (n: number) => Math.round(n * 10_000) / 10_000
const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

export function keywordTokens(topic: string, keywords: string[]): string[] {
  return [...new Set(tokenize(`${topic} ${keywords.join(' ')}`))]
}

/** Tokeni engleskih upita iz plana (bez booleovih operatora): engleski rad se mjeri engleskim pojmovima. */
export function queryTokens(queries: string[]): string[] {
  return [...new Set(tokenize(queries.join(' ').replace(/\b(AND|OR|NOT)\b/g, ' ')))]
}

/** Udio kljucnih tokena teme koji se pojavljuju u naslovu (tezina 0.7) i sazetku (0.3). */
export function relevanceOf(candidate: SourceCandidate, tokens: string[]): number {
  if (!tokens.length) return 0
  const title = new Set(tokenize(candidate.title))
  const abstract = new Set(tokenize(candidate.abstract ?? ''))
  const inTitle = tokens.filter((t) => title.has(t)).length
  const inAbstract = tokens.filter((t) => abstract.has(t) || title.has(t)).length
  return round4(clamp01((inTitle / tokens.length) * 0.7 + (inAbstract / tokens.length) * 0.3))
}

/** Relevantnost prema vise skupova pojmova (hrvatski, engleski): vrijedi najbolji skup, ne prosjek. */
export function relevanceAcross(candidate: SourceCandidate, tokenSets: string[][]): number {
  return tokenSets.reduce((best, set) => (set.length ? Math.max(best, relevanceOf(candidate, set)) : best), 0)
}

export function scoreCandidate(candidate: SourceCandidate, tokens: string[] | string[][], ctx: ScoreContext): ScoreParts {
  const sets = tokens.length && Array.isArray(tokens[0]) ? (tokens as string[][]) : [tokens as string[]]
  const relevance = relevanceAcross(candidate, sets)
  const age = candidate.year === null ? ctx.recencyYears : Math.max(0, ctx.now.getUTCFullYear() - candidate.year)
  const recency = clamp01(1 - age / Math.max(1, ctx.recencyYears))
  const citations = clamp01(Math.log10(1 + Math.max(0, candidate.citedBy ?? 0)) / 3)
  const score = round4(
    WEIGHTS.relevance * relevance + WEIGHTS.recency * recency + WEIGHTS.citations * citations +
    (candidate.peerReviewed ? WEIGHTS.peerReviewed : 0) + (registryOpen(candidate) ? WEIGHTS.openAccess : 0),
  )
  return { relevance, recency: round4(recency), citations: round4(citations), score }
}
