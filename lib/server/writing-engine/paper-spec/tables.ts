// Tablice specifikacije rada. Brojke su zadane vrijednosti struke (provenance 'struka'), ne tvrdnje
// o pravilima fakulteta: profil ih uvijek nadjačava. Isti brojevi su u docs/product/KAKO_NASTAJE_RAD.md.
import type { DisciplineId } from '../../../academic/disciplines'
import type { SectionRole } from '../../../academic/section-roles'
import type { DoctrineLevel } from '../../../agents/doctrine'
import type { LegacyWorkType } from '../../../manuscript/types'
import { theoryShare } from '../../../academic/level-registry'
import { CHARS_PER_CARD, CHARS_PER_WORD, WORDS_PER_PAGE } from '../../../academic/length-units'
import type { StudyBranch } from '../discipline-rules'
import type { ResearchDesign } from '../no-data'
import type { ResearchSource, SourceMix } from './types'

export { CHARS_PER_CARD, CHARS_PER_WORD, WORDS_PER_PAGE }

/** Ukupni opseg riječi [min, max] po vrsti rada i struci kad profil šuti. */
export const DEFAULT_WORDS: Record<LegacyWorkType, Record<DisciplineId, readonly [number, number]>> = {
  s: {
    drustvene: [3000, 5000], ekonomija: [3000, 5000], pravo: [3500, 5500], medicina: [2500, 4000],
    tehnika: [2500, 4000], humanistika: [3500, 5500], prirodne: [2500, 4000], umjetnost: [2000, 3500],
  },
  z: {
    drustvene: [8000, 12000], ekonomija: [8000, 12000], pravo: [9000, 13000], medicina: [6000, 9000],
    tehnika: [6000, 10000], humanistika: [9000, 13000], prirodne: [6000, 9000], umjetnost: [5000, 8000],
  },
  d: {
    drustvene: [15000, 25000], ekonomija: [15000, 22000], pravo: [18000, 28000], medicina: [12000, 20000],
    tehnika: [12000, 20000], humanistika: [18000, 28000], prirodne: [12000, 20000], umjetnost: [8000, 15000],
  },
  // p (specijalistički) oko 1,5x diplomskog, r (doktorski) oko 4x diplomskog, po struci; profil fakulteta ima prednost.
  p: {
    drustvene: [22500, 37500], ekonomija: [22500, 33000], pravo: [27000, 42000], medicina: [18000, 30000],
    tehnika: [18000, 30000], humanistika: [27000, 42000], prirodne: [18000, 30000], umjetnost: [12000, 22500],
  },
  r: {
    drustvene: [60000, 100000], ekonomija: [60000, 88000], pravo: [72000, 112000], medicina: [48000, 80000],
    tehnika: [48000, 80000], humanistika: [72000, 112000], prirodne: [48000, 80000], umjetnost: [32000, 60000],
  },
}

/** Najmanji broj bibliografskih jedinica kad profil šuti. */
export const DEFAULT_MIN_SOURCES: Record<LegacyWorkType, Record<DisciplineId, number>> = {
  s: { drustvene: 5, ekonomija: 5, pravo: 6, medicina: 8, tehnika: 5, humanistika: 6, prirodne: 6, umjetnost: 4 },
  z: { drustvene: 10, ekonomija: 10, pravo: 12, medicina: 15, tehnika: 10, humanistika: 12, prirodne: 12, umjetnost: 8 },
  d: { drustvene: 20, ekonomija: 20, pravo: 25, medicina: 30, tehnika: 20, humanistika: 25, prirodne: 25, umjetnost: 15 },
  // p oko 1,5x, r oko 4x diplomskog; zaokruženo na cijeli broj.
  p: { drustvene: 30, ekonomija: 30, pravo: 38, medicina: 45, tehnika: 30, humanistika: 38, prirodne: 38, umjetnost: 23 },
  r: { drustvene: 80, ekonomija: 80, pravo: 100, medicina: 120, tehnika: 80, humanistika: 100, prirodne: 100, umjetnost: 60 },
}

