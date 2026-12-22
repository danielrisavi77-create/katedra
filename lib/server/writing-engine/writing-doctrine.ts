// Doktrina pisanja proze: ono što model mora znati prije prve rečenice nacrta, proširenja ili
// poboljšanja. Ide u brief (korisnička poruka), ne u system prompt: system je dio identiteta
// naplaćenog koraka (autopilot-run.ts). Server-only; vidi bundle-guard.test.ts.
//
// Izvor je katedra-pkg (f01e234), prenesen bez novih pravila:
// - pisanje.md §3 (ton, prazne fraze i šavovi, bez popisa u tekstu) i §3.0a (tablica konstrukcija);
// - stil_pipeline.md §1 i korak 1 (cijeli katalog tikova iz check_ai_style.py FRAZE), korak 2 (kohezija: repertoar veznika,
//   nit među odlomcima; kvote gustoće ostaju samo mjera, v. COHESION_THRESHOLDS) i korak 3 (duljina rečenice uz koheziju);
// - razina.json "rečenica", check_paragraphs.py i pisanje.md §5.1 kroz quality/style/rhythm.ts (ritam i odlomak);
// - check_ai_style.py ograde_na_1000_max 4.0 i savjet uz nju, zamke.md kvar 169;
// - stil_autora.md (apozicija među crticama, ograde koje autori brišu);
// - intake.md §0.7b (četiri oznake, bez ad hoc napomena u prozi);
// - razina.md (provjera: pojam definiran suprotno razini).
// Crtice prema glas_fpzg.md §7 (odluka vlasnika) su u lib/language/prompt-line.ts; navodnici
// ostaju ravni (odluka vlasnika, suprotno paketu). Pravila specifična za ustanovu dolaze iz
// sloja fakulteta (FacultyOverlay.writingRules, npr. glas_fpzg.md §1, §3, §5 i §6 za FPZG).
import { MARKERS } from '../../academic/markers'
import { authorMedian, authorStyleLine, type AuthorStyle } from '../../quality/style/author-style'
import { medianTarget, PARAGRAPH_THRESHOLDS, roleRhythm, type RhythmContext } from '../../quality/style/rhythm'
import type { FacultyOverlay } from './faculties/types'
import { DATA_MARKER } from './no-data'

export const WRITING_DOCTRINE_HEADER = 'DOKTRINA PISANJA:'

const MARKER_LIST = [MARKERS.needsSource, MARKERS.checkPage, MARKERS.checkArticle, MARKERS.checkGazette].join(', ')

/** Kohezija (stil_pipeline.md korak 2): zabrana šavova bez zamjene daje "niz nepovezanih tvrdnji", pa pravilo traži odnos, ne broj. */
export const COHESION_RULE = 'Rečenice i odlomke veže stvaran odnos, a ne vezna riječ: nijedno vezno sredstvo ne prevladava.'

/**
 * Zašto ovdje nema ni kvote ni popisa veznika. Najprije je uputa tražila gustoću (15 do 22 na 1.000 riječi), pa je pisac punio
 * "jer" i "pa". Zatim je ograničila baš njih i nabrojila zamjene, pa su prevladale zamjene: u četiri probna rada (2026-12-22)
 * "budući da" 1,9 do 3,0, "dok" 2,2 do 3,2 i "zbog čega" 1,4 do 2,6 na 1.000 riječi, a "jer" ispod 0,3. Svaka imenovana riječ
 * postane predložak. Zato uputa imenuje sredstva po vrsti (građa rečenice) i jedno pravilo razmaka za sva; provjera stila
 * (AI_STYLE_THRESHOLDS.singleConnectiveMaxPer1000) i dalje mjeri svako pojedinačno.
 */
export const COHESION_MEANS: readonly string[] = ['odnosna rečenica', 'prijedložni ili glagolski imenski izraz', 'glagolski prilog', 'ponovljen ključni pojam na početku iduće rečenice', 'dva dijela rečenice odvojena točkom sa zarezom']

/**
 * Prag dvotočke u provjeri stila (lib/quality/style): dvotocka-na-recenice 4 na 100 rečenica (repetition.ts) i prose-traps 3 na
 * 1.000 riječi uz najmanje 4 dvotočke (TRAP_THRESHOLDS). Uz medijan od 20 do 24 riječi to je oko 45 rečenica na 1.000 riječi,
 * pa su 4 na 100 rečenica oko 2 na 1.000 riječi: strože pravilo je mjerodavno, i u uputi stoji samo ono (prije je pisalo "oko 3").
 */
export const COLON_THRESHOLDS = { per100Sentences: 4, per1000Words: 2, perPartMax: 1 } as const

/**
 * Ponavljanja koja provjera stila (ai-style.ts) mjeri po poglavlju od oko 3.000 riječi: isti početak rečenice najviše 3,
 * isti glagol uvođenja izvora najviše 4, tik-fraza ("Iz toga proizlazi") najviše 1. Uputa to svodi na 1 na 1.000 riječi
 * (u dijelu do 1.000 riječi jednom), što je strože i ostvarivo bez brojanja kroz dijelove.
 */
