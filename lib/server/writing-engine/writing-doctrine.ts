// Doktrina pisanja proze: ono što model mora znati prije prve rečenice nacrta, proširenja ili
// poboljšanja. Ide u brief (korisnička poruka), ne u system prompt: system je dio identiteta
// naplaćenog koraka (autopilot-run.ts). Server-only; vidi bundle-guard.test.ts.
//
// Izvor je katedra-pkg (f01e234), prenesen bez novih pravila:
// - pisanje.md §3 (ton, prazne fraze i šavovi, bez popisa u tekstu) i §3.0a (tablica konstrukcija);
// - stil_pipeline.md §1 i korak 1 (cijeli katalog tikova iz check_ai_style.py FRAZE), korak 2 (kohezija: repertoar veznika,
//   pragovi iz PRAGOVI, nit među odlomcima) i korak 3 (duljina rečenice uz koheziju);
// - check_ai_style.py ograde_na_1000_max 4.0 i savjet uz nju, zamke.md kvar 169;
// - stil_autora.md (apozicija među crticama, ograde koje autori brišu);
// - intake.md §0.7b (četiri oznake, bez ad hoc napomena u prozi);
// - razina.md (provjera: pojam definiran suprotno razini).
// Crtice prema glas_fpzg.md §7 (odluka vlasnika) su u lib/language/prompt-line.ts; navodnici
// ostaju ravni (odluka vlasnika, suprotno paketu). Pravila specifična za ustanovu dolaze iz
// sloja fakulteta (FacultyOverlay.writingRules, npr. glas_fpzg.md §1, §3, §5 i §6 za FPZG).
import { MARKERS } from '../../academic/markers'
import { distinctConnectivesMinFor } from '../../quality/style/ai-style'
import type { FacultyOverlay } from './faculties/types'
import { DATA_MARKER } from './no-data'

export const WRITING_DOCTRINE_HEADER = 'DOKTRINA PISANJA:'

const MARKER_LIST = [MARKERS.needsSource, MARKERS.checkPage, MARKERS.checkArticle, MARKERS.checkGazette].join(', ')

/**
 * Kohezija (stil_pipeline.md §1 i korak 2, check_ai_style.py PRAGOVI i VEZNICI): zabrana šavova bez zamjene daje "niz
 * nepovezanih tvrdnji". Prvi živi test (fpzg-populizam-2024): 6,6 do 10,5 veza na 1.000 riječi uz prag 15, malo
 * različitih veznika i dominantno "pa". Do granice ulaza od 60.000 znakova (odluka vlasnika 2026-12-12) redak je bio
 * sažet jer je svaki znak fiksnog briefa išao na račun najboljeg odlomka izvora; sada nosi cijelu uputu paketa s
 * pragovima. Pragove i dalje mjeri deterministička provjera stila, ne model.
 */
export const COHESION_RULE = 'Rečenice i odlomke veže stvaran odnos (jer, stoga, međutim, iako); nijedan veznik, ni "pa", ne prevladava.'

/** Pragovi kohezije iz check_ai_style.py PRAGOVI (kohezija_na_1000, razlicitih_veznika_min, udio_jednog_veznika_max). */
export const COHESION_THRESHOLDS = { perThousand: [15, 22], distinctMin: 20, singleMaxPerThousand: 2.5, paMaxPerThousand: 1.5, paMaxPerPart: 1, singleMaxPerPart: 3 } as const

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

/** Ritam iz provjere stila: sd duljine rečenice najmanje 8, rečenice od 35 riječi i dulje najviše 18 %, do 10 riječi najviše 15 %, najdulja 45. */
export const RHYTHM_THRESHOLDS = { sdMin: 8, longShareMax: 18, shortShareMax: 15, longestMax: 45, breakAbove: 40 } as const

/**
 * Repertoar veznih sredstava iz stil_pipeline.md korak 2 (isti kao check_ai_style.py VEZNICI), bez "doduše": ta riječ
 * je u ovoj doktrini zabranjena ograda (stil_autora.md, autori je brišu), pa je repertoar ne smije nuditi.
 */
