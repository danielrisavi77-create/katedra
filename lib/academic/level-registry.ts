// Registar razine rada i čitatelja: katedra-pkg katedra-lite/references/razina.json doslovno kao podatak
// (schema_version 1), uz pomoćne funkcije iz scripts/razina.py (upute, PRIJEDLOG_PO_TIPU). Jedini izvor
// omjera teorije i analize, očekivanog doprinosa i čitatelja; doktrina i specifikacija ga čitaju, ne kopiraju.
// Načelo iz registra: niža razina ne znači lošiji rad, nego rad koji više objašnjava i manje tvrdi.
import type { DoctrineLevel } from '../agents/doctrine'
import type { LegacyWorkType } from '../manuscript/types'
import { WORK_TYPE_EXPECTATIONS } from './work-type-expectations'

export type LevelReader = 'nositelj' | 'mentor' | 'komisija' | 'sira-publika'

export interface LevelEntry {
  naziv: string
  tipicno: readonly string[]
  smije_se_pretpostaviti: string
  pojmovi: { definiraj: string; pretpostavi: string }
  omjer_teorija_analiza: readonly [number, number]
  doprinos: string
  izvori: { tipicno: readonly string[]; minimalna_kvaliteta: 'A' | 'B' | 'C' }
  'rečenica': string
  $comment?: string
}

export interface ReaderEntry { naziv: string; zna: string; posljedica: string }

/** razina.json, schema_version 1 (katedra-pkg f01e234). Ne mijenjaj tekst bez promjene u paketu. */
export const LEVEL_REGISTRY = {
  schema_version: 1,
  $comment_nacelo: 'NAČELO KOJE SE NE SMIJE IZOKRENUTI: niža razina NE znači lošiji rad. Znači rad koji VIŠE OBJAŠNJAVA i MANJE TVRDI. Rad prve godine koji uredno izloži i poveže literaturu je odličan rad prve godine; isti tekst na diplomskom je prepričavanje. Ovaj registar zato nigdje ne spušta zahtjeve na točnost, izvore ni argument — mijenja samo dubinu objašnjavanja, očekivani doprinos i omjer teorije i analize. Tko ga upotrijebi da napiše slabiji tekst, upotrijebio ga je krivo.',
  razine: {
    'preddiplomski-1-2': {
      naziv: 'Preddiplomski, 1.–2. godina',
      tipicno: ['seminarski', 'esej'],
      smije_se_pretpostaviti: 'opća pismenost struke i pojmovi s uvodnih kolegija',
      pojmovi: {
        definiraj: 'uz izvor i u zasebnoj rečenici samo pojam na kojem počiva teza ili mjera analize; ostale stručne riječi objasni umetkom od nekoliko riječi, bez oznake izvora ("kvintil, petina kućanstava"), a pojam koji analiza ne koristi ne uvodi; primjer samo za pojam koji bez njega ostaje nejasan, iz teme rada i u istoj rečenici ili odmah iza nje (najviše dva u potpoglavlju, bez oznake izvora kad je zamišljen)',
        pretpostavi: 'ništa izvan uvodnih kolegija',
      },
      omjer_teorija_analiza: [0.65, 0.35],
      doprinos: 'točna sinteza literature + vlastiti primjer ili usporedba; vlastiti izračun nije očekivan',
      izvori: { tipicno: ['udžbenik', 'pregledni članak', 'službeni dokument'], minimalna_kvaliteta: 'C' },
      'rečenica': 'kraća i izravnija; medijan pri donjoj granici raspona',
      $comment: 'Najčešća pogreška na ovoj razini nije plitkost nego pretvaranje: rad koji piše kao da je autor pročitao dvadeset članaka, a citira tri.',
    },
    'preddiplomski-3': {
      naziv: 'Preddiplomski, završna godina',
      tipicno: ['zavrsni', 'seminarski'],
      smije_se_pretpostaviti: 'pojmovi svih obveznih kolegija studija',
      pojmovi: {
        definiraj: 'pojmove koji nose argument i pojmove izvan matičnog kolegija',
        pretpostavi: 'standardni aparat struke',
      },
      omjer_teorija_analiza: [0.5, 0.5],
      doprinos: 'vlastita analiza slučaja ili podataka; barem jedan vlastiti prikaz s izvorom „autorov izračun prema…”',
      izvori: { tipicno: ['recenzirani članak', 'službeni izvještaj', 'dataset'], minimalna_kvaliteta: 'C' },
      'rečenica': 'srednja duljina; podređene rečenice dopuštene ako nose uvjet ili ogradu',
      $comment: 'Prijelomna razina: ovdje rad prvi put mora nešto TVRDITI, a ne samo izložiti.',
    },
    diplomski: {
      naziv: 'Diplomski studij',
      tipicno: ['diplomski', 'zavrsni'],
      smije_se_pretpostaviti: 'cjelokupan pojmovni aparat struke; čitatelj poznaje glavne autore područja',
      pojmovi: {
        definiraj: 'samo sporne pojmove, pojmove koje rad koristi u užem značenju, i one koji se u literaturi različito shvaćaju',
        pretpostavi: 'sve standardno; definicija poznatog pojma je signal da autor ne zna kome piše',
      },
      omjer_teorija_analiza: [0.35, 0.65],
      doprinos: 'obranjiva teza + vlastita analiza + rasprava koja nalaz sudara s literaturom',
      izvori: { tipicno: ['recenzirani članak', 'primarni izvor', 'dataset', 'propis'], minimalna_kvaliteta: 'B' },
      'rečenica': 'argumentacijski bogata, ali ne nerazumljiva; ograda se piše, ne podrazumijeva',
      $comment: 'Ovdje se rad ocjenjuje po tome što tvrdi, ne po tome što zna.',
    },
    poslijediplomski: {
      naziv: 'Poslijediplomski / doktorski',
      tipicno: ['diplomski'],
      smije_se_pretpostaviti: 'čitatelj je stručnjak područja i poznaje aktualne rasprave',
      pojmovi: {
        definiraj: 'samo pojmove koje rad uvodi ili redefinira',
        pretpostavi: 'sve ostalo',
      },
      omjer_teorija_analiza: [0.3, 0.7],
      doprinos: 'izvoran doprinos: novi podatak, novi odnos ili nova interpretacija koja se dade osporiti',
      izvori: { tipicno: ['recenzirani članak', 'primarni izvor', 'dataset'], minimalna_kvaliteta: 'A' },
      'rečenica': 'gusta; ekonomičnost je vrlina jer čitatelj ne treba uvod u poznato',
    },
  } satisfies Record<DoctrineLevel, LevelEntry>,
  citatelji: {
    nositelj: {
      naziv: 'Nositelj kolegija',
      zna: 'temu bolje od autora i zna koja je literatura obvezna',
      posljedica: 'obvezna literatura kolegija mora biti citirana i vidljivo upotrijebljena, ne samo navedena u popisu; metodološka upozorenja (plan §8) prvo se provjeravaju',
    },
    mentor: {
      naziv: 'Mentor',
      zna: 'područje i prati rad kroz krugove',
      posljedica: 'ono što je već rečeno u prethodnom krugu ne ponavlja se; otvorene zamjerke su prvi kriterij',
    },
    komisija: {
      naziv: 'Povjerenstvo za obranu',
      zna: 'područje, ali ovaj rad vidi prvi put',
      posljedica: 'svaka kratica i svaki vlastiti pojam razriješen pri prvom pojavljivanju; teza mora biti nalaziva u uvodu bez traženja',
    },
    'sira-publika': {
      naziv: 'Šira stručna publika',
      zna: 'struku općenito, ne i ovo uže područje',
      posljedica: 'uže pojmove definirati, ali bez udžbeničkog tona; kontekst prije tvrdnje',
    },
  } satisfies Record<LevelReader, ReaderEntry>,
  $comment_upotreba: 'Razina se ZADAJE, ne zaključuje iz teksta — isto načelo kao citatni stil (SKILL.md § 0.8). Zapisuje se u .katedra/razina.json u modu 1 i čita prije prve rečenice u modu 2. Kad se razina sudari s Uputama fakulteta ili s glasom autora, Upute pobjeđuju, a sudar se javi izrijekom (željezna pravila 16 i 17).',
} as const