/** Udio vrsta izvora u popisu literature (postoci, zbroj 100). */
export const SOURCE_MIX: Record<DisciplineId, SourceMix> = {
  drustvene: { primary: 25, peerReviewed: 45, books: 25, other: 5 },
  ekonomija: { primary: 30, peerReviewed: 45, books: 15, other: 10 },
  pravo: { primary: 40, peerReviewed: 25, books: 30, other: 5 },
  medicina: { primary: 15, peerReviewed: 70, books: 10, other: 5 },
  tehnika: { primary: 15, peerReviewed: 65, books: 15, other: 5 },
  humanistika: { primary: 30, peerReviewed: 30, books: 35, other: 5 },
  prirodne: { primary: 10, peerReviewed: 75, books: 10, other: 5 },
  umjetnost: { primary: 30, peerReviewed: 20, books: 40, other: 10 },
}

/**
 * Lingvistika i filologija: primarna građa je korpus (tekstovi koji se analiziraju), a on ne ulazi u popis literature
 * kao bibliografska jedinica; primarni i službeni izvori su ovdje rječnici, normativni priručnici i objavljeni korpusi,
 * a ne službeni dokumenti i arhivi.
 */
export const SOURCE_MIX_LANGUAGE: SourceMix = { primary: 10, peerReviewed: 50, books: 35, other: 5 }
export const LANGUAGE_PRIMARY_SOURCE: ResearchSource = { order: 0, name: 'rječnici, normativni priručnici i objavljeni korpusi', role: 'primarni', access: 'otvoreno', note: 'korpus kao primarna građa (sam korpus se opisuje u metodologiji, ne vodi se u popisu literature); službeni dokumenti i arhivi nisu primarna građa lingvistike' }

/**
 * Psihologija: ključni radovi i recenzirani članci, malo knjiga, bez kvote propisa i službenih izvora (test engina 2026-12-22:
 * kvota je tražila 5 službenih izvora i 5 knjiga za temu o prokrastinaciji). Primjeri literature u uputama FFZG-a su članci,
 * poglavlja i priručnici; ljestvice i testovi idu pod "ostalo".
 */
export const SOURCE_MIX_PSYCHOLOGY: SourceMix = { primary: 0, peerReviewed: 80, books: 15, other: 5 }

/**
 * Omjer teorija : analiza u tijelu rada (bez uvoda i zaključka) po razini: prvi broj omjer_teorija_analiza
 * iz registra razine (katedra-pkg razina.json), jedinog izvora tih brojeva.
 */
export const THEORY_SHARE: Record<DoctrineLevel, number> = {
  'preddiplomski-1-2': theoryShare('preddiplomski-1-2'),
  'preddiplomski-3': theoryShare('preddiplomski-3'),
  diplomski: theoryShare('diplomski'),
  poslijediplomski: theoryShare('poslijediplomski'),
}

/** katedra-pkg metodologija.md §1: osam obveznih odjeljaka; redoslijed odgovara pitanju koje otvara prethodni. */
export const METHOD_SECTIONS: ReadonlyArray<{ title: string; answers: string }> = [
  { title: 'Istraživačko pitanje i očekivanja', answers: 'što se pita, i što se očekuje da će se naći' },
  { title: 'Istraživački dizajn', answers: 'kojom se vrstom istraživanja na to može odgovoriti, i zašto ne drugom' },
  { title: 'Uzorak ili građa', answers: 'tko/što je promatran, koliko ih je, kako su odabrani' },
  { title: 'Instrument', answers: 'čime je mjereno, tko ga je izradio; vlastiti instrument ide u prilog, a tuđi se navodi izvorom i prilaže samo uz pisano dopuštenje autora' },
  { title: 'Operacionalizacija', answers: 'kako je pojam pretvoren u nešto što se da izmjeriti' },
  { title: 'Postupak', answers: 'kad, gdje i kako je prikupljanje teklo' },
  { title: 'Etika i zaštita podataka', answers: 'suglasnost, anonimizacija, gdje podaci stoje' },
  { title: 'Ograničenja metode', answers: 'što ovaj dizajn ne može pokazati' },
]

