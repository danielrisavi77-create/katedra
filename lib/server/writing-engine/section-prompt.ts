// Poruka za rad nad jednom sekcijom (urednik i nacrt poglavlja). Preseljeno iz
// lib/manuscript/context.ts: doktrina pisanja živi samo na serveru.
import type { DisciplineId } from '../../academic/disciplines'
import { sectionRole } from '../../academic/section-roles'
import type { DoctrineProfileHint } from '../../academic/profile-hint'
import { buildWritingBrief } from '../../academic/writing-brief'
import { MARKERS } from '../../academic/markers'
import { WORK_TYPE_LABEL } from '../../agents/doctrine'
import type { EvidenceSnapshot } from '../../manuscript/ai-task-contract'
import type { ManuscriptAiAction, ManuscriptMaterialContext } from '../../manuscript/context'
import { disciplineFor } from '../../manuscript/autopilot'
import { documentText } from '../../manuscript/model'
import type { ManuscriptV1 } from '../../manuscript/types'
import { TYPOGRAPHY_PROMPT_LINE } from '../../language/prompt-line'
import type { FacultyOverlay } from './faculties/types'
import { clip, FULL_LIMITS, outlineAround, type ContextLimits } from './budget'
import { resolveCitationChoice } from './citation-choice'
import { DATA_RULE, fenceData } from './fence'
import { foreignAbstractLanguage } from './foreign-abstract'
import { buildSourceParts, firstPagesOf, formatSourceSection, sourceRules, type SourceBlockInput, type SourceFocus } from './source-context'
import { sourceQualityClass } from '../sources/screen'

/**
 * Tipografska uputa za engleski Summary: hrvatska pravila (decimalni zarez, rednička točka uz godine, hrvatski
 * razmaci i crtice) na engleskom tekstu su greška, pa Summary dobiva englesku varijantu.
 */
/** Sažetak na stranom jeziku studija: pravila tog jezika, ne hrvatska (jezik dolazi iz naslova dijela). */
export const foreignTypographyPromptLine = (adjective: string): string => `Write this part in the study language (${adjective}) and follow the typographic conventions of that language, not Croatian ones. Do not change quotations, URLs or DOIs of sources.`

const typographyLine = (title: string, role: string): string => {
  if (role === 'summary') return ENGLISH_TYPOGRAPHY_PROMPT_LINE
  const foreign = foreignAbstractLanguage(title)
  return foreign ? foreignTypographyPromptLine(foreign.adjective) : TYPOGRAPHY_PROMPT_LINE
}

export const ENGLISH_TYPOGRAPHY_PROMPT_LINE = 'Write this part in English and follow English typographic conventions, not Croatian ones: decimal point and comma as thousands separator (1,234.56), years without an ordinal period (2019, not 2019.), straight double quotes (" ... ") with single quotes inside, percent sign without a space (12%), a plain hyphen in ranges (2019-2023), and at most two dashes used as parenthetical inserts in the whole text. Do not change quotations, URLs or DOIs of sources.'

export const ACTION_INSTRUCTIONS: Record<ManuscriptAiAction, string> = {
  question: 'Odgovori na moje pitanje jasno i korisno za aktivnu sekciju. Ako nedostaju podaci, reci što treba provjeriti umjesto da nagađaš.',
  draft: 'Napiši nacrt ove sekcije prema outlineu i dostupnim provjerenim izvorima.',
  expand: 'Razradi označeni tekst bez dodavanja neprovjerenih činjenica.',
  shorten: 'Skrati označeni tekst bez gubitka tvrdnji, citata i brojki.',
  improve: 'Poboljšaj jasnoću, argument i akademski registar ovog teksta.',
  review: 'Daj sadržajnu recenziju argumenta, dokaza i logičkih rupa. Ne provjeravaj DOCX format.',
  mentor: 'Pretvori mentorov komentar u konkretan plan izmjene i predloži tekst tek nakon potvrde.',
  coach: 'Vodi me sokratskim pitanjima; nemoj pisati tekst za predaju umjesto mene.',
  next: 'Predloži jednu sljedeću radnju koja najviše pomiče ovaj rad naprijed.',
}

/** Uputa za nacrt poglavlja u živom pisanju (bez naslova i bez uvoda o sebi). */
export const DRAFT_INSTRUCTION = 'Napiši nacrt ove sekcije prema outlineu i dostupnim provjerenim izvorima. Piši samo tekst sekcije, bez naslova i bez uvodnih rečenica o sebi. Ne izmišljaj izvore ni citate.'

