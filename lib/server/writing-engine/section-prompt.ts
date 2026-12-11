// Poruka za rad nad jednom sekcijom (urednik i nacrt poglavlja). Preseljeno iz
// lib/manuscript/context.ts: doktrina pisanja živi samo na serveru.
import type { DisciplineId } from '../../academic/disciplines'
import type { DoctrineProfileHint } from '../../academic/profile-hint'
import { buildWritingBrief } from '../../academic/writing-brief'
import type { ManuscriptAiAction, ManuscriptMaterialContext } from '../../manuscript/context'
import { documentText } from '../../manuscript/model'
import type { ManuscriptV1 } from '../../manuscript/types'
import type { FacultyOverlay } from './faculties/types'
import { DATA_RULE, fenceData } from './fence'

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
  evidenceContext,
  profile,
  discipline,
  overlay,
}: {
  manuscript: ManuscriptV1
  sectionId: string
  action: ManuscriptAiAction
  selectionText?: string
  /** Sastavljena uputa zadatka (server) ili studentove riječi; bez nje vrijedi zadana uputa akcije. */
  instruction?: string
  materialContext?: ManuscriptMaterialContext[]
  /** Već formatiran blok odlomaka izvora (formatEvidence). */
  evidenceContext?: string | null
  profile?: DoctrineProfileHint | null
  discipline?: DisciplineId
  overlay?: FacultyOverlay | null
}) {
  const section = manuscript.sections.find((item) => item.id === sectionId)
  if (!section) throw new Error('Aktivna sekcija ne postoji.')
  const outline = manuscript.sections.map((item, index) => `${index + 1}. ${item.title}`).join('\n')
  const sourceList = manuscript.sources.length
    ? manuscript.sources.map((source) => `- ${source.title}${source.year ? ` (${source.year})` : ''}${source.verified ? ' [korisnik provjerio]' : ' [neprovjereno]'}`).join('\n')
    : '- Nema dodanih izvora. Ne izmišljaj izvore ni bibliografske podatke.'
  const target = selectionText?.trim() || documentText(section.content) || '[sekcija je prazna]'
  const attachedMaterials = formatMaterialContext(materialContext)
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
    ...(evidenceContext ? ['', evidenceContext] : []),
    ...(attachedMaterials ? ['', 'PRILOŽENI MATERIJALI:', attachedMaterials] : []),
    '',
    selectionText?.trim() ? 'OZNAČENI TEKST:' : 'TEKST AKTIVNE SEKCIJE:',
    fenceData(selectionText?.trim() ? 'označeni tekst' : 'tekst aktivne sekcije', target),
    '',
    'ZADATAK:',
    instruction?.trim() || ACTION_INSTRUCTIONS[action],
    '',
    'Vrati samo prijedlog za ovaj zadatak. Jasno označi što korisnik mora ručno provjeriti. Ne tvrdi da si tehnički provjerio DOCX.',
  ].join('\n')

  return [{ role: 'user' as const, content: prompt }]
}

function formatMaterialContext(materials?: ManuscriptMaterialContext[]): string | null {
  if (!materials?.length) return null

  const maxTotalCharacters = 60_000
  const maxMaterialCharacters = 30_000
  let remaining = maxTotalCharacters
  const formatted: string[] = []

  for (const material of materials) {
    if (remaining <= 0) break
    const name = material.name.trim() || 'Materijal bez naziva'
    const text = material.text?.trim()
    const warnings = material.warnings?.filter(Boolean).join('; ')
    const availableText = text ? text.slice(0, Math.min(maxMaterialCharacters, remaining)) : ''
    const truncated = Boolean(text && availableText.length < text.length)
    const lines = [`- ${name}`]
    if (warnings) lines.push(`  Upozorenja: ${warnings}`)
    if (availableText) lines.push(`  Sadržaj:\n${fenceData(name, availableText)}`)
    if (truncated) lines.push('  Napomena: sadržaj je skraćen zbog sigurnosnog ograničenja konteksta.')
    const block = lines.join('\n')
    formatted.push(block)
    remaining -= block.length
  }

  return formatted.length ? formatted.join('\n') : null
}