/** Osam odjeljaka kad je građa korpus (analiza sadržaja, tisak, objave): nema ispitanika, vraćenih upitnika ni suglasnosti. */
export const METHOD_SECTIONS_CORPUS: ReadonlyArray<{ title: string; answers: string }> = [
  { title: 'Istraživačko pitanje i očekivanja', answers: 'što se pita, i što se očekuje da će se naći' },
  { title: 'Istraživački dizajn', answers: 'kojom se vrstom istraživanja na to može odgovoriti, i zašto ne drugom' },
  { title: 'Korpus i jedinica analize', answers: 'koji su izvori i razdoblje, što je jedinica analize, kriterij odabira i veličina' },
  { title: 'Instrument (kodna knjiga)', answers: 'koje kategorije kodiranja, tko ih je odredio, gdje stoje u prilozima' },
  { title: 'Operacionalizacija', answers: 'kako je pojam pretvoren u kategoriju koja se da prebrojiti' },
  { title: 'Postupak', answers: 'kako je građa prikupljena i kodirana, pouzdanost kodiranja' },
  { title: 'Etika i autorsko pravo', answers: 'autorsko pravo i osobni podaci u građi, gdje građa stoji' },
  { title: 'Ograničenja metode', answers: 'što ovaj dizajn ne može pokazati' },
]

/**
 * Tehnički rad: mjerenje, proračun, konstrukcija ili program. Nema ispitanika, vraćenih upitnika ni suglasnosti (test engina
 * 2026-12-22, strojarstvo: etika i "broj vraćenih" uz vibracije ležaja). Upute Strojarskog odjela VUKA, 2025.: praktični dio je
 * "eksperiment, proračun, programski kod".
 */
export const METHOD_SECTIONS_TECHNICAL: ReadonlyArray<{ title: string; answers: string }> = [
  { title: 'Zadatak i zahtjevi', answers: 'što se rješava ili mjeri i po kojem se kriteriju rješenje prihvaća' },
  { title: 'Postav i izbor postupka', answers: 'shema postava ili rješenja, i zašto taj postupak, a ne drugi' },
  { title: 'Objekt i uvjeti', answers: 'koji stroj, sklop, materijal ili sustav, s kojim radnim uvjetima' },
  { title: 'Oprema i programi', answers: 'tip, mjerno područje i točnost opreme, inačica programa' },
  { title: 'Proračun i veličine', answers: 'formule, oznake i SI jedinice, odakle je svaki ulazni podatak' },
  { title: 'Tijek rada', answers: 'koraci redom, toliko precizno da se postupak može ponoviti' },
  { title: 'Norme i sigurnost', answers: 'koje se norme primjenjuju i koji su uvjeti sigurnog rada' },
  { title: 'Točnost i ograničenja', answers: 'mjerna nesigurnost ili pogreška proračuna i što postupak ne pokazuje' },
]

/** Prirodne znanosti: pokus ili terensko uzorkovanje; metode toliko precizne da se pokus može ponoviti. */
export const METHOD_SECTIONS_EXPERIMENT: ReadonlyArray<{ title: string; answers: string }> = [
  { title: 'Pitanje i očekivanja', answers: 'što se ispituje i što se očekuje' },
  { title: 'Dizajn pokusa ili uzorkovanja', answers: 'skupine, kontrola i broj ponavljanja, i zašto ne drugi dizajn' },
  { title: 'Materijal i lokacija', answers: 'uzorci, organizmi ili tvari, podrijetlo, mjesto i vrijeme uzorkovanja' },
  { title: 'Uređaji i reagensi', answers: 'proizvođač, tip i postavke, koncentracije' },
  { title: 'Mjerene veličine', answers: 'što se mjeri, kojom jedinicom i kako se računa' },
  { title: 'Postupak', answers: 'koraci redom, toliko precizno da se pokus može ponoviti' },
  { title: 'Obrada podataka i dozvole', answers: 'statistički postupak i razina značajnosti; dozvole samo kad ih rad s organizmima ili lokacijom traži' },
  { title: 'Ograničenja metode', answers: 'nesigurnost mjerenja i što dizajn ne može pokazati' },
]

