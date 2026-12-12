// Pouzdanost dvostrukog neovisnog kodiranja (E5). Računa kod (lib/empirical/stats/reliability.ts), nikad model:
// Krippendorffova alfa po varijabli uz metriku razine iz kodne knjige, postotak slaganja i Cohenova kapa za dva kodera.
//
// Vrata prije izračuna (bacaju, jer takvo kodiranje ne smije ući u pouzdanost):
// - oba kodera kodirala su istu verziju kodne knjige, i to je verzija (hash) knjige nad kojom se računa;
// - koder B nije nijedan MODEL koji je kodirao kao koder A (model koji je stvarno kodirao, ne onaj iz konfiguracije).
// Neovisnost se izvještava kao 'cross-provider' ili 'same-provider' (isti oblik kao x-katedra-review-independence).
//
// Ćelija koju jedan koder nije kodirao ide u tablicu "isključeno" s razlogom, ne nestaje. "Ne može se odrediti" je
// kategorija nominalne varijable; na ordinalnoj i intervalnoj ljestvici nije vrijednost nego nedostajuća vrijednost
// (zapisano u odlukama).
import { ledgerEntry, type StatsLedgerEntry } from '../ledger'
import { alphaVerdict, cohenKappa, krippendorffAlpha, type AlphaVerdict, type Code } from '../stats/reliability'
import { codebookVersion as codebookVersionOf, UNDETERMINED_CODE, type Codebook, type CodebookVariable } from './codebook'
import { sha256Canonical } from './hash'
import type { CellCode, CoderRole, UnitCodes } from './parse'

export type CoderIndependence = 'cross-provider' | 'same-provider'

export class CodingIntegrityError extends Error {
  readonly code: 'same_model' | 'codebook_version' | 'missing_unit' | 'duplicate_unit' | 'wrong_coder'
  constructor(code: CodingIntegrityError['code'], message: string) {
    super(message)
    this.name = 'CodingIntegrityError'
    this.code = code
  }
}

export interface ExcludedCell {
  unitId: string
  variable: string
  reason: string
}

export interface Disagreement {
  unitId: string
  variable: string
  a: { value: string; quote: string | null }
  b: { value: string; quote: string | null }
}

export interface VariableReliability {
  variable: string
  level: CodebookVariable['level']
  conclusion: boolean
  alpha: number | null
  verdict: AlphaVerdict
  /** Smije li varijabla nositi zaključak: varijabla zaključka traži 'zakljucak'; ostale najmanje 'oprezni_zakljucak'. */
  usable: boolean
  kappa: number | null
  percentAgreement: number | null
  /** Jedinice u kojima su oba kodera dala vrijednost na ljestvici (parovi za kapu). */
  pairs: number
  decisions: string[]
}

export interface ReliabilityReport {
  codebookVersion: string
  coderModels: { A: string[]; B: string[] }
  independence: CoderIndependence
  units: number
  variables: VariableReliability[]
  /** Ćelije u kojima su oba kodera dala isti kod. */
  agreements: Array<{ unitId: string; variable: string; value: string }>
  disagreements: Disagreement[]
  excluded: ExcludedCell[]
  /** SHA-256 skupa kodova oba kodera (ulaz knjige izračuna). */
  datasetHash: string
}

function indexByUnit(records: readonly UnitCodes[], coder: CoderRole, version: string): Map<string, UnitCodes> {
  const map = new Map<string, UnitCodes>()
  for (const record of records) {
    if (record.coder !== coder) throw new CodingIntegrityError('wrong_coder', `zapis jedinice ${record.unitId.slice(0, 12)} nije od kodera ${coder}`)
    if (record.codebookVersion !== version) throw new CodingIntegrityError('codebook_version', `koder ${coder} kodirao je drugu verziju kodne knjige`)
    if (map.has(record.unitId)) throw new CodingIntegrityError('duplicate_unit', `koder ${coder}: jedinica ${record.unitId.slice(0, 12)} dvaput`)
    map.set(record.unitId, record)
  }
  return map
}

