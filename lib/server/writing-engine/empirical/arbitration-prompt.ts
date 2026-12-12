// Upute arbitru (E5, odluka vlasnika 14.1, točka 2): treći model rješava neslaganja iznad praga. Arbitar vidi oba koda i
// oba navoda (to je arbitraža, ne neovisno kodiranje) i bira kod kodera A, kod kodera B ili "ne može se odrediti";
// parser (parseArbitrationResponse) odbija svaku drugu vrijednost i navod koji nije doslovan, a takvo neslaganje ide
// studentu. Kodna knjiga je stabilan prefiks u systemu.
import type { Codebook } from '../../../empirical/coding/codebook'
import { UNDETERMINED_CODE } from '../../../empirical/coding/codebook'
import { UNITS_PER_CALL } from '../../../empirical/coding/batches'
import type { ArbitrationItem } from '../../../empirical/coding/parse'
import { DATA_RULE, fenceData } from '../fence'
import { KATEDRA_SYSTEM_BOUNDARY } from '../system-boundary'
import { codebookBlock } from './codebook-block'
import type { EmpiricalModelRequest } from './coding-prompt'

export function buildArbitrationRequest(input: { codebook: Codebook; codebookVersion: string; items: readonly ArbitrationItem[] }): EmpiricalModelRequest {
  if (input.items.length === 0 || input.items.length > UNITS_PER_CALL) throw new RangeError(`serija arbitraže mora imati 1 do ${UNITS_PER_CALL} stavki`)
  const system = [
    KATEDRA_SYSTEM_BOUNDARY,
    '',
    'ULOGA: arbitar između dvaju kodera u analizi sadržaja. Za svako neslaganje odlučuješ po kodnoj knjizi.',
    'Pravila:',
    `1. Vrijednost je kod kodera A, kod kodera B ili "${UNDETERMINED_CODE}". Nijedna druga vrijednost nije dopuštena.`,
    `2. Odluku opravdaj doslovnim, neprekinutim navodom cijelih riječi iz teksta jedinice; za "${UNDETERMINED_CODE}" quote smije biti null.`,
    '3. Odlučuj iz teksta jedinice i pravila knjige, ne iz toga koji je koder "vjerojatnije" u pravu.',
    '',
    DATA_RULE,
    `KODNA KNJIGA (verzija ${input.codebookVersion.slice(0, 12)}):`,
    fenceData('kodna knjiga', codebookBlock(input.codebook)),
    '',
    'Vrati ISKLJUČIVO jedan JSON objekt, bez ikakva drugog teksta, u obliku:',
    '{"decisions":[{"item":"d1","value":"kod","quote":"doslovan navod iz jedinice ili null"}]}',
  ].join('\n')
  const items = input.items.map((item) => [
    `[${item.ref}] varijabla ${item.variable}`,
    `koder A: ${item.a.value}${item.a.quote ? ` (navod: ${item.a.quote})` : ''}`,
    `koder B: ${item.b.value}${item.b.quote ? ` (navod: ${item.b.quote})` : ''}`,
    'jedinica:',
    item.unitText,
  ].join('\n')).join('\n\n')
  const content = [DATA_RULE, 'NESLAGANJA:', fenceData('neslaganja kodera', items), '', 'Odluči o svakom neslaganju i vrati samo JSON.'].join('\n')
  return { system, messages: [{ role: 'user', content }], maxOutputTokens: Math.min(8_000, 400 + input.items.length * 250), cacheSystemPrompt: true }
}
