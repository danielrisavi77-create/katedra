// Posebna pravila pisanja po struci (doktrina). Server-only: preseljeno iz lib/academic/disciplines.ts
// da ne završe u pregledničkom paketu; uvozi ih lib/academic/writing-brief.ts.
import type { DisciplineId } from '../../academic/disciplines'
import { DATA_MARKER } from './no-data'

export const DISCIPLINE_RULES: Record<DisciplineId, readonly string[]> = {
  drustvene: [
    'Teza koja se dade osporiti provlači se kroz sva poglavlja i zatvara u zaključku.',
    'Za završni i diplomski rad najmanje dvije različite perspektive na temu; svaki pojam teorijskog dijela kasnije se koristi u analizi.',
  ],
  ekonomija: [
    'Vlastita tablica ili izračun je obvezna kad su podaci priloženi, s izvorom "Izvor: autorov izračun prema ..."; bez priloženih podataka piše se postupak izračuna i označeno mjesto za rezultat, bez izmišljenih brojki.',
    'Brojka iz prikaza ne prepisuje se u prozu bez veze na prikaz; razdoblje i osnova moraju biti usporedivi.',
  ],
  pravo: [
    'Propis se navodi s NN brojem i godinom, člankom i stavkom; ono što nije potvrđeno nosi [PROVJERI ČL.] ili [PROVJERI NN BR.].',
    'Izvori se citiraju u fusnotama; sudska odluka s točnom oznakom (sud, broj, datum).',
  ],
  medicina: [
    'IMRaD: rezultati se samo iznose, tumačenje ide u raspravu.',
    'Etičko povjerenstvo i privola ispitanika navode se u metodama; statistika s testom, razinom značajnosti i veličinom uzorka.',
  ],
  tehnika: [
    'Slike i sheme imaju natpis i izvor; svaka je spomenuta u tekstu.',
    'Evaluacija se temelji na mjerenjima: postav, metrika, rezultat i usporedba s postojećim rješenjem.',
  ],
  humanistika: [
    'Izvorna građa i primarni tekst citiraju se doslovno uz točan lokator; sekundarna literatura ih ne zamjenjuje.',
    'Fusnote (kad je citatni dijalekt fusnotni): prvo puni oblik, zatim skraćeni; "ibid." samo uz neposredno prethodnu bilješku.',
  ],
  prirodne: [
    'IMRaD: metode toliko precizne da se pokus može ponoviti; rezultati bez tumačenja.',
    'Mjerne jedinice, mjerna nesigurnost i broj ponavljanja uz svaku izmjerenu veličinu.',
  ],
  umjetnost: [
    'Nastanak rada dokumentira se po koracima (skice, odluke, materijali) i ilustrira slikama s izvorom.',
    'Slike su označene autorom, godinom i izvorom; opis rada ne zamjenjuje argument.',
  ],
}

/** Grana humanistike po jeziku rada i studija: lingvistika i filologija rade s korpusom i primjerima, ne s povijesnim izvorima. */
const LANGUAGE_BRANCH = /lingvist|filolog|jezik|francusk|engleski|anglist|germanist|romanist|slavist|talijan|hispanist|kroatist|rusist|skandinavist|jezicn|frankofon/

export function isLanguageStudy(text: string | null | undefined): boolean {
  const folded = (text ?? '').toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  return LANGUAGE_BRANCH.test(folded)
}

const LANGUAGE_RULES: readonly string[] = [
  'Jezična građa (korpus, primjeri) opisuje se izvorom, razdobljem i kriterijem odabira; primjer se navodi doslovno s oznakom izvora, a tvrdnja o njemu slijedi iz analize, ne iz popisa primjera.',
  'Tiskani, novinski ili drugi pisani korpus ne bilježi izgovor: fonološka razina se ne kodira ni ne tumači, a "grafijska i fonološka prilagodba" smije se tvrditi samo kao grafijska (pisani oblik, naglasak, dijakritici); izgovor se spominje jedino kao ograničenje ili uz snimljenu građu.',
  'Citiranje i fusnote slijede citatni dijalekt rada, ne povijesno-pravni obrazac.',
]

/** Pravila struke za brief; lingvistika i filologija dobivaju pravila korpusa i primjera umjesto pravila izvornih tekstova. */
export function disciplineRulesFor(discipline: DisciplineId, options: { languageStudy?: boolean; hasData?: boolean } = {}): readonly string[] {
  if (discipline === 'humanistika' && options.languageStudy) return LANGUAGE_RULES
  if (discipline === 'ekonomija' && options.hasData === false) return [`Bez priloženih podataka nema vlastite tablice ni izračuna: piše se postupak izračuna i ${DATA_MARKER} za rezultat, bez izmišljenih brojki.`, ...DISCIPLINE_RULES.ekonomija.slice(1)]
  return DISCIPLINE_RULES[discipline]
}