/**
 * Psihologija: metoda su sudionici, instrumenti i postupak (upute FFZG 2024. i FFOS 2015.); etika je dio postupka, problemi i
 * hipoteze stoje u zasebnom dijelu "Problem", a ograničenja u raspravi. Zato nema osam odjeljaka ni ponavljanja pitanja.
 */
export const METHOD_SECTIONS_PSYCHOLOGY: ReadonlyArray<{ title: string; answers: string }> = [
  { title: 'Sudionici', answers: 'tko su, koliko ih je, kako su odabrani, dob i spol' },
  { title: 'Instrumenti', answers: 'za svaki: autor i godina, što mjeri, broj čestica, raspon odgovora, tvorba rezultata i pouzdanost; tuđi se instrument ne prilaže bez pisanog dopuštenja autora, vlastiti ide u prilog' },
  { title: 'Postupak', answers: 'kad, gdje i kako su podaci prikupljeni, uputa i trajanje, informirani pristanak i anonimnost, statistička obrada' },
]

const METHOD_SECTIONS_BY_DESIGN = { ispitanici: METHOD_SECTIONS, korpus: METHOD_SECTIONS_CORPUS, tehnicki: METHOD_SECTIONS_TECHNICAL, pokus: METHOD_SECTIONS_EXPERIMENT } as const
export const methodSectionsFor = (design: ResearchDesign | undefined, branch?: StudyBranch | null) =>
  branch === 'psihologija' && (design ?? 'ispitanici') === 'ispitanici' ? METHOD_SECTIONS_PSYCHOLOGY : METHOD_SECTIONS_BY_DESIGN[design ?? 'ispitanici']

/** metodologija.md §7: teorijski, pravni i povijesni rad umjesto metodologije ima odjeljak o pristupu i građi. */
export const APPROACH_SECTIONS: ReadonlyArray<{ title: string; answers: string }> = [
  { title: 'Korpus', answers: 'koji su izvori uzeti, u kojem razdoblju, po kojem kriteriju' },
  { title: 'Postupak čitanja', answers: 'komparativno, kronološki, po pojmu, doktrinarno' },
  { title: 'Granice korpusa', answers: 'što je izostavljeno i kako to mijenja doseg zaključka' },
]

/** Pregledni rad u medicini i prirodnim znanostima: pristup je pretraga literature, ne korpus tekstova. */
export const REVIEW_SECTIONS: ReadonlyArray<{ title: string; answers: string }> = [
  { title: 'Pretraga', answers: 'na kojoj se građi pregled temelji i iz kojeg je razdoblja; baze i pojmove pretrage navodi samo ako su u građi, inače ih upisuje student' },
  { title: 'Kriteriji odabira', answers: 'koje su vrste istraživanja i populacije uključene, a koje isključene' },
  { title: 'Granice pregleda', answers: 'što pregled ne obuhvaća i koliko su nalazi izvora usporedivi' },
]

/** metodologija.md §7: teorijski, pravni i povijesni radovi nemaju uzorak. */
export const THEORETICAL_DISCIPLINES: ReadonlySet<DisciplineId> = new Set<DisciplineId>(['pravo', 'humanistika'])

/** Uloge koje znače vlastito istraživanje (dijelovi.json: analiza "empirijski i primijenjeni radovi"). */
export const OWN_RESEARCH_ROLES: ReadonlySet<SectionRole> = new Set<SectionRole>(['metodologija', 'analiza', 'rezultati'])

/** Udio ukupnog opsega za uvod, cilj i zaključak (seminarski ima veći udio jer je razrada kraća). */
export const FRAME_SHARE: Record<LegacyWorkType, { uvod: number; cilj: number; zakljucak: number }> = {
  s: { uvod: 0.1, cilj: 0.03, zakljucak: 0.08 },
  z: { uvod: 0.08, cilj: 0.03, zakljucak: 0.07 },
  d: { uvod: 0.07, cilj: 0.03, zakljucak: 0.06 },
  p: { uvod: 0.06, cilj: 0.03, zakljucak: 0.05 },
  r: { uvod: 0.05, cilj: 0.02, zakljucak: 0.05 },
}