export const REPEAT_THRESHOLDS = { startPerChapter: 3, verbPerChapter: 4, phrasePerChapter: 1, per1000: 1 } as const

/** Ograde (", a ne", "ne dokazuje") iz provjere stila: hedgesPer1000Max 4,0; u kratkom dijelu to je jedna ograda (dvije u 300 riječi su 6,7 na 1.000). */
export const HEDGE_THRESHOLDS = { per1000: 4, perPartMax: 1 } as const

/** Ritam iz provjere stila: nijedna rečenica iznad 45 riječi; udjele i sd mjeri provjera, jer ih pisac u jednom dijelu ne može brojiti. */
export const RHYTHM_THRESHOLDS = { longestMax: 45, complex: [28, 40], short: 10, merge: 16 } as const

export interface DoctrineRhythm extends RhythmContext { authorStyle?: AuthorStyle | null }

/**
 * Raspon medijana u uputi: donja granica provjere (20) i kad struka dopušta kraće. Pisac redovito ostaje ispod cilja (uz "18 do
 * 22" probni radovi imali su medijan 17 i 19), pa uputa ne nudi raspon koji provjera prijavljuje kao prekratak.
 */
export function promptMedian(rhythm: DoctrineRhythm = {}): readonly [number, number] {
  const [lo, hi] = medianTarget(rhythm)
  const floor = medianTarget()[0]
  return [Math.max(floor, lo), Math.max(medianTarget()[1], hi)]
}

/** Kohezija, ritam i odlomak za dio vrste rada, struke i uloge (rhythm.ts). */
export function cohesionLines(rhythm: DoctrineRhythm = {}): string[] {
  const T = RHYTHM_THRESHOLDS
  const own = authorMedian(rhythm.authorStyle)
  const [lo, hi] = promptMedian(rhythm)
  const median = own ? `oko ${own} riječi (kao u studentovu tekstu)` : `${lo} do ${hi} riječi`
  const role = roleRhythm(rhythm.role)
  const style = authorStyleLine(rhythm.authorStyle)
  return [
    `${COHESION_RULE} Vezu najprije nosi građa rečenice (${COHESION_MEANS.join(', ')}); veznik stoji samo ondje gdje bi čitatelj bez njega krivo shvatio odnos.`,
    'Isto vezno sredstvo, bilo koje, ne ponavlja se u istom ni u susjednom odlomku. Kad se ponovi, ne traži mu zamjenu s istim značenjem, nego preoblikuj rečenicu tako da ga ne treba.',
    'Barem polovica odlomaka u prvoj rečenici preuzima nit prethodnoga: ponovljenim ključnim pojmom, kontrastom ili posljedicom.',
    `Ritam: medijan rečenice ${median}, a duljine izmjenjuj. Uobičajena rečenica uz tvrdnju nosi i njezin opseg, uvjet, razlog ili izvor podatka; u većini odlomaka jedna složena ima ${T.complex[0]} do ${T.complex[1]} riječi, a nijedna više od ${T.longestMax}. Kratka (do ${T.short}) samo je naglasak, najviše jedna u odlomku.${role ? ` U ovom dijelu: ${role}.` : ''}`,
    `Prije predaje prođi svaki odlomak: dvije susjedne rečenice kraće od ${T.merge} riječi koje govore o istom spoji u jednu, tako da druga postane dio prve, i provjeri počinju li tri rečenice zaredom istim obrascem (subjekt pa glagol).`,
    `Odlomak ima 4 do 8 rečenica (oko ${PARAGRAPH_THRESHOLDS.words[0]} do ${PARAGRAPH_THRESHOLDS.words[1]} riječi), prema sadržaju, neujednačeno; kraći spoji sa susjednim istog poteza. Pravilo ustanove ima prednost.`,
    ...(style ? [style] : []),
  ]
}

export const COHESION_LINES: readonly string[] = cohesionLines()

