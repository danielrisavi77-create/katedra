/**
 * Struka paketi (val 2 spec. docs/product/KAKO_NASTAJE_RAD.md): kanonska struktura po vrsti rada,
 * zadani citatni dijalekt kad profil šuti i baze za istraživanje. Pravila pisanja struke (doktrina)
 * žive samo na serveru: lib/server/writing-engine/discipline-rules.ts.
 * Sve je prijedlog za sadržaj i proces; formu dokumenta provjerava samo Lekta.
 */

import type { LegacyWorkType } from '../manuscript/types'
import type { SectionRole } from './section-roles'

export type DisciplineId =
  | 'drustvene'
  | 'ekonomija'
  | 'pravo'
  | 'medicina'
  | 'tehnika'
  | 'humanistika'
  | 'prirodne'
  | 'umjetnost'

export interface DisciplineSection {
  title: string
  role: SectionRole
}

export interface DisciplinePack {
  id: DisciplineId
  label: string
  /** Kanonska struktura po vrsti rada (seminarski je kraći). */
  structure: Record<LegacyWorkType, DisciplineSection[]>
  /** Ključ iz CITATION_DIALECTS u lib/agents/doctrine.ts; vrijedi tek kad profil i rukopis šute. */
  defaultCitation: string
  /** Baze i izvori za F2 istraživanje. */
  research: string[]
}

const S = (title: string, role: SectionRole): DisciplineSection => ({ title, role })
const LIT = S('Literatura', 'literatura')

// Struktura po vrsti rada su zadane vrijednosti struke; profil fakulteta ima prednost.
// p (specijalistički) prati diplomsku strukturu; r (doktorski) uz to traži raspravu s izvornim znanstvenim doprinosom.

