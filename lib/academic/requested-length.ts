// Opseg koji traži mentor ili fakultet (studentov unos) i njegov odnos prema pravilu profila. Čisto, bez ovisnosti o
// serveru: istu računicu koriste sučelje (objašnjenje i sukob) i specifikacija rada (paper-spec/resolve.ts).
import { CHARS_PER_WORD, WORDS_PER_PAGE } from './length-units'
import { profileWithDraft, type DoctrineProfileHint } from './profile-hint'
import { statedLength } from './profile-length'

export type RequestedLengthUnit = 'stranice' | 'rijeci'
export interface RequestedLength { min?: number; max?: number; unit: RequestedLengthUnit }

const LIMIT: Record<RequestedLengthUnit, number> = { stranice: 1000, rijeci: 300_000 }

/** Valjan unos ili undefined: cijeli pozitivni brojevi, barem jedna granica, "od" ne veći od "do". Ništa se ne popravlja potiho. */
export function normalizeRequestedLength(value: unknown): RequestedLength | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  if (raw.unit !== 'stranice' && raw.unit !== 'rijeci') return undefined
  const unit = raw.unit
  const bound = (item: unknown): number | undefined | null => {
    if (item === undefined || item === null) return undefined
    return typeof item === 'number' && Number.isInteger(item) && item > 0 && item <= LIMIT[unit] ? item : null
  }
  const min = bound(raw.min)
  const max = bound(raw.max)
  if (min === null || max === null || (min === undefined && max === undefined) || (min !== undefined && max !== undefined && min > max)) return undefined
  return { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}), unit }
}

export interface RequestedWords {
  /** Raspon za specifikaciju, u riječima. */
  min: number
  max: number
  /** Upravo ono što je student upisao (u riječima): po tome se sudi o sukobu s profilom. */
  entered: { min?: number; max?: number }
}

/**
 * Riječi iz unosa. Jedan broj ("30 stranica", od = do) je približan cilj: raspon 90 do 110 posto. Samo donja ili samo
 * gornja granica izvodi drugu kao kod profila (125 odnosno 75 posto).
 */
export function requestedWords(value: unknown): RequestedWords | null {
  const length = normalizeRequestedLength(value)
  if (!length) return null
  const factor = length.unit === 'stranice' ? WORDS_PER_PAGE : 1
  const min = length.min === undefined ? undefined : length.min * factor
  const max = length.max === undefined ? undefined : length.max * factor
  const entered = { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) }
  if (min !== undefined && max !== undefined) {
    return min === max ? { min: Math.round(min * 0.9), max: Math.round(max * 1.1), entered } : { min, max, entered }
  }
  return min !== undefined ? { min, max: Math.round(min * 1.25), entered } : { min: Math.round((max as number) * 0.75), max: max as number, entered }
}

export interface LengthRule { min?: number; max?: number }

export interface FittedLength {
  /** false: traženi opseg ne dodiruje pravilo profila, pa vrijedi samo pravilo. */
  fits: boolean
  min: number
  max: number
  /** Upisani opseg izlazi iz pravila profila (potpuno ili djelomično). */
  conflict: boolean
}

const RANGE_ROOM = 0.1

/** Tvrdo pravilo profila (min ili max) ima prednost: traženi opseg se reže na pravilo; kad ga uopće ne dodiruje, fits = false. */
export function fitToRule(requested: { min: number; max: number; entered?: { min?: number; max?: number } }, rule: LengthRule): FittedLength {
  const entered = requested.entered ?? requested
  const lowest = entered.min ?? entered.max ?? requested.min
  const highest = entered.max ?? entered.min ?? requested.max
  const conflict = (rule.min !== undefined && lowest < rule.min) || (rule.max !== undefined && highest > rule.max)
  const min = Math.max(requested.min, rule.min ?? 0)
  const max = Math.min(requested.max, rule.max ?? Number.POSITIVE_INFINITY)
  // Rez koji ostavi jednu brojku nije raspon ("12000 do 12000", test engina 2026-12-22): prostor od 10 posto ide ispod gornje
  // granice. Prije je uz najmanji opseg profila išao iznad onoga što je student zadao (12000 do 13200 uz traženih 6000 do 12000).
  if (conflict && min <= max && max - min < min * RANGE_ROOM) {
    if (rule.min !== undefined && lowest < rule.min) return { fits: true, min: Math.max(Math.round(max * (1 - RANGE_ROOM)), requested.min), max, conflict }
    return { fits: true, min: Math.max(Math.round(max * (1 - RANGE_ROOM)), rule.min ?? 0), max, conflict }
  }
  return min <= max ? { fits: true, min, max, conflict } : { fits: false, min: requested.min, max: requested.max, conflict: true }
}