/** razina.py PRIJEDLOG_PO_TIPU: tip rada daje predloženu razinu (prijedlog, ne odluka). */
export const LEVEL_FOR_WORK_TYPE: Readonly<Record<LegacyWorkType, DoctrineLevel>> = {
  s: 'preddiplomski-1-2',
  z: 'preddiplomski-3',
  d: 'diplomski',
  // Poslijediplomski specijalistički i doktorski rad: razina poslijediplomski (izvoran doprinos, čitatelj je stručnjak).
  p: 'poslijediplomski',
  r: 'poslijediplomski',
}

export function levelEntry(level: DoctrineLevel): LevelEntry {
  return LEVEL_REGISTRY.razine[level]
}

/** Udio teorije u tijelu rada (prvi broj omjer_teorija_analiza). */
export function theoryShare(level: DoctrineLevel): number {
  return levelEntry(level).omjer_teorija_analiza[0]
}

export interface LevelGuidance {
  razina: DoctrineLevel
  razina_naziv: string
  smije_se_pretpostaviti: string
  definiraj: string
  pretpostavi: string
  omjer_teorija_analiza: readonly [number, number]
  doprinos: string
  izvori_tipicno: readonly string[]
  izvori_minimalna_kvaliteta: string
  recenica: string
  citatelj: LevelReader | null
  citatelj_naziv: string | null
  citatelj_zna: string | null
  citatelj_posljedica: string | null
}

