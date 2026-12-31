// Deterministicke stilske provjere (RP5): cista funkcija nad tekstom rukopisa (markdown/txt), bez modela i mreze.
// Svaki nalaz ima razinu SIGNAL ili HARD po `prioriteti.md`. HARD nalaz je jedini razlog za `needs_revision` u autopilotu;
// SIGNAL ide u RUČNO PROVJERI i ne blokira predaju.

import { repeatedShare } from './repeated-share'
import { AI_STYLE_THRESHOLDS, aiStyleFindings, measureAiStyle, type AiStyleMeasures } from './ai-style'
import { findMetaNotes, metaNoteFindings } from './meta-notes'
import { analyzeProseTraps, proseTrapFindings, type ProseTrapsResult } from './prose-traps'
import {
  measureRepetition, measureStyleHabits, repetitionFindings, styleHabitFindings,
  type RepetitionMeasures, type StyleHabitMeasures,
} from './repetition'
import { measureParagraphs, medianAccepted, paragraphFindings, type ParagraphMeasures, type RhythmContext } from './rhythm'
import { chaptersForAiStyle, chaptersForTraps, isDisplayLine, limitationParagraphs, loadMarkdown, withoutFixedMarkers, withoutFootnoteBodies, withoutSectionsWhere } from './text'
import { maskCitations } from './citation-refs'
import { foldDiacritics } from '../../evidence/text'
import { sectionRole } from '../../academic/section-roles'
import { AUTHOR_YEAR_STYLES, type CitationStyle, type StyleFinding, type StyleLevel } from './types'

export interface StyleCheckOptions {
  /** Dijalekt citiranja. Zadano `autor-godina` (FPZG). Numericki i pravni dijalekt preskacu provjere e i f, otvoreno. */
  citationStyle?: CitationStyle
  /** Vrsta rada, struka i uloga dijela: šire dopušten medijan rečenice gdje struka to pokazuje (rhythm.ts). */
  rhythm?: RhythmContext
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
    paragraphs: ParagraphMeasures
  }
}

/** Dio koji nije hrvatska proza: engleski Summary i sažetak na jeziku studija. Hrvatski stil se na njih ne primjenjuje. */
export function isForeignLanguageSection(title: string): boolean {
  const role = sectionRole(title)
  return role === 'summary' || role === 'sazetak_strani'
}
const isLimitationTitle = (title: string): boolean => /\bogranicenj|\blimitations?\b/.test(foldDiacritics(title).toLowerCase())

