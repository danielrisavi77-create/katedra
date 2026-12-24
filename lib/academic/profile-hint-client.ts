/**
 * Preglednik: učitaj Lektin profil iz public/katedra-pack.json kao DoctrineProfileHint.
 * Paket se dohvaća jednom i čuva u memoriji; neuspjeh ne ostaje u predmemoriji.
 */

import type { DisplayRule } from '../manuscript/palette'
import { agreedUnitCitation } from './citation-style'
import type { DocumentFacts, Margins } from './document-format'
import type { LegacyWorkType } from '../manuscript/types'
import { normalizeProfileDraft, normalizeProfileWriting, type DoctrineProfileHint } from './profile-hint'
import { ruleCoverage, type RuleCoverage } from './rule-coverage'

const PACK_URL = '/katedra-pack.json'

type PackProfile = {
  id?: string
  unitId?: string
  label?: string
  status?: string
  citation?: string
  wordMin?: number
  wordMax?: number
  pageMin?: number
  pageMax?: number
  charMin?: number
  charMax?: number
  minReferences?: number
  sections?: string[]
  manualChecks?: string[]
  submissionFacts?: string[]
  facts?: string[]
  writing?: unknown
  draft?: unknown
  font?: unknown
  size?: unknown
  spacing?: unknown
  margins?: unknown
  justify?: unknown
  pageNumbering?: unknown
  footnoteSize?: unknown
  titlePage?: unknown
  workTypes?: unknown
}

type PackUnit = { id?: string; name?: string; inst?: string }
type Pack = { profiles: Map<string, PackProfile>; units: Map<string, PackUnit> }

let packPromise: Promise<Pack> | null = null

async function fetchPack(): Promise<Pack> {
  const response = await fetch(PACK_URL, { headers: { accept: 'application/json' } })
  if (!response.ok) throw new Error(`katedra-pack: ${response.status}`)
  const data = (await response.json()) as { profiles?: PackProfile[]; units?: PackUnit[] }
  const profiles = new Map<string, PackProfile>()
  for (const profile of Array.isArray(data.profiles) ? data.profiles : []) {
    if (profile?.id) profiles.set(profile.id, profile)
  }
  const units = new Map<string, PackUnit>()
  for (const unit of Array.isArray(data.units) ? data.units : []) {
    if (unit?.id) units.set(unit.id, unit)
  }
  return { profiles, units }
}

async function readPack(): Promise<Pack | null> {
  if (!packPromise) {
    packPromise = fetchPack()
    packPromise.catch(() => { packPromise = null })
  }
  try {
    return await packPromise
  } catch {
    packPromise = null
    return null
  }
}

function toHint(p: PackProfile): DoctrineProfileHint {
  const hint: DoctrineProfileHint = {}
  // Id bira pravilo stranice uz citat (page-locator), isto kao na serveru.
  if (p.id) hint.id = p.id
  if (p.label) hint.label = p.label
  if (p.status) hint.status = p.status
  if (typeof p.citation === 'string' && p.citation) hint.citation = p.citation
  if (typeof p.wordMin === 'number') hint.wordMin = p.wordMin
  if (typeof p.wordMax === 'number') hint.wordMax = p.wordMax
  if (typeof p.pageMin === 'number') hint.pageMin = p.pageMin
  if (typeof p.pageMax === 'number') hint.pageMax = p.pageMax
  if (typeof p.charMin === 'number') hint.charMin = p.charMin
  if (typeof p.charMax === 'number') hint.charMax = p.charMax
  if (typeof p.minReferences === 'number') hint.minReferences = p.minReferences
  if (Array.isArray(p.sections)) hint.sections = p.sections
  if (Array.isArray(p.manualChecks)) hint.manualChecks = p.manualChecks
  if (Array.isArray(p.submissionFacts)) hint.submissionFacts = p.submissionFacts
  // Kratke činjenice profila: u njima je i opseg naveden samo tekstom ("preporučeni opseg oko 30 stranica").
  if (Array.isArray(p.facts)) hint.facts = p.facts
  const writing = normalizeProfileWriting(p.writing)
  if (writing) hint.writing = writing
  const draft = normalizeProfileDraft(p.draft)
  if (draft) hint.draft = draft
  return hint
}

