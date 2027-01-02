import type { LegacyWorkType } from './types'

export type AcademicUnit = {
  id: string
  name: string
  inst: string
  profiles: string[]
}

export type AcademicProfile = {
  id: string
  unitId: string
  label: string
  workTypes: string[]
  /** Status pravila iz Lektina paketa (verified | partial | research | generic); izostavljen ako ga paket nema. */
  status?: string
}

export type UnitRuleStatus = 'verified' | 'official' | 'none'

/** Kratki natpis uz fakultet u pretrazi: što o pravilima zaista znamo. */
export const UNIT_RULE_STATUS_LABEL: Record<UnitRuleStatus, string> = {
  verified: 'pravila potvrđena',
  official: 'službene upute',
  none: 'bez potvrđenih pravila',
}

/** Najbolji status među profilima ustanove: potvrđena pravila, službene upute ili ništa potvrđeno. */
export function unitRuleStatus(catalog: AcademicCatalog, unitId: string): UnitRuleStatus {
  const statuses = catalog.profiles.filter((profile) => profile.unitId === unitId).map((profile) => profile.status)
  if (statuses.includes('verified')) return 'verified'
  if (statuses.includes('partial')) return 'official'
  return 'none'
}

export type AcademicCatalog = {
  units: AcademicUnit[]
  profiles: AcademicProfile[]
}

type AcademicPack = {
  units?: unknown
  profiles?: unknown
}

const workTypeByLegacyType: Record<LegacyWorkType, string> = {
  s: 'seminar',
  z: 'final',
  d: 'graduate',
  p: 'specialist',
  r: 'doctoral',
}

export function createAcademicCatalog(pack: AcademicPack): AcademicCatalog {
  return {
    units: Array.isArray(pack.units) ? pack.units.flatMap(toUnit) : [],
    profiles: Array.isArray(pack.profiles) ? pack.profiles.flatMap(toProfile) : [],
  }
}

export function findAcademicUnits(catalog: AcademicCatalog, query: string): AcademicUnit[] {
  const needle = normalizeCatalogText(query)
  if (!needle) return catalog.units.slice(0, 8)
  const direct = catalog.units.filter((unit) => [unit.id, unit.name, unit.inst].some((value) => normalizeCatalogText(value).includes(needle)))
  // Puni naziv ("Pravni fakultet Sveučilišta u Zagrebu") spaja naziv i sveučilište, pa svaka riječ upita smije doći iz bilo kojeg polja.
  const words = catalogWords(query)
  const byWords = words.length
    ? catalog.units.filter((unit) => !direct.includes(unit) && words.every((word) => unitWords(unit).some((own) => own.startsWith(word))))
    : []
  return [...direct, ...byWords].slice(0, 8)
}

export function resolveUniqueAcademicUnit(catalog: AcademicCatalog, query: string): AcademicUnit | null {
  const needle = normalizeCatalogText(query)
  if (!needle) return null
  const matches = catalog.units.filter((unit) => [unit.id, unit.name].some((value) => normalizeCatalogText(value) === needle))
  if (matches.length) return matches.length === 1 ? matches[0] : null
  // Puni službeni naziv: upit nosi sve riječi naziva jedinice i ništa što ne stoji u nazivu ili sveučilištu.
  const words = catalogWords(query)
  if (!words.length) return null
  const full = catalog.units.filter((unit) => {
    const name = catalogWords(unit.name)
    const own = unitWords(unit)
    return name.length > 0 && name.every((word) => words.includes(word)) && words.every((word) => own.includes(word))
  })
  return full.length === 1 ? full[0] : null
}

/** Padeži gradova iz naziva ustanova; ostale riječi upita uspoređuju se u obliku u kojem su upisane. */
const CITY_FORMS: Record<string, string> = {
  zagrebu: 'zagreb', zagreba: 'zagreb', splitu: 'split', splita: 'split', rijeci: 'rijeka', rijeke: 'rijeka', osijeku: 'osijek', osijeka: 'osijek',
  puli: 'pula', pule: 'pula', zadru: 'zadar', zadra: 'zadar', dubrovniku: 'dubrovnik', dubrovnika: 'dubrovnik', slavonskom: 'slavonski', brodu: 'brod',
}
/** Riječi koje ne razlikuju ustanove. */
const GENERIC_WORDS = new Set(['sveuciliste', 'sveucilista', 'sveucilistu', 'sveucilisni', 'sastavnica'])

