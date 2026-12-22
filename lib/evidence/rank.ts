// BM25 nad tokenima odlomaka. Neutralno (bez uputa modelu): smije ga koristiti i preglednik
// (lib/evidence/snapshot.ts), dok select.ts s pravilima citiranja ostaje samo na serveru.
import type { EvidencePassage } from './types'
import { tokenize } from './text'

export interface ScoredPassage { passage: EvidencePassage; score: number }

function countTokens(tokens: readonly string[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const t of tokens) out.set(t, Math.min((out.get(t) ?? 0) + 1, 3))
  return out
}

/** Upit je popis tokena (ponavljanje diže težinu do 3) ili gotove težine po tokenu (lib/evidence/focus.ts). */
export function rankPassages(query: string[] | ReadonlyMap<string, number>, passages: EvidencePassage[], tokensOf: (passage: EvidencePassage) => string[] = (passage) => tokenize(passage.text)): ScoredPassage[] {
  const qWeight = Array.isArray(query) ? countTokens(query) : query
  if (!qWeight.size || !passages.length) return []
  const docs = passages.map(tokensOf)
  const avgLen = docs.reduce((s, d) => s + d.length, 0) / docs.length || 1
  const df = new Map<string, number>()
  for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) ?? 0) + 1)
  const n = docs.length
  const k1 = 1.2
  const b = 0.75
  const scored: ScoredPassage[] = []
  docs.forEach((doc, i) => {
    const tf = new Map<string, number>()
    for (const t of doc) tf.set(t, (tf.get(t) ?? 0) + 1)
    let score = 0
    for (const [term, qw] of qWeight) {
      const f = tf.get(term)
      if (!f) continue
      const idf = Math.log(1 + (n - (df.get(term) ?? 0) + 0.5) / ((df.get(term) ?? 0) + 0.5))
      score += qw * idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * doc.length) / avgLen)))
    }
    if (score > 0) scored.push({ passage: passages[i], score })
  })
  return scored.sort((a, c) => c.score - a.score || a.passage.id.localeCompare(c.passage.id))
}
