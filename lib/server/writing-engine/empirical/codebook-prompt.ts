// Upute za prijedlog kodne knjige (E4; zadatak empirical_codebook, uloga writing). Model PREDLAŽE knjigu iz
// operacionalizacije iz plana i teorije s izvorima sa studentova popisa; kod je provjerava (validateCodebook), a student je
// mijenja i odobrava verziju. Revizija nakon pilota (najviše dva kruga) dobiva i neslaganja pilota.
import type { Codebook, CodingDesignId } from '../../../empirical/coding/codebook'
import { CODEBOOK_LIMITS, CODEBOOK_SCHEMA, PILOT_MAX_ROUNDS, UNDETERMINED_CODE } from '../../../empirical/coding/codebook'
import { DATA_RULE, fenceData } from '../fence'
import { KATEDRA_SYSTEM_BOUNDARY } from '../system-boundary'
import { codebookBlock } from './codebook-block'
import type { EmpiricalModelRequest } from './coding-prompt'

/** Redak operacionalizacijske tablice iz plana (E1). */
export interface OperationalizationRow {
  concept: string
  definition: string
  sourceId: string
  page: string | null
  measure: string
  values: string
}

export interface CodebookSource {
  id: string
  /** Bibliografski redak kako ga student ima na popisu. */
  citation: string
}

export interface PilotDisagreementNote {
  variable: string
  unitText: string
  a: string
  b: string
}

const CODEBOOK_SHAPE = `{"schema":"${CODEBOOK_SCHEMA}","design":"D1","unitDefinition":"...","variables":[{"id":"antielitizam","label":"...","definition":"...","source":{"sourceId":"I3","page":"542"},"decisionRules":["..."],"example":"...","counterExample":"...","level":"nominal","conclusion":true,"values":[{"code":"prisutno","label":"..."},{"code":"odsutno","label":"..."},{"code":"${UNDETERMINED_CODE}","label":"iz jedinice se ne može odrediti"}]}]}`

export function buildCodebookRequest(input: {
  design: CodingDesignId
  researchQuestion: string
  unitDefinition: string
  operationalization: readonly OperationalizationRow[]
  sources: readonly CodebookSource[]
  /** Revizija: trenutna knjiga, krug pilota (1 ili 2) i neslaganja pilota. */
  revision?: { codebook: Codebook; round: number; disagreements: readonly PilotDisagreementNote[] }
}): EmpiricalModelRequest {
  if (input.operationalization.length === 0) throw new RangeError('kodna knjiga: plan nema operacionalizacijsku tablicu')
  if (input.revision && !(Number.isInteger(input.revision.round) && input.revision.round >= 1 && input.revision.round <= PILOT_MAX_ROUNDS)) throw new RangeError(`revizija kodne knjige: krug 1 do ${PILOT_MAX_ROUNDS}`)
  const system = [
    KATEDRA_SYSTEM_BOUNDARY,
    '',
    'ULOGA: metodolog analize sadržaja. Predlažeš kodnu knjigu koju će student pregledati, izmijeniti i odobriti; ne odlučuješ umjesto njega.',
    'Pravila:',
    '1. Svaka varijabla dolazi iz retka operacionalizacije i nosi izvor s popisa (sourceId). Izvor kojeg nema na popisu ne smiješ navesti. Stranicu upiši samo ako je navedena u operacionalizaciji, inače null.',
    '2. Za svaku varijablu: definicija, barem jedno pravilo odlučivanja, primjer i protuprimjer (opisno, ne izmišljeni citati stvarnih osoba), razina (nominal, ordinal, interval) i vrijednosti.',
    `3. Svaka varijabla ima barem dvije sadržajne vrijednosti i izričitu vrijednost "${UNDETERMINED_CODE}".`,
    '4. Kodovi i id-ovi malim slovima, znamenkama i "_". Ordinalne vrijednosti redom ljestvice; intervalne nose "numeric".',
    '5. "conclusion": true samo za varijable na kojima se temelji odgovor na istraživačko pitanje.',
    `6. Najviše ${CODEBOOK_LIMITS.variables} varijabli. Ne dodaj varijable bez retka operacionalizacije.`,
    '',
    'Vrati ISKLJUČIVO jedan JSON objekt (kodnu knjigu), bez ikakva drugog teksta, u obliku:',
    CODEBOOK_SHAPE,
  ].join('\n')
  const operationalization = input.operationalization.map((row) => `- ${row.concept}: ${row.definition} [izvor ${row.sourceId}${row.page ? `, str. ${row.page}` : ''}]; mjera: ${row.measure}; vrijednosti: ${row.values}`).join('\n')
  const sources = input.sources.map((source) => `${source.id}: ${source.citation}`).join('\n')
  const parts = [
    DATA_RULE,
    `DIZAJN: ${input.design}`,
    'ISTRAŽIVAČKO PITANJE:',
    fenceData('istraživačko pitanje', input.researchQuestion),
    'JEDINICA ANALIZE:',
    fenceData('jedinica analize', input.unitDefinition),
    'OPERACIONALIZACIJA (iz plana):',
    fenceData('operacionalizacija', operationalization),
    'IZVORI S POPISA (sourceId: bibliografski redak):',
    fenceData('popis izvora', sources || '(nema izvora)'),
  ]
  if (input.revision) {
    const notes = input.revision.disagreements.map((item, index) => `${index + 1}. varijabla ${item.variable}: koder A "${item.a}", koder B "${item.b}"\n${item.unitText}`).join('\n\n')
    parts.push(
      '',
      `REVIZIJA NAKON PILOTA (krug ${input.revision.round} od ${PILOT_MAX_ROUNDS}): trenutna knjiga i neslaganja pilota. Izoštri definicije i pravila odlučivanja tamo gdje su koderi različito odlučili; ne mijenjaj varijable bez razloga iz neslaganja.`,
      fenceData('trenutna kodna knjiga', codebookBlock(input.revision.codebook)),
      fenceData('neslaganja pilota', notes || '(nema neslaganja)'),
    )
  }
  parts.push('', 'Predloži kodnu knjigu i vrati samo JSON.')
  return { system, messages: [{ role: 'user', content: parts.join('\n') }], maxOutputTokens: 6_000, cacheSystemPrompt: false }
}