const ABSTRACT_SOURCES = '- Sažetak se piše iz poglavlja, a ne iz izvora: bez citata i bez oznaka u uglatim zagradama; tvrdnju koja u poglavlju još čeka izvor izostavi.'

/** Akcije koje dobivaju brief: pisanje (draft, expand, improve) i prilagođena recenzija. */
const BRIEF_MODE: Partial<Record<ManuscriptAiAction, 'write' | 'review'>> = {
  draft: 'write',
  expand: 'write',
  improve: 'write',
  review: 'review',
}

export function buildSectionMessages({
  manuscript,
  sectionId,
  action,
  selectionText,
  instruction,
  materialContext,
  studentData,
  evidence,
  fullTextIds,
  sourceFocus,
  profile,
  discipline,
  overlay,
  thesisInTask,
  planThesis,
  scopeInTask,
  partOfSection,
  writingWords,
  legal,
  theoretical,
  fullAbstracts = false,
  limits = FULL_LIMITS,
}: {
  manuscript: ManuscriptV1
  sectionId: string
  action: ManuscriptAiAction
  selectionText?: string
  /** Sastavljena uputa zadatka (server) ili studentove riječi; bez nje vrijedi zadana uputa akcije. */
  instruction?: string
  materialContext?: ManuscriptMaterialContext[]
  /** Provjereni rezultati studentovih podataka za ovaj dio (student-data-prompt.ts). */
  studentData?: string | null
  /** Odlomci izvora već odabrani po proračunu (evidenceTop/evidenceExtra), najbolji prvi. */
  evidence?: readonly EvidenceSnapshot[]
  /** Izvori s pročitanim punim tekstom, i kad im odlomci nisu uz ovaj dio. */
  fullTextIds?: ReadonlySet<string>
  /** Za rangiranje izvora: plan dijela i uloga (teorija ili analiza); bez njega naslov i uloga sekcije. */
  sourceFocus?: SourceFocus
  profile?: DoctrineProfileHint | null
  discipline?: DisciplineId
  overlay?: FacultyOverlay | null
  /** Uputa zadatka navodi tezu i pitanje iz odobrenog plana (nacrt poglavlja, sažetak). */
  thesisInTask?: boolean
  /** Teza i pitanje iz odobrenog plana kad ih uputa zadatka ne navodi (skraćivanje, dorada). */
  planThesis?: { thesis?: string; question?: string } | null
  /** Uputa zadatka sama navodi opseg dijela; brief ga tada ne ponavlja (jedan izvor riječi). */
  scopeInTask?: boolean
  /** Poziv piše jedno potpoglavlje (brief: uvod ne nosi sve elemente u jednom pozivu). */
  partOfSection?: boolean
  /** Duljina dijela koji se piše (brief skalira doktrinu kohezije). */
  writingWords?: number
  /** Pravni dogmatski rad (isLegalReading s pitanjem iz plana); bez njega odlučuje brief iz naslova. */
  legal?: boolean
  /** Teorijski rad prema specifikaciji (brief: protokol čitanja građe umjesto nacrta istraživanja). */
  theoretical?: boolean
  /** Pisanje dijela: sažeci idu cijeli kad u uputi ima mjesta; zadaci nad gotovim tekstom ostaju na izvatku. */
  fullAbstracts?: boolean
  /** Proračun konteksta (budget.ts); bez njega puni kontekst. */
  limits?: Readonly<Pick<ContextLimits, 'materialsChars' | 'outlineChars' | 'sourcesChars' | 'metadataOnlyChars'> & Partial<Pick<ContextLimits, 'plannedAbstractsChars' | 'otherAbstractsChars'>>>
}) {
  const index = manuscript.sections.findIndex((item) => item.id === sectionId)
  const section = manuscript.sections[index]
  if (!section) throw new Error('Aktivna sekcija ne postoji.')
  const outline = outlineAround(manuscript.sections.map((item) => item.title), index, limits.outlineChars, manuscript.sections.map((item) => sectionRole(item.title, item.kind, discipline))) || '(outline izostavljen zbog ograničenja konteksta)'
  // Sažetak se piše iz poglavlja (ili prevodi): pravila za izvore bi uz njega tražila citate i oznake koje ne smije nositi.
  const role = sectionRole(section.title, section.kind, discipline)
  const abstract = action === 'draft' && (role === 'sazetak' || role === 'summary' || role === 'sazetak_strani')
  const choice = resolveCitationChoice({ profile, student: manuscript.meta.citationStyle, overlay: overlay?.citation, discipline: discipline ?? disciplineFor(manuscript, profile), unitId: overlay?.unitId || manuscript.meta.unitId })
  const sourceList = abstract ? ABSTRACT_SOURCES : sourceSection({
    sources: manuscript.sources,
    passages: evidence,
    fullTextIds,
    focus: {
      title: sourceFocus?.title ?? section.title,
      text: sourceFocus?.text ?? manuscript.title,
      role: sourceFocus?.role ?? sectionRole(section.title, section.kind, discipline),
      ...(sourceFocus?.planned?.length ? { planned: sourceFocus.planned } : {}),
    },
    budget: limits.sourcesChars,
    ...(fullAbstracts ? { fullAbstracts: { planned: limits.plannedAbstractsChars ?? 0, other: limits.otherAbstractsChars ?? 0 } } : {}),
    // FPZG pravilo prve stranice (RP1) treba unitId rada (Lektin profil ima prednost, kao u sloju fakulteta)
    // i prve stranice članaka iz metapodataka.
    unitId: overlay?.unitId || manuscript.meta.unitId,
    firstPages: firstPagesOf(manuscript.sources),
    footnotes: choice.footnotes,
    numeric: choice.numeric,
    pages: choice.pages,
  }, limits.metadataOnlyChars)
  const target = selectionText?.trim() || documentText(section.content) || '[sekcija je prazna]'
  const attachedMaterials = formatMaterialContext(materialContext, limits.materialsChars)
  const briefMode = BRIEF_MODE[action]
  const brief = briefMode ? buildWritingBrief({ manuscript, sectionId, profile, discipline, mode: briefMode, overlay, thesisInTask, planThesis, scopeInTask, partOfSection, drafting: action === 'draft', writingWords, legal, theoretical }) : null
  const prompt = [
    ...(brief ? [brief, ''] : []),
    `RAD: ${manuscript.title || 'rad bez konačnog naslova'}`,
    `VRSTA: ${WORK_TYPE_LABEL[manuscript.workType] ?? manuscript.workType}`,
    `AKTIVNA SEKCIJA: ${section.title}`,
    DATA_RULE,
    '',
    'OUTLINE:',
    outline,
    '',
    'DOSTUPNI IZVORI:',
    sourceList,
    ...(attachedMaterials ? ['', 'PRILOŽENI MATERIJALI:', attachedMaterials] : []),
    ...(studentData ? ['', studentData] : []),
    '',
    selectionText?.trim() ? 'OZNAČENI TEKST:' : 'TEKST AKTIVNE SEKCIJE:',
    fenceData(selectionText?.trim() ? 'označeni tekst' : 'tekst aktivne sekcije', target),
    '',
    'ZADATAK:',
    instruction?.trim() || ACTION_INSTRUCTIONS[action],
    ...(briefMode === 'write' ? ['', typographyLine(section.title, sectionRole(section.title, section.kind, discipline))] : []),
    '',
    closingLine(sectionRole(section.title, section.kind, discipline), briefMode === 'write'),
  ].join('\n')

  return [{ role: 'user' as const, content: prompt }]
}