export const DISCIPLINES: Record<DisciplineId, DisciplinePack> = {
  drustvene: {
    id: 'drustvene',
    label: 'Društvene i političke znanosti',
    structure: {
      s: [S('Uvod', 'uvod'), S('Razrada', 'razrada'), S('Zaključak', 'zakljucak'), LIT],
      z: [S('Uvod', 'uvod'), S('Teorijski okvir', 'teorija'), S('Analiza', 'analiza'), S('Zaključak', 'zakljucak'), LIT],
      d: [S('Uvod', 'uvod'), S('Teorijski okvir', 'teorija'), S('Metodologija', 'metodologija'), S('Analiza', 'analiza'), S('Zaključak', 'zakljucak'), LIT],
      p: [S('Uvod', 'uvod'), S('Teorijski okvir', 'teorija'), S('Metodologija', 'metodologija'), S('Analiza', 'analiza'), S('Zaključak', 'zakljucak'), LIT],
      r: [S('Uvod', 'uvod'), S('Teorijski okvir', 'teorija'), S('Pregled dosadašnjih istraživanja', 'pregled_literature'), S('Metodologija', 'metodologija'), S('Analiza', 'analiza'), S('Rasprava i znanstveni doprinos', 'rasprava'), S('Zaključak', 'zakljucak'), LIT],
    },
    // Isti oblik kao FPZG-ov, ali bez imena ustanove: FPZG svoj ključ dobiva iz sloja fakulteta (faculties/fpzg.ts).
    defaultCitation: 'autor-godina',
    research: ['Hrčak', 'Crossref', 'katalog NSK', 'službene stranice institucija', 'Eurostat', 'DZS'],
  },
  ekonomija: {
    id: 'ekonomija',
    label: 'Ekonomija i poslovne znanosti',
    structure: {
      s: [S('Uvod', 'uvod'), S('Teorijski dio', 'teorija'), S('Analiza s vlastitim izračunom', 'analiza'), S('Zaključak', 'zakljucak'), LIT],
      z: [S('Uvod', 'uvod'), S('Teorijski dio', 'teorija'), S('Analiza s vlastitim izračunom', 'analiza'), S('Zaključak', 'zakljucak'), LIT],
      d: [S('Uvod', 'uvod'), S('Teorijski okvir i pregled literature', 'pregled_literature'), S('Metodologija', 'metodologija'), S('Analiza s vlastitim izračunom', 'analiza'), S('Zaključak', 'zakljucak'), LIT],
      p: [S('Uvod', 'uvod'), S('Teorijski okvir i pregled literature', 'pregled_literature'), S('Metodologija', 'metodologija'), S('Analiza s vlastitim izračunom', 'analiza'), S('Zaključak', 'zakljucak'), LIT],
      r: [S('Uvod', 'uvod'), S('Teorijski okvir i pregled literature', 'pregled_literature'), S('Metodologija', 'metodologija'), S('Analiza s vlastitim izračunom', 'analiza'), S('Rasprava i znanstveni doprinos', 'rasprava'), S('Zaključak', 'zakljucak'), LIT],
    },
    defaultCitation: 'apa-hr',
    research: ['Hrčak', 'Crossref', 'DZS', 'HNB', 'Eurostat', 'službena financijska izvješća'],
  },
  pravo: {
    id: 'pravo',
    label: 'Pravo',
    structure: {
      s: [S('Uvod', 'uvod'), S('Razrada', 'razrada'), S('Zaključak', 'zakljucak'), LIT],
      z: [S('Uvod', 'uvod'), S('Pojam i pravni okvir', 'teorija'), S('Razrada po institutima', 'razrada'), S('Zaključak', 'zakljucak'), LIT],
      d: [S('Uvod', 'uvod'), S('Pojam i pravni okvir', 'teorija'), S('Razrada po institutima', 'razrada'), S('Analiza sudske prakse', 'analiza'), S('Zaključak', 'zakljucak'), LIT],
      p: [S('Uvod', 'uvod'), S('Pojam i pravni okvir', 'teorija'), S('Razrada po institutima', 'razrada'), S('Analiza sudske prakse', 'analiza'), S('Zaključak', 'zakljucak'), LIT],
      r: [S('Uvod', 'uvod'), S('Pojam i pravni okvir', 'teorija'), S('Razrada po institutima', 'razrada'), S('Analiza sudske prakse', 'analiza'), S('Rasprava i znanstveni doprinos', 'rasprava'), S('Zaključak', 'zakljucak'), LIT],
    },
    defaultCitation: 'legal-footnote',
    research: ['Narodne novine (propisi)', 'HeinOnline', 'EUR-Lex', 'sudska praksa (Vrhovni sud, Ustavni sud, ESLJP, CJEU)', 'Hrčak'],
  },
  medicina: {
    id: 'medicina',
    label: 'Medicina i zdravstvo',
    structure: {
      s: [S('Uvod', 'uvod'), S('Pregled literature', 'pregled_literature'), S('Rasprava', 'rasprava'), S('Zaključak', 'zakljucak'), LIT],
      z: [S('Sažetak', 'sazetak'), S('Uvod', 'uvod'), S('Cilj rada', 'cilj'), S('Ispitanici i metode', 'metodologija'), S('Rezultati', 'rezultati'), S('Rasprava', 'rasprava'), S('Zaključak', 'zakljucak'), LIT],
      d: [S('Sažetak', 'sazetak'), S('Uvod', 'uvod'), S('Cilj rada', 'cilj'), S('Ispitanici i metode', 'metodologija'), S('Rezultati', 'rezultati'), S('Rasprava', 'rasprava'), S('Zaključak', 'zakljucak'), LIT],
      p: [S('Sažetak', 'sazetak'), S('Uvod', 'uvod'), S('Cilj rada', 'cilj'), S('Ispitanici i metode', 'metodologija'), S('Rezultati', 'rezultati'), S('Rasprava', 'rasprava'), S('Zaključak', 'zakljucak'), LIT],
      r: [S('Sažetak', 'sazetak'), S('Uvod', 'uvod'), S('Cilj rada', 'cilj'), S('Ispitanici i metode', 'metodologija'), S('Rezultati', 'rezultati'), S('Rasprava i znanstveni doprinos', 'rasprava'), S('Zaključak', 'zakljucak'), LIT],
    },
    defaultCitation: 'vancouver',
    research: ['PubMed', 'Cochrane Library', 'Hrčak', 'Scopus', 'smjernice stručnih društava'],
  },
  tehnika: {
    id: 'tehnika',
    label: 'Tehnika i računarstvo',
    structure: {
      s: [S('Uvod', 'uvod'), S('Pregled područja', 'pregled_literature'), S('Rješenje', 'razrada'), S('Zaključak', 'zakljucak'), LIT],
      z: [S('Uvod', 'uvod'), S('Pregled područja', 'pregled_literature'), S('Rješenje', 'razrada'), S('Implementacija', 'razrada'), S('Evaluacija', 'analiza'), S('Zaključak', 'zakljucak'), LIT],
      d: [S('Uvod', 'uvod'), S('Pregled područja', 'pregled_literature'), S('Rješenje', 'razrada'), S('Implementacija', 'razrada'), S('Evaluacija', 'analiza'), S('Zaključak', 'zakljucak'), LIT],
      p: [S('Uvod', 'uvod'), S('Pregled područja', 'pregled_literature'), S('Rješenje', 'razrada'), S('Implementacija', 'razrada'), S('Evaluacija', 'analiza'), S('Zaključak', 'zakljucak'), LIT],
      r: [S('Uvod', 'uvod'), S('Pregled područja', 'pregled_literature'), S('Rješenje', 'razrada'), S('Implementacija', 'razrada'), S('Evaluacija', 'analiza'), S('Rasprava i znanstveni doprinos', 'rasprava'), S('Zaključak', 'zakljucak'), LIT],
    },
    defaultCitation: 'ieee',
    research: ['IEEE Xplore', 'ACM Digital Library', 'Scopus', 'arXiv', 'Hrčak', 'tehnička dokumentacija i norme'],
  },
  humanistika: {
    id: 'humanistika',
    label: 'Humanistika',
    structure: {
      s: [S('Uvod', 'uvod'), S('Razrada', 'razrada'), S('Zaključak', 'zakljucak'), LIT],
      z: [S('Uvod', 'uvod'), S('Teorijski i povijesni okvir', 'teorija'), S('Razrada', 'razrada'), S('Zaključak', 'zakljucak'), LIT],
      d: [S('Uvod', 'uvod'), S('Teorijski i povijesni okvir', 'teorija'), S('Razrada', 'razrada'), S('Zaključak', 'zakljucak'), LIT],
      p: [S('Uvod', 'uvod'), S('Teorijski i povijesni okvir', 'teorija'), S('Razrada', 'razrada'), S('Zaključak', 'zakljucak'), LIT],
      r: [S('Uvod', 'uvod'), S('Teorijski i povijesni okvir', 'teorija'), S('Razrada', 'razrada'), S('Rasprava i znanstveni doprinos', 'rasprava'), S('Zaključak', 'zakljucak'), LIT],
    },
    defaultCitation: 'chicago-notes',
    research: ['Hrčak', 'JSTOR', 'katalog NSK', 'arhivska i izvorna građa', 'Google Books (samo kao pokazivač)'],
  },
  prirodne: {
    id: 'prirodne',
    label: 'Prirodne znanosti',
    structure: {
      s: [S('Uvod', 'uvod'), S('Materijali i metode', 'metodologija'), S('Rezultati', 'rezultati'), S('Rasprava', 'rasprava'), S('Zaključak', 'zakljucak'), LIT],
      z: [S('Sažetak', 'sazetak'), S('Uvod', 'uvod'), S('Cilj rada', 'cilj'), S('Materijali i metode', 'metodologija'), S('Rezultati', 'rezultati'), S('Rasprava', 'rasprava'), S('Zaključak', 'zakljucak'), LIT],
      d: [S('Sažetak', 'sazetak'), S('Uvod', 'uvod'), S('Cilj rada', 'cilj'), S('Materijali i metode', 'metodologija'), S('Rezultati', 'rezultati'), S('Rasprava', 'rasprava'), S('Zaključak', 'zakljucak'), LIT],
      p: [S('Sažetak', 'sazetak'), S('Uvod', 'uvod'), S('Cilj rada', 'cilj'), S('Materijali i metode', 'metodologija'), S('Rezultati', 'rezultati'), S('Rasprava', 'rasprava'), S('Zaključak', 'zakljucak'), LIT],
      r: [S('Sažetak', 'sazetak'), S('Uvod', 'uvod'), S('Cilj rada', 'cilj'), S('Materijali i metode', 'metodologija'), S('Rezultati', 'rezultati'), S('Rasprava i znanstveni doprinos', 'rasprava'), S('Zaključak', 'zakljucak'), LIT],
    },
    defaultCitation: 'autor-godina',
    research: ['Web of Science', 'Scopus', 'Hrčak', 'Google Scholar (samo discovery)', 'specijalizirane baze podataka struke'],
  },
  umjetnost: {
    id: 'umjetnost',
    label: 'Umjetnost i dizajn',
    structure: {
      s: [S('Uvod', 'uvod'), S('Kontekst', 'teorija'), S('Rad', 'razrada'), S('Zaključak', 'zakljucak'), LIT],
      z: [S('Uvod', 'uvod'), S('Kontekst', 'teorija'), S('Proces', 'razrada'), S('Rad', 'razrada'), S('Zaključak', 'zakljucak'), LIT],
      d: [S('Uvod', 'uvod'), S('Kontekst', 'teorija'), S('Proces', 'razrada'), S('Rad', 'razrada'), S('Zaključak', 'zakljucak'), LIT],
      p: [S('Uvod', 'uvod'), S('Kontekst', 'teorija'), S('Proces', 'razrada'), S('Rad', 'razrada'), S('Zaključak', 'zakljucak'), LIT],
      r: [S('Uvod', 'uvod'), S('Kontekst', 'teorija'), S('Proces', 'razrada'), S('Rad', 'razrada'), S('Rasprava i znanstveni doprinos', 'rasprava'), S('Zaključak', 'zakljucak'), LIT],
    },
    defaultCitation: 'chicago-author',
    research: ['katalog NSK', 'Hrčak', 'arhivi i muzejske zbirke', 'monografije i kataloži izložbi', 'JSTOR'],
  },
}