/** Težine uloga unutar skupine teorija ili analiza (isti naslovi u skupini dijele jednako). */
export const THEORY_ROLES: ReadonlySet<SectionRole> = new Set<SectionRole>(['teorija', 'pregled_literature'])
export const ANALYSIS_ROLES: ReadonlySet<SectionRole> = new Set<SectionRole>(['metodologija', 'analiza', 'rezultati', 'rasprava', 'razrada'])
export const ROLE_WEIGHT_IN_GROUP: Partial<Record<SectionRole, number>> = { teorija: 1, pregled_literature: 1, metodologija: 0.6, analiza: 1, rezultati: 1, rasprava: 0.8, razrada: 1 }

/**
 * Rad bez priloženih podataka (hasData=false, empirijski): analiza nema nad čime biti vlastita, pa dijelovi koji bi
 * nosili nalaze (analiza, rezultati, rasprava, razrada) zadržavaju ovaj udio svoje težine, a oslobođeni dio ide
 * teoriji i pregledu istraživanja. Metodologija ne raste: prije je primala pola oslobođenog dijela, a bez zasebne teorije sve,
 * pa je psihologija imala 3350 riječi metode uz 550 uvoda (test engina 2026-12-22). Rad bez zasebnog teorijskog dijela
 * (teoriju nosi uvod) i tehnički rad zadržavaju razmjere gotovog rada. Ukupni cilj i raspon rada ostaju isti.
 */
export const NO_DATA_ANALYSIS_KEEP = 0.6
export const NO_DATA_ANALYSIS_ROLES: ReadonlySet<SectionRole> = new Set<SectionRole>(['analiza', 'rezultati', 'rasprava', 'razrada'])

/**
 * Najveći udio metodologije u empirijskom radu; višak ide dijelovima s nalazima. Zadana vrijednost struke
 * po sadržajima obranjenih radova (početne stranice poglavlja): metoda zauzima 4 str. u hrstud:2776 (sociologija, str. 12 do 16),
 * 2 str. u mef:1061 i mefos:363 te 8 str. u core 158967067 (biologija, str. 11 do 19). Tehnički rad ovo ne ograničava: ondje postupak nosi "razrada".
 */
export const METHOD_MAX_SHARE = 0.15

type RoleShare = Partial<Record<SectionRole, number>>

/**
 * Empirijski rad u kojem teoriju nosi uvod (nema zasebnog teorijskog dijela): udjeli po ulozi, normaliziraju se na uloge koje
 * rad ima. Izvori: sadržaji obranjenih radova iz psihologije (početne stranice poglavlja): u core 197873009 uvod je 9 od 21 str. do
 * zaključka, metoda i rezultati zajedno 8, rasprava 4; u ffri:1829 problemi počinju na str. 13, a u ffri:1060 na str. 14; metoda
 * počinje na str. 8 (core 197874314, ffos:288) i 10 (ffzg:11308). Upute FFZG (2024.) i FFOS (2015.) metodu svode na sudionike,
 * instrumente i postupak.
 */
export const INTRO_THEORY_SHARE: RoleShare = {
  uvod: 0.33, cilj: 0.06, metodologija: 0.15, rezultati: 0.2, analiza: 0.2, razrada: 0.2, rasprava: 0.22, zakljucak: 0.04,
}

/**
 * IMRaD (medicina, prirodne): udjeli po ulozi, normaliziraju se na uloge koje rad ima. Medicina: upute VUB-a (Sestrinstvo, 2025.)
 * traže uvod od 10 do 20 posto rada, zaključak oko jedne stranice, a glavni dio kao najopsežniji; metode su u obranjenim radovima
 * 2 str. uz rezultate od 6 do 8 (mef:1061, mefos:363, mefos:210). Prirodne: metode počinju na str. 11, 15 i 22, a
 * traju 4 do 8 str. (core 158967067, medri:3412, core 154365982).
 */