/** Vrijednost ćelije za alfu: nominalno kod, ordinalno rang, intervalno broj; "ne može se odrediti" izvan ljestvice je null. */
function scaleValue(variable: CodebookVariable, cell: CellCode): Code {
  if (cell.status !== 'coded') return null
  if (variable.level === 'nominal') return cell.value
  if (cell.value === UNDETERMINED_CODE) return null
  const substantive = variable.values.filter((value) => value.code !== UNDETERMINED_CODE)
  const index = substantive.findIndex((value) => value.code === cell.value)
  if (index < 0) return null
  return variable.level === 'ordinal' ? index : (substantive[index].numeric as number)
}

function scaleLevels(variable: CodebookVariable): (string | number)[] {
  const substantive = variable.values.filter((value) => value.code !== UNDETERMINED_CODE)
  if (variable.level === 'nominal') return variable.values.map((value) => value.code)
  if (variable.level === 'ordinal') return substantive.map((_, index) => index)
  return substantive.map((value) => value.numeric as number).sort((x, y) => x - y)
}

/**
 * Pouzdanost iz kodova oba kodera nad istim jedinicama. `unitIds` je skup jedinica glavnog kodiranja; svaka mora imati
 * zapis oba kodera (zapis s nekodiranim ćelijama je valjan i ide u "isključeno").
 */
export async function computeReliability(input: { codebook: Codebook; codebookVersion: string; unitIds: readonly string[]; a: readonly UnitCodes[]; b: readonly UnitCodes[] }): Promise<ReliabilityReport> {
  const { codebook, codebookVersion } = input
  // Verzija se računa iz knjige, ne vjeruje se pozivatelju: kodovi verzije 1 nikad se ne čitaju kroz ljestvicu verzije 2.
  if ((await codebookVersionOf(codebook)) !== codebookVersion) throw new CodingIntegrityError('codebook_version', 'verzija kodne knjige ne odgovara knjizi nad kojom se računa pouzdanost')
  const a = indexByUnit(input.a, 'A', codebookVersion)
  const b = indexByUnit(input.b, 'B', codebookVersion)
  const units = [...new Set(input.unitIds)].sort()
  const models = { A: new Set<string>(), B: new Set<string>() }
  let sameProvider = false
  for (const unitId of units) {
    const ra = a.get(unitId)
    const rb = b.get(unitId)
    if (!ra || !rb) throw new CodingIntegrityError('missing_unit', `jedinica ${unitId.slice(0, 12)} nema zapis kodera ${ra ? 'B' : 'A'}`)
    if (ra.model === rb.model) throw new CodingIntegrityError('same_model', `koder B ne smije biti isti model kao koder A (${ra.model}); takvo kodiranje ne ulazi u pouzdanost`)
    if (ra.provider === rb.provider) sameProvider = true
    models.A.add(ra.model)
    models.B.add(rb.model)
  }
  // Koder B isključuje SVE modele kodera A (ne samo onaj na istoj jedinici): model koji je kodirao kao A ne smije ni na
  // jednoj jedinici kodirati kao B, inače dva "kodera" nisu dva neovisna kodera.
  const shared = [...models.B].filter((model) => models.A.has(model)).sort()
  if (shared.length) throw new CodingIntegrityError('same_model', `model ${shared.join(', ')} kodirao je i kao koder A i kao koder B; takvo kodiranje ne ulazi u pouzdanost`)
  const agreements: ReliabilityReport['agreements'] = []
  const disagreements: Disagreement[] = []
  const excluded: ExcludedCell[] = []
  const variables: VariableReliability[] = codebook.variables.map((variable) => {
    const ratingsA: Code[] = []
    const ratingsB: Code[] = []
    for (const unitId of units) {
      const ca = (a.get(unitId) as UnitCodes).cells[variable.id] ?? { status: 'uncoded', reason: 'missing' }
      const cb = (b.get(unitId) as UnitCodes).cells[variable.id] ?? { status: 'uncoded', reason: 'missing' }
      if (ca.status !== 'coded' || cb.status !== 'coded') {
        const reasons = [ca.status === 'uncoded' ? `koder A: ${ca.reason}` : null, cb.status === 'uncoded' ? `koder B: ${cb.reason}` : null].filter(Boolean)
        excluded.push({ unitId, variable: variable.id, reason: reasons.join('; ') })
      } else if (ca.value !== cb.value) {
        disagreements.push({ unitId, variable: variable.id, a: { value: ca.value, quote: ca.quote }, b: { value: cb.value, quote: cb.quote } })
      } else {
        agreements.push({ unitId, variable: variable.id, value: ca.value })
      }
      ratingsA.push(scaleValue(variable, ca))
      ratingsB.push(scaleValue(variable, cb))
    }
    const levels = scaleLevels(variable)
    const alpha = krippendorffAlpha([ratingsA, ratingsB], { metric: variable.level, levels })
    const kappa = cohenKappa(ratingsA, ratingsB, { levels })
    const verdict = alphaVerdict(alpha.alpha)
    const decisions = [
      `metrika alfe: ${variable.level}`,
      variable.level === 'nominal' ? `"${UNDETERMINED_CODE}" je kategorija` : `"${UNDETERMINED_CODE}" nije na ljestvici i računa se kao nedostajuća vrijednost`,
      'kapa nepondereno (Cohen 1960)',
      ...alpha.decisions,
    ]
    return {
      variable: variable.id,
      level: variable.level,
      conclusion: variable.conclusion,
      alpha: alpha.alpha,
      verdict,
      usable: variable.conclusion ? verdict === 'zakljucak' : verdict === 'zakljucak' || verdict === 'oprezni_zakljucak',
      kappa: kappa.kappa,
      percentAgreement: kappa.n ? kappa.percentAgreement : null,
      pairs: kappa.n,
      decisions,
    }
  })
  const datasetHash = await sha256Canonical({
    codebookVersion,
    units: units.map((unitId) => [unitId, (a.get(unitId) as UnitCodes).cells, (b.get(unitId) as UnitCodes).cells]),
  })
  return {
    codebookVersion,
    coderModels: { A: [...models.A].sort(), B: [...models.B].sort() },
    independence: sameProvider ? 'same-provider' : 'cross-provider',
    units: units.length,
    variables,
    agreements,
    disagreements,
    excluded,
    datasetHash,
  }
}

