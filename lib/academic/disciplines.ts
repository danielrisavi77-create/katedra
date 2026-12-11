/**
 * Struka paketi (val 2 spec. docs/product/KAKO_NASTAJE_RAD.md): kanonska struktura po vrsti rada,
 * zadani citatni dijalekt kad profil šuti, baze za istraživanje i posebna pravila.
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
  /** Kratka posebna pravila struke. */
  rules: string[]
}

const S = (title: string, role: SectionRole): DisciplineSection => ({ title, role })
const LIT = S('Literatura', 'literatura')

export const DISCIPLINES: Record<DisciplineId, DisciplinePack> = {
  drustvene: {
    id: 'drustvene',
    label: 'Društvene i političke znanosti',
    structure: {
      s: [S('Uvod', 'uvod'), S('Razrada', 'razrada'), S('Zaključak', 'zakljucak'), LIT],
      z: [S('Uvod', 'uvod'), S('Teorijski okvir', 'teorija'), S('Analiza', 'analiza'), S('Zaključak', 'zakljucak'), LIT],
      d: [S('Uvod', 'uvod'), S('Teorijski okvir', 'teorija'), S('Metodologija', 'metodologija'), S('Analiza', 'analiza'), S('Zaključak', 'zakljucak'), LIT],
    },
    defaultCitation: 'fpzg',
    research: ['Hrčak', 'Crossref', 'katalog NSK', 'službene stranice institucija', 'Eurostat', 'DZS'],
    rules: [
      'Teza koja se dade osporiti provlači se kroz sva poglavlja i zatvara u zaključku.',
      'Za završni i diplomski rad najmanje dvije različite perspektive na temu; teorija se vezuje uz analizu.',
    ],
  },
  ekonomija: {
    id: 'ekonomija',
    label: 'Ekonomija i poslovne znanosti',
    structure: {
      s: [S('Uvod', 'uvod'), S('Teorijski dio', 'teorija'), S('Analiza s vlastitim izračunom', 'analiza'), S('Zaključak', 'zakljucak'), LIT],
      z: [S('Uvod', 'uvod'), S('Teorijski dio', 'teorija'), S('Analiza s vlastitim izračunom', 'analiza'), S('Zaključak', 'zakljucak'), LIT],
      d: [S('Uvod', 'uvod'), S('Teorijski okvir i pregled literature', 'pregled_literature'), S('Metodologija', 'metodologija'), S('Analiza s vlastitim izračunom', 'analiza'), S('Zaključak', 'zakljucak'), LIT],
    },
    defaultCitation: 'apa-hr',
    research: ['Hrčak', 'Crossref', 'DZS', 'HNB', 'Eurostat', 'službena financijska izvješća'],
    rules: [
      'Vlastita tablica ili izračun je obvezna, s izvorom "Izvor: autorov izračun prema ...".',
      'Brojka iz prikaza ne prepisuje se u prozu bez veze na prikaz; razdoblje i osnova moraju biti usporedivi.',
    ],
  },
  pravo: {
    id: 'pravo',
    label: 'Pravo',
    structure: {
      s: [S('Uvod', 'uvod'), S('Razrada', 'razrada'), S('Zaključak', 'zakljucak'), LIT],
      z: [S('Uvod', 'uvod'), S('Pojam i pravni okvir', 'teorija'), S('Razrada po institutima', 'razrada'), S('Zaključak', 'zakljucak'), LIT],
      d: [S('Uvod', 'uvod'), S('Pojam i pravni okvir', 'teorija'), S('Razrada po institutima', 'razrada'), S('Analiza sudske prakse', 'analiza'), S('Zaključak', 'zakljucak'), LIT],
    },
    defaultCitation: 'legal-footnote',
    research: ['Narodne novine (propisi)', 'HeinOnline', 'EUR-Lex', 'sudska praksa (Vrhovni sud, Ustavni sud, ESLJP, CJEU)', 'Hrčak'],
    rules: [
      'Propis se navodi s NN brojem i godinom, člankom i stavkom; ono što nije potvrđeno nosi [PROVJERI ČL.] ili [PROVJERI NN BR.].',
      'Izvori se citiraju u fusnotama; sudska odluka s točnom oznakom (sud, broj, datum).',
    ],
  },
  medicina: {
    id: 'medicina',
    label: 'Medicina i zdravstvo',
    structure: {
      s: [S('Uvod', 'uvod'), S('Pregled literature', 'pregled_literature'), S('Rasprava', 'rasprava'), S('Zaključak', 'zakljucak'), LIT],
      z: [S('Sažetak', 'sazetak'), S('Uvod', 'uvod'), S('Cilj rada', 'cilj'), S('Ispitanici i metode', 'metodologija'), S('Rezultati', 'rezultati'), S('Rasprava', 'rasprava'), S('Zaključak', 'zakljucak'), LIT],
      d: [S('Sažetak', 'sazetak'), S('Uvod', 'uvod'), S('Cilj rada', 'cilj'), S('Ispitanici i metode', 'metodologija'), S('Rezultati', 'rezultati'), S('Rasprava', 'rasprava'), S('Zaključak', 'zakljucak'), LIT],
    },
    defaultCitation: 'vancouver',
    research: ['PubMed', 'Cochrane Library', 'Hrčak', 'Scopus', 'smjernice stručnih društava'],
    rules: [
      'IMRaD: rezultati se samo iznose, tumačenje ide u raspravu.',
      'Etičko povjerenstvo i privola ispitanika navode se u metodama; statistika s testom, razinom značajnosti i veličinom uzorka.',
    ],
  },
  tehnika: {
    id: 'tehnika',
    label: 'Tehnika i računarstvo',
    structure: {
      s: [S('Uvod', 'uvod'), S('Pregled područja', 'pregled_literature'), S('Rješenje', 'razrada'), S('Zaključak', 'zakljucak'), LIT],
      z: [S('Uvod', 'uvod'), S('Pregled područja', 'pregled_literature'), S('Rješenje', 'razrada'), S('Implementacija', 'razrada'), S('Evaluacija', 'analiza'), S('Zaključak', 'zakljucak'), LIT],
      d: [S('Uvod', 'uvod'), S('Pregled područja', 'pregled_literature'), S('Rješenje', 'razrada'), S('Implementacija', 'razrada'), S('Evaluacija', 'analiza'), S('Zaključak', 'zakljucak'), LIT],
    },
    defaultCitation: 'ieee',
    research: ['IEEE Xplore', 'ACM Digital Library', 'Scopus', 'arXiv', 'Hrčak', 'tehnička dokumentacija i norme'],
    rules: [
      'Slike i sheme imaju natpis i izvor; svaka je spomenuta u tekstu.',
      'Evaluacija se temelji na mjerenjima: postav, metrika, rezultat i usporedba s postojećim rješenjem.',
    ],
  },
  humanistika: {
    id: 'humanistika',
    label: 'Humanistika',
    structure: {
      s: [S('Uvod', 'uvod'), S('Razrada', 'razrada'), S('Zaključak', 'zakljucak'), LIT],
      z: [S('Uvod', 'uvod'), S('Teorijski i povijesni okvir', 'teorija'), S('Razrada', 'razrada'), S('Zaključak', 'zakljucak'), LIT],
      d: [S('Uvod', 'uvod'), S('Teorijski i povijesni okvir', 'teorija'), S('Razrada', 'razrada'), S('Zaključak', 'zakljucak'), LIT],
    },
    defaultCitation: 'chicago-notes',
    research: ['Hrčak', 'JSTOR', 'katalog NSK', 'arhivska i izvorna građa', 'Google Books (samo kao pokazivač)'],
    rules: [
      'Izvorna građa i primarni tekst citiraju se doslovno uz točan lokator; sekundarna literatura ih ne zamjenjuje.',
      'Fusnote: prvo puni oblik, zatim skraćeni; "ibid." samo uz neposredno prethodnu bilješku.',
    ],
  },
  prirodne: {
    id: 'prirodne',
    label: 'Prirodne znanosti',
    structure: {
      s: [S('Uvod', 'uvod'), S('Materijali i metode', 'metodologija'), S('Rezultati', 'rezultati'), S('Rasprava', 'rasprava'), S('Zaključak', 'zakljucak'), LIT],
      z: [S('Sažetak', 'sazetak'), S('Uvod', 'uvod'), S('Cilj rada', 'cilj'), S('Materijali i metode', 'metodologija'), S('Rezultati', 'rezultati'), S('Rasprava', 'rasprava'), S('Zaključak', 'zakljucak'), LIT],
      d: [S('Sažetak', 'sazetak'), S('Uvod', 'uvod'), S('Cilj rada', 'cilj'), S('Materijali i metode', 'metodologija'), S('Rezultati', 'rezultati'), S('Rasprava', 'rasprava'), S('Zaključak', 'zakljucak'), LIT],
    },
    defaultCitation: 'autor-godina',
    research: ['Web of Science', 'Scopus', 'Hrčak', 'Google Scholar (samo discovery)', 'specijalizirane baze podataka struke'],
    rules: [
      'IMRaD: metode toliko precizne da se pokus može ponoviti; rezultati bez tumačenja.',
      'Mjerne jedinice, mjerna nesigurnost i broj ponavljanja uz svaku izmjerenu veličinu.',
    ],
  },
  umjetnost: {
    id: 'umjetnost',
    label: 'Umjetnost i dizajn',
    structure: {
      s: [S('Uvod', 'uvod'), S('Kontekst', 'teorija'), S('Rad', 'razrada'), S('Zaključak', 'zakljucak'), LIT],
      z: [S('Uvod', 'uvod'), S('Kontekst', 'teorija'), S('Proces', 'razrada'), S('Rad', 'razrada'), S('Zaključak', 'zakljucak'), LIT],
      d: [S('Uvod', 'uvod'), S('Kontekst', 'teorija'), S('Proces', 'razrada'), S('Rad', 'razrada'), S('Zaključak', 'zakljucak'), LIT],
    },
    defaultCitation: 'chicago-author',
    research: ['katalog NSK', 'Hrčak', 'arhivi i muzejske zbirke', 'monografije i kataloži izložbi', 'JSTOR'],
    rules: [
      'Nastanak rada dokumentira se po koracima (skice, odluke, materijali) i ilustrira slikama s izvorom.',
      'Slike su označene autorom, godinom i izvorom; opis rada ne zamjenjuje argument.',
    ],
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
  tehnika: ['fer', 'ferit', 'fesb', 'fsb', 'riteh', 'grad', 'gradri', 'grafos', 'fgag', 'geof', 'foi', 'inf', 'fipu', 'ttf', 'simet', 'rgnf', 'sfsb', 'tfpu', 'teho', 'fpz', 'pfri', 'pfst', 'geoteh', 'cps', 'vsite', 'tfpu'],
  humanistika: ['ffzg', 'ffos', 'ffpu', 'ffri', 'ffst', 'ffrz', 'fhs', 'unizd', 'kbf', 'kbfdj', 'kbfst', 'mvi'],
  prirodne: ['pmf', 'pmfst', 'kemos', 'fizos', 'fizri', 'biolos', 'matematika', 'fpzpu', 'more', 'fkit', 'ktfst', 'pbf', 'agr', 'agromed', 'biotech', 'fazos', 'sumfak', 'ptfos', 'forenzika', 'kif', 'kifos', 'kifst', 'mathos', 'fpzpu'],
  umjetnost: ['alu', 'adu', 'apuri', 'muza', 'mapu', 'umas', 'uaos', 'grf'],
  drustvene: ['fpzg', 'erf', 'ufzg', 'ufri', 'foozos', 'foozpu', 'vkjs', 'vss'],
}

const MULTI_DISCIPLINE_UNITS = new Set(['unizd', 'unidu', 'unin', 'vuka', 'vub', 'mev', 'sois-ft', 'odhz', 'btho', 'vevu', 'vnt', 'vus', 'vuv', 'vguk', 'veleri', 'veleknin'])

const KEYWORDS: Array<[DisciplineId, RegExp]> = [
  ['medicina', /\b(medicin|biomedic|mef\b|zdravst|farmac|dentaln|stomatol|veterin|logoped|hks\b|sestrinst|fizioterap)/],
  ['pravo', /\b(pravn|pravo\b|prava\b|pf\b)/],
  ['ekonomija', /\b(ekonom|efzg\b|poslov|menadzment|management|financij|racunovod|marketing|turiz)/],
  ['tehnika', /\b(fer\b|tehni|racunar|strojar|gradjev|gradev|elektro|informatik|brodograd|geodez|promet|pomor|inzenjer)/],
  ['humanistika', /\b(filozof|ffzg\b|povijest|kroat|filolog|knjizevnost|jezik|teolo|bogoslov|etnolog|arheolog)/],
  ['prirodne', /\b(pmf\b|kemij|fizik|biolog|matemat|geolog|prirodoslov|prirodn|marikult|ekolog|agro|sumar|prehramb|biotehn|kineziolog)/],
  ['umjetnost', /\b(alu\b|akadem\w* (likovn|dramsk|muzick|primijenjen)|umjetnost|umjetnick|dizajn|arhitekt|likovn|glazb)/],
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
      if (UNIT_IDS[id].includes(unit)) return id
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