export const IMRAD_SHARE: Record<'medicina' | 'prirodne', RoleShare> = {
  medicina: { uvod: 0.18, cilj: 0.04, metodologija: 0.14, rezultati: 0.28, analiza: 0.28, razrada: 0.28, rasprava: 0.28, zakljucak: 0.06 },
  prirodne: { uvod: 0.28, cilj: 0.04, metodologija: 0.18, rezultati: 0.22, analiza: 0.22, razrada: 0.22, rasprava: 0.21, zakljucak: 0.05 },
}
/** Kad rad ima zaseban pregled literature ili teoriju, uvod je kratak, a teoriju nosi taj dio. */
export const INTRO_SHARE_WITH_THEORY = 0.1
export const IMRAD_THEORY_SHARE = 0.2

/** Pregledni rad (medicina, prirodne): glavni dio je najopsežniji, uvod do 20 posto (upute VUB-a, 2025.). */
export const REVIEW_SHARE: RoleShare = { uvod: 0.16, cilj: 0.04, pregled_literature: 0.5, teorija: 0.5, razrada: 0.5, analiza: 0.5, rezultati: 0.3, metodologija: 0.1, rasprava: 0.23, zakljucak: 0.07 }
export const IMRAD_DISCIPLINES: ReadonlySet<DisciplineId> = new Set<DisciplineId>(['medicina', 'prirodne'])

/** Sažetak i Summary: izvan ukupnog opsega, fiksna veličina [cilj, min, max]. */
export const ABSTRACT_WORDS: Record<LegacyWorkType, readonly [number, number, number]> = {
  s: [150, 100, 200],
  z: [200, 150, 300],
  d: [250, 150, 350],
  p: [300, 200, 400],
  r: [350, 250, 500],
}

const HRCAK: ResearchSource = { order: 0, name: 'Hrčak', role: 'recenzirani', access: 'otvoreno', note: 'hrvatski recenzirani časopisi, prvo za domaći kontekst' }
const NSK: ResearchSource = { order: 0, name: 'katalog NSK', role: 'knjige', access: 'otvoreno', note: 'monografije i zbornici dostupni u hrvatskim knjižnicama' }
const OPENALEX: ResearchSource = { order: 0, name: 'Crossref i OpenAlex', role: 'recenzirani', access: 'otvoreno', note: 'metapodaci i citatne veze, DOI provjera' }

