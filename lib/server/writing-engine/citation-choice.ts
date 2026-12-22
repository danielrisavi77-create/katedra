// Jedan izvor istine za citatni dijalekt rada: profil (potpisani sloj, pa nepotvrđeni nacrt uputa) ispred studenta,
// student ispred sloja fakulteta, sloj ispred zadanog za struku. Isti odabir ulazi u specifikaciju (resolve.ts) i u
// sve upute (plan, poglavlja, provjera citata), pa dvije upute istog zahtjeva ne mogu navesti dva dijalekta.
// Server-only: vidi bundle-guard.test.ts.
import { DISCIPLINES, type DisciplineId } from '../../academic/disciplines'
import { profileWithDraft, type DoctrineProfileHint } from '../../academic/profile-hint'
import { CITATION_DIALECTS, citationDialectText, citationLine } from '../../agents/doctrine'
import { pageLocatorPolicy, QUOTE_ONLY_STYLES, type PageLocatorPolicy } from './page-locator'

export type CitationOrigin = 'profil' | 'nacrt' | 'student' | 'napomena' | 'sloj' | 'struka'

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
  /** Kad citat nosi stranicu: uz svaki citat ili samo uz doslovni navod (page-locator.ts). */
  pages: PageLocatorPolicy
  /** Profil kaže da fakultet ima vlastiti stil ("custom"), ali ne i koji: vrijedi sljedeći izvor, uz izričitu napomenu. */
  ownStyle?: true
}

export interface CitationChoiceInput {
  profile?: DoctrineProfileHint | null
  /** Ključ koji je student zadao (meta.citationStyle). */
  student?: string | null
  /** Ključ iz sloja fakulteta. */
  overlay?: string | null
  discipline: DisciplineId
  /** Lektin unitId (sloj fakulteta ili rukopis): FPZG traži stranicu uz svaki citat bez obzira na stil. */
  unitId?: string | null
}

const clean = (value: unknown): string => (typeof value === 'string' ? value.toLowerCase().trim() : '')
const FOOTNOTE_KEYS: ReadonlySet<string> = new Set(['chicago-notes', 'legal-footnote', 'pravo-fusnote', 'pravo-fusnota'])

/**
 * Numerički stil koji fakultet navodi samo napomenom ("Citiranje je numeričko, u uglatim zagradama"). Napomena koja
 * dopušta više načina (fusnote ili zagrade, stil po izboru studenta) ne odlučuje ništa.
 */
export function statedCitation(facts: readonly string[] | null | undefined): string | null {
  for (const fact of facts ?? []) {
    const text = fact.toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    if (!/citira|literatur/.test(text) || /fusnot|bira student|odabran/.test(text)) continue
    if (/citiranje je numericko|obiljezava rednim brojem/.test(text)) return 'ieee'
  }
  return null
}

/** Profil > student > napomena profila > sloj fakulteta > struka. Profil s nacrtom: nacrt vrijedi samo gdje potpisani profil šuti. */
export function resolveCitationChoice(input: CitationChoiceInput): CitationChoice {
  const merged = profileWithDraft(input.profile)
  const structured = clean(merged.profile?.citation)
  // "custom" nije dijalekt: bez ovoga je uputa glasila 'dijalekt je "custom"', a stil koji je student zadao nije vrijedio.
  const ownStyle = structured === 'custom'
  const fromProfile = ownStyle ? '' : structured
  const fromFacts = statedCitation(input.profile?.facts)
  const fromStudent = clean(input.student)
  const fromOverlay = clean(input.overlay)
  const pick = (key: string, origin: CitationOrigin): CitationChoice => {
    const known = Object.hasOwn(CITATION_DIALECTS, key)
    return { key, known, origin, confirmed: origin === 'profil' && known && input.profile?.status === 'verified', footnotes: FOOTNOTE_KEYS.has(key), pages: pageLocatorPolicy({ style: key, profileId: input.profile?.id, unitId: input.unitId }), ...(ownStyle ? { ownStyle } : {}) }
  }
  if (fromProfile) return pick(fromProfile, merged.draftKeys.has('citation') ? 'nacrt' : 'profil')
  if (fromStudent) return pick(fromStudent, 'student')
  if (fromFacts) return pick(fromFacts, 'napomena')
  if (fromOverlay) return pick(fromOverlay, 'sloj')
  return pick(DISCIPLINES[input.discipline].defaultCitation, 'struka')
}

const NEEDS_CONFIRMATION = 'Student mora potvrditi stil u službenim uputama fakulteta.'

/** Fakultet traži stranicu i ondje gdje je stil ne traži (npr. APA 7 uz parafrazu): to je iznimka od teksta dijalekta. */
const EVERY_PAGE = 'Upute ovog fakulteta traže stranicu uz svaki citat, i uz parafrazu.'

/** Redak uputa o dijalektu: jedan tekst za plan, poglavlja i provjeru citata. */
export function citationDirective(choice: CitationChoice): string {
  const line = dialectDirective(choice)
  return choice.pages === 'svaki' && QUOTE_ONLY_STYLES.has(choice.key) ? `${line} ${EVERY_PAGE}` : line
}

function dialectDirective(choice: CitationChoice): string {
  if (choice.ownStyle && choice.origin === 'struka') {
    return `Fakultet propisuje vlastiti citatni stil koji profil ne opisuje. Njegov oblik ne pogađaj; do potvrde vrijedi zadano za struku: ${citationDialectText(choice.key) ?? choice.key} ${NEEDS_CONFIRMATION}`
  }
  if (choice.origin === 'struka') {
    return `Citatni dijalekt nije zadan profilom ni rukopisom; zadano za struku: ${citationDialectText(choice.key) ?? choice.key} ${NEEDS_CONFIRMATION}`
  }
  const base = citationLine({ citation: choice.key })
  if (choice.origin === 'napomena') return `${base} (iz napomene profila fakulteta. ${NEEDS_CONFIRMATION})`
  if (choice.origin === 'nacrt') return `${base} (nacrt iz uputa fakulteta, nepotvrđen u Lekti. ${NEEDS_CONFIRMATION})`
  return base
}