export const WRITING_DOCTRINE_LINES: readonly string[] = [
  'Analitički ton, treće lice, precizni pojmovi; povezani odlomci, bez popisa s grafičkim oznakama.',
  'Bez praznih fraza ("kroz povijest", "u današnje vrijeme", "u suvremenom svijetu", "neupitno je da", "igra ključnu ulogu", "od iznimne je važnosti") i šavova "Nadalje", "Osim toga", "Također": zauzimaju mjesto veze, a ne nose je.',
  'Bez tikova "Riječ je o", "Time se", "Iz toga proizlazi" ili "slijedi", "što upućuje na to da", "čime se objašnjava", "se očituje u", pokazne zamjenice s "je" i imenicom na početku rečenice ("Taj je nalaz"), "ne samo da ... nego i" više od dvaput i mehaničkog "Prvo ... Drugo ... Treće" kroz više poglavlja.',
  `Bez ograda "doduše", "svakako", "zapravo", "dakako". Odricanje (", a ne", "ne dokazuje", "nije dokaz") jednom gdje nosi (metodologija, prikaz, zaključak), najviše oko ${HEDGE_THRESHOLDS.per1000} na 1.000 riječi, a u dijelu do 1.000 riječi najviše ${HEDGE_THRESHOLDS.perPartMax}; nikad na kraju svakog odlomka; obrazloženje dizajna je ta jedna ograda; ograde koje traži mentor ostaju.`,
  ...COHESION_LINES,
  `Dvotočka samo uz nabrajanje ili definiciju, najviše ${COLON_THRESHOLDS.per100Sentences} na 100 rečenica (oko ${COLON_THRESHOLDS.per1000Words} na 1.000 riječi), u dijelu do 1.000 riječi ${COLON_THRESHOLDS.perPartMax}; ne broje se lokator "(Autor, godina: stranica)", ${DATA_MARKER} i "(u nastavku: ZR)", a "Istraživačko pitanje glasi:" je ta jedna dvotočka dijela. Razrada ide u zavisnu ili novu rečenicu, bez dvotočke.`,
  'Teza i istraživačko pitanje ostaju istim riječima i ne broje se u granice dvotočki i ograda.',
  `Isti početak rečenice (osobito "Ako se ..."), glagol uvođenja izvora ("navodi", "pokazuje") i "Iz toga proizlazi" najviše ${REPEAT_THRESHOLDS.per1000} na 1.000 riječi. Zamjene: "Kad", "Bude li", "U slučaju da" ili uvjet na kraju ("ako" nije zabranjen); "prema X (godina: str.)", "uočava", "izdvaja", "bilježi", "ocjenjuje" ili citat u zagradi; "stoga" ili vlastiti subjekt ("Taj ishod znači ...").`,
  'Bez apozicije između dviju crtica: nabrajanje zatvori i nastavi zavisnom ili novom rečenicom.',
  `U prozi nema napomena studentu ("Napomena za studenta"); samo četiri oznake izvora (${MARKER_LIST}) i jedna za podatke koje student tek prikuplja (${DATA_MARKER}), doslovno.`,
  'Ne definiraj suprotno razini: poznat pojam ne objašnjavaj, uži ne pretpostavljaj.',
]

/** Doktrina govori o citatu u zagradi (autor-godina); u fusnotnom dijalektu isti savjeti upućuju na fusnotu. */
function footnoteDialect(line: string): string {
  return line
    .replace('ne broje se lokator "(Autor, godina: stranica)", ', 'ne broje se tekst fusnote, ')
    .replace('"prema X (godina: str.)"', '"prema X" uz fusnotu')
    .replace('ili citat u zagradi', 'ili samo fusnota uz tvrdnju')
}

/** Sažetak ne nosi oznake (writing-brief OZNAKE), pa ih doktrina ne smije nuditi. */
const withoutSourceMarkers = (line: string): string => line.replace(/; samo četiri oznake izvora .*$/, '.')

/** Bez oznake za podatke (pravni dogmatski rad ništa ne prikuplja). */
function withoutDataMarker(line: string): string {
  return line
    .replace(` i jedna za podatke koje student tek prikuplja (${DATA_MARKER}), doslovno.`, ', doslovno.')
    .replace(`, ${DATA_MARKER} i "(u nastavku: ZR)"`, ' i "(u nastavku: ZR)"')
}

/** Blok doktrine za brief pisanja; sloj fakulteta dodaje svoja pravila proze. */
export function buildWritingDoctrine(overlay?: Pick<FacultyOverlay, 'writingRules'> | null, options: { words?: number; /** Dijalekt citira fusnotama. */ footnotes?: boolean; /** false: rad ne prikuplja podatke, pa oznake [PODATAK: ...] nema. */ dataMarker?: boolean; /** false: sažetak, bez oznaka izvora i podataka. */ sourceMarkers?: boolean; /** Vrsta rada, struka, uloga dijela i studentov stil. */ rhythm?: DoctrineRhythm } = {}): string {
  const base = WRITING_DOCTRINE_LINES.flatMap((line) => (COHESION_LINES.includes(line) ? (line === COHESION_LINES[0] ? cohesionLines(options.rhythm) : []) : [line]))
  const adapted = base.map((line) => (options.footnotes ? footnoteDialect(line) : line)).map((line) => (options.dataMarker === false ? withoutDataMarker(line) : line)).map((line) => (options.sourceMarkers === false ? withoutSourceMarkers(line) : line))
  const lines = [WRITING_DOCTRINE_HEADER, ...adapted.map((line) => `- ${line}`)]
  if (overlay?.writingRules?.length) {
    lines.push('PISANJE NA USTANOVI:', ...overlay.writingRules.map((line) => `- ${line}`))
  }
  return lines.join('\n')
}