export const COHESION_REPERTOIRE: readonly string[] = [
  'jer', 'budući da', 's obzirom na to da', 'zbog toga', 'zbog čega', 'stoga', 'tako da', 'pa', 'naime', 'utoliko',
  'upravo zato', 'prema tome', 'međutim', 'no', 'ipak', 'nasuprot tome', 's druge strane', 'za razliku od toga', 'premda',
  'iako', 'dok', 'umjesto toga', 'pritom', 'ujedno', 'istodobno', 'usto', 'zauzvrat', 'dakle', 'čime', 'doista', 'štoviše',
]

const [COHESION_LOW, COHESION_HIGH] = COHESION_THRESHOLDS.perThousand

/**
 * Cijela uputa kohezije s pragovima paketa (stil_pipeline.md korak 2, savjeti uz pragove u check_ai_style.py).
 * Pragovi paketa vrijede za poglavlje od oko 1.000 i više riječi; za kraći dio (potpoglavlje od 300 riječi) skaliraju
 * se s duljinom, jer 20 različitih veznih sredstava u 300 riječi nije ostvarivo. `words` je duljina dijela koji se piše.
 */
export function cohesionLines(words?: number): string[] {
  const known = typeof words === 'number' && words > 0
  const scaled = known && words < 1000
  const low = scaled ? Math.max(2, Math.ceil((words * COHESION_LOW) / 1000)) : COHESION_LOW
  const high = scaled ? Math.max(low + 1, Math.round((words * COHESION_HIGH) / 1000)) : COHESION_HIGH
  // Broj različitih veznih sredstava prati prag provjere stila za tu duljinu (20 tek od 3.000 riječi), ne strože od njega.
  const distinct = known ? distinctConnectivesMinFor(words) : COHESION_THRESHOLDS.distinctMin
  const single = scaled
    ? `nijedno ne ponavljaj više od ${COHESION_THRESHOLDS.singleMaxPerPart} puta u dijelu, a "pa" najviše ${COHESION_THRESHOLDS.paMaxPerPart} puta`
    : `nijedno ne prelazi oko ${String(COHESION_THRESHOLDS.singleMaxPerThousand).replace('.', ',')} na 1.000 riječi, a "pa" najviše oko ${String(COHESION_THRESHOLDS.paMaxPerThousand).replace('.', ',')} na 1.000 riječi (u kraćem dijelu ${COHESION_THRESHOLDS.paMaxPerPart} put)`
  const target = scaled
    ? `U ovom dijelu od oko ${words} riječi cilj je ${low} do ${high} veznih sredstava (to je ${COHESION_LOW} do ${COHESION_HIGH} na 1.000 riječi), najmanje ${distinct} različitih; 20 različitih traži tek poglavlje od 3.000 i više riječi`
    : known
      ? `Cilj je kohezija od ${COHESION_LOW} do ${COHESION_HIGH} na 1.000 riječi, s najmanje ${distinct} različitih veznih sredstava (${COHESION_THRESHOLDS.distinctMin} tek od 3.000 riječi)`
      : `Cilj je kohezija od ${COHESION_LOW} do ${COHESION_HIGH} na 1.000 riječi, s najmanje ${COHESION_THRESHOLDS.distinctMin} različitih veznih sredstava (za poglavlje od 3.000 i više riječi, kraći dio razmjerno manje)`
  return [
    `${COHESION_RULE} ${target}; ${single}.`,
    `Repertoar: ${COHESION_REPERTOIRE.join(', ')}.`,
    'Vezno sredstvo stoji samo gdje odnos postoji: "Naime," ili "Dakle," bez sadržaja i "utoliko" ili "nasuprot tome" bez dopusnog ili suprotnog odnosa prazni su šavovi kao "Nadalje".',
    'Barem polovica odlomaka u prvoj rečenici preuzima nit prethodnoga: ponovljenim ključnim pojmom, kontrastom ili posljedicom.',
    `Kohezija ne smije produljiti rečenice: medijan oko 20 do 24 riječi, nijedna iznad ${RHYTHM_THRESHOLDS.longestMax}; rečenicu dulju od ${RHYTHM_THRESHOLDS.breakAbove} riječi prelomi na prijelazu s tvrdnje na tvrdnju i vezno sredstvo premjesti na početak nove. Duljine variraj: rečenica od 35 i više riječi manje od ${RHYTHM_THRESHOLDS.longShareMax} %, od 10 i manje manje od ${RHYTHM_THRESHOLDS.shortShareMax} %.`,
  ]
}

