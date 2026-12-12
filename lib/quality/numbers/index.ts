// Determinističke provjere brojki (RP6). Svaka provjera vraca svoj izvorni oblik (kao JSON paketa) i `findings` s razinom
// SIGNAL ili HARD po `prioriteti.md`. Zbirna `checkNumbers` vrti sve provjere koje trebaju samo tekst rada.

import { checkCalculations, type CalculationsResult } from './calculations'
import { paperTextFromMarkdown, type PaperText, type QualityFinding } from './common'
import { checkDiscussionNumbers, type DiscussionNumbersInput, type DiscussionNumbersResult } from './discussion-numbers'
import { checkHypotheses, type HypothesesResult } from './hypotheses'
import { inventoryNumbers, type InventoryResult } from './inventory'
import { checkStatistics, type StatisticsResult } from './statistics'
import { checkTables, type TablesResult } from './tables'
import { checkTextClaims, type TextClaimsResult } from './text-claims'

export { checkCalculations, checkCalculationModel, checkCalculationText, type CalculationFinding, type CalculationsResult } from './calculations'
export { canonicalNumber, claimAnchor, evaluateClaims, type LedgerClaim, type LedgerReport } from './ledger-consistency'
export { checkDiscussionNumbers, checkPDecimals, sliceBySpec, type DiscussionNumbersInput, type DiscussionNumbersResult } from './discussion-numbers'
export { checkHypotheses, type HypothesesResult } from './hypotheses'
export { detectDomain, inventoryNumbers, sampleMismatches, sumOfCategories, type InventoryResult } from './inventory'
export { checkPropagation, compareLayers, layersFromMarkdown, lonelyValues, type Layers, type PropagationResult } from './propagation'
export { checkStatistics, declaredAlpha, type StatisticsResult } from './statistics'
export { checkTables, elementsFromMarkdown, type DocElement, type TablesResult } from './tables'
export { checkTextClaims, claimConflicts, collectClaims, type TextClaimsResult } from './text-claims'
export { paperTextFromMarkdown, type PaperText, type QualityFinding } from './common'

export interface NumbersReport {
  textClaims: TextClaimsResult
  calculations: CalculationsResult
  statistics: StatisticsResult
  hypotheses: HypothesesResult
  tables: TablesResult
  discussion: DiscussionNumbersResult
  inventory: InventoryResult
  findings: QualityFinding[]
  /** Provjere koje se nisu mogle provesti (nema p-vrijednosti, hipoteza, tablica, Rasprave). Preskoceno nikad nije proslo. */
  notApplicable: string[]
}

/** Sve provjere brojki nad markdown rukopisom. `discussion` prima po potrebi vec izdvojene odsjecke. */
export function checkNumbers(markdown: string, discussion: Partial<DiscussionNumbersInput> = {}): NumbersReport {
  const paper: PaperText = paperTextFromMarkdown(markdown)
  const textClaims = checkTextClaims(markdown)
  const calculations = checkCalculations({ text: markdown })
  const statistics = checkStatistics(paper)
  const hypotheses = checkHypotheses(paper)
  const tables = checkTables(markdown)
  const disc = checkDiscussionNumbers({ ...paper, ...discussion })
  const inventory = inventoryNumbers(paper)
  const notApplicable: string[] = []
  if (statistics.status === 3) notApplicable.push('check_statistika: rad ne prijavljuje nijednu p-vrijednost')
  if (hypotheses.status === 3) notApplicable.push('check_hipoteze: rad nema numerirane hipoteze (H1, H2...)')
  if (tables.status === 3) notApplicable.push('check_tablice: rad nema brojcanih tablica')
  if (!disc.applicable) notApplicable.push(`brojke_iz_rasprave: ${disc.reason}`)
  return {
    textClaims,
    calculations,
    statistics,
    hypotheses,
    tables,
    discussion: disc,
    inventory,
    findings: [...textClaims.findings, ...calculations.findings, ...statistics.findings, ...hypotheses.findings, ...tables.findings, ...disc.findings, ...inventory.findings],
    notApplicable,
  }
}