/** Sastavnica i njezin stil za provjere poglavlja u pregledniku: isti sloj koji server daje piscu (resolveEngineProfile). */
export async function loadCitationLayer(profileId?: string | null, unitId?: string | null): Promise<{ unitId?: string; citation?: string }> {
  if (!profileId && !unitId) return {}
  const pack = await readPack()
  const unit = (profileId ? pack?.profiles.get(profileId)?.unitId : undefined) || unitId || undefined
  return { unitId: unit, citation: pack ? agreedUnitCitation(pack.profiles.values(), unit)?.citation : undefined }
}

export async function loadProfileHint(profileId?: string | null): Promise<DoctrineProfileHint | null> {
  if (!profileId) return null
  const profile = (await readPack())?.profiles.get(profileId)
  return profile ? toHint(profile) : null
}

const PACK_WORK_TYPE: Record<LegacyWorkType, string> = { s: 'seminar', z: 'final', d: 'graduate', p: 'specialist', r: 'doctoral' }

/** Što o pravilima znamo za ustanovu, studij i vrstu rada; null kad paket nije dostupan (tada se ništa ne tvrdi). */
export async function loadRuleCoverage(input: { profileId?: string | null; unitId?: string | null; workType: LegacyWorkType }): Promise<RuleCoverage | null> {
  const pack = await readPack()
  if (!pack) return null
  const profile = input.profileId ? pack.profiles.get(input.profileId) : undefined
  const unit = pack.units.get(profile?.unitId || input.unitId || '')
  const type = PACK_WORK_TYPE[input.workType]
  const profilesForType = unit ? [...pack.profiles.values()].filter((item) => item.unitId === unit.id && Array.isArray(item.workTypes) && item.workTypes.includes(type)).length : 0
  // Profil druge vrste rada (student je promijenio vrstu) ne vrijedi kao pravilo za ovu.
  const applies = profile && (!Array.isArray(profile.workTypes) || profile.workTypes.includes(type))
  return ruleCoverage({ workType: input.workType, profile: applies ? toHint(profile) : null, unitName: unit?.name, profilesForType })
}

const text = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' && value.trim() && value.trim().length <= max ? value.trim() : undefined
const inRange = (value: unknown, min: number, max: number): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : undefined

/**
 * Podaci za izgled Word dokumenta: tipografija profila i naziv ustanove. Odvojeno od
 * DoctrineProfileHint jer upute modelu ne trebaju font ni prored. Neuspjeh dohvata vraća
 * prazne činjenice, pa izvoz otvoreno pada na zadane vrijednosti (i tako ih prijavljuje).
 */
/** Margine iz paketa samo kad su sve četiri strane broj u razumnom rasponu (cm); inače zadane. */
export function packMargins(value: unknown): Margins | undefined {
  if (!value || typeof value !== 'object') return undefined
  const source = value as Record<string, unknown>
  const out: Partial<Margins> = {}
  for (const side of ['top', 'right', 'bottom', 'left'] as const) {
    const cm = source[side]
    if (typeof cm !== 'number' || !Number.isFinite(cm) || cm < 1 || cm > 5) return undefined
    out[side] = cm
  }
  return out as Margins
}

/** Pravilo o datumu pristupa iz writing bloka paketa: samo izričit boolean, inače nema podatka (ostaje sadašnje ponašanje). */
export function packAccessDate(writing: unknown): boolean | undefined {
  if (!writing || typeof writing !== 'object' || Array.isArray(writing)) return undefined
  const value = (writing as Record<string, unknown>).accessDate
  return typeof value === 'boolean' ? value : undefined
}

/** Položaj natpisa iz writing bloka paketa: samo poznate vrijednosti. */
export function packCaptions(writing: unknown): DocumentFacts['captions'] {
  const captions = normalizeProfileWriting(writing)?.captions
  return captions && (captions.table || captions.figure) ? captions : undefined
}

/**
 * Traži li profil naslove poglavlja tiskanim slovima. Paket to pravilo nosi samo kao rečenicu u ručnim provjerama, pa se
 * prepoznaju točno dva oblika koja u njemu postoje; svaka druga rečenica ostaje bez učinka.
 */
export function packChapterTitlesUppercase(manualChecks: unknown): boolean {
  return Array.isArray(manualChecks) && manualChecks.some((check) => typeof check === 'string'
    && /\bnaslov 1\. razine tiskanim slovima\b|\bnazivi poglavlja velikim (?:podebljanim )?slovima\b/i.test(check))
}

/**
 * Pravilo o izgledu prikaza. Paket nema polje za boje, pa se prepoznaju samo izričite rečenice ručnih provjera i činjenica:
 * crno-bijeli prikazi i tablice po APA stilu (samo vodoravne crte). Druga rečenica o prikazima nema učinka.
 */