/** Baze istraživanja, redom kako ih treba pretraživati. `order` se postavlja pri izračunu. */
export const RESEARCH_PLAN: Record<DisciplineId, readonly ResearchSource[]> = {
  drustvene: [
    HRCAK, OPENALEX, NSK,
    { order: 0, name: 'Eurostat i DZS', role: 'podaci', access: 'otvoreno', note: 'službena statistika za analizu' },
    { order: 0, name: 'Eurobarometer', role: 'podaci', access: 'otvoreno', note: 'stavovi građana EU, usporedivi po državama' },
    { order: 0, name: 'službene stranice institucija', role: 'primarni', access: 'otvoreno', note: 'dokumenti, izvješća, odluke' },
  ],
  ekonomija: [
    { order: 0, name: 'DZS', role: 'podaci', access: 'otvoreno', note: 'državna statistika' },
    { order: 0, name: 'HNB', role: 'podaci', access: 'otvoreno', note: 'monetarna i financijska statistika, biltene' },
    { order: 0, name: 'Eurostat', role: 'podaci', access: 'otvoreno', note: 'usporedivi podaci EU' },
    HRCAK,
    { order: 0, name: 'SSRN', role: 'recenzirani', access: 'otvoreno', note: 'radni materijali (nisu recenzirani, označi kao takve)', preprint: true },
    OPENALEX, NSK,
  ],
  pravo: [
    { order: 0, name: 'Narodne novine', role: 'primarni', access: 'otvoreno', note: 'propisi, vrijedeći tekst na datum' },
    { order: 0, name: 'sudska praksa (VSRH, Ustavni sud)', role: 'primarni', access: 'otvoreno', note: 'odluke s oznakom predmeta' },
    { order: 0, name: 'EUR-Lex', role: 'primarni', access: 'otvoreno', note: 'akti EU i presude CJEU' },
    { order: 0, name: 'HUDOC (ESLJP)', role: 'primarni', access: 'otvoreno', note: 'presude Europskog suda za ljudska prava' },
    HRCAK,
    { order: 0, name: 'HeinOnline', role: 'recenzirani', access: 'institucijski', note: 'koristi samo ako je dostupan preko ustanove' },
    NSK,
  ],
  medicina: [
    { order: 0, name: 'PubMed i MEDLINE', role: 'recenzirani', access: 'otvoreno', note: 'primarna istraživanja i pregledi' },
    { order: 0, name: 'Cochrane Library', role: 'recenzirani', access: 'otvoreno', note: 'sustavni pregledi, najviša razina dokaza' },
    HRCAK,
    { order: 0, name: 'HZJZ i WHO', role: 'podaci', access: 'otvoreno', note: 'epidemiološki podaci i izvješća' },
    { order: 0, name: 'smjernice stručnih društava', role: 'primarni', access: 'otvoreno', note: 'aktualna verzija smjernice' },
    { order: 0, name: 'Scopus', role: 'recenzirani', access: 'institucijski', note: 'samo ako je dostupan preko ustanove' },
  ],
  tehnika: [
    { order: 0, name: 'IEEE Xplore', role: 'recenzirani', access: 'institucijski', note: 'konferencije i časopisi' },
    { order: 0, name: 'ACM Digital Library', role: 'recenzirani', access: 'institucijski', note: 'računarstvo' },
    { order: 0, name: 'arXiv', role: 'recenzirani', access: 'otvoreno', note: 'preprinti (nisu recenzirani, označi kao takve)', preprint: true },
    { order: 0, name: 'norme i tehnička dokumentacija', role: 'primarni', access: 'otvoreno', note: 'HZN, ISO, IEC, službena dokumentacija alata' },
    HRCAK,
  ],
  humanistika: [
    HRCAK, NSK,
    { order: 0, name: 'primarna građa', role: 'primarni', access: 'otvoreno', note: 'tekstovi, dokumenti i arhivska građa o kojoj se piše' },
    { order: 0, name: 'JSTOR', role: 'recenzirani', access: 'institucijski', note: 'samo ako je dostupan preko ustanove' },
    OPENALEX,
  ],
  prirodne: [
    OPENALEX,
    { order: 0, name: 'DOAJ i Semantic Scholar', role: 'recenzirani', access: 'otvoreno', note: 'otvoreni pristup, zamjena za plaćene baze' },
    { order: 0, name: 'PubMed Central', role: 'recenzirani', access: 'otvoreno', note: 'samo gdje je tema biološka ili biomedicinska' },
    HRCAK,
    { order: 0, name: 'Web of Science i Scopus', role: 'recenzirani', access: 'institucijski', note: 'samo ako je dostupan preko ustanove' },
  ],
  umjetnost: [
    NSK,
    { order: 0, name: 'arhivi i muzejske zbirke', role: 'primarni', access: 'otvoreno', note: 'katalozi zbirki, dokumentacija djela' },
    HRCAK,
    { order: 0, name: 'monografije i kataloži izložbi', role: 'knjige', access: 'otvoreno', note: 'kritička literatura o autoru ili pokretu' },
    { order: 0, name: 'JSTOR', role: 'recenzirani', access: 'institucijski', note: 'samo ako je dostupan preko ustanove' },
  ],
}

/** Psihologija: baze struke umjesto Eurobarometra, službene statistike i stranica institucija. */
export const RESEARCH_PLAN_PSYCHOLOGY: readonly ResearchSource[] = [
  HRCAK, OPENALEX,
  { order: 0, name: 'PubMed', role: 'recenzirani', access: 'otvoreno', note: 'zdravstvena, klinička i biološka psihologija' },
  { order: 0, name: 'APA PsycInfo', role: 'recenzirani', access: 'institucijski', note: 'samo ako je dostupan preko ustanove' },
  NSK,
]

/** Prozor objave za recenziranu literaturu (godine) po struci; klasici se navode kao iznimka. */
export const RECENCY_YEARS: Record<DisciplineId, number> = {
  drustvene: 15, ekonomija: 10, pravo: 15, medicina: 10, tehnika: 8, humanistika: 25, prirodne: 10, umjetnost: 25,
}