export const DISCIPLINE_IDS = Object.keys(DISCIPLINES) as DisciplineId[]

export interface DisciplineDetectInput {
  profileLabel?: string | null
  unitId?: string | null
  institution?: string | null
  program?: string | null
}

function norm(value?: string | null): string {
  return String(value || '')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
}

/** Ključni dijelovi su prefiksi riječi (\b na početku), a kratice se traže kao cijele riječi. */
const UNIT_IDS: Record<DisciplineId, string[]> = {
  medicina: ['mef', 'mefos', 'mefst', 'medri', 'mfpu', 'sfzg', 'fdmri', 'fdmz', 'fbf', 'fzsri', 'ozs', 'zvu', 'vef', 'logri', 'hks'],
  pravo: ['pravo', 'pravos', 'pravri', 'pravst'],
  ekonomija: ['efzg', 'efos', 'efri', 'efst', 'fetpu', 'zsem', 'pvzg', 'rrif', 'effectus', 'algebra', 'aspira', 'bak', 'libertas', 'par', 'iv', 'hig', 'ftrr', 'arca', 'fmtu', 'fetpu'],
  tehnika: ['fer', 'ferit', 'fesb', 'fsb', 'riteh', 'grad', 'gradri', 'grafos', 'fgag', 'geof', 'foi', 'inf', 'fipu', 'ttf', 'simet', 'rgnf', 'sfsb', 'tfpu', 'teho', 'fpz', 'pfri', 'pfst', 'geoteh', 'cps', 'vsite', 'grf'],
  humanistika: ['ffzg', 'ffos', 'ffpu', 'ffri', 'ffst', 'ffrz', 'fhs', 'unizd', 'kbf', 'kbfdj', 'kbfst', 'mvi'],
  prirodne: ['pmf', 'pmfst', 'kemos', 'fizos', 'fizri', 'biolos', 'matematika', 'fpzpu', 'more', 'fkit', 'ktfst', 'pbf', 'agr', 'agromed', 'biotech', 'fazos', 'sumfak', 'ptfos', 'forenzika', 'kif', 'kifos', 'kifst', 'mathos', 'vguk'],
  umjetnost: ['alu', 'adu', 'apuri', 'muza', 'mapu', 'umas', 'uaos'],
  drustvene: ['fpzg', 'erf', 'ufzg', 'ufri', 'foozos', 'foozpu', 'vkjs', 'vss'],
}

