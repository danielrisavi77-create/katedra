import { documentText } from './model'
import type { ManuscriptV1 } from './types'

/**
 * Usporedba dviju verzija rukopisa po poglavljima i odlomcima (Val 9). Odlomak je blok teksta iz `documentText`
 * (razdvojen praznim retkom); poredak se uspoređuje najduljim zajedničkim podnizom, pa premješten odlomak izgleda
 * kao uklonjen i dodan. Usporedba ne ocjenjuje promjene, samo pokazuje što je drugačije.
 */

export interface ParagraphChange {
  kind: 'dodano' | 'uklonjeno'
  text: string
}

export interface SectionDiff {
  sectionId: string
  title: string
  status: 'dodano' | 'uklonjeno' | 'izmijenjeno' | 'isto'
  /** Promjena broja riječi (novo minus staro). */
  wordDelta: number
  changes: ParagraphChange[]
  /** Naslov u staroj verziji kad je poglavlje preimenovano. */
  previousTitle?: string
}

export interface ManuscriptDiff {
  sections: SectionDiff[]
  wordDelta: number
  changedSections: number
}

const MAX_PARAGRAPHS = 600
const words = (text: string): number => (text.match(/[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu) || []).length
const key = (text: string): string => text.replace(/\s+/g, ' ').trim()

function paragraphs(section: ManuscriptV1['sections'][number] | undefined): string[] {
  if (!section) return []
  return documentText(section.content).replace(/\r\n?/g, '\n').split(/\n\s*\n/).map(key).filter(Boolean).slice(0, MAX_PARAGRAPHS)
}

/** Odlomci koji su dodani ili uklonjeni, redom kako stoje (najdulji zajednički podniz nad cijelim odlomcima). */
export function paragraphChanges(before: readonly string[], after: readonly string[]): ParagraphChange[] {
  const n = before.length
  const m = after.length
  const table: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) table[i][j] = before[i] === after[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
  }
  const changes: ParagraphChange[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (before[i] === after[j]) { i += 1; j += 1 } else if (table[i + 1][j] >= table[i][j + 1]) { changes.push({ kind: 'uklonjeno', text: before[i] }); i += 1 } else { changes.push({ kind: 'dodano', text: after[j] }); j += 1 }
  }
  for (; i < n; i += 1) changes.push({ kind: 'uklonjeno', text: before[i] })
  for (; j < m; j += 1) changes.push({ kind: 'dodano', text: after[j] })
  return changes
}

/** Što se promijenilo od verzije `before` do verzije `after`; poglavlja se sparuju po ID-ju, poredak je iz `after`. */
export function compareManuscripts(before: Pick<ManuscriptV1, 'sections'>, after: Pick<ManuscriptV1, 'sections'>): ManuscriptDiff {
  const oldById = new Map(before.sections.map((section) => [section.id, section]))
  const newIds = new Set(after.sections.map((section) => section.id))
  const result: SectionDiff[] = []
  for (const section of [...after.sections].sort((a, b) => a.order - b.order)) {
    const previous = oldById.get(section.id)
    const oldParagraphs = paragraphs(previous)
    const newParagraphs = paragraphs(section)
    const changes = paragraphChanges(oldParagraphs, newParagraphs)
    const wordDelta = words(newParagraphs.join(' ')) - words(oldParagraphs.join(' '))
    const renamed = previous && previous.title !== section.title
    const status: SectionDiff['status'] = !previous ? 'dodano' : changes.length || renamed ? 'izmijenjeno' : 'isto'
    result.push({ sectionId: section.id, title: section.title, status, wordDelta, changes, ...(renamed ? { previousTitle: previous.title } : {}) })
  }
  for (const section of [...before.sections].sort((a, b) => a.order - b.order)) {
    if (newIds.has(section.id)) continue
    const oldParagraphs = paragraphs(section)
    result.push({ sectionId: section.id, title: section.title, status: 'uklonjeno', wordDelta: -words(oldParagraphs.join(' ')), changes: oldParagraphs.map((text) => ({ kind: 'uklonjeno' as const, text })) })
  }
  return {
    sections: result,
    wordDelta: result.reduce((sum, section) => sum + section.wordDelta, 0),
    changedSections: result.filter((section) => section.status !== 'isto').length,
  }
}