/** Sitni rječnik hrvatski prefiks (normaliziran, bez dijakritika) u engleski pojam za engleske upite. Završetak $ znači cijela riječ. */
export const GLOSSARY: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['turizm', ['tourism']], ['pandemij', ['pandemic']], ['oporavak', ['recovery']], ['izborn', ['electoral']], ['izbor$', ['election']],
  ['demokrac', ['democracy']], ['populizm', ['populism']], ['europsk', ['European']], ['unij', ['union']], ['hrvatsk', ['Croatia']],
  ['migrac', ['migration']], ['izbjegl', ['refugees']], ['sigurnost', ['security']], ['obran', ['defence']], ['energ', ['energy']],
  ['obnovljiv', ['renewable']], ['klimat', ['climate']], ['okolis', ['environment']], ['zdravstv', ['healthcare']], ['bolesnic', ['patients']],
  ['lijecenj', ['treatment']], ['dijabet', ['diabetes']], ['karcinom', ['carcinoma']], ['rak$', ['cancer']], ['stres', ['stress']],
  ['sestrinstv', ['nursing']], ['mentaln', ['mental']], ['depresij', ['depression']], ['djec', ['children']], ['mladi', ['youth']],
  ['obrazovanj', ['education']], ['skol', ['school']], ['sveucilist', ['university']], ['placa', ['wage']], ['place', ['wages']],
  ['inflacij', ['inflation']], ['poduzet', ['entrepreneurship']], ['investicij', ['investment']], ['banka$', ['bank']], ['bank', ['banking']],
  ['porez', ['tax']], ['porezn', ['tax']], ['trzist', ['market']], ['trgovin', ['trade']], ['digitaln', ['digital']], ['umjetn', ['artificial']],
  ['inteligencij', ['intelligence']], ['algoritm', ['algorithm']], ['softver', ['software']], ['kibernet', ['cyber']], ['ugovor', ['contract']],
  ['odstet', ['damages']], ['vlasnistv', ['property']], ['ustav', ['constitution']], ['sudsk', ['court']], ['prava$', ['rights', 'law']],
  ['pravo$', ['law']], ['mediji', ['media']], ['medij', ['media']], ['novinarstv', ['journalism']], ['komunikacij', ['communication']],
  ['identitet', ['identity']], ['jezik', ['language']], ['knjizevnost', ['literature']], ['povijest', ['history']], ['rat$', ['war']],
  ['nogomet', ['football']], ['sport', ['sport']], ['latinsk', ['Latin']], ['americ', ['America']], ['korupcij', ['corruption']],
  ['javn', ['public']], ['uprav', ['administration']], ['lokaln', ['local']], ['regionaln', ['regional']], ['razvoj', ['development']],
  ['odrziv', ['sustainable']], ['globalizacij', ['globalization']], ['politik', ['politics', 'policy']], ['drustven', ['social']],
  ['gospodarst', ['economy']], ['gospodarsk', ['economic']], ['ekonom', ['economic']], ['zaposlen', ['employment']], ['radnik', ['workers']], ['socijaln', ['social']],
]

export const STOPWORDS: ReadonlySet<string> = new Set([
  'i', 'u', 'na', 'za', 'od', 'do', 's', 'sa', 'o', 'po', 'kroz', 'iz', 'te', 'ili', 'ali', 'koji', 'koja', 'koje', 'sto', 'kako', 'je', 'su', 'se',
  'da', 'kao', 'pri', 'prema', 'izmedu', 'nakon', 'tijekom', 'medu', 'zbog', 'preko', 'bez', 'nad', 'pod', 'pred', 'ovaj', 'ovog', 'ova', 'ovo',
  'the', 'of', 'and', 'in', 'on', 'for', 'to', 'a', 'an', 'with', 'by', 'from', 'at', 'is', 'are',
  'rad', 'analiza', 'studija', 'primjer', 'slucaj', 'slucaja', 'istrazivanje', 'pregled', 'utjecaj', 'uloga',
])