const MULTI_DISCIPLINE_UNITS = new Set(['unizd', 'unidu', 'unin', 'vuka', 'vub', 'mev', 'sois-ft', 'odhz', 'btho', 'vevu', 'vnt', 'vus', 'vuv', 'vguk', 'veleri', 'veleknin', 'oss', 'vhzk', 'vsig', 'vvg'])

/**
 * Društvene znanosti po nazivu studija. Stoji ispred prava i humanistike jer su ti studiji na filozofskim i pravnim
 * fakultetima (psihologija, sociologija, pedagogija, socijalni rad), a naziv ustanove bi ih povukao u krivu struku.
 * Glazbena i likovna pedagogija ostaju umjetnost; "socijalno pravo" ostaje pravo.
 */
const SOCIAL = /\b(psiholog|sociolog|(?<!(?:glazben|likovn)\w* )pedagog|politolog|novinar|komunikolog|informatolog|informacijsk\w* (?:i komunikacijsk\w* )?znanost|odnos\w* s javnos|socijaln\w* (?:rad|politik|djelatnost)|ucitelj|odgojitelj|edukacijsko-rehab|geografij)/

/**
 * Ustanova s jednom strukom, ali sa studijem iz druge: gleda se samo studij (oznaka profila i program), nikad naziv
 * ustanove. Bez podudaranja vrijedi struka jedinice.
 */
