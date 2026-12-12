// Operacionalne definicije kriterija suca (judge.ts i slijepa parna usporedba obranjeni/pairwise.ts).
// Prije ovoga sudac je dobivao samo imena kriterija ("markers", "fillers") i pogađao što znače: u prvom živom
// testu (fpzg-populizam-2024) "markers" je pročitao kao "neriješene oznake i rubne napomene", a "Pritom" kao
// popunjalicu. Definicije su prenesene iz katedra-pkg (katedra-lite), bez novih pravila; uz svaku stoji izvor.
// Granica Lekte: nijedan kriterij ne ocjenjuje formu dokumenta ni citatnu i bibliografsku mehaniku.
import { RUBRIC_DIMENSIONS, type RubricDimension } from './rubric'

/**
 * Sadržajni kriteriji koje paketna rubrika ima (rubrika.json: doprinos, izvori, metodologija), a deterministička
 * rubrika ih ne može izbrojati. Odgovor na istraživačko pitanje nosi `conclusionAnswers` (rubrika.json teza:
 * "zaključak odgovara na istraživačko pitanje"), pa nije zaseban kriterij.
 */
export const CONTENT_CRITERIA = ['argument', 'sourceUse', 'methodologyFit'] as const
export type ContentCriterion = typeof CONTENT_CRITERIA[number]
export type JudgeCriterion = RubricDimension | ContentCriterion

/** Svi kriteriji suca: brojive dimenzije rubrike i sadržajni kriteriji paketa. */
export const JUDGE_CRITERIA: readonly JudgeCriterion[] = [...RUBRIC_DIMENSIONS, ...CONTENT_CRITERIA]

export interface CriterionDefinition {
  naziv: string
  /** Što se gleda. */
  gleda: string
  /** Što je bolje. */
  bolje: string
  /** Izvor u katedra-pkg (za trag; sucu se ne šalje). */
  izvor: string
}