export function packDisplayRule(...lists: unknown[]): DisplayRule | undefined {
  const lines = lists.flatMap((list) => (Array.isArray(list) ? list : [])).filter((line): line is string => typeof line === 'string')
  const display = '(?:tablic|prikaz|grafikon|slik|ilustracij|dijagram)\\p{L}*'
  const mono = lines.some((line) => new RegExp(`${display}[^.;]*\\bcrno[- ]bijel|\\bcrno[- ]bijel\\p{L}*[^.;]*${display}`, 'iu').test(line) && !/nije obve|mogu biti|može biti|preporuč/iu.test(line))
  const apa = lines.some((line) => new RegExp(`(?:tablic|prikaz)\\p{L}*[^.;]*\\bAPA stil`, 'iu').test(line))
  if (!mono && !apa) return undefined
  return {
    mono,
    tableLook: apa ? 'crte' : null,
    text: [mono && 'Profil fakulteta traži crno-bijele prikaze.', apa && 'Profil fakulteta traži prikaze po APA stilu: tablice imaju samo vodoravne crte, bez obojenih redaka.'].filter(Boolean).join(' '),
  }
}

/** Naslovnica iz paketa: samo poznata polja, retci kao kratki tekst. */
export function packTitlePage(value: unknown): DocumentFacts['titlePage'] {
  if (!value || typeof value !== 'object') return undefined
  const source = value as Record<string, unknown>
  const lines = Array.isArray(source.lines) ? source.lines.map((line) => text(line, 160)).filter((line): line is string => Boolean(line)).slice(0, 8) : []
  const typography = text(source.typography, 40)
  const page: NonNullable<DocumentFacts['titlePage']> = {}
  if (lines.length) page.lines = lines
  if (typography) page.typography = typography
  if (source.mentorRequired === true) page.mentorRequired = true
  return Object.keys(page).length ? page : undefined
}

export async function loadDocumentFacts(profileId?: string | null, unitId?: string | null): Promise<DocumentFacts> {
  if (!profileId && !unitId) return { profileFound: false }
  const pack = await readPack()
  if (!pack) return { profileFound: false, packUnavailable: true }
  const profile = profileId ? pack.profiles.get(profileId) : undefined
  const unit = pack.units.get(unitId || profile?.unitId || '')
  const facts: DocumentFacts = { profileFound: Boolean(profile) }
  if (profile) {
    facts.status = profile.status === 'verified' ? 'verified' : 'partial'
    if (profile.label) facts.profileLabel = profile.label
    facts.hint = toHint(profile)
    if (profile.unitId) facts.unitId = profile.unitId
    const font = text(profile.font, 60)
    const size = inRange(profile.size, 8, 16)
    const spacing = inRange(profile.spacing, 1, 3)
    const citation = text(profile.citation, 40)
    if (font) facts.font = font
    if (size !== undefined) facts.size = size
    if (spacing !== undefined) facts.spacing = spacing
    if (citation) facts.citation = citation
    const accessDate = packAccessDate(profile.writing)
    if (accessDate !== undefined) facts.accessDate = accessDate
    const margins = packMargins(profile.margins)
    if (margins) facts.margins = margins
    if (profile.justify === true) facts.justify = true
    if (profile.pageNumbering === 'od-uvoda' || profile.pageNumbering === 'rimski-pa-arapski') facts.pageNumbering = profile.pageNumbering
    const footnoteSize = inRange(profile.footnoteSize, 6, 14)
    if (footnoteSize !== undefined) facts.footnoteSize = footnoteSize
    const captions = packCaptions(profile.writing)
    if (captions) facts.captions = captions
    if (packChapterTitlesUppercase(profile.manualChecks)) facts.chapterTitlesUppercase = true
    const displayRule = packDisplayRule(profile.manualChecks, profile.facts)
    if (displayRule) facts.displayRule = displayRule
    const titlePage = packTitlePage(profile.titlePage)
    if (titlePage) facts.titlePage = titlePage
    if (Array.isArray(profile.sections)) facts.sections = profile.sections.filter((label): label is string => typeof label === 'string')
  }
  const shared = agreedUnitCitation(pack.profiles.values(), profile?.unitId || unitId)
  if (shared) facts.unitCitation = shared.citation
  const unitName = text(unit?.name, 160)
  const institution = text(unit?.inst, 160)
  if (unitName) facts.unitName = unitName
  if (institution) facts.institution = institution
  return facts
}

/** Samo za testove. */
export function resetProfileHintCache(): void {
  packPromise = null
}