const PROGRAM_OVERRIDES: Partial<Record<DisciplineId, Array<[DisciplineId, RegExp]>>> = {
  humanistika: [['drustvene', SOCIAL]],
  pravo: [['drustvene', SOCIAL]],
  ekonomija: [['drustvene', /\bodnos\w* s javnos/]],
  umjetnost: [['drustvene', /\b(odnos\w* s javnos|komunikolog|(?:kultur\w*, )?medij\w* i menadzment)/]],
  tehnika: [['umjetnost', /\bmodn\w* dizajn/]],
}

const KEYWORDS: Array<[DisciplineId, RegExp]> = [
  ['medicina', /\b(medicin|biomedic|mef\b|zdravst|farmac|dentaln|stomatol|veterin|logoped|hks\b|sestrinst|fizioterap)/],
  ['drustvene', SOCIAL],
  ['pravo', /\b(pravn|pravo\b|prava\b|pf\b)/],
  ['ekonomija', /\b(ekonom|efzg\b|poslov|menadzment|management|financij|racunovod|marketing|turiz)/],
  ['tehnika', /\b(fer\b|fepr\b|tehni|racunar|strojar|gradjev|gradev|elektro|informatik|brodograd|geodez|promet|pomor|inzenjer|sigurnost i zastit)/],
  ['humanistika', /\b(filozof|ffzg\b|povijest|kroat|filolog|knjizevnost|jezik|teolo|bogoslov|etnolog|arheolog)/],
  ['prirodne', /\b(pmf\b|kemij|fizik|biolog|matemat|geolog|prirodoslov|prirodn|marikult|ekolog|agro|sumar|lovstv|prehramb|biotehn|kineziolog)/],
  ['umjetnost', /\b(alu\b|akadem\w* (likovn|dramsk|muzick|primijenjen)|umjetnost|umjetnick|dizajn|arhitekt|likovn|glazb|konzervacij|konzervator|restaurac|restaurir)/],
]

/**
 * Heuristika po ključnim riječima: prvo identifikator jedinice, zatim tekst oznake profila,
 * ustanove i studija. Bez podudaranja: društvene znanosti (zadani FPZG tijek).
 */
export function detectDiscipline(input: DisciplineDetectInput = {}): DisciplineId {
  const unit = norm(input.unitId).trim()
  const text = [input.profileLabel, input.institution, input.program].map(norm).join(' | ')
  // Sveučilišta i veleučilišta s više struka: prvo studij, tek onda jedinica.
  if (MULTI_DISCIPLINE_UNITS.has(unit) && text.replace(/[\s|]/g, '')) {
    for (const [id, re] of KEYWORDS) {
      if (re.test(text)) return id
    }
  }
  if (unit) {
    for (const id of DISCIPLINE_IDS) {
      if (!UNIT_IDS[id].includes(unit)) continue
      const program = [input.profileLabel, input.program].map(norm).join(' | ')
      return PROGRAM_OVERRIDES[id]?.find(([, re]) => re.test(program))?.[0] ?? id
    }
  }
  if (text.replace(/[\s|]/g, '')) {
    for (const [id, re] of KEYWORDS) {
      if (re.test(text)) return id
    }
  }
  return 'drustvene'
}

export function getDiscipline(id: DisciplineId): DisciplinePack {
  return DISCIPLINES[id]
}
