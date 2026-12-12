// Upute za izdvajanje jedinica (E3; zadatak empirical_extract, uloga checks) kad se dokument ne može podijeliti
// deterministički (npr. izjava vođe unutar priopćenja). Model PREDLAŽE jedinicu doslovnim navodom i pomakom; kod
// (lib/empirical/coding/units.ts) prihvaća samo doslovni podniz arhivirane kopije i sam računa pomak i duljinu.
// Atribuciju govornika model ne daje: to radi parser zaglavlja.
import { DATA_RULE, fenceData } from '../fence'
import { KATEDRA_SYSTEM_BOUNDARY } from '../system-boundary'
import type { EmpiricalModelRequest } from './coding-prompt'

export const EXTRACT_INSTRUCTIONS = [
  'ULOGA: izdvajaš jedinice analize iz jednog dokumenta prema definiciji jedinice. Ne kodiraš i ne sažimaš.',
  'Pravila:',
  '1. Jedinica je doslovno kopiran, neprekinut dio dokumenta od cijele riječi do cijele riječi: bez skraćivanja, tri točke, ispravljanja pravopisa, prijevoda ili parafraze.',
  '2. "offset" je pomak početka jedinice u dokumentu (broj znakova od početka) ako ga znaš, inače null. Pomak provjerava kod.',
  '3. Jedinice se ne preklapaju i ne ponavljaju. Ono što ne odgovara definiciji jedinice ne izdvajaj.',
  '4. Ne dodaj govornika, datum ni kontekst koji nije u navodu.',
  '',
  'Vrati ISKLJUČIVO jedan JSON objekt, bez ikakva drugog teksta, u obliku:',
  '{"units":[{"quote":"doslovan tekst jedinice","offset":123}]}',
  'Ako dokument nema nijednu jedinicu, vrati {"units":[]}.',
].join('\n')

export function buildExtractRequest(input: { unitDefinition: string; documentText: string }): EmpiricalModelRequest {
  const content = [
    DATA_RULE,
    'DEFINICIJA JEDINICE:',
    fenceData('definicija jedinice', input.unitDefinition),
    'DOKUMENT:',
    fenceData('dokument', input.documentText),
    '',
    'Izdvoji jedinice i vrati samo JSON.',
  ].join('\n')
  return { system: `${KATEDRA_SYSTEM_BOUNDARY}\n\n${EXTRACT_INSTRUCTIONS}`, messages: [{ role: 'user', content }], maxOutputTokens: 4_000, cacheSystemPrompt: true }
}