/** Naslov, natpis ili izvor prikaza upisan kao običan redak: nije rečenica, a kvari ritam (kratka "rečenica" od 3 do 8 riječi). */
const isLabelLine = (line: string): boolean => isDisplayLine(line) || (/^\d+(?:\.\d+)+\.?\s+\p{Lu}/u.test(line) && !/(?:(?<!(?<!\d)(?:1[5-9]|20)\d{2})\.|[!?])$/.test(line))
const withoutHeadings = (text: string): string => text.split('\n').filter((line) => !/^\s*(?:#{1,6}\s|\|)/.test(line)).join('\n')
const withoutLabelLines = (text: string): string => text.split('\n').filter((line) => !isLabelLine(line.trim())).join('\n')

/**
 * Baždarenje nalaza paketa na hrvatskoj objavljenoj prozi (11 članaka s Hrčka, 2016. do 2020.): svih 11 ima manje od 15 veznih
 * sredstava na 1.000 riječi (4,3 do 14,8), jer vezu nose zavisne rečenice i ponovljeni pojam koje popis veznika ne broji. Zato
 * je niska gustoća nalaz samo uz kratke rečenice (tada veza doista nedostaje), a malo različitih veznika samo kad ih ima puno
 * (mehanički šav). Mjere i `aiStyleFindings` ostaju paritetne s paketom.
 */
function calibrated(findings: StyleFinding[], m: AiStyleMeasures, rhythm: RhythmContext | undefined): StyleFinding[] {
  const [lo, hi] = medianAccepted(rhythm)
  return findings.filter((f) => {
    if (f.id === 'medijan-prekratak') return m.median < lo
    if (f.id === 'medijan-predug') return m.median > hi
    if (f.id === 'kohezija-niska') return m.median < lo
    if (f.id === 'veznici-malo-razlicitih') return m.cohesionPer1000 >= AI_STYLE_THRESHOLDS.cohesionPer1000[0]
    return true
  })
}

/** Jednokratne brojke uz citat su podsjetnik, ne mana: jedan nalaz po poglavlju s popisom umjesto retka za svaku rečenicu. */
function oneOffTogether(findings: StyleFinding[]): StyleFinding[] {
  const groups = new Map<string, StyleFinding[]>()
  for (const item of findings) if (item.id === 'brojka-jednokratna') groups.set(item.chapter ?? '', [...(groups.get(item.chapter ?? '') ?? []), item])
  const merged = [...groups.values()].map((items): StyleFinding => {
    if (items.length === 1) return items[0]
    const numbers = items.flatMap((item) => item.message.replace('jednokratna brojka uz citat ', '').split(', '))
    return { ...items[0], message: `jednokratne brojke uz citat (${numbers.length}): ${numbers.slice(0, 12).join('; ')}${numbers.length > 12 ? ' …' : ''}` }
  })
  return [...findings.filter((item) => item.id !== 'brojka-jednokratna'), ...merged]
}

export function checkStyle(fullText: string, options: StyleCheckOptions = {}): StyleReport {
  const text = withoutSectionsWhere(fullText, isForeignLanguageSection)
  const style: CitationStyle = options.citationStyle ?? 'autor-godina'
  const authorYear = (AUTHOR_YEAR_STYLES as readonly string[]).includes(style)
  const skipped: string[] = []

  // Fiksne oznake ([TREBA IZVOR], [PROVJERI STR.]) nisu rečenice ni riječi autora: mjere ritma, početaka i veznika ih izuzimaju
  // (inače "[treba izvor]" ispadne početak rečenice 76 puta). Mjerne funkcije ostaju paritetne s katedra-lite; izuzima ih ovaj ulaz.
  // Fusnote također nisu proza: "^[Bărbulescu v. Romania, application no. 61496/08]" je davala rečenicu od 122 riječi i veznik "no".
  const measured = withoutFootnoteBodies(withoutFixedMarkers(text))
  // Popis literature nije proza: veznici, ograde i ritam na njemu ne znače ništa ("0 veznih sredstava" u Literaturi).
  const prose = withoutLabelLines(withoutSectionsWhere(measured, (title) => sectionRole(title) === 'literatura'))
  const { paragraphs } = loadMarkdown(prose)
  const limitation = limitationParagraphs(prose, isLimitationTitle)
  const aiWhole = paragraphs.length ? measureAiStyle(paragraphs, undefined, { hedgeParagraphs: paragraphs.filter((p) => !limitation.has(p)) }) : null
  const aiChapters = chaptersForAiStyle(prose)
  const aiChapterMeasures = aiChapters.length > 1
    ? aiChapters.map((c) => measureAiStyle(c.paragraphs, c.title, { hedgeParagraphs: isLimitationTitle(c.title) ? [] : c.paragraphs.filter((p) => !limitation.has(p)) }))
    : []
  const { chapters, cells } = chaptersForTraps(withoutLabelLines(withoutFootnoteBodies(text)))
  // Brojčani citat i fusnota nemaju prezime ni godinu u rečenici: zamjenjuje ih jedna oznaka, pa zamke e i f rade i za njih.
  const cited = authorYear ? undefined : chaptersForTraps(withoutLabelLines(withoutFootnoteBodies(maskCitations(text, style)))).chapters
  const traps = analyzeProseTraps(chapters, cells, { citations: true, ...(cited ? { cited } : {}) })
  // Ponavljanja i dvotočke mjere se nad istom prozom: popis literature ("Dostupno na:", "[online].") nije autorov ritam.
  const plain = withoutHeadings(prose)
  const repetition = measureRepetition(plain)
  const tokens = foldDiacritics(plain.toLowerCase()).match(/[a-z0-9]+/g) ?? []
  // Savjetodavni prag za dulju prozu, bez utjecaja na HARD odluku.
  const share = tokens.length >= 400 ? repeatedShare(tokens) : 0
  const habits = measureStyleHabits(prose)

  const paragraphMeasures = measureParagraphs(paragraphs)

  const findings: StyleFinding[] = [
    ...(aiWhole ? calibrated(aiStyleFindings(aiWhole), aiWhole, options.rhythm) : []),
    ...aiChapterMeasures.flatMap((m) => calibrated(aiStyleFindings(m, m.name, { part: true }), m, options.rhythm)),
    ...paragraphFindings(paragraphMeasures),
    ...oneOffTogether(proseTrapFindings(traps)),
    ...repetitionFindings(repetition),
    ...styleHabitFindings(habits),
    ...metaNoteFindings(findMetaNotes(chapters)),
  ]
  if (share >= 0.25) findings.push({
    id: 'ponovljeni-obrazac', dimension: 'ponavljanje', level: 'SIGNAL', severity: 'upozorenje',
    measured: share, threshold: 0.25,
    message: `Ponovljeni nizovi od deset riječi nakon ujednačavanja brojki pokrivaju ${(share * 100).toFixed(1)} % teksta.`,
    advice: 'Usporedive rezultate spoji u tablicu. U tekstu objasni razlike i iznimke.',
  })
  const counts: Record<StyleLevel, number> = { SIGNAL: 0, HARD: 0 }
  for (const f of findings) counts[f.level]++
  return {
    findings,
    counts,
    skipped,
    measures: { aiStyle: aiWhole, aiStyleChapters: aiChapterMeasures, traps, repetition, habits, paragraphs: paragraphMeasures },
  }
}

export { aiStyleFindings, CONNECTIVES, measureAiStyle, AI_STYLE_THRESHOLDS } from './ai-style'
export { analyzeProseTraps, proseTrapFindings, asideDashesIn, TRAP_THRESHOLDS } from './prose-traps'
export { measureRepetition, measureStyleHabits } from './repetition'
export { findMetaNotes, FIXED_MARKERS } from './meta-notes'
export type { StyleFinding, StyleLevel, StyleSeverity, StyleDimension, Chapter, CitationStyle } from './types'
export { medianTarget, roleRhythm, PARAGRAPH_THRESHOLDS, type RhythmContext } from './rhythm'
export { measureAuthorStyle, normalizeAuthorStyle, AUTHOR_STYLE_MIN_WORDS, type AuthorStyle } from './author-style'
