// JEDAN izbor citatnog stila za pisca, provjeru, popis literature i Word izvoz. Prije su postojala tri: uputa modelu
// (citation-choice), izvoz (document-format) i provjere poglavlja (autopilot-checks), pa je za 283 od tadašnjih 498 profila pisac citirao
// brojevima ili fusnotama, a popis izlazio kao autor-godina. Bez doktrine i servera: uvozi ga i preglednik.
import { detectDiscipline, DISCIPLINES, type DisciplineId } from './disciplines'
import { pageLocatorPolicy, type PageLocatorPolicy } from './page-locator'
import { profileWithDraft, type DoctrineProfileHint } from './profile-hint'

export type CitationOrigin = 'profil' | 'nacrt' | 'student' | 'napomena' | 'sloj' | 'struka'
export type CitationLayout = 'autor-godina' | 'biljeske' | 'brojcani' | 'nepoznato'

/** Poznati stilovi i raspored citata. Isti ključevi kao CITATION_DIALECTS (lib/agents/doctrine); jednakost drži test. */
export const CITATION_LAYOUTS: Readonly<Record<string, Exclude<CitationLayout, 'nepoznato'>>> = {
  'autor-godina': 'autor-godina',
  fpzg: 'autor-godina',
  'apa-hr': 'autor-godina',
  efzg: 'autor-godina',
  apa: 'autor-godina',
  apa6: 'autor-godina',
  apa7: 'autor-godina',
  harvard: 'autor-godina',
  'chicago-author': 'autor-godina',
  'pravo-social-author': 'autor-godina',
  'chicago-notes': 'biljeske',
  'legal-footnote': 'biljeske',
  'pravo-fusnote': 'biljeske',
  'pravo-fusnota': 'biljeske',
  oscola: 'biljeske',
  vancouver: 'brojcani',
  ieee: 'brojcani',
}

/** Poznati ključ iz zapisa profila ili slobodnog unosa studenta ("APA 7", "Chicago (fusnote)"); null kad nije prepoznat. */
export function knownCitationKey(value: string | null | undefined): string | null {
  const key = (value ?? '').trim().toLowerCase()
  if (Object.hasOwn(CITATION_LAYOUTS, key)) return key
  const norm = key.replace(/[^a-zčćđšž0-9]+/g, '')
  if (!norm) return null
  if (/^apa(?:6|vi(?!i)|šest)/.test(norm)) return 'apa6'
  if (/^apa(?:7|vii|sed)/.test(norm)) return 'apa7'
  if (norm.startsWith('apa')) return /[0-9]/.test(norm) ? null : 'apa'
  if (norm.startsWith('harvard')) return 'harvard'
  if (norm.startsWith('vancouver')) return 'vancouver'
  if (norm.startsWith('ieee')) return 'ieee'
  if (norm.startsWith('chicago')) return /notes|fusnot|bilješk|biljesk/.test(norm) ? 'chicago-notes' : 'chicago-author'
  if (norm.startsWith('oscola')) return 'oscola'
  if (norm.startsWith('fpzg')) return 'fpzg'
  if (/^(?:autorgodina|autordatum|authordate|authoryear)/.test(norm)) return 'autor-godina'
  return null
}

export function citationLayout(key: string | null | undefined): CitationLayout {
  const known = knownCitationKey(key)
  return known ? CITATION_LAYOUTS[known] : 'nepoznato'
}

/** Naziv stila koji razumiju provjere poglavlja (lib/quality/style, argument, verify-rewrite). */
export function checkerCitationStyle(key: string | null | undefined): 'autor-godina' | 'apa' | 'apa-hr' | 'harvard' | 'ieee' | 'vancouver' | 'legal-footnote' {
  const known = knownCitationKey(key)
  if (known === 'ieee' || known === 'vancouver' || known === 'harvard' || known === 'apa' || known === 'apa-hr') return known
  if (known === 'apa6' || known === 'apa7') return 'apa'
  if (known === 'efzg') return 'apa-hr'
  return known && CITATION_LAYOUTS[known] === 'biljeske' ? 'legal-footnote' : 'autor-godina'
}

export interface CitationStyleChoice {
  /** Ključ stila (mala slova), npr. "apa7"; nepoznat unos ostaje kakav jest uz `known: false`. */
  key: string
  known: boolean
  origin: CitationOrigin
  /** Potpisani profil s potvrđenim statusom; sve ostalo student potvrđuje u službenim uputama. */
  confirmed: boolean
  /** Dijalekt se piše fusnotama (Chicago, pravni stil), ne autor-godina u zagradi. */
  footnotes: boolean
  /** Dijalekt je brojčani (IEEE, Vancouver): tekst nosi ključ izvora, a broj dodjeljuje kod (lib/manuscript/citation-keys). */
  numeric: boolean
  /** Kad citat nosi stranicu: uz svaki citat ili samo uz doslovni navod (page-locator). */
  pages: PageLocatorPolicy
  /** Profil kaže da fakultet ima vlastiti stil ("custom"), ali ne i koji: vrijedi sljedeći izvor, uz izričitu napomenu. */
  ownStyle?: true
}