/**
 * Redci knjige izračuna za pouzdanost (E6): alfa, kapa i postotak slaganja po varijabli. Metodologija ih piše kao
 * {{ledger:id}}, nikad kao brojku. Nedefinirana vrijednost nema redak (tekst piše "nije definirano", nikad procjenu).
 */
export function reliabilityLedgerEntries(report: ReliabilityReport, prefix = 'K'): StatsLedgerEntry[] {
  const entries: StatsLedgerEntry[] = []
  for (const variable of report.variables) {
    const inputs = { datasetHash: report.datasetHash, variables: [variable.variable], filter: null, weights: null }
    const decisions = [...variable.decisions, `neovisnost kodera: ${report.independence}`]
    if (variable.alpha !== null) entries.push(ledgerEntry({ id: `${prefix}.alpha.${variable.variable}`, method: 'krippendorff_alpha', inputs, decisions, value: variable.alpha, unit: null, n: variable.pairs }, { kind: 'number', decimals: 3 }))
    if (variable.kappa !== null) entries.push(ledgerEntry({ id: `${prefix}.kappa.${variable.variable}`, method: 'cohen_kappa', inputs, decisions, value: variable.kappa, unit: null, n: variable.pairs }, { kind: 'number', decimals: 3 }))
    if (variable.percentAgreement !== null) entries.push(ledgerEntry({ id: `${prefix}.slaganje.${variable.variable}`, method: 'percent_agreement', inputs, decisions, value: variable.percentAgreement * 100, unit: '%', n: variable.pairs }, { kind: 'number', decimals: 1 }))
  }
  return entries
}
