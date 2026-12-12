// Pravila za pisanje Rezultata, Rasprave i odjeljaka metodologije o pouzdanosti i validaciji (E8). Model dobiva knjigu
// izračuna, ne sirove podatke, i piše oznaku {{ledger:id}} umjesto brojke; server oznaku zamjenjuje zapisom `display`
// (lib/empirical/ledger.ts renderLedgerText). Brojka izvan oznake je HARD nalaz (strayNumberFindings).
//
// Iznimka iz pregleda PR-a #129: razina intervala pouzdanosti (90, 95 ili 99 %) uz "interval pouzdanosti" ili "CI" je
// konstanta metode iz Metodologije, ne redak knjige; granice intervala dolaze iz knjige. Prag "p < 0,05" nije iznimka.
import type { StatsLedgerEntry } from '../../../empirical/ledger'
import { DATA_RULE, fenceData } from '../fence'

/** Razina intervala pouzdanosti modula (konstanta metode; piše se u Metodologiji, ne kao redak knjige). */
export const CONFIDENCE_LEVEL_PERCENT = 95

export const RESULTS_LEDGER_RULES = [
  'BROJKE SAMO IZ KNJIGE IZRAČUNA:',
  '1. Svaku brojku iz analize (frekvenciju, udio, statistiku, p-vrijednost, n, granicu intervala, alfu, kapu, postotak slaganja) piši ISKLJUČIVO kao oznaku {{ledger:id}} s id-om retka iz knjige. Ne prepisuj vrijednost, ne zaokružuj je, ne preračunavaj.',
  '2. Brojke ne piši ni riječima ("pet od sedam", "dvije trećine", "četrdeset posto"), ni kao razlomak, ni rastavljenu oblikovanjem.',
  '3. Za vrijednost koje nema u knjizi napiši da nije dostupna; nikad je ne procjenjuj.',
  `4. Razina intervala pouzdanosti je konstanta metode: smiješ napisati "${CONFIDENCE_LEVEL_PERCENT} % interval pouzdanosti" ili "${CONFIDENCE_LEVEL_PERCENT} % CI"; granice intervala samo kao oznake iz knjige. Prag značajnosti ("p < 0,05") nije iznimka: i on dolazi iz knjige ili Metodologije, ne iz tvog teksta.`,
  '5. Upućivanja (Tablica 3, poglavlje 4.2), propisi i godine u datumu ili citatu nisu brojke iz analize.',
  '6. Korelacija i povezanost nisu uzrok: iz korelacijskog dizajna ne tvrdi uzročnost.',
  '7. Za pouzdanost navedi alfu po varijabli s pragovima (0,800 za zaključak, 0,667 do 0,800 samo oprezni zaključak, ispod 0,667 varijabla ne nosi zaključak) i postupak s neslaganjima (koliko je riješio treći model, koliko student). Pragove piši kao konstante metode.',
].join('\n')

/** Sažetak knjige za upute: id, metoda, n i varijable; vrijednost se ne šalje, model je ne treba prepisati. */
export function ledgerContextBlock(entries: readonly StatsLedgerEntry[]): string {
  const lines = entries.map((entry) => `{{ledger:${entry.id}}}: ${entry.method}; varijable ${entry.inputs.variables.join(', ')}; ${entry.decisions.slice(0, 3).join('; ')}`)
  return [DATA_RULE, 'KNJIGA IZRAČUNA (id-ovi koje smiješ koristiti):', fenceData('knjiga izračuna', lines.join('\n') || '(prazno)')].join('\n')
}
