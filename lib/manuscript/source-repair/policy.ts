// Što se popravlja, a što se ne dira: studentove brojke i podaci, oznake koje zna samo student i nalazi izvan opsega.
import { MARKERS } from '../../academic/markers'
import { claimNumbers } from '../../quality/claims/number-in-source'
import type { CitationFinding } from '../citation-check'
import type { ManuscriptSourceV1 } from '../types'
import { citationGroups, type CitationGroup } from './citations'
import { claimOf } from './evidence'

export type RepairNeed = 'stranica' | 'potpora'

/** Što nalaz traži; null kad ga popravak izvora ne rješava (npr. broj članka ili Narodnih novina). */
export function needOf(finding: Pick<CitationFinding, 'problem' | 'relation'>, sentence: string): RepairNeed | null {
  if (sentence.includes(MARKERS.needsSource)) return 'potpora'
  if (finding.problem === 'oznaka') return sentence.includes(MARKERS.checkPage) ? 'stranica' : null
  // Stranica uz izvor koji tvrdnju ne nosi nije pitanje stranice.
  if (finding.problem === 'provjeri_stranicu') return finding.relation === 'contextualizes' || finding.relation === 'contradicts' ? 'potpora' : 'stranica'
  return 'potpora'
}

const digits = (value: string): string => value.replace(/\D/g, '')

/** Brojke iz studentovih podataka (meta.studentData), bez obzira na oblik zapisa. Rad bez tog polja nema nijednu. */
export function studentNumbers(meta: unknown): Set<string> {
  const out = new Set<string>()
  const walk = (value: unknown, depth: number): void => {
    if (depth > 12) return
    if (typeof value === 'number' && Number.isFinite(value)) {
      const plain = String(Math.abs(value))
      out.add(digits(plain))
      // U tekstu je zaokružena: 12,345 stoji kao 12,3 ili 12,35, a udio 0,456 kao 45,6 %.
      for (const scaled of [value, value * 100]) for (const places of [0, 1, 2]) out.add(digits(Math.abs(scaled).toFixed(places)))
    } else if (typeof value === 'string') for (const number of claimNumbers(value)) out.add(digits(number))
    else if (Array.isArray(value)) for (const item of value) walk(item, depth + 1)
    else if (value && typeof value === 'object') for (const item of Object.values(value)) walk(item, depth + 1)
  }
  walk((meta as { studentData?: unknown } | null | undefined)?.studentData, 0)
  return new Set([...out].filter((number) => number.length >= 2))
}

export interface Protection {
  numbers: ReadonlySet<string>
  /** Student je priložio podatke: brojka bez izvora može biti njegova, pa se ne mijenja ni ne uklanja. */
  hasStudentData: boolean
}

export function protectionFor(manuscript: { meta?: unknown; sources: readonly Pick<ManuscriptSourceV1, 'type'>[] }): Protection {
  const data = (manuscript.meta as { studentData?: unknown } | null | undefined)?.studentData
  return { numbers: studentNumbers(manuscript.meta), hasStudentData: Boolean(data) || manuscript.sources.some((source) => source.type?.trim().toLowerCase() === 'dataset') }
}

/** Razlog zbog kojeg rečenicu smije mijenjati samo student; null kad je Katedra smije popraviti. */
export function protectedReason(sentence: string, finding: Pick<CitationFinding, 'problem'>, sources: readonly ManuscriptSourceV1[], protection: Protection): string | null {
  if (/\[PODATAK\b/.test(sentence)) return 'Rečenica čeka tvoj podatak, pa je Katedra ne mijenja.'
  const groups = citationGroups(sentence, sources)
  const cited = groups.flatMap((group) => group.pieces.map((piece) => piece.sourceId))
  if (sources.some((source) => source.type?.trim().toLowerCase() === 'dataset' && cited.includes(source.id))) return 'Rečenica se poziva na tvoje podatke, pa je Katedra ne mijenja.'
  const numbers = claimNumbers(claimOf(sentence, sources)).map(digits)
  if (numbers.some((number) => protection.numbers.has(number))) return 'Rečenica nosi brojku iz tvojih podataka, pa je Katedra ne mijenja.'
  if (protection.hasStudentData && numbers.length && (finding.problem === 'brojka_bez_izvora' || !cited.length)) return 'Brojka može biti iz tvojih podataka. Potvrdi odakle je.'
  // "(Autor 2018, [TREBA IZVOR])": sekundarni navod; izvornik zna samo onaj tko ga je čitao.
  if (/\([^()]*\[TREBA IZVOR\][^()]*\)/.test(sentence)) return 'Sekundarni navod čeka izvornik koji imaš samo ti.'
  return null
}

/** Rečenica bez samostalne oznake [TREBA IZVOR]; bez oznake ostaje znak po znak ista. */
export function withoutNeedsSource(sentence: string): string {
  if (!sentence.includes(MARKERS.needsSource)) return sentence
  return sentence.replace(/\s*\[TREBA IZVOR\]/g, '').trim()
}

/** Citat koji nalaz osporava: izvor iz nalaza, jedini citat rečenice ili citat bez izvora na popisu. */
export function disputedPiece(sentence: string, finding: Pick<CitationFinding, 'problem' | 'sourceKey'>, sources: readonly ManuscriptSourceV1[]): { group: CitationGroup; index: number } | null {
  // Tvrdnja bez izvora ne osporava postojeći citat iste rečenice: novi se dodaje.
  if (finding.problem === 'bez_izvora' || finding.problem === 'brojka_bez_izvora' || finding.problem === 'oznaka') return null
  const all = citationGroups(sentence, sources).flatMap((group) => group.pieces.map((piece, index) => ({ group, index, sourceId: piece.sourceId })))
  const key = /^I(\d+)$/.exec(finding.sourceKey ?? '')
  const named = key ? sources[Number(key[1]) - 1]?.id : undefined
  const hit = (named ? all.find((item) => item.sourceId === named) : undefined)
    ?? (finding.problem === 'izvor_nije_na_popisu' ? all.find((item) => item.sourceId === null) : undefined)
    ?? (all.length === 1 ? all[0] : undefined)
  return hit ? { group: hit.group, index: hit.index } : null
}