export interface CitationStyleInput {
  profile?: DoctrineProfileHint | null
  /** Stil koji je student zadao (meta.citationStyle). */
  student?: string | null
  /** Ključ iz sloja fakulteta. */
  overlay?: string | null
  discipline: DisciplineId
  /** Lektin unitId (sloj fakulteta ili rukopis): FPZG traži stranicu uz svaki citat bez obzira na stil. */
  unitId?: string | null
}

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

const clean = (value: unknown): string => {
  const text = typeof value === 'string' ? value.toLowerCase().trim() : ''
  return knownCitationKey(text) ?? text
}

/** Profil > student > napomena profila > sloj fakulteta > struka. Profil s nacrtom: nacrt vrijedi samo gdje potpisani profil šuti. */
export function chooseCitationStyle(input: CitationStyleInput): CitationStyleChoice {
  const merged = profileWithDraft(input.profile)
  const structured = clean(merged.profile?.citation)
  // "custom" nije dijalekt: bez ovoga je uputa glasila 'dijalekt je "custom"', a stil koji je student zadao nije vrijedio.
  const ownStyle = structured === 'custom'
  const fromProfile = ownStyle ? '' : structured
  const fromFacts = statedCitation(input.profile?.facts)
  const fromStudent = clean(input.student)
  const fromOverlay = clean(input.overlay)
  const pick = (key: string, origin: CitationOrigin): CitationStyleChoice => {
    const known = Object.hasOwn(CITATION_LAYOUTS, key)
    const layout = known ? CITATION_LAYOUTS[key] : 'nepoznato'
    return { key, known, origin, confirmed: origin === 'profil' && known && input.profile?.status === 'verified', footnotes: layout === 'biljeske', numeric: layout === 'brojcani', pages: pageLocatorPolicy({ style: key, profileId: input.profile?.id, unitId: input.unitId }), ...(ownStyle ? { ownStyle } : {}) }
  }
  if (fromProfile) return pick(fromProfile, merged.draftKeys.has('citation') ? 'nacrt' : 'profil')
  if (fromStudent) return pick(fromStudent, 'student')
  if (fromFacts) return pick(fromFacts, 'napomena')
  if (fromOverlay) return pick(fromOverlay, 'sloj')
  return pick(DISCIPLINES[input.discipline].defaultCitation, 'struka')
}

/** Stil iz sloja fakulteta (lib/server/writing-engine/faculties) po Lektinoj sastavnici; jednakost sa slojem drži test. */
export const FACULTY_CITATION: Readonly<Record<string, string>> = { fpzg: 'fpzg' }

/** Najmanje profila ustanove koji se moraju složiti da njihov stil vrijedi za vrstu rada bez podatka. */
const MIN_AGREEING_PROFILES = 2

/**
 * Citatni stil na kojem se slažu svi profili ustanove koji stil navode (potpisani sloj, najmanje dva). Opće pravilo ustanove za vrstu rada
 * ili studij o kojem Lekta nema podatak; nije potvrda za tu vrstu rada. Neslaganje, vlastiti stil ("custom") ili premalo profila: null.
 */
export function agreedUnitCitation(profiles: Iterable<{ unitId?: unknown; citation?: unknown }>, unitId?: string | null): { citation: string; profiles: number } | null {
  if (!unitId) return null
  const stated = Array.from(profiles).filter((item) => item.unitId === unitId && typeof item.citation === 'string' && item.citation.trim()).map((item) => String(item.citation).trim().toLowerCase())
  return stated.length >= MIN_AGREEING_PROFILES && new Set(stated).size === 1 && stated[0] !== 'custom' ? { citation: stated[0], profiles: stated.length } : null
}

/** Stil rada iz podataka rukopisa i profila: isti odgovor u pregledniku (provjere, izvoz) i na serveru (upute). */
export function manuscriptCitationStyle(meta: { citationStyle?: string; unitId?: string; institution?: string; program?: string } | null | undefined, profile?: DoctrineProfileHint | null, layer?: { unitId?: string | null; /** Stil sloja fakulteta ili opće pravilo ustanove (agreedUnitCitation). */ citation?: string | null } | null): CitationStyleChoice {
  const unitId = layer?.unitId || meta?.unitId
  return chooseCitationStyle({
    profile, unitId, student: meta?.citationStyle, overlay: (unitId ? FACULTY_CITATION[unitId] : null) ?? layer?.citation,
    discipline: detectDiscipline({ profileLabel: profile?.label, unitId: meta?.unitId, institution: meta?.institution, program: meta?.program }),
  })
}
