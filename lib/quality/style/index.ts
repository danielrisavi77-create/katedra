// Deterministicke stilske provjere (RP5): cista funkcija nad tekstom rukopisa (markdown/txt), bez modela i mreze.
// Svaki nalaz ima razinu SIGNAL ili HARD po `prioriteti.md`. HARD nalaz je jedini razlog za `needs_revision` u autopilotu;
// SIGNAL ide u RUČNO PROVJERI i ne blokira predaju.

import { aiStyleFindings, measureAiStyle, type AiStyleMeasures } from './ai-style'
import { findMetaNotes, metaNoteFindings } from './meta-notes'
import { analyzeProseTraps, proseTrapFindings, type ProseTrapsResult } from './prose-traps'
import {
  measureRepetition, measureStyleHabits, repetitionFindings, styleHabitFindings,
  type RepetitionMeasures, type StyleHabitMeasures,
} from './repetition'
import { chaptersForAiStyle, chaptersForTraps, limitationParagraphs, loadMarkdown, withoutFixedMarkers, withoutFootnoteBodies, withoutSectionsWhere } from './text'
import { foldDiacritics } from '../../evidence/text'
import { sectionRole } from '../../academic/section-roles'
import { AUTHOR_YEAR_STYLES, type CitationStyle, type StyleFinding, type StyleLevel } from './types'

export interface StyleCheckOptions {
  /** Dijalekt citiranja. Zadano `autor-godina` (FPZG). Numericki i pravni dijalekt preskacu provjere e i f, otvoreno. */
  citationStyle?: CitationStyle
}

export interface StyleReport {
  findings: StyleFinding[]
  counts: Record<StyleLevel, number>
  /** Provjere koje nisu mogle raditi (npr. dijalekt citiranja bez porta); nikad se ne racunaju kao "proslo". */
  skipped: string[]
  measures: {
    aiStyle: AiStyleMeasures | null
    aiStyleChapters: AiStyleMeasures[]
    traps: ProseTrapsResult
    repetition: RepetitionMeasures | null
    habits: StyleHabitMeasures
  }
}

/** Dio koji nije hrvatska proza: engleski Summary i sažetak na jeziku studija. Hrvatski stil se na njih ne primjenjuje. */
export function isForeignLanguageSection(title: string): boolean {
  const role = sectionRole(title)
  return role === 'summary' || role === 'sazetak_strani'
}
const isLimitationTitle = (title: string): boolean => /\bogranicenj|\blimitations?\b/.test(foldDiacritics(title).toLowerCase())

export function checkStyle(fullText: string, options: StyleCheckOptions = {}): StyleReport {
  const text = withoutSectionsWhere(fullText, isForeignLanguageSection)
  const style: CitationStyle = options.citationStyle ?? 'autor-godina'
  const authorYear = (AUTHOR_YEAR_STYLES as readonly string[]).includes(style)
  const skipped: string[] = []
  if (!authorYear) skipped.push(`zamke e i f (jednokratna brojka, doseg uz citat): dijalekt "${style}" nije podržan`)

  // Fiksne oznake ([TREBA IZVOR], [PROVJERI STR.]) nisu rečenice ni riječi autora: mjere ritma, početaka i veznika ih izuzimaju
  // (inače "[treba izvor]" ispadne početak rečenice 76 puta). Mjerne funkcije ostaju paritetne s katedra-lite; izuzima ih ovaj ulaz.
  const measured = withoutFixedMarkers(text)
  // Popis literature nije proza: veznici, ograde i ritam na njemu ne znače ništa ("0 veznih sredstava" u Literaturi).
  const prose = withoutSectionsWhere(measured, (title) => sectionRole(title) === 'literatura')
  const { paragraphs } = loadMarkdown(prose)
  const limitation = limitationParagraphs(prose, isLimitationTitle)
  const aiWhole = paragraphs.length ? measureAiStyle(paragraphs, undefined, { hedgeParagraphs: paragraphs.filter((p) => !limitation.has(p)) }) : null
  const aiChapters = chaptersForAiStyle(prose)
  const aiChapterMeasures = aiChapters.length > 1
    ? aiChapters.map((c) => measureAiStyle(c.paragraphs, c.title, { hedgeParagraphs: isLimitationTitle(c.title) ? [] : c.paragraphs.filter((p) => !limitation.has(p)) }))
    : []
  const { chapters, cells } = chaptersForTraps(withoutFootnoteBodies(text))
  const traps = analyzeProseTraps(chapters, cells, { citations: authorYear })
  const repetition = measureRepetition(measured)
  const habits = measureStyleHabits(measured)

  const findings: StyleFinding[] = [
    ...(aiWhole ? aiStyleFindings(aiWhole) : []),
    ...aiChapterMeasures.flatMap((m) => aiStyleFindings(m, m.name, { part: true })),
    ...proseTrapFindings(traps),
    ...repetitionFindings(repetition),
    ...styleHabitFindings(habits),
    ...metaNoteFindings(findMetaNotes(chapters)),
  ]
  const counts: Record<StyleLevel, number> = { SIGNAL: 0, HARD: 0 }
  for (const f of findings) counts[f.level]++
  return {
    findings,
    counts,
    skipped,
    measures: { aiStyle: aiWhole, aiStyleChapters: aiChapterMeasures, traps, repetition, habits },
  }
}

export { aiStyleFindings, measureAiStyle, AI_STYLE_THRESHOLDS } from './ai-style'
export { analyzeProseTraps, proseTrapFindings, asideDashesIn, TRAP_THRESHOLDS } from './prose-traps'
export { measureRepetition, measureStyleHabits } from './repetition'
export { findMetaNotes, FIXED_MARKERS } from './meta-notes'
export type { StyleFinding, StyleLevel, StyleSeverity, StyleDimension, Chapter, CitationStyle } from './types'
