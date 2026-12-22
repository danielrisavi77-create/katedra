// Zajednička podloga pregleda cijelog rada: rečenice proze s poglavljem i ulogom. Naslovi, tablice, natpisi, retci izvora,
// popis literature i prilozi ne ulaze; tekst fusnote se izostavlja (nosi izvor, ne tvrdnju rada).
import { sectionRole, type SectionRole } from '../../academic/section-roles'
import { IZVOR, NATPIS, sentences, withoutFootnoteBodies } from '../style/text'

export interface ReviewSection {
  title: string
  text: string
}

export interface ReviewSentence {
  text: string
  section: string
  role: SectionRole
  /** Redni broj rečenice u radu. */
  index: number
}

const OUTSIDE: ReadonlySet<SectionRole> = new Set<SectionRole>(['literatura', 'prilozi', 'summary', 'sazetak_strani'])

export function reviewSentences(sections: readonly ReviewSection[]): ReviewSentence[] {
  const out: ReviewSentence[] = []
  for (const section of sections) {
    const role = sectionRole(section.title)
    if (OUTSIDE.has(role)) continue
    for (const line of withoutFootnoteBodies(section.text).replace(/\r\n?/g, '\n').split(/\n+/)) {
      const t = line.trim()
      // Citirani odlomak (">") i zapisi tablica nisu tvrdnja rada; kratak redak bez točke je naslov.
      if (!t || /^[|#>]/.test(t) || NATPIS.test(t) || IZVOR.test(t) || !/[.!?…”"]$/.test(t)) continue
      for (const text of sentences(t)) out.push({ text: text.replace(/\s+/g, ' ').trim(), section: section.title, role, index: out.length })
    }
  }
  return out
}

export const clip = (text: string, max = 220): string => {
  const value = text.replace(/\s+/g, ' ').trim()
  return value.length <= max ? value : `${value.slice(0, max - 1).replace(/\s+\S*$/, '')}…`
}

/** Udio zajedničkih korijena prema manjem skupu; 0 kad je koji skup prazan. */
export function stemOverlap(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (!a.size || !b.size) return 0
  let shared = 0
  for (const stem of a) if (b.has(stem)) shared += 1
  return shared / Math.min(a.size, b.size)
}

export function stemJaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let shared = 0
  for (const stem of a) if (b.has(stem)) shared += 1
  const union = a.size + b.size - shared
  return union ? shared / union : 0
}