/**
 * Završni redak zadatka. Sažetak i Summary se provjeravaju protiv rada, ne protiv izvora, i ne nose oznake izvora:
 * njihova uputa već traži "samo tekst sažetka", pa ne smije istodobno tražiti popis za ručnu provjeru.
 */
function closingLine(role: string, write: boolean): string {
  if (write && (role === 'sazetak' || role === 'summary' || role === 'sazetak_strani')) return 'Vrati samo tekst sažetka (i redak ključnih riječi kad se traži), bez napomena i bez popisa za ručnu provjeru: sažetak se provjerava protiv rada. Ne tvrdi da si tehnički provjerio DOCX.'
  return 'Vrati samo prijedlog za ovaj zadatak. Jasno označi što korisnik mora ručno provjeriti. Ne tvrdi da si tehnički provjerio DOCX.'
}

const OMITTED_NOTE = /^- \(još (\d+) izvora nije prikazano/
const omittedNote = (count: number) => `- (još ${count} izvora nije prikazano zbog ograničenja konteksta: ne citiraj ih i ne pripisuj im tvrdnje)`

/**
 * Kratki retci izvora bez građe (buildSourceParts().metadataOnly) u vlastiti proračun, redom ranga, uz
 * jedan zbirni redak za sve neprikazane (i one koje je izostavio već proračun popisa izvora).
 */
export function fitMetadataLines(metadataOnly: string, budget: number): { text: string; shown: number } {
  const lines = metadataOnly.split('\n').filter(Boolean)
  let prior = 0
  const sourceLines: string[] = []
  for (const line of lines) {
    const match = OMITTED_NOTE.exec(line)
    if (match) prior += Number(match[1])
    else sourceLines.push(line)
  }
  const total = sourceLines.length + prior
  let used = 0
  let shown = 0
  for (const line of sourceLines) {
    const rest = total - shown - 1
    const note = rest > 0 ? omittedNote(rest).length + 1 : 0
    if (used + line.length + 1 + note > budget) break
    used += line.length + 1
    shown += 1
  }
  const out = sourceLines.slice(0, shown)
  if (total > shown) out.push(omittedNote(total - shown))
  return { text: out.join('\n'), shown }
}

/**
 * Blok izvora za rad nad sekcijom: kao formatSourceSection, ali kratki retci izvora bez građe imaju
 * vlastiti proračun (metadataOnlyChars) i režu se prije plana, outlinea i prethodnog poglavlja (RP3).
 * Kad u uputi ne ostane nijedan izvor, umjesto pravila za izvore ide jedan redak: pravila o
 * prikazanim izvorima tada nemaju na što djelovati, a soba ide tekstu sekcije.
 */
function sourceSection(input: SourceBlockInput, metadataChars: number): string {
  if (!input.sources.length && !input.passages?.length) return formatSourceSection(input)
  const parts = buildSourceParts(input)
  const metadata = fitMetadataLines(parts.metadataOnly, metadataChars)
  if (!parts.evidence && !metadata.shown) {
    return `- Nijedan od ${input.sources.length} izvora rada nije prikazan zbog ograničenja konteksta: ne citiraj izvore rada i ne pripisuj im tvrdnje; tvrdnja kojoj treba izvor nosi ${MARKERS.needsSource}. Ne izmišljaj izvore, autore, godine, stranice ni brojke.`
  }
  const withQualityClass = input.sources.some((source) => sourceQualityClass({ title: source.title, authors: source.authors, urls: [source.urlOrDoi], type: source.type, verified: source.verified }) !== null)
  const block = [parts.evidence, metadata.text].filter(Boolean).join('\n')
  const summaryScope = input.sources.some(s => s.sourceProof && s.abstract)
    ? '\n- Sažetak služi samo za opći prikaz onoga što autori izričito navode u sažetku. Za doslovni citat, brojčani nalaz, pojedinost ili broj stranice koristi isključivo odgovarajući odlomak punog teksta.'
    : ''
  return `${sourceRules({ unitId: input.unitId, withQualityClass, block, footnotes: input.footnotes, numeric: input.numeric, pages: input.pages })}${summaryScope}\n${fenceData('izvori rada', block)}`
}

const MATERIAL_TOTAL_CHARS = 60_000
const MATERIAL_EACH_CHARS = 30_000
const MATERIAL_CLIPPED_NOTE = '  Napomena: sadržaj je skraćen zbog sigurnosnog ograničenja konteksta.'

/** Blok priloženih materijala, nikad dulji od proračuna (zaglavlja i ograde se računaju). */
function formatMaterialContext(materials: ManuscriptMaterialContext[] | undefined, budget: number): string | null {
  if (!materials?.length || budget <= 0) return null
  let remaining = Math.min(MATERIAL_TOTAL_CHARS, budget)
  const formatted: string[] = []

  for (const material of materials) {
    const room = remaining - (formatted.length ? 1 : 0)
    if (room <= 0) break
    const name = clip(material.name.trim() || 'Materijal bez naziva', 300)
    const text = material.text?.trim() ?? ''
    const warnings = clip(material.warnings?.filter(Boolean).join('; ') ?? '', 600)
    const render = (take: number) => {
      const lines = [`- ${name}`]
      if (warnings) lines.push(`  Upozorenja: ${warnings}`)
      if (take > 0) lines.push(`  Sadržaj:\n${fenceData(name, text.slice(0, take))}`)
      if (take < text.length) lines.push(MATERIAL_CLIPPED_NOTE)
      return lines.join('\n')
    }
    let take = Math.min(MATERIAL_EACH_CHARS, text.length, room)
    let block = render(take)
    if (block.length > room) {
      take = Math.max(0, take - (block.length - room))
      block = render(take)
    }
    if (block.length > room) break
    formatted.push(block)
    remaining = room - block.length
  }

  return formatted.length ? formatted.join('\n') : null
}