export const COHESION_LINES: readonly string[] = cohesionLines()

export const WRITING_DOCTRINE_LINES: readonly string[] = [
  'Analitički ton, treće lice, precizni pojmovi; povezani odlomci, bez popisa s grafičkim oznakama.',
  'Bez praznih fraza ("kroz povijest", "u današnje vrijeme", "u suvremenom svijetu", "neupitno je da", "igra ključnu ulogu", "od iznimne je važnosti") i šavova "Nadalje", "Osim toga", "Također": zauzimaju mjesto veze, a ne nose je; vezu nosi pravi veznik.',
  'Bez tikova "Riječ je o", "Time se", "Iz toga proizlazi" ili "slijedi", "što upućuje na to da", "čime se objašnjava", "se očituje u", pokazne zamjenice s "je" i imenicom na početku rečenice ("Taj je nalaz"), "ne samo da ... nego i" više od dvaput i mehaničkog "Prvo ... Drugo ... Treće" kroz više poglavlja.',
  `Bez ograda "doduše", "svakako", "zapravo", "dakako". Odricanje (", a ne", "ne dokazuje", "nije dokaz") jednom gdje nosi (metodologija, prikaz, zaključak), najviše oko ${HEDGE_THRESHOLDS.per1000} na 1.000 riječi, a u dijelu do 1.000 riječi najviše ${HEDGE_THRESHOLDS.perPartMax}; nikad na kraju svakog odlomka; obrazloženje dizajna je ta jedna ograda; ograde koje traži mentor ostaju.`,
  ...COHESION_LINES,
  `Dvotočka samo uz nabrajanje ili definiciju, najviše ${COLON_THRESHOLDS.per100Sentences} na 100 rečenica (oko ${COLON_THRESHOLDS.per1000Words} na 1.000 riječi), u dijelu do 1.000 riječi ${COLON_THRESHOLDS.perPartMax}; ne broje se lokator "(Autor, godina: stranica)", ${DATA_MARKER} i "(u nastavku: ZR)", a "Istraživačko pitanje glasi:" je ta jedna dvotočka dijela. Iza nje samostalna rečenica: točka i nova rečenica.`,
  'Teza i istraživačko pitanje ostaju istim riječima i ne broje se u kvote veznika ("pa"), dvotočki i ograda.',
  `Isti početak rečenice (osobito "Ako se ..."), glagol uvođenja izvora ("navodi", "pokazuje") i "Iz toga proizlazi" najviše ${REPEAT_THRESHOLDS.per1000} na 1.000 riječi. Zamjene: "Kad", "Bude li", "U slučaju da" ili uvjet na kraju ("ako" nije zabranjen); "prema X (godina: str.)", "uočava", "izdvaja", "bilježi", "ocjenjuje" ili citat u zagradi; "stoga" ili vlastiti subjekt ("Taj ishod znači ...").`,
  'Bez apozicije između dviju crtica: zatvori nabrajanje i počni novu rečenicu.',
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
export function buildWritingDoctrine(overlay?: Pick<FacultyOverlay, 'writingRules'> | null, options: { words?: number; /** Dijalekt citira fusnotama. */ footnotes?: boolean; /** false: rad ne prikuplja podatke, pa oznake [PODATAK: ...] nema. */ dataMarker?: boolean; /** false: sažetak, bez oznaka izvora i podataka. */ sourceMarkers?: boolean } = {}): string {
  const base = options.words && options.words < 1000
    ? WRITING_DOCTRINE_LINES.flatMap((line) => (COHESION_LINES.includes(line) ? (line === COHESION_LINES[0] ? cohesionLines(options.words) : []) : [line]))
    : WRITING_DOCTRINE_LINES
  const adapted = base.map((line) => (options.footnotes ? footnoteDialect(line) : line)).map((line) => (options.dataMarker === false ? withoutDataMarker(line) : line)).map((line) => (options.sourceMarkers === false ? withoutSourceMarkers(line) : line))
  const lines = [WRITING_DOCTRINE_HEADER, ...adapted.map((line) => `- ${line}`)]
  if (overlay?.writingRules?.length) {
    lines.push('PISANJE NA USTANOVI:', ...overlay.writingRules.map((line) => `- ${line}`))
  }
  return lines.join('\n')
}
