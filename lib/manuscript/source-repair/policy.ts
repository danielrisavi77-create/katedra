// Što se popravlja, a što se ne dira: studentove brojke i podaci, oznake koje zna samo student i nalazi izvan opsega.
import { MARKERS } from '../../academic/markers'
import { hasStudentData, studentResults, type StudentDataV1 } from '../../empirical/data/student-data'
import { ledgerNumbers, signedCanonical } from '../../empirical/ledger'
import { claimNumbers } from '../../quality/claims/number-in-source'
import type { CitationFinding } from '../citation-check'
import type { ManuscriptSourceV1 } from '../types'
import { citationGroups, type CitationGroup } from './citations'
import { claimOf } from './evidence'
import type { RepairStyle } from './types'

export type RepairNeed = 'stranica' | 'potpora'

/** Što nalaz traži; null kad ga popravak izvora ne rješava (npr. broj članka ili Narodnih novina). */
export function needOf(finding: Pick<CitationFinding, 'problem' | 'relation'>, sentence: string): RepairNeed | null {
  if (sentence.includes(MARKERS.needsSource)) return 'potpora'
  if (finding.problem === 'oznaka') return sentence.includes(MARKERS.checkPage) ? 'stranica' : null
  // Stranica uz izvor koji tvrdnju ne nosi nije pitanje stranice.
  if (finding.problem === 'provjeri_stranicu') return finding.relation === 'contextualizes' || finding.relation === 'contradicts' ? 'potpora' : 'stranica'
  return 'potpora'
}

/** Kanonski zapis broja bez predznaka, isti kao u knjizi izračuna: "3,50" i "3,5" su ista vrijednost, a "35" nije. */
const canonical = (value: string): string => signedCanonical(value).replace(/^-/, '')

/** Brojke koje je kod izračunao iz studentovih podataka (meta.studentData): knjiga izračuna i veličine uzorka. */
export function studentNumbers(meta: { studentData?: StudentDataV1 } | null | undefined): Set<string> {
  const results = studentResults(meta)
  if (!results) return new Set()
  const shown = [...ledgerNumbers(results.ledger), String(results.n), ...results.variables.flatMap((item) => [String(item.valid), String(item.missing)])]
  return new Set(shown.map(canonical).filter((number) => number.replace(/\D/g, '').length >= 2))
}

/** Razina pouzdanosti ("95-postotni interval", "95 % IP") opisuje postupak, ne podatak iz izvora. */
const CONFIDENCE = /(?<![\d.,])9\d(?:[.,]\d+)?\s?-?\s?(?:%(?:-?tn\p{L}*)?|posto(?:tn\p{L}*)?)\s+(?:\p{L}+\s+)?(?:interval\p{L}*|(?:raspon|razin)\p{L}*\s+pouzdanost\p{L}*|pouzdanost\p{L}*|vjerojatnost\p{L}*|IP|CI)(?!\p{L})|(?<!\p{L})(?:pouzdanost|vjerojatnost)\p{L}*\s+od\s+9\d(?:[.,]\d+)?\s?(?:%|posto)/iu
const ROUND_NUMBER = /\(\d{1,3}[a-z]?\)/
const EQUATION = /(?<!\p{L})(?:jednadžb|jednakost|nejednakost|izraz|formul|relacij)\p{L}*\s+(?:\p{L}+\s+)?\(?\d|=/iu

/**
 * Nosi li rečenica broj jednadžbe "(15)" ili razinu pouzdanosti. Provjera citata takav broj zna uzeti za citat ili podatak
 * bez izvora; popravak lažnog nalaza promijenio bi točan tekst, pa se takva rečenica ne sužava, ne uklanja i ne citira ponovno.
 * "(15)" je citat samo u brojčanom stilu, i to kad ni rečenica ni poglavlje ne pokazuju drukčije.
 */
export function hasFormalNumber(sentence: string, style: Pick<RepairStyle, 'numeric'>, chapter: string): boolean {
  if (CONFIDENCE.test(sentence)) return true
  return ROUND_NUMBER.test(sentence) && (!style.numeric || EQUATION.test(sentence) || /\[(?:@|\d)/.test(chapter))
}

export interface Protection {
  numbers: ReadonlySet<string>
  /** Student je priložio podatke: brojka bez izvora može biti njegova, pa se ne mijenja ni ne uklanja. */
  hasStudentData: boolean
}

export function protectionFor(manuscript: { meta?: { studentData?: StudentDataV1 }; sources: ReadonlyArray<Pick<ManuscriptSourceV1, 'type' | 'origin'>> }): Protection {
  return { numbers: studentNumbers(manuscript.meta), hasStudentData: hasStudentData(manuscript) }
}

/** Razlog zbog kojeg rečenicu smije mijenjati samo student; null kad je Katedra smije popraviti. */
export function protectedReason(sentence: string, finding: Pick<CitationFinding, 'problem'>, sources: readonly ManuscriptSourceV1[], protection: Protection): string | null {
  if (/\[PODATAK\b/.test(sentence)) return 'Rečenica čeka tvoj podatak, pa je Katedra ne mijenja.'
  const groups = citationGroups(sentence, sources)
  const cited = groups.flatMap((group) => group.pieces.map((piece) => piece.sourceId))
  if (sources.some((source) => source.type?.trim().toLowerCase() === 'dataset' && source.origin !== 'registry' && cited.includes(source.id))) return 'Rečenica se poziva na tvoje podatke, pa je Katedra ne mijenja.'
  if (protection.hasStudentData && finding.problem === 'brojka_bez_izvora') return 'Brojka može biti iz tvojih podataka. Potvrdi odakle je.'
  const numbers = claimNumbers(claimOf(sentence, sources)).map(canonical)
  if (numbers.some((number) => protection.numbers.has(number))) return 'Rečenica nosi brojku iz tvojih podataka, pa je Katedra ne mijenja.'
  if (protection.hasStudentData && numbers.length && !cited.length) return 'Brojka može biti iz tvojih podataka. Potvrdi odakle je.'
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