export const CRITERION_DEFINITIONS: Record<JudgeCriterion, CriterionDefinition> = {
  thesis: {
    naziv: 'Teza',
    gleda: 'postoji li u uvodu obranjiva tvrdnja, a ne samo najava sadržaja ili cilj. Test: može li se s tezom ne složiti? "Pandemija je utjecala na turoperatore" nije teza.',
    bolje: 'rukopis s izrečenom tezom s kojom se može ne složiti i koja se provlači kroz poglavlja.',
    izvor: 'rubrika.json teza; check_argument.py dimenzija 1; pisanje.md §4',
  },
  introElements: {
    naziv: 'Elementi uvoda',
    gleda: 'ima li uvod sve elemente: kontekst i relevantnost, istraživačko pitanje, cilj, tezu i kratki pregled strukture poglavlja.',
    bolje: 'uvod u kojem je svaki element izrečen izrijekom; element koji nedostaje je nedostatak, ne stvar stila.',
    izvor: 'pisanje.md §1.4',
  },
  conclusionAnswers: {
    naziv: 'Zaključak odgovara na istraživačko pitanje',
    gleda: 'daje li zaključak izravan odgovor na istraživačko pitanje iz uvoda, istim pojmovima kojima je postavljeno, uz sažetak nalaza i implikacije. Zaključak koji samo ponavlja raspravu ili najavljuje da će odgovor dati nije odgovor.',
    bolje: 'zaključak koji izrijekom odgovara na pitanje i zatvara krug s tezom.',
    izvor: 'rubrika.json teza; pisanje.md §1.4; rasprava.md §6',
  },
  markers: {
    naziv: 'Neriješene oznake',
    gleda: 'oznake [TREBA IZVOR], [PROVJERI STR.], [PROVJERI ČL.] i [PROVJERI NN BR.] te ad hoc napomene studentu koje treba razriješiti prije predaje, na 1.000 riječi. Oznaka je pošteno označena praznina umjesto izmišljanja, ali rad s njom nije spreman za predaju.',
    bolje: 'rukopis s manje neriješenih oznaka na 1.000 riječi. Izmišljena potpora umjesto oznake ovdje se ne nagrađuje; nju ocjenjuje sourceUse.',
    izvor: 'intake.md §0.7b; predaja.md (RUČNO PROVJERI)',
  },
  citationDensity: {
    naziv: 'Gustoća citata',
    gleda: 'koliko citata nosi tijelo rada (uvod uključen, bez popisa literature) na 1.000 riječi i stoji li ijedno poglavlje razrade bez ijednog citata. Zaključak bez citata nije nedostatak: ondje se ne uvode novi izvori.',
    bolje: 'rukopis u kojem tvrdnje koje traže potkrjepu imaju citat i nijedno poglavlje razrade ne stoji samo na autorovu autoritetu. Više citata nije bolje samo po sebi.',
    izvor: 'check_argument.py dimenzija 7 (citatna gustoća); pisanje.md §1.3 točka 4',
  },
  sourceConsistency: {
    naziv: 'Usklađenost citata i popisa izvora',
    gleda: 'je li svaki izvor s popisa citiran barem jednom i ima li svaki citat u tekstu svoj izvor na popisu. Oblik navoda, stranice i bibliografska mehanika nisu dio ovog kriterija (to provjerava Lekta).',
    bolje: 'rukopis bez citata kojima izvora nema na popisu i bez izvora na popisu koji se u tekstu ne citiraju.',
    izvor: 'rubrika.json izvori, kako_rucno (verify_sources.py --pokrivenost)',
  },
  sectionWords: {
    naziv: 'Opseg i proporcije dijelova',
    gleda: 'je li raspodjela riječi razmjerna ulozi dijelova (razrada nosi rad, uvod i zaključak su kraći) i proizlazi li duljina iz sadržaja, a ne iz punjenja. Raspon profila ne vidiš; ocjenjuješ razmjer.',
    bolje: 'rukopis čiji dijelovi imaju opseg koji njihova uloga traži; dio napuhan ponavljanjem ili gotovo prazan dio je nedostatak.',
    izvor: 'check_argument.py dimenzija 4 (proporcije); stil_pipeline.md §5',
  },
  repetition: {
    naziv: 'Ponavljanje',
    gleda: 'ponavljaju li se iste tvrdnje, nalazi ili formulacije u više poglavlja, isti početak rečenice više od 3 puta u poglavlju i isti glagol atribucije ("navodi... navodi...") više od 4 puta u poglavlju.',
    bolje: 'rukopis koji tvrdnju iznosi jednom, ondje gdje nosi, i kasnije se na nju samo poziva.',
    izvor: 'check_ai_style.py PRAGOVI (isti_pocetak_max, isti_glagol_atribucije_max); rasprava.md §6',
  },
  sentenceVariance: {
    naziv: 'Ritam rečenica',
    gleda: 'raspodjelu duljine rečenica: medijan 20 do 24 riječi, standardna devijacija barem 8, najdulja do 45 riječi, rečenica od 35 i više riječi najviše 18 posto, rečenica do 10 riječi najviše 15 posto.',
    bolje: 'rukopis bliži tim pragovima: ni staccato ni zadihan, bez kalupa jednake duljine.',
    izvor: 'stil_pipeline.md §1; check_ai_style.py PRAGOVI',
  },
  paragraphLength: {
    naziv: 'Odlomci',
    gleda: 'nosi li odlomak jednu ideju s tematskom rečenicom i prijelazom, je li dug barem oko 5 i najviše oko 12 redaka te prevladava li jedna duljina (više od 25 posto odlomaka iste duljine je kalup).',
    bolje: 'rukopis s odlomcima jedne ideje čija duljina slijedi sadržaj i raspršena je preko više duljina.',
    izvor: 'pisanje.md §1.3; stil_pipeline.md §1 i §5 (check_paragraphs.py)',
  },
  fillers: {
    naziv: 'Prazne fraze i šavovi',
    gleda: 'prazne fraze ("kroz povijest", "u današnje vrijeme", "neupitno je da", "igra ključnu ulogu"), prazne šavove na početku rečenice ("Nadalje", "Osim toga", "Također") i tikove ("Riječ je o", "Time se", "Iz toga proizlazi", "što upućuje na to da"), na 1.000 riječi. Pravi logički veznici (jer, stoga, međutim, iako, pritom, dakle) nisu popunjalice.',
    bolje: 'rukopis s manje praznih fraza, šavova i tikova na 1.000 riječi.',
    izvor: 'pisanje.md §3; check_ai_style.py FRAZE i VEZNICI; stil_pipeline.md korak 1',
  },
  argument: {
    naziv: 'Vlastiti doprinos i argumentacija',
    gleda: 'razvija li se argument ili se nižu informacije, i ima li rad vlastitu interpretaciju, izračun ili tablicu, ili samo prepričava izvore. Teorijski i pravni radovi po naravi imaju više opisnih odlomaka, pa se deskriptivnost ondje čita blaže.',
    bolje: 'rukopis koji iz građe izvodi vlastitu, obrazloženu tvrdnju.',
    izvor: 'rubrika.json doprinos; check_argument.py dimenzije 5 i 6; pisanje.md §4',
  },
  sourceUse: {
    naziv: 'Izvori i dokazna potpora',
    gleda: 'kako rad koristi izvore u tekstu: je li tvrdnja pripisana izvoru, objašnjena i kontekstualizirana, a ne samo iznesena, i iznosi li se neslaganje ili proturječje u literaturi umjesto da se prešuti. Sadržaj izvora ne vidiš: ne procjenjuj podupire li izvor doista tvrdnju (to radi provjera citata nad građom izvora).',
    bolje: 'rukopis u kojem izvori nose argument, a ne samo stoje uz rečenice. Činjenična tvrdnja bez ikakve potpore teži je nedostatak od poštene oznake [TREBA IZVOR].',
    // Sudac vidi samo rukopise, ne građu izvora (pregled PR-a #122): potporu izvora mjeri provjera citata, ne sudac.
    izvor: 'rubrika.json izvori; pisanje_dokazi.md §2.1; pisanje.md §4',
  },
  methodologyFit: {
    naziv: 'Metodologija i primjerenost pitanju',
    gleda: 'obrazlaže li rad izbor dizajna (i zašto ne drugog), uzorak ili građu, operacionalizaciju i ograničenja metode; teorijski rad umjesto toga korpus, postupak čitanja i granice korpusa. Može li taj dizajn odgovoriti na istraživačko pitanje?',
    bolje: 'rukopis čija metoda odgovara pitanju i kaže što ne može pokazati.',
    izvor: 'rubrika.json metodologija; metodologija.md §1, §2, §7 i §8',
  },
}

export function isJudgeCriterion(value: unknown): value is JudgeCriterion {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(CRITERION_DEFINITIONS, value)
}

/** Redak po kriteriju za uputu sucu: ime, što se gleda i što je bolje. */
export function criteriaDefinitionLines(criteria: readonly JudgeCriterion[]): string[] {
  return criteria.map((criterion) => {
    const d = CRITERION_DEFINITIONS[criterion]
    return `- ${criterion} (${d.naziv}): gleda se ${d.gleda} Bolje je: ${d.bolje}`
  })
}

/** Tekst rukopisa kako ga sudac vidi: naslov dijela kao "## Naslov", pa tekst. */
export function renderForJudge(manuscript: { sections: ReadonlyArray<{ title: string; text: string }> }): string {
  return manuscript.sections.map((section) => `## ${section.title}\n\n${section.text}`).join('\n\n')
}

/** Normalizirani korpus za provjeru doslovnih citata suca (naslovi uključeni jer ih sudac vidi). */
export function judgeCorpus(manuscript: { sections: ReadonlyArray<{ title: string; text: string }> }): string {
  return renderForJudge(manuscript).replace(/\s+/g, ' ').trim().toLowerCase()
}