export interface ProfileLength {
  /** Tvrde granice u riječima; prazno kod približne preporuke. */
  rule: LengthRule
  /** Približna preporuka ("oko 30 stranica"), u riječima. */
  approx?: number
  /** Kako je profil to zapisao. */
  quote: string
}

/** Broj za sučelje, s točkom za tisućice. */
export const formatCount = (value: number): string => value.toLocaleString('hr-HR')

const span = (min: number | undefined, max: number | undefined, unit: string) =>
  min !== undefined && max !== undefined ? `${formatCount(min)} do ${formatCount(max)} ${unit}` : min !== undefined ? `najmanje ${formatCount(min)} ${unit}` : `najviše ${formatCount(max as number)} ${unit}`

/** Opseg koji profil navodi, istim redom kao specifikacija: riječi, znakovi, stranice, pa iskaz u napomenama. */
export function profileLength(hint: DoctrineProfileHint | null | undefined): ProfileLength | null {
  const profile = profileWithDraft(hint).profile
  if (!profile) return null
  const rule = (min: number | undefined, max: number | undefined, factor: number): LengthRule =>
    ({ ...(min ? { min: Math.round(min * factor) } : {}), ...(max ? { max: Math.round(max * factor) } : {}) })
  if (profile.wordMin || profile.wordMax) return { rule: rule(profile.wordMin, profile.wordMax, 1), quote: span(profile.wordMin, profile.wordMax, 'riječi') }
  if (profile.charMin || profile.charMax) return { rule: rule(profile.charMin, profile.charMax, 1 / CHARS_PER_WORD), quote: span(profile.charMin, profile.charMax, 'znakova') }
  if (profile.pageMin || profile.pageMax) return { rule: rule(profile.pageMin, profile.pageMax, WORDS_PER_PAGE), quote: span(profile.pageMin, profile.pageMax, 'stranica') }
  const stated = statedLength([...(profile.facts ?? []), ...(profile.submissionFacts ?? [])])
  if (!stated) return null
  return stated.approx !== undefined
    ? { rule: {}, approx: stated.approx, quote: stated.quote }
    : { rule: rule(stated.min, stated.max, 1), quote: stated.quote }
}

export interface LengthExplanation {
  /** Odakle je zadana vrijednost kad student ništa ne upiše. */
  source: string
  /** Sukob upisanog opsega s pravilom ili preporukom profila; null kad ga nema. */
  conflict: string | null
  /** Opseg u riječima koji Katedra cilja iz studentova unosa; null bez valjanog unosa. */
  applied: { min: number; max: number } | null
}

export function explainLength(value: unknown, profile: DoctrineProfileHint | null | undefined): LengthExplanation {
  const rule = profileLength(profile)
  const source = !rule
    ? 'Profil ne navodi opseg. Ako polje ostane prazno, Katedra uzima smjernice fakulteta kad ih ima, inače uobičajen opseg za vrstu rada i struku.'
    : rule.approx !== undefined
      ? `Ako polje ostane prazno, cilja se približna preporuka profila: oko ${rule.quote}.`
      : `Profil propisuje opseg: ${rule.quote}. Ta granica vrijedi i kad upišeš drukčiji broj.`
  const requested = requestedWords(value)
  if (!requested) return { source, conflict: null, applied: null }
  if (!rule) return { source, conflict: null, applied: { min: requested.min, max: requested.max } }
  if (rule.approx !== undefined) {
    const lowest = requested.entered.min ?? requested.min
    const highest = requested.entered.max ?? requested.max
    const outside = rule.approx < lowest * 0.9 || rule.approx > highest * 1.1
    return { source, applied: { min: requested.min, max: requested.max }, conflict: outside ? `Upisani opseg odstupa od preporuke profila (oko ${rule.quote}). Vrijedi tvoj unos; odstupanje potvrdi s mentorom.` : null }
  }
  const fitted = fitToRule(requested, rule.rule)
  if (!fitted.fits) return { source, applied: null, conflict: `Upisani opseg je izvan pravila profila (${rule.quote}). Vrijedi pravilo profila; provjeri s mentorom.` }
  return { source, applied: { min: fitted.min, max: fitted.max }, conflict: fitted.conflict ? `Upisani opseg dijelom izlazi iz pravila profila (${rule.quote}). Cilja se opseg uz pravilo profila: ${formatCount(fitted.min)} do ${formatCount(fitted.max)} riječi.` : null }
}