function catalogWords(value: string): string[] {
  return [...new Set(normalizeCatalogText(value).split(' ').filter((word) => word.length > 1 && !GENERIC_WORDS.has(word)).map((word) => CITY_FORMS[word] ?? word))]
}

function unitWords(unit: AcademicUnit): string[] {
  return [...catalogWords(unit.name), ...catalogWords(unit.inst), normalizeCatalogText(unit.id)]
}

/** Svi profili jedinice za vrstu rada, bez granice; za izbornike bez pretrage. */
export function listProfilesForUnit(catalog: AcademicCatalog, unitId: string, workType: LegacyWorkType): AcademicProfile[] {
  const canonicalWorkType = workTypeByLegacyType[workType]
  return catalog.profiles.filter((profile) => profile.unitId === unitId && profile.workTypes.includes(canonicalWorkType))
}

/** Pretraga profila za polja s upitom; vraca najvise 12 pogodaka. */
export function findProfilesForUnit(catalog: AcademicCatalog, unitId: string, workType: LegacyWorkType, query = ''): AcademicProfile[] {
  const needle = normalizeCatalogText(query)
  return listProfilesForUnit(catalog, unitId, workType)
    .filter((profile) => !needle || normalizeCatalogText(profile.label).includes(needle) || normalizeCatalogText(profile.id).includes(needle))
    .slice(0, 12)
}

export function normalizeCatalogText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('hr')
    // đ se ne rastavlja u NFD-u: bez ovoga "građevinski" postaje "gra evinski".
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function displayAcademicProfile(profile: AcademicProfile): string {
  const parts = profile.label.split('·').map((part) => part.trim()).filter(Boolean)
  if (parts.length < 2) return profile.label
  const visible = parts
    .slice(1)
    .filter((part) => !isWorkTypeLabel(part))
    .map((part) => part.replace(STUDY_PREFIX, ''))
    .filter(Boolean)
  return visible.length ? visible.join(' — ') : profile.label
}

const STUDY_PREFIX = /^(prijediplomska|prijediplomsko|diplomska|diplomsko|doktorski studij)\s+/i
/** Vrsta rada u oznaci profila, i u širem obliku ("specijalistički završni rad", "doktorska disertacija"). */
const namesWorkType = (part: string): boolean => /\b(seminarski|zavrsni|diplomski|magistarski|specijalisticki|doktorski|akademski)\b.*\brad\b|disertacija|master s thesis/.test(normalizeCatalogText(part))

/**
 * Redak sa studijem na naslovnici. Podaci rada čuvaju cijelu oznaku profila ("FPZG · diplomsko Novinarstvo · diplomski rad"), a na
 * naslovnicu ide samo studij; oznaka bez studija ("FPZG · opći akademski rad") ne daje redak. Studij koji je upisao student ostaje kako je napisan.
 */
export function titlePageProgram(program: string | undefined): string {
  const value = program?.trim() ?? ''
  const parts = value.split('·').map((part) => part.trim()).filter(Boolean)
  if (parts.length < 2) return /,.*\b(rad|radovi|seminar\w*|disertacija)\b/i.test(value) ? '' : value
  const end = parts.findIndex(namesWorkType)
  if (end < 1) return value
  const study = parts.slice(1, end).map((part) => part.replace(STUDY_PREFIX, '')).filter(Boolean).join(' · ')
  return study.charAt(0).toLocaleUpperCase('hr') + study.slice(1)
}

function toUnit(value: unknown): AcademicUnit[] {
  if (!isRecord(value) || !isNonEmptyString(value.id) || !isNonEmptyString(value.name)) return []
  return [{
    id: value.id,
    name: value.name,
    inst: isNonEmptyString(value.inst) ? value.inst : '',
    profiles: Array.isArray(value.profiles) ? value.profiles.filter(isNonEmptyString) : [],
  }]
}

function toProfile(value: unknown): AcademicProfile[] {
  if (!isRecord(value) || !isNonEmptyString(value.id) || !isNonEmptyString(value.unitId) || !isNonEmptyString(value.label)) return []
  return [{
    id: value.id,
    unitId: value.unitId,
    label: value.label,
    workTypes: Array.isArray(value.workTypes) ? value.workTypes.filter(isNonEmptyString) : [],
    ...(isNonEmptyString(value.status) ? { status: value.status } : {}),
  }]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object'
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim())
}

function isWorkTypeLabel(value: string): boolean {
  return /\b(seminarski|završni|diplomski|specijalistički|doktorski)\s+rad\b|master'?s\s+thesis|opći akademski rad/i.test(value)
}
