// Sjemena upita iz teme: izdvajanje ključnih riječi bez AI-ja. Hrvatski upiti dolaze iz riječi teme,
// engleski iz malog rječnika (tables.ts GLOSSARY); što rječnik ne pokriva ostaje bez engleskog para.
import { GLOSSARY, STOPWORDS } from './tables'

export function foldWord(value: string): string {
  return value.toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/[̀-ͯ]/g, '')
}

/** Ključne riječi teme redom prvog pojavljivanja (izvorni pravopis), bez duplikata i zamjenica; najviše `max`. */
export function topicKeywords(topic: string, max = 6): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of topic.split(/[^\p{L}\p{N}]+/u)) {
    if (!raw) continue
    const folded = foldWord(raw)
    const isAcronym = raw.length >= 2 && raw === raw.toUpperCase() && /\p{L}/u.test(raw)
    if (STOPWORDS.has(folded)) continue
    if (folded.length < 4 && !isAcronym) continue
    if (seen.has(folded)) continue
    seen.add(folded)
    out.push(raw)
    if (out.length >= max) break
  }
  return out
}

function stemWildcard(word: string): string {
  return word.length >= 7 ? `${word.slice(0, word.length - 2)}*` : word
}

function combos(terms: string[]): string[] {
  const top = terms.slice(0, 4)
  const queries: string[] = []
  if (top.length >= 3) queries.push(top.slice(0, 3).join(' AND '))
  if (top.length >= 2) queries.push(`${top[0]} AND ${top[1]}`)
  if (top.length >= 3) queries.push(`${top[0]} AND ${top[2]}`)
  if (top.length >= 4) queries.push(`${top[1]} AND ${top[2]}`)
  if (top.length === 1) queries.push(top[0])
  return queries
}

/** Hrvatski upiti: kombinacije ključnih riječi, plus skraćeni oblik prve kombinacije (Hrčak pretražuje oblike riječi). */
export function croatianQueries(keywords: string[]): string[] {
  if (!keywords.length) return []
  const list = combos(keywords)
  if (keywords.length >= 2) {
    const stemmed = keywords.slice(0, 3).map(stemWildcard).join(' AND ')
    if (!list.includes(stemmed)) list.push(stemmed)
  }
  return [...new Set(list)].slice(0, 6)
}

/** Engleski pojmovi iz rječnika za ključne riječi, redom; sinonimi se spajaju u `(a OR b)`. */
export function englishTerms(keywords: string[]): string[] {
  const terms: string[] = []
  for (const word of keywords) {
    const folded = foldWord(word)
    const hit = GLOSSARY.find(([key]) => (key.endsWith('$') ? folded === key.slice(0, -1) : folded.startsWith(key)))
    if (!hit) continue
    const value = hit[1].length > 1 ? `(${hit[1].join(' OR ')})` : hit[1][0]
    if (!terms.includes(value)) terms.push(value)
  }
  return terms
}

export function englishQueries(keywords: string[]): string[] {
  const terms = englishTerms(keywords)
  if (terms.length < 2) return terms.length === 1 ? terms : []
  return [...new Set(combos(terms))].slice(0, 6)
}
