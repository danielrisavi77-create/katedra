// Upute koderima A i B (E5; zadaci empirical_code_a i empirical_code_b iz routera). Samo server: upute ne smiju u
// preglednički paket (bundle-guard.test.ts pokriva lib/server/writing-engine/).
//
// Neovisnost: oba kodera dobivaju ISTE upute i istu seriju (redoslijed iz plana prolaza, svaki prolaz svojim sjemenom);
// nijedan ne vidi kodove drugoga. Kodna knjiga je stabilan prefiks u systemu (Anthropic prompt cache, odjeljak 8).
// Ulaz ne nosi promjenjivo stanje (pravilo fakulteta, saldo, mentorova potvrda): to su vrata prije poziva, a ulaz je dio
// identiteta naplaćenog izvođenja (AGENT_EXECUTION_RECOVERY.md).
//
// Parser odgovora (lib/empirical/coding/parse.ts) je jedini sudac: kod izvan knjige i navod koji nije doslovni podniz
// jedinice su nevažeći bez obzira na ove upute.
import type { ChatMessage } from '../../ai/providers'
import type { Codebook } from '../../../empirical/coding/codebook'
import { UNDETERMINED_CODE } from '../../../empirical/coding/codebook'
import type { CodingBatchUnit } from '../../../empirical/coding/parse'
import { UNITS_PER_CALL } from '../../../empirical/coding/batches'
import { DATA_RULE, fenceData } from '../fence'
import { KATEDRA_SYSTEM_BOUNDARY } from '../system-boundary'
import { codebookBlock } from './codebook-block'

export interface EmpiricalModelRequest {
  system: string
  messages: ChatMessage[]
  maxOutputTokens: number
  /** Stabilan system (kodna knjiga) ide u prompt cache gdje provider to podržava. */
  cacheSystemPrompt: boolean
}

/** Izlaz po jedinici (odjeljak 8: 200 tokena po jedinici) uz rezervu za JSON i više varijabli. */
export function codingOutputBudget(units: number, variables: number): number {
  return Math.min(16_000, 400 + units * Math.max(200, variables * 120))
}

export const CODER_INSTRUCTIONS = [
  'ULOGA: neovisni koder u analizi sadržaja. Kodiraš svaku jedinicu iz serije po kodnoj knjizi, za svaku varijablu.',
  'Pravila:',
  '1. Vrijednost je ISKLJUČIVO kod iz kodne knjige za tu varijablu. Ne izmišljaj kodove, ne spajaj ih i ne mijenjaj im oblik.',
  `2. Kad iz jedinice ne možeš odrediti vrijednost, upiši "${UNDETERMINED_CODE}" i quote null. To je valjan i očekivan odgovor, ne pogreška.`,
  '3. Svaki drugi kod opravdaj navodom: doslovno kopiran, neprekinut dio teksta te jedinice (najmanje nekoliko cijelih riječi; navod ne počinje ni ne završava usred riječi), bez skraćivanja, tri točke, prijevoda ili parafraze. Navod koji nije doslovno u jedinici poništava kod.',
  '4. Kodiraj samo iz teksta jedinice. Ne koristi znanje o govorniku, stranci ni događajima izvan jedinice.',
  '5. Svaka jedinica i varijabla točno jednom. Ne preskači jedinice; ne dodaj jedinice kojih nema u seriji.',
  '6. Primijeni pravila odlučivanja, primjer i protuprimjer iz knjige. Ne tumači knjigu šire nego što piše.',
].join('\n')

export const CODER_OUTPUT_FORMAT = [
  'Vrati ISKLJUČIVO jedan JSON objekt, bez ikakva drugog teksta, u obliku:',
  '{"codes":[{"unit":"u1","variable":"id_varijable","value":"kod","quote":"doslovan navod iz jedinice ili null"}]}',
  'Ključevi su točno unit, variable, value i quote. "unit" je oznaka jedinice iz serije (u1, u2, ...).',
].join('\n')

/** System kodera: granica proizvoda, uloga, kodna knjiga (stabilno za sve serije iste verzije). */
export function buildCoderSystem(codebook: Codebook, codebookVersion: string): string {
  return [
    KATEDRA_SYSTEM_BOUNDARY,
    '',
    CODER_INSTRUCTIONS,
    '',
    DATA_RULE,
    `KODNA KNJIGA (verzija ${codebookVersion.slice(0, 12)}):`,
    fenceData('kodna knjiga', codebookBlock(codebook)),
    '',
    CODER_OUTPUT_FORMAT,
  ].join('\n')
}

/** Poruke za jednu seriju (najviše UNITS_PER_CALL jedinica, redom iz zamrznutog plana). */
export function buildCodingRequest(input: { codebook: Codebook; codebookVersion: string; batch: readonly CodingBatchUnit[] }): EmpiricalModelRequest {
  if (input.batch.length === 0 || input.batch.length > UNITS_PER_CALL) throw new RangeError(`serija kodiranja mora imati 1 do ${UNITS_PER_CALL} jedinica`)
  const units = input.batch.map((unit) => `[${unit.ref}]\n${unit.text}`).join('\n\n')
  const content = [
    DATA_RULE,
    `SERIJA (${input.batch.length} jedinica; oznake ${input.batch.map((unit) => unit.ref).join(', ')}):`,
    fenceData('jedinice analize', units),
    '',
    'Kodiraj svaku jedinicu za svaku varijablu kodne knjige i vrati samo JSON.',
  ].join('\n')
  return {
    system: buildCoderSystem(input.codebook, input.codebookVersion),
    messages: [{ role: 'user', content }],
    maxOutputTokens: codingOutputBudget(input.batch.length, input.codebook.variables.length),
    cacheSystemPrompt: true,
  }
}
