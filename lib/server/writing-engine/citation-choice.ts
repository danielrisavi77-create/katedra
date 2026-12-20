// Jedan izvor istine za citatni dijalekt rada: profil (potpisani sloj, pa nepotvrđeni nacrt uputa) ispred studenta,
// student ispred sloja fakulteta, sloj ispred zadanog za struku. Isti odabir ulazi u specifikaciju (resolve.ts) i u
// sve upute (plan, poglavlja, provjera citata), pa dvije upute istog zahtjeva ne mogu navesti dva dijalekta.
// Server-only: vidi bundle-guard.test.ts.
import { DISCIPLINES, type DisciplineId } from '../../academic/disciplines'
import { profileWithDraft, type DoctrineProfileHint } from '../../academic/profile-hint'
import { CITATION_DIALECTS, citationDialectText, citationLine } from '../../agents/doctrine'

export type CitationOrigin = 'profil' | 'nacrt' | 'student' | 'sloj' | 'struka'

export interface CitationChoice {
  /** Ključ dijalekta (mala slova), npr. "apa7". */
  key: string
  /** Ključ je u CITATION_DIALECTS. */
  known: boolean
  origin: CitationOrigin
  /** Potpisani profil s potvrđenim statusom; sve ostalo student potvrđuje u službenim uputama. */
  confirmed: boolean
  /** Dijalekt se piše fusnotama (Chicago, pravni stil), ne autor-godina u zagradi. */
  footnotes: boolean
}

export interface CitationChoiceInput {
  profile?: DoctrineProfileHint | null
  /** Ključ koji je student zadao (meta.citationStyle). */
  student?: string | null
  /** Ključ iz sloja fakulteta. */
  overlay?: string | null
  discipline: DisciplineId
}

const clean = (value: unknown): string => (typeof value === 'string' ? value.toLowerCase().trim() : '')
const FOOTNOTE_KEYS: ReadonlySet<string> = new Set(['chicago-notes', 'legal-footnote', 'pravo-fusnote', 'pravo-fusnota'])

/** Profil > student > sloj fakulteta > struka. Profil s nacrtom: nacrt vrijedi samo gdje potpisani profil šuti. */
export function resolveCitationChoice(input: CitationChoiceInput): CitationChoice {
  const merged = profileWithDraft(input.profile)
  const fromProfile = clean(merged.profile?.citation)
  const fromStudent = clean(input.student)
  const fromOverlay = clean(input.overlay)
  const pick = (key: string, origin: CitationOrigin): CitationChoice => {
    const known = Object.hasOwn(CITATION_DIALECTS, key)
    return { key, known, origin, confirmed: origin === 'profil' && known && input.profile?.status === 'verified', footnotes: FOOTNOTE_KEYS.has(key) }
  }
  if (fromProfile) return pick(fromProfile, merged.draftKeys.has('citation') ? 'nacrt' : 'profil')
  if (fromStudent) return pick(fromStudent, 'student')
  if (fromOverlay) return pick(fromOverlay, 'sloj')
  return pick(DISCIPLINES[input.discipline].defaultCitation, 'struka')
}

const NEEDS_CONFIRMATION = 'Student mora potvrditi stil u službenim uputama fakulteta.'

/** Redak uputa o dijalektu: jedan tekst za plan, poglavlja i provjeru citata. */
export function citationDirective(choice: CitationChoice): string {
  if (choice.origin === 'struka') {
    return `Citatni dijalekt nije zadan profilom ni rukopisom; zadano za struku: ${citationDialectText(choice.key) ?? choice.key} ${NEEDS_CONFIRMATION}`
  }
  const base = citationLine({ citation: choice.key })
  if (choice.origin === 'nacrt') return `${base} (nacrt iz uputa fakulteta, nepotvrđen u Lekti. ${NEEDS_CONFIRMATION})`
  return base
}
