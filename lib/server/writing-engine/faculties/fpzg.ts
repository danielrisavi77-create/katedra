// FPZG: kućni stil i redoslijed dijelova izvedeni iz obranjenog diplomskog rada s diplomskog
// studija politologije (katedra-pkg/fpzg-diplomski/references/kucni-stil.md i struktura.md).
// Sažeto na pravila teksta; tipografija i prijelom ostaju Lekti.
import type { FacultyOverlay } from './types'

export const FPZG_OVERLAY: FacultyOverlay = {
  id: 'fpzg',
  unitId: 'fpzg',
  label: 'Fakultet političkih znanosti (FPZG)',
  source: 'izvedeno iz obranjenog diplomskog rada (politologija); gdje se razlikuje od službenih uputa, vrijede upute i mentor',
  citation: 'fpzg',
  houseStyle: [
    'Citat u tekstu (Prezime, godina: stranica): dvotočka pred stranicom, bez "str.", iza godine nema točke; bez stranice samo kad se upućuje na djelo u cjelini; više radova istog autora iste godine 2013a, 2013b; institucionalni autor AKRONIM (Puni naziv) (godina).',
    'Fusnote nose samo objašnjenja, nikad citate.',
    'Dvotočka samo kad uvodi nabrajanje ili definiciju. Kad iza nje dolazi samostalna rečenica koja razrađuje prethodnu tvrdnju, stavi točku i počni novu rečenicu (orijentacijski najviše 4 dvotočke na 100 rečenica).',
    'Ista formulacija se ne ponavlja u različitim poglavljima.',
    'Bez duge crtice; zarez, točka ili zagrada umjesto nje.',
    'Prikaz se u tekstu poziva malim slovom ("u tablici 5", "na grafikonu 3") i svaki prikaz mora biti spomenut u tekstu. Redak izvora ispod prikaza je puna rečenica ("Izvor: izradio autor prema podacima provedenog istraživanja."), ne jedna riječ.',
  ],
  structure: {
    d: ['Uvod', 'poglavlja razrade', 'Zaključak', 'Literatura', 'Popis tablica i Popis grafikona (ako rad ima prikaze)', 'Prilozi', 'Sažetak s ključnim riječima', 'Summary s ključnim riječima (Keywords)'],
    z: ['Uvod', 'poglavlja razrade', 'Zaključak', 'Literatura', 'Prilozi', 'Sažetak s ključnim riječima', 'Summary s ključnim riječima (Keywords)'],
  },
  structureNotes: [
    'Sažetak i Summary idu na kraj rada, iza priloga, ne na početak; engleski Summary s ključnim riječima je u praksi obavezan.',
    'Diplomski rad: oko 10.000 do 15.000 riječi tijela rada (od Uvoda do Literature; predtekst, literatura, prilozi i tablice se ne broje).',
    'Literatura: najmanje 15 izvora, od toga 3 knjige; mrežni izvor s datumom pristupa; puno ime autora u popisu.',
    'Prilog s anketnim upitnikom rekonstruira se iz izvoza odgovora doslovno, ne po sjećanju; praznina u numeraciji pitanja se prijavljuje u napomeni.',
  ],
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