/** razina.py upute(): ono što obvezuje pisanje, izvedeno samo iz registra. */
export function levelGuidance(level: DoctrineLevel, reader?: LevelReader | null): LevelGuidance {
  const entry = levelEntry(level)
  const who = reader ? LEVEL_REGISTRY.citatelji[reader] : null
  return {
    razina: level,
    razina_naziv: entry.naziv,
    smije_se_pretpostaviti: entry.smije_se_pretpostaviti,
    definiraj: entry.pojmovi.definiraj,
    pretpostavi: entry.pojmovi.pretpostavi,
    omjer_teorija_analiza: entry.omjer_teorija_analiza,
    doprinos: entry.doprinos,
    izvori_tipicno: entry.izvori.tipicno,
    izvori_minimalna_kvaliteta: entry.izvori.minimalna_kvaliteta,
    recenica: entry['rečenica'],
    citatelj: reader ?? null,
    citatelj_naziv: who?.naziv ?? null,
    citatelj_zna: who?.zna ?? null,
    citatelj_posljedica: who?.posljedica ?? null,
  }
}

/**
 * Očekuje li razina vlastiti izračun ili prikaz nad podacima. Na 1. do 2. godini registar kaže
 * "vlastiti izračun nije očekivan"; ostale razine traže vlastitu analizu.
 */
export function levelExpectsOwnAnalysis(level: DoctrineLevel): boolean {
  return level !== 'preddiplomski-1-2'
}

const percent = (value: number) => Math.round(value * 100)

// Definicija je u neutralnom modulu jer je čita i preglednik, a ovaj registar uvozi doktrinu (bundle-guard).
export { hasStudentData } from '../empirical/data/student-data'

/**
 * Tipografski navodnici iz doslovnog teksta registra (npr. „autorov izračun prema…”) u ravne, kakve
 * upute traže (odluka vlasnika, lib/language/prompt-line.ts). Registar ostaje doslovna kopija paketa;
 * pretvara se samo tekst koji ide modelu.
 */
export function straightQuotes(text: string): string {
  return text.replace(/[\u201E\u201C\u201D]/g, '"').replace(/[\u201A\u2018\u2019]/g, "'")
}

/**
 * Teorijski rad bez podataka (metodologija.md §7): nema metodologije ni plana analize podataka, pa ih redak PODACI
 * ne smije tražiti; inače bi model izmislio metodu (npr. analizu sadržaja odredbi) koju student nije proveo.
 */
export const NO_DATA_THEORETICAL = 'PODACI: student nije priložio skup podataka, a rad je teorijski. Ne planiraj vlastito prikupljanje ni obradu podataka (anketu, intervjue, kodiranje, analizu sadržaja) ni metodologiju; analiza je čitanje literature, propisa i dokumenata kako kaže odjeljak o pristupu i građi, bez vlastitih brojki.'

/**
 * Retci razine za upute modelu. Obveza vlastite tablice ili izračuna vrijedi samo kad je student
 * priložio podatke (usporedba §6 t. 4; replikacija-pspp načelo 3: što se ne može dobiti, ne izmišlja se).
 */
export function levelPromptLines(level: DoctrineLevel, options: { hasData: boolean; reader?: LevelReader | null; research?: 'empirijski' | 'teorijski' | null; workType?: LegacyWorkType }): string[] {
  const g = levelGuidance(level, options.reader)
  // Specijalistički i doktorski rad dijele razinu, ali ne i doprinos (work-type-expectations.ts).
  const contribution = options.workType === 'p' ? WORK_TYPE_EXPECTATIONS.p.contribution : g.doprinos
  const [theory, analysis] = g.omjer_teorija_analiza
  const lines = [
    `RAZINA: ${g.razina_naziv}. Smije se pretpostaviti: ${g.smije_se_pretpostaviti}. Definiraj: ${g.definiraj}. Pretpostavi: ${g.pretpostavi}.`,
    `OMJER TEORIJA NASPRAM ANALIZE: ${percent(theory)}:${percent(analysis)}. Rečenica: ${g.recenica}.`,
    // Doprinos registra (završna godina: "barem jedan vlastiti prikaz") bez podataka bi proturječio retku PODACI.
    `OČEKIVANI DOPRINOS: ${contribution}${levelExpectsOwnAnalysis(level) && !options.hasData ? ' (vlastiti prikaz ili izračun samo nad priloženim podacima, vidi PODACI)' : ''}. Izvori tipično: ${g.izvori_tipicno.join(', ')}.`,
    'Niža razina ne znači lošiji rad: mijenja dubinu objašnjavanja, doprinos i omjer, nikad točnost, izvore ni argument.',
  ]
  if (levelExpectsOwnAnalysis(level)) {
    lines.push(options.hasData
      ? 'PODACI: student je priložio podatke; planiraj barem jedan vlastiti prikaz ili izračun nad njima, s izvorom "autorov izračun prema ...".'
      : options.research === 'teorijski'
        ? NO_DATA_THEORETICAL
        : 'PODACI: student nije priložio skup podataka. Vlastita tablica ili izračun traže se samo nad priloženim podacima; ništa što se ne može dobiti ne izmišlja se. Bez podataka planiraj metodologiju i plan analize (što će se mjeriti, kako i iz koje građe), ne rezultate ni brojke.')
  }
  if (g.citatelj_naziv) lines.push(`ČITATELJ: ${g.citatelj_naziv}, zna ${g.citatelj_zna}; posljedica: ${g.citatelj_posljedica}.`)
  return lines.map(straightQuotes)
}
