// FPZG: kućni stil i redoslijed dijelova izvedeni iz obranjenog diplomskog rada s diplomskog
// studija politologije (katedra-pkg/fpzg-diplomski/references/kucni-stil.md i struktura.md).
// Sažeto na pravila teksta; tipografija i prijelom ostaju Lekti.
import type { FacultyOverlay } from './types'

export const FPZG_OVERLAY: FacultyOverlay = {
  id: 'fpzg',
  unitId: 'fpzg',
  label: 'Fakultet političkih znanosti (FPZG)',
  source: 'izvedeno iz obranjenih radova i FPZG profila u Lekti; gdje se razlikuje od službenih uputa, vrijede upute i mentor',
  citation: 'fpzg',
  houseStyle: [
    'Citat u tekstu (Prezime, godina: stranica): dvotočka pred stranicom, bez "str.", iza godine nema točke; bez stranice samo kad se upućuje na djelo u cjelini; više radova istog autora iste godine 2013a, 2013b; institucionalni autor AKRONIM (Puni naziv) (godina).',
    'Fusnote nose samo objašnjenja, nikad citate (zapis ^[tekst]).',
    'Dvotočka samo kad uvodi nabrajanje ili definiciju; kad iza nje dolazi samostalna rečenica koja razrađuje prethodnu tvrdnju, prepiši je zavisnom rečenicom ili kao dvije rečenice, prema ritmu odlomka. Prag i izuzeci su u doktrini pisanja.',
    'Ista formulacija se ne ponavlja u različitim poglavljima; iznimka: pitanje i teza stoje istim riječima u uvodu, zaključku i sažetku.',
    'Crtica za umetak najviše dvaput u cijelom radu, inače zagrade ili zarezi; en crtica u rasponima (2019–2024) nije ograničena.',
    'Prikaz se u tekstu poziva malim slovom ("u tablici 5", "na grafikonu 3") i svaki prikaz mora biti spomenut u tekstu. Redak izvora ispod prikaza je puna rečenica ("Izvor: izradio autor prema podacima provedenog istraživanja."), ne jedna riječ.',
  ],
  // glas_fpzg.md §1 (registar), §3 (propisi), §5 (izvori) i §6 (šablone); samo za brief pisanja.
  writingRules: [
    'Pojmovi struke ("politički akteri", "institucionalni okvir", "javna politika", "veto-igrač"), ne "vlast", "sustav"; svaki analitički odlomak imenuje pojam iz teorijskog okvira kroz koji čita građu.',
    'Bez šablona "Predmet ovoga rada", "Cilj rada je sistematizirati", "Pri izradi rada primijenjeno je", "Rad je strukturiran u X poglavlja", "U odgovoru na istraživačko pitanje postavljeno"; cilj je tvrdnja, struktura slijed argumenta, a zaključak počinje odgovorom na pitanje (rad bez podataka: pitanjem i planom odgovora, što će se utvrditi i čime, bez nalaza kojih nema).',
    'Propis: prvi put puni naziv, NN i kratica ("u nastavku: ZPD"), dalje kratica; NN iz sjećanja nosi [PROVJERI NN BR.].',
    'Tvrdnju ne nose Wikipedia, blog bez autora ni novinski članak kao primarni izvor; ocjenski rad (završni, diplomski, doktorski) smije se citirati kao ocjenski rad.',
  ],
  structure: {
    s: ['Uvod', 'poglavlja razrade', 'Zaključak', 'Literatura'],
    d: ['Uvod', 'poglavlja razrade', 'Zaključak', 'Literatura', 'Popis tablica i Popis grafikona (ako rad ima prikaze)', 'Prilozi', 'Sažetak s ključnim riječima', 'Summary s ključnim riječima (Keywords)'],
    z: ['Uvod', 'poglavlja razrade', 'Zaključak', 'Literatura', 'Prilozi', 'Sažetak s ključnim riječima', 'Summary s ključnim riječima (Keywords)'],
  },
  // Specifikacija ove brojke koristi kad Lektin profil šuti (profil ima prednost), pa napomene ispod ih ne ponavljaju.
  // z i p: raspon i minimum iz FPZG profila u Lekti. d: obranjeni rad. s: uzorak predanih seminara (medijan oko 3100 riječi
  // i 11 jedinica literature), pa je 7 donja granica iz uzorka, a ne pravilo fakulteta.
  wordRange: { s: { min: 2500, max: 4000 }, z: { min: 5000, max: 6000 }, d: { min: 10000, max: 15000 }, p: { min: 8000, max: 12000 } },
  minSources: { s: 7, d: 15, p: 15 },
  structureNotes: [
    'Sažetak i Summary idu na kraj rada, iza priloga, ne na početak; engleski Summary s ključnim riječima je u praksi obavezan.',
    'Opseg tijela rada broji se od Uvoda do Literature; predtekst, literatura, prilozi i tablice se ne broje (broj riječi navodi specifikacija rada).',
    'Literatura: među izvorima barem 3 knjige (najmanji broj izvora navodi specifikacija rada); mrežni izvor s datumom pristupa; puno ime autora u popisu.',
  ],
  dataNotes: {
    withData: ['Prilog s anketnim upitnikom rekonstruira se iz izvoza odgovora doslovno, ne po sjećanju; praznina u numeraciji pitanja se prijavljuje u napomeni.'],
    withoutData: ['Prilog s anketnim upitnikom (ako rad provodi anketu) je nacrt upitnika koji student tek izrađuje ili prilaže; odgovora još nema, pa se ništa ne rekonstruira, ne izmišlja ni ne bilježi kao rezultat.'],
  },
  sectionProtocol: {
    sazetak: 'Piše se zadnji, iz gotovog rada; jedan do dva odlomka i ključne riječi; ide na kraj rada iza priloga; nijedna tvrdnja ne smije biti opovrgnuta u tijelu.',
    summary: 'Prijevod gotovog hrvatskog sažetka s ključnim riječima (Keywords); isti sadržaj, ide posljednji.',
  },
  mentorExpectations: [
    'Odstupanje od uobičajenog redoslijeda dijelova obrazloži.',
    'Svaki prikaz spomenut u tekstu i s rečenicom izvora.',
    'Ponovljene formulacije i nagomilane dvotočke mentor primijeti kao manir.',
  ],
}
