// Ritam po vrsti rada, struci i ulozi dijela, te geometrija odlomaka. Isti brojevi služe uputi pisanja (writing-doctrine.ts)
// i provjeri stila (index.ts), pa se ne razilaze. Sve je SIGNAL.
//
// Izvori:
// - osnovni raspon medijana 20 do 24: stil_pipeline.md §1 (PRAGOVI u check_ai_style.py);
// - vrsta rada: razina.json, polje "rečenica" (seminarski pri donjoj granici, završni srednje, poslijediplomski gusto);
// - struka: vlastito mjerenje 2026-12-22 na 11 hrvatskih članaka s Hrčka iz 2016. do 2020. (medicina i sestrinstvo 18 i 21,
//   vode 20, matematika 15 i 19, ekonomija i veleučilišni zbornik 21 i 25, humanističke i geografija 20 do 37). Uzorak je
//   malen i nisu obranjeni radovi (repozitoriji automatskom dohvatu PDF-a vraćaju 418), pa struka granicu samo ŠIRI;
// - uloga dijela: bez mjerenja, izvedeno iz protokola dijelova (rasprava.md §2, pisanje.md §1.4), pa je samo savjet u uputi;
// - odlomci: check_paragraphs.py (5 do 12 redaka, 92 znaka po retku, najveći udio jedne duljine 25 %) i pisanje.md §5.1
//   (odlomak od 1 do 3 rečenice spaja se sa susjednim).
import type { DisciplineId } from '../../academic/disciplines'
import type { SectionRole } from '../../academic/section-roles'
import type { LegacyWorkType } from '../../manuscript/types'
import { sentences } from './text'
import type { StyleFinding } from './types'

export interface RhythmContext { workType?: LegacyWorkType; discipline?: DisciplineId; role?: SectionRole }

/** Cilj medijana duljine rečenice za pisanje, u riječima. */
const MEDIAN_BY_WORK: Record<LegacyWorkType, readonly [number, number]> = { s: [20, 22], z: [20, 24], d: [20, 24], p: [22, 24], r: [22, 24] }
/** Struke čiji objavljeni tekstovi imaju kraće odnosno dulje rečenice od raspona paketa. */
const SHORTER: ReadonlySet<DisciplineId> = new Set(['medicina', 'prirodne', 'tehnika'])
const LONGER: ReadonlySet<DisciplineId> = new Set(['humanistika'])

export function medianTarget({ workType, discipline }: RhythmContext = {}): readonly [number, number] {
  const [lo, hi] = workType ? MEDIAN_BY_WORK[workType] : [20, 24]
  if (discipline && SHORTER.has(discipline)) return [18, 22]
  if (discipline && LONGER.has(discipline)) return [lo, 28]
  return [lo, hi]
}

/** Raspon koji provjera prihvaća: nikad stroži od paketa (20 do 24), samo širi gdje struka to pokazuje. */
export function medianAccepted(context: RhythmContext = {}): readonly [number, number] {
  const [lo, hi] = medianTarget(context)
  return [Math.min(20, lo), Math.max(24, hi)]
}

/** Kako se duljina raspoređuje u dijelu te uloge; prazno kad uloga ništa ne mijenja. */
export function roleRhythm(role?: SectionRole): string {
  switch (role) {
    case 'metodologija': case 'rezultati': return 'postupak ili nalaz kraćom rečenicom, obrazloženje duljom'
    case 'teorija': case 'pregled_literature': return 'dulja rečenica suprotstavlja stajališta ili veže pojam s mjerilom, kraća ih presuđuje'
    case 'analiza': case 'rasprava': case 'razrada': return 'nalaz kraće, mehanizam i uvjet duljom rečenicom'
    case 'uvod': case 'cilj': case 'zakljucak': return 'pitanje i odgovor izravno, obrazloženje duljom rečenicom'
    default: return ''
  }
}

export const PARAGRAPH_THRESHOLDS = {
  /** check_paragraphs.py: 5 do 12 redaka po 92 znaka; hrvatska riječ s razmakom oko 7 znakova. */
  words: [65, 160] as const,
  charsPerLine: 92,
  sameLineCountMaxShare: 0.25,
  /** Ispod ovog broja odlomaka udjeli ne znače ništa. */
  minParagraphs: 8,
  uniformMinParagraphs: 20,
  shortSentences: 3,
  shortShareMax: 0.4,
} as const

export interface ParagraphMeasures {
  paragraphs: number
  /** Udio odlomaka od 1 do 3 rečenice. */
  shortShare: number
  /** Najveći udio jedne duljine (procijenjeni retci). */
  sameLengthShare: number
  sameLengthLines: number
}

export function measureParagraphs(paragraphs: readonly string[]): ParagraphMeasures {
  const T = PARAGRAPH_THRESHOLDS
  const lines = new Map<number, number>()
  let short = 0
  for (const paragraph of paragraphs) {
    if (sentences(paragraph).length <= T.shortSentences) short++
    const n = Math.ceil(paragraph.length / T.charsPerLine)
    lines.set(n, (lines.get(n) ?? 0) + 1)
  }
  const top = [...lines.entries()].sort((a, b) => b[1] - a[1])[0] ?? [0, 0]
  const total = paragraphs.length || 1
  return { paragraphs: paragraphs.length, shortShare: short / total, sameLengthShare: top[1] / total, sameLengthLines: top[0] }
}

export function paragraphFindings(m: ParagraphMeasures): StyleFinding[] {
  const T = PARAGRAPH_THRESHOLDS
  const out: StyleFinding[] = []
  const pct = (share: number) => `${Math.round(share * 100)} %`
  const add = (id: string, message: string, advice: string, measured: number, threshold: number) =>
    out.push({ id, dimension: 'ritam', level: 'SIGNAL', severity: 'upozorenje', message, advice, measured, threshold })
  if (m.paragraphs >= T.minParagraphs && m.shortShare > T.shortShareMax) {
    add('odlomci-kratki', `odlomaka od 1 do 3 rečenice: ${pct(m.shortShare)} (prag ${pct(T.shortShareMax)})`,
      'Spoji odlomak sa susjednim koji izvodi isti misaoni potez; nikad preko naslova ni natpisa prikaza.', Math.round(m.shortShare * 1000) / 1000, T.shortShareMax)
  }
  if (m.paragraphs >= T.uniformMinParagraphs && m.sameLengthShare > T.sameLineCountMaxShare) {
    add('odlomci-jednaki', `${pct(m.sameLengthShare)} odlomaka ima oko ${m.sameLengthLines} redaka (procjena, prag ${pct(T.sameLineCountMaxShare)})`,
      'Duljina proizlazi iz sadržaja: jedna tvrdnja s obrazloženjem traži kraći odlomak, niz dokaza dulji.', Math.round(m.sameLengthShare * 1000) / 1000, T.sameLineCountMaxShare)
  }
  return out
}
