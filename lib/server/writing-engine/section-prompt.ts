// Poruka za rad nad jednom sekcijom (urednik i nacrt poglavlja). Preseljeno iz
// lib/manuscript/context.ts: doktrina pisanja živi samo na serveru.
import type { DisciplineId } from '../../academic/disciplines'
import { sectionRole } from '../../academic/section-roles'
import type { DoctrineProfileHint } from '../../academic/profile-hint'
import { buildWritingBrief } from '../../academic/writing-brief'
import type { EvidenceSnapshot } from '../../manuscript/ai-task-contract'
import type { ManuscriptAiAction, ManuscriptMaterialContext } from '../../manuscript/context'
import { documentText } from '../../manuscript/model'
import type { ManuscriptV1 } from '../../manuscript/types'
import { TYPOGRAPHY_PROMPT_LINE } from '../../language/prompt-line'
import type { FacultyOverlay } from './faculties/types'
import { clip, FULL_LIMITS, outlineAround, type ContextLimits } from './budget'
import { DATA_RULE, fenceData } from './fence'
import { formatSourceSection, type SourceFocus } from './source-context'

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
  evidence,
  sourceFocus,
  profile,
  discipline,
  overlay,
  limits = FULL_LIMITS,
}: {
  manuscript: ManuscriptV1
  sectionId: string
  action: ManuscriptAiAction
  selectionText?: string
  /** Sastavljena uputa zadatka (server) ili studentove riječi; bez nje vrijedi zadana uputa akcije. */
  instruction?: string
  materialContext?: ManuscriptMaterialContext[]
  /** Odlomci izvora već odabrani po proračunu (evidenceTop/evidenceExtra), najbolji prvi. */
  evidence?: readonly EvidenceSnapshot[]
  /** Za rangiranje izvora: plan dijela i uloga (teorija ili analiza); bez njega naslov i uloga sekcije. */
  sourceFocus?: SourceFocus
  profile?: DoctrineProfileHint | null
  discipline?: DisciplineId
  overlay?: FacultyOverlay | null
  /** Proračun konteksta (budget.ts); bez njega puni kontekst. */
  limits?: Readonly<Pick<ContextLimits, 'materialsChars' | 'outlineChars' | 'sourcesChars'>>
}) {
  const index = manuscript.sections.findIndex((item) => item.id === sectionId)
  const section = manuscript.sections[index]
  if (!section) throw new Error('Aktivna sekcija ne postoji.')
  const outline = outlineAround(manuscript.sections.map((item) => item.title), index, limits.outlineChars) || '(outline izostavljen zbog ograničenja konteksta)'
  const sourceList = formatSourceSection({
    sources: manuscript.sources,
    passages: evidence,
    focus: {
      title: sourceFocus?.title ?? section.title,
      text: sourceFocus?.text ?? manuscript.title,
      role: sourceFocus?.role ?? sectionRole(section.title, section.kind, discipline),
    },
    budget: limits.sourcesChars,
  })
  const target = selectionText?.trim() || documentText(section.content) || '[sekcija je prazna]'
  const attachedMaterials = formatMaterialContext(materialContext, limits.materialsChars)
  const briefMode = BRIEF_MODE[action]
  const brief = briefMode ? buildWritingBrief({ manuscript, sectionId, profile, discipline, mode: briefMode, overlay }) : null
  const prompt = [
    ...(brief ? [brief, ''] : []),
    `RAD: ${manuscript.title || 'rad bez konačnog naslova'}`,
    `VRSTA: ${manuscript.workType}`,
    `AKTIVNA SEKCIJA: ${section.title}`,
    DATA_RULE,
    '',
    'OUTLINE:',
    outline,
    '',
    'DOSTUPNI IZVORI:',
    sourceList,
    ...(attachedMaterials ? ['', 'PRILOŽENI MATERIJALI:', attachedMaterials] : []),
    '',
    selectionText?.trim() ? 'OZNAČENI TEKST:' : 'TEKST AKTIVNE SEKCIJE:',
    fenceData(selectionText?.trim() ? 'označeni tekst' : 'tekst aktivne sekcije', target),
    '',
    'ZADATAK:',
    instruction?.trim() || ACTION_INSTRUCTIONS[action],
    ...(briefMode === 'write' ? ['', TYPOGRAPHY_PROMPT_LINE] : []),
    '',
    'Vrati samo prijedlog za ovaj zadatak. Jasno označi što korisnik mora ručno provjeriti. Ne tvrdi da si tehnički provjerio DOCX.',
  ].join('\n')

  return [{ role: 'user' as const, content: prompt }]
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
