// Posebna pravila pisanja po struci (doktrina). Server-only: preseljeno iz lib/academic/disciplines.ts
// da ne završe u pregledničkom paketu; uvozi ih lib/academic/writing-brief.ts.
import type { DisciplineId } from '../../academic/disciplines'
import { DATA_MARKER, type ResearchDesign } from './no-data'

/** Shema bez rečenice koja na nju upućuje čita se kao ukras (test engina 2026-12-22: dvije od četiri sheme nisu spomenute). */
const FIGURE_RULE = 'Slike i sheme imaju natpis i izvor; svaka je spomenuta u tekstu brojem prije nego što se pojavi ("Shema 2 prikazuje ..."), a rečenica iza nje kaže što se iz nje čita.'

const TECHNICAL_COMPARISON = 'Za usporedbu navedi referentno stanje, što se mijenja, što ostaje stalno i kojim se kriterijem provjerava odstupanje. Razdvoji simulaciju, tuđe mjerenje i vlastiti rezultat. Za materijale usporedi sastav, početno stanje i režim obrade prije prijenosa nalaza. Kod modela navedi jedinice, pretpostavke i granice parametara. Razlikuj podatke za kalibraciju od neovisne provjere. Ne izmišljaj prag prihvatljivosti.'

export const DISCIPLINE_RULES: Record<DisciplineId, readonly string[]> = {
  drustvene: [
    'Usporedi datirane tekstove. Za politiku veži ovlast uz dokaz učinka.',
    'Osporivu tezu prati do zaključka. Završni i diplomski traže dva gledišta. Svaki teorijski pojam kasnije se koristi u analizi.',
  ],
  ekonomija: [
    'Vlastita tablica ili izračun je obvezna kad su podaci priloženi, s izvorom "Izvor: autorov izračun prema ..."; bez priloženih podataka piše se postupak izračuna i označeno mjesto za rezultat, bez izmišljenih brojki.',
    'Za svaku varijablu poveži definiciju, izvor i način izračuna. Uskladi tok ili stanje, jedinicu, nazivnik, učestalost i razdoblje. Kod volatilnosti navedi duljinu prozora. Razlikuj udio od učinkovitosti i povezanost od uzroka.',
    'Brojka iz prikaza ne prepisuje se u prozu bez veze na prikaz; razdoblje i osnova moraju biti usporedivi.',
  ],
  pravo: [
    'Propis se navodi s NN brojem i godinom, člankom i stavkom; ono što nije potvrđeno nosi [PROVJERI ČL.] ili [PROVJERI NN BR.].',
    'Izvori se citiraju u fusnotama; sudska odluka s točnom oznakom (sud, broj, datum).',
    'Odluka poznata samo iz članka navodi se "prema" tom članku, a uz odluku stariju od važećeg propisa stoji godina i rečenica o tome vrijedi li stajalište i nakon izmjene; kad građa to ne pokazuje, dodaj redak u RUČNO PROVJERI da treba provjeriti noviju praksu.',
  ],
  medicina: [
    'IMRaD: rezultati se samo iznose, tumačenje ide u raspravu.',
    'Etičko povjerenstvo i privola ispitanika navode se u metodama; statistika s testom, razinom značajnosti i veličinom uzorka.',
  ],
  tehnika: [
    FIGURE_RULE, TECHNICAL_COMPARISON,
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

/** Podstruka unutar struke: ista struka, ali druga građa, metoda i izvori. */
export type StudyBranch = 'psihologija'

/** Psihologija je u strukama "drustvene", ali rad nema tezu ni službene izvore, nego probleme, hipoteze i mjerenje. */
export function studyBranchOf(discipline: DisciplineId, text: string | null | undefined): StudyBranch | null {
  return discipline === 'drustvene' && /\bpsiholo[gš]/i.test(text ?? '') ? 'psihologija' : null
}

/** Upute FFZG (2024.), FFOS (2015.) i FFRI (2022.): empirijsko istraživanje s problemima i hipotezama, APA standardi. */
const PSYCHOLOGY_RULES: readonly string[] = [
  'Rad ne brani tezu: cilj vodi na probleme, svaki problem ima hipotezu s obrazloženjem iz ranijih nalaza, a rasprava o svakoj hipotezi izričito kaže je li potvrđena.',
  'Konstrukt se definira prema autoru modela i mjeri imenovanim instrumentom; korelacijski nalaz ne opisuje se kao učinak ni uzrok.',
  'Statistički pokazatelj navodi se s razinom značajnosti i veličinom učinka te sa stupnjevima slobode kad ih provjereni rezultati navode; kad ih ondje nema, uz pokazatelj stoji broj sudionika ili parova s popisa, a stupnjevi slobode se ne računaju ni ne označavaju kao da nedostaju.',
]

/** Pregledni rad u medicini i prirodnim znanostima: nema vlastitih ispitanika, pa ni etičkog povjerenstva ni statistike. */
const REVIEW_RULES: readonly string[] = [
  'Pregledni rad: nalazi istraživanja razvrstani su po pitanju, uz vrstu istraživanja, uzorak i snagu dokaza; gdje se nalazi razilaze, kaže se zašto.',
  'Preporuka navodi izvor i razinu dokaza; vlastitih ispitanika, mjerenja i statistike nema.',
]
/** Zdravstveni pregled: razina dokaza uz intervenciju i ljestvica u tablici, onako kako ih traži praksa utemeljena na dokazima. */
const CLINICAL_REVIEW_RULES: readonly string[] = [
  'Provjeri izvještavaju li različiti članci o istoj skupini bolesnika. Naknadno praćenje iste skupine ne računaj kao neovisni uzorak. Uz stopu navedi nazivnik i vremenski horizont.',
  'Usporedi intervencije za istu populaciju, ishod i trajanje praćenja. Razlikuj zamjenski od kliničkog ishoda, korist od štete i godinu smjernice od godine studije. Povijesnu preporuku ne predstavljaj kao današnju.',
  'Uz svaku intervenciju stoji razina dokaza: ocjena iz samog izvora (npr. GRADE, "niska sigurnost dokaza"), a kad je izvor nema, vrsta istraživanja iz koje nalaz dolazi (sustavni pregled, randomizirano, opažajno, stručno mišljenje); razinu ne pogađaj.',
  'Ljestvica procjene, klasifikacija ili stupnjevanje koje građa opisuje donosi se i tablicom (čestice ili stupnjevi, bodovi, granica rizika) s izvorom; vrijednost koje u građi nema ostaje izostavljena i navedena u RUČNO PROVJERI.',
]
/** Pregledni tehnički rad: nema ni mjerenja ni vlastitog rješenja, pa ni proračuna koji bi ga dokazivao. */
const TECHNICAL_REVIEW_RULES: readonly string[] = [
  FIGURE_RULE, TECHNICAL_COMPARISON,
  'Pregledni rad uspoređuje rješenja i vrijednosti iz izvora po istim kriterijima, s jedinicama i uvjetima u kojima su dobivene; vlastitog mjerenja, uređaja, implementacije i proračuna nema.',
]
/** Tehnički rad bez mjerenja studenta: računski primjer ili javni skup podataka. */
const TECHNICAL_NO_DATA_RULES: readonly string[] = [
  FIGURE_RULE, TECHNICAL_COMPARISON,
  'Bez vlastitih mjerenja rad nosi proračun ili analiza javnog skupa podataka: ulazni podaci, formule, jedinice, rezultat i usporedba s vrijednostima iz izvora.',
]

const LANGUAGE_RULES: readonly string[] = [
  'Jezična građa (korpus, primjeri) opisuje se izvorom, razdobljem i kriterijem odabira; primjer se navodi doslovno s oznakom izvora, a tvrdnja o njemu slijedi iz analize, ne iz popisa primjera.',
  'Tiskani, novinski ili drugi pisani korpus ne bilježi izgovor: fonološka razina se ne kodira ni ne tumači, a "grafijska i fonološka prilagodba" smije se tvrditi samo kao grafijska (pisani oblik, naglasak, dijakritici); izgovor se spominje jedino kao ograničenje ili uz snimljenu građu.',
  'Citiranje i fusnote slijede citatni dijalekt rada, ne povijesno-pravni obrazac.',
]

/** Pravila struke za brief; lingvistika i filologija dobivaju pravila korpusa i primjera umjesto pravila izvornih tekstova. */
export function disciplineRulesFor(discipline: DisciplineId, options: { languageStudy?: boolean; hasData?: boolean; branch?: StudyBranch | null; theoretical?: boolean; design?: ResearchDesign } = {}): readonly string[] {
  if (options.branch === 'psihologija') return options.theoretical ? PSYCHOLOGY_RULES.slice(1, 2) : PSYCHOLOGY_RULES
  if (discipline === 'medicina' && options.theoretical) return [...REVIEW_RULES, ...CLINICAL_REVIEW_RULES]
  if (discipline === 'prirodne' && options.theoretical) return REVIEW_RULES
  if (discipline === 'tehnika' && options.theoretical) return TECHNICAL_REVIEW_RULES
  if (discipline === 'tehnika' && options.hasData === false && options.design === 'tehnicki') return TECHNICAL_NO_DATA_RULES
  if (discipline === 'humanistika' && options.languageStudy) return LANGUAGE_RULES
  if (discipline === 'ekonomija' && options.hasData === false && options.theoretical) return DISCIPLINE_RULES.ekonomija.slice(1)
  if (discipline === 'ekonomija' && options.hasData === false) return [`Bez priloženih podataka nema vlastite tablice ni izračuna: piše se postupak izračuna i ${DATA_MARKER} za rezultat, bez izmišljenih brojki.`, ...DISCIPLINE_RULES.ekonomija.slice(1)]
  return DISCIPLINE_RULES[discipline]
}
