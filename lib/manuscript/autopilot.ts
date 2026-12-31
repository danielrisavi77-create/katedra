/**
 * Autopilot (val 1b, docs/product/KAKO_NASTAJE_RAD.md): čiste funkcije za čitanje plana, primjenu
 * plana na rukopis, redoslijed pisanja i čitanje završnog pregleda. Upute modelu (prompti) za plan,
 * poglavlja, sažetak, izjavu i pregled žive samo na serveru: lib/server/writing-engine.
 * Bez I/O. Katedra radi sadržaj i proces; formu dokumenta provjerava samo Lekta.
 */

import { englishTitle, workLanguage } from '../academic/work-language'
import { explainLength, type RequestedLength } from '../academic/requested-length'
import { DISCIPLINES, detectDiscipline, type DisciplineId } from '../academic/disciplines'
import { normalizeSectionTitle, sectionRole, type SectionRole } from '../academic/section-roles'
import type { DoctrineProfileHint } from '../academic/profile-hint'
import { countDocumentWords, createManuscript, createSection, documentText } from './model'
import type { LegacyWorkType, ManuscriptSectionKind, ManuscriptSectionV1, ManuscriptV1 } from './types'

export const WORDS_PER_PAGE = 300
export const PLAN_JSON_OPEN = '<!-- PLAN:JSON -->'
export const PLAN_JSON_CLOSE = '<!-- /PLAN:JSON -->'
export const AUDIT_JSON_OPEN = '<!-- PREGLED:JSON -->'
export const AUDIT_JSON_CLOSE = '<!-- /PREGLED:JSON -->'

const DEFAULT_PAGES: Record<LegacyWorkType, number> = { s: 10, z: 30, d: 60, p: 80, r: 250 }
const SUMMARY_ROLES: ReadonlySet<SectionRole> = new Set(['sazetak', 'summary', 'sazetak_strani'])
const UNNUMBERED_ROLES: ReadonlySet<SectionRole> = new Set(['sazetak', 'summary', 'sazetak_strani', 'literatura', 'prilozi'])
const SECTION_KINDS: ReadonlySet<string> = new Set<ManuscriptSectionKind>(['frontmatter', 'chapter', 'conclusion', 'references'])
const SECTION_ROLES: ReadonlySet<string> = new Set(['uvod', 'cilj', 'teorija', 'pregled_literature', 'metodologija', 'rezultati', 'analiza', 'rasprava', 'zakljucak', 'sazetak', 'summary', 'sazetak_strani', 'literatura', 'prilozi', 'razrada'])

export interface PlanChapter {
  title: string
  role: SectionRole
  kind: ManuscriptSectionKind
  /** Budžet stranica; riječi su pages * 300. */
  pages: number
  /** 1 do 3 rečenice što točno ide u poglavlje. */
  content: string
  /** Planirane tablice, grafikoni, slike. */
  visuals: string[]
  /** Planirani izvori poglavlja: id-ovi ili ključevi izvora iz konteksta ("I3"); plan.md §2 t. 5 [P]. */
  sources?: string[]
  /** Dodatni ili empirijski izvori koje tek treba naći ili prikupiti (plan.md §2 t. 5 [D] i [E]); opis, ne id. */
  additionalSources?: string[]
  /** Program pisanja po potpoglavljima (plan.md §2 t. 5): jedno potpoglavlje po ciklusu pisanja. */
  subchapters?: PlanSubchapter[]
  /** Postavlja se kad plan dobije svoje sekcije u rukopisu. */
  sectionId?: string
}

export interface PlanSubchapter {
  title: string
  /** Ciljani opseg u riječima. */
  words: number
  /** Što točno ide u potpoglavlje. */
  content: string
  /** Id-ovi ili ključevi izvora iz konteksta. */
  sources: string[]
  additionalSources?: string[]
}

export interface PlanPerspective {
  label: string
  position: string
  /** Zašto je perspektiva relevantna za pitanje (perspective_map.py why_it_matters). */
  why?: string
  /** Izvori iz konteksta koji je mogu poduprijeti (source_ids). */
  sources?: string[]
}

/** plan.md §2 t. 8: brojka ili tvrdnja koja se ne smije koristiti bez ograde, uz postupak. */
export interface PlanMethodWarning { claim: string; procedure: string }

/** plan.md zadatak.json: komponenta koju uputa izrijekom traži, s iglama za kasniju provjeru. */
export interface PlanTaskComponent { name: string; needles: string[] }

/** Izričito odobrenje plana (plan_gate.py approval_hash): vrijedi dok se sadržaj plana ne promijeni. */
export interface PlanApproval { actor: 'student'; at: string; fingerprint: string }

export interface AutopilotPlan {
  thesis: string
  question: string
  perspectives: PlanPerspective[]
  chapters: PlanChapter[]
  visuals: string[]
  /** `fallback`: model nije vratio čitljiv plan pa je uzeta kanonska struktura struke. */
  origin: 'ai' | 'fallback'
  note?: string
  methodWarnings?: PlanMethodWarning[]
  taskComponents?: PlanTaskComponent[]
  /** Bez odobrenja autopilot ne piše nijedno poglavlje (odluka vlasnika 2026-12-12). */
  approval?: PlanApproval
  /** Vrsta istraživanja za koju je plan izgrađen (server) i zašto; promjena vrste traži novi plan. */
  research?: { kind: 'empirijski' | 'teorijski'; basis: string }
  /** Samo za rad na engleskom (profil writing.language); hrvatske provjere se tada ne pokreću. */
  language?: 'en'
  /** Najmanji broj citiranih izvora rada (specifikacija na serveru); izvan otiska odobrenja. */
  minSources?: number
}

/** Naslovi i jezik plana za rad na engleskom; hrvatski plan ostaje znak po znak isti. */
function inWorkLanguage(plan: AutopilotPlan, profile?: DoctrineProfileHint | null): AutopilotPlan {
  if (workLanguage(profile?.writing) !== 'en') return plan
  return { ...plan, language: 'en', chapters: plan.chapters.map((chapter) => ({ ...chapter, title: englishTitle(chapter.title) })) }
}

export function isSummaryRole(role: SectionRole): boolean { return SUMMARY_ROLES.has(role) }

export function kindForRole(role: SectionRole): ManuscriptSectionKind {
  if (role === 'zakljucak') return 'conclusion'
  if (role === 'literatura' || role === 'prilozi') return 'references'
  if (role === 'sazetak' || role === 'summary' || role === 'sazetak_strani') return 'frontmatter'
  return 'chapter'
}

export function disciplineFor(manuscript: Pick<ManuscriptV1, 'meta'>, profile?: DoctrineProfileHint | null): DisciplineId {
  return detectDiscipline({ profileLabel: profile?.label, unitId: manuscript.meta?.unitId, institution: manuscript.meta?.institution, program: manuscript.meta?.program })
}

/** Ukupan broj stranica za plan: traženi opseg (unutar pravila profila), inače iz profila (sredina raspona) ili zadano po vrsti rada. */
export function targetPages(workType: LegacyWorkType, profile?: DoctrineProfileHint | null, requested?: RequestedLength | null): number {
  const asked = explainLength(requested, profile).applied
  if (asked) return Math.max(1, Math.round((asked.min + asked.max) / 2 / WORDS_PER_PAGE))
  if (profile?.pageMin && profile?.pageMax) return Math.max(1, Math.round((profile.pageMin + profile.pageMax) / 2))
  if (profile?.pageMax) return Math.max(1, Math.round(profile.pageMax))
  if (profile?.pageMin) return Math.max(1, Math.round(profile.pageMin))
  if (profile?.wordMin && profile?.wordMax) return Math.max(1, Math.round((profile.wordMin + profile.wordMax) / 2 / WORDS_PER_PAGE))
  if (profile?.wordMax) return Math.max(1, Math.round(profile.wordMax / WORDS_PER_PAGE))
  // Znakovi s razmacima: 1 kartica = 1800 znakova = 1 stranica.
  if (profile?.charMin && profile?.charMax) return Math.max(1, Math.round((profile.charMin + profile.charMax) / 2 / 1800))
  if (profile?.charMax) return Math.max(1, Math.round(profile.charMax / 1800))
  if (profile?.charMin) return Math.max(1, Math.round(profile.charMin / 1800))
  return DEFAULT_PAGES[workType]
}

export function pagesToWords(pages: number): number { return Math.max(0, Math.round(pages * WORDS_PER_PAGE)) }

const ROLE_WEIGHT: Partial<Record<SectionRole, number>> = { uvod: 1.2, zakljucak: 1.2, sazetak: 0.3, summary: 0.3, sazetak_strani: 0.3, literatura: 0.5, prilozi: 0.5 }

/** Raspodjela ukupnog budžeta po ulogama: uvod i zaključak lakši, ostalo ravnomjerno; zaokruženo na pola stranice. */
export function allocatePages(roles: SectionRole[], total: number): number[] {
  const weights = roles.map((role) => ROLE_WEIGHT[role] ?? 3)
  const sum = weights.reduce((a, b) => a + b, 0) || 1
  return weights.map((weight) => Math.max(0.5, Math.round((weight / sum) * total * 2) / 2))
}

export const ROLE_CONTENT: Record<SectionRole, string> = {
  uvod: 'Kontekst i relevantnost teme, istraživačko pitanje, cilj, teza, metoda i pregled strukture rada.',
  cilj: 'Cilj izveden iz istraživačkog pitanja uvoda; hipoteze samo ako ih rad provjerava.',
  teorija: 'Pojmovi i mjerila koji se kasnije koriste u analizi, vezani uz tezu.',
  pregled_literature: 'Literatura grupirana po pitanju, što se slaže, što ne i istraživačka praznina rada.',
  metodologija: 'Dizajn istraživanja i zašto ne drugi, uzorak ili građa, instrument, postupak i ograničenja.',
  rezultati: 'Nalazi s brojkom i mjestom, uz vlastite prikaze s izvorom.',
  analiza: 'Analiza vezana uz teorijske pojmove, s nalazima i vlastitim prikazom.',
  rasprava: 'Tumačenje nalaza prema literaturi, mehanizam, najjače kontratumačenje i ograničenja.',
  zakljucak: 'Odgovor na istraživačko pitanje istim riječima kao u uvodu, doprinos, ograničenja i smjerovi.',
  sazetak: 'Sažetak gotovog rada; piše se zadnji.',
  summary: 'Engleski prijevod gotovog hrvatskog sažetka.',
  sazetak_strani: 'Prijevod gotovog hrvatskog sažetka na jezik studija.',
  literatura: 'Popis citiranih izvora.',
  prilozi: 'Građa koja nije dio argumenta.',
  razrada: 'Razrada teme korak po korak prema tezi, s izvorima iz konteksta.',
}

/** Uloge čiji ROLE_CONTENT traži nalaz ili brojku; mora biti jednako NO_DATA_ROLES iz writing-enginea (provjerava test). */
export const DATA_DEPENDENT_ROLES: ReadonlySet<SectionRole> = new Set<SectionRole>(['rezultati', 'analiza', 'rasprava', 'zakljucak'])

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}

function stripNumbering(title: string): string {
  return title.replace(/^\s*(?:\d+(?:\.\d+)*[.)]?|[IVXL]+[.)])\s+/, '').trim()
}

function str(value: unknown): string { return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '' }

const MAX_SOURCES = 30
const MAX_SUBCHAPTERS = 12

/** Ključ izvora iz konteksta ("[I3]" postaje "I3"); ostalo ostaje kako je zapisano. */
function sourceRef(value: unknown): string {
  const text = str(value)
  const key = /^\[?(I\d+)\]?$/.exec(text)
  return key ? key[1] : text.slice(0, 300)
}

function sourceList(value: unknown): string[] {
  if (!Array.isArray(value)) return typeof value === 'string' && str(value) ? [sourceRef(value)] : []
  return [...new Set(value.map(sourceRef).filter(Boolean))].slice(0, MAX_SOURCES)
}

function textList(value: unknown, max: number): string[] {
  return Array.isArray(value) ? value.map(str).filter(Boolean).slice(0, max) : []
}

function normalizeSubchapter(raw: unknown): PlanSubchapter | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  const title = stripNumbering(str(row.title))
  if (!title) return null
  const wordsRaw = typeof row.words === 'number' ? row.words : Number.parseFloat(String(row.words ?? ''))
  const words = Number.isFinite(wordsRaw) && wordsRaw > 0 ? Math.min(20_000, Math.round(wordsRaw)) : 0
  const additional = textList(row.additionalSources, MAX_SOURCES)
  return { title, words, content: str(row.content), sources: sourceList(row.sources), ...(additional.length ? { additionalSources: additional } : {}) }
}

function normalizeChapter(raw: unknown): PlanChapter | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  const title = stripNumbering(str(row.title))
  if (!title) return null
  const role: SectionRole = typeof row.role === 'string' && SECTION_ROLES.has(row.role) ? row.role as SectionRole : sectionRole(title)
  const pagesRaw = typeof row.pages === 'number' ? row.pages : Number.parseFloat(String(row.pages ?? ''))
  const pages = Number.isFinite(pagesRaw) && pagesRaw > 0 ? Math.min(60, Math.round(pagesRaw * 2) / 2 || 0.5) : 0
  const visuals = Array.isArray(row.visuals) ? row.visuals.map(str).filter(Boolean) : []
  // Nova polja (RP4) samo kad postoje: stari plan ostaje istog oblika.
  const sources = sourceList(row.sources)
  const additional = textList(row.additionalSources, MAX_SOURCES)
  const subchapters = Array.isArray(row.subchapters) ? row.subchapters.map(normalizeSubchapter).filter((item): item is PlanSubchapter => Boolean(item)).slice(0, MAX_SUBCHAPTERS) : []
  return {
    title, role, kind: kindForRole(role), pages, content: str(row.content), visuals,
    ...(sources.length ? { sources } : {}),
    ...(additional.length ? { additionalSources: additional } : {}),
    ...(subchapters.length ? { subchapters } : {}),
  }
}

function normalizePerspective(item: unknown): PlanPerspective | null {
  if (typeof item === 'string') return str(item) ? { label: str(item), position: '' } : null
  if (!item || typeof item !== 'object') return null
  const row = item as Record<string, unknown>
  const label = str(row.label)
  if (!label) return null
  const why = str(row.why)
  const sources = sourceList(row.sources)
  return { label, position: str(row.position), ...(why ? { why } : {}), ...(sources.length ? { sources } : {}) }
}

function methodWarnings(value: unknown): PlanMethodWarning[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (typeof item === 'string') return str(item) ? [{ claim: str(item), procedure: '' }] : []
    if (!item || typeof item !== 'object') return []
    const row = item as Record<string, unknown>
    const claim = str(row.claim)
    return claim ? [{ claim, procedure: str(row.procedure) }] : []
  }).slice(0, 30)
}

function taskComponents(value: unknown): PlanTaskComponent[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (typeof item === 'string') return str(item) ? [{ name: str(item), needles: [] }] : []
    if (!item || typeof item !== 'object') return []
    const row = item as Record<string, unknown>
    const name = str(row.name)
    return name ? [{ name, needles: textList(row.needles, 10) }] : []
  }).slice(0, 30)
}

/**
 * Cjeloviti objekti najviše razine u nizu koji počinje iza `[` (svjesno navodnika i ugniježđenih
 * objekata, npr. potpoglavlja), plus zadnji nedovršeni objekt. Niz završava na `]` iste razine.
 */
function scanArrayObjects(text: string): { complete: string[]; open: string | null } {
  const complete: string[] = []
  let depth = 0
  let start = -1
  let inString = false
  let escaped = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') inString = true
    else if (char === '{') { if (depth === 0) start = index; depth += 1 }
    else if (char === '}' && depth > 0) {
      depth -= 1
      if (depth === 0 && start >= 0) { complete.push(text.slice(start, index + 1)); start = -1 }
    } else if (char === ']' && depth === 0) return { complete, open: null }
  }
  return { complete, open: depth > 0 && start >= 0 ? text.slice(start) : null }
}

function fillPages(chapters: PlanChapter[], total: number): PlanChapter[] {
  if (chapters.every((chapter) => chapter.pages > 0)) return chapters
  const guess = allocatePages(chapters.map((chapter) => chapter.role), total)
  return chapters.map((chapter, index) => chapter.pages > 0 ? chapter : { ...chapter, pages: guess[index] })
}

function ensureReferences(chapters: PlanChapter[]): PlanChapter[] {
  if (chapters.some((chapter) => chapter.role === 'literatura')) return chapters
  return [...chapters, { title: 'Literatura', role: 'literatura', kind: 'references', pages: 1, content: ROLE_CONTENT.literatura, visuals: [] }]
}

function unescapeJsonString(value: string): string {
  try { return JSON.parse(`"${value}"`) as string } catch { return value.replace(/\\"/g, '"').replace(/\\n/g, ' ') }
}

function openingString(text: string, key: string): string {
  const match = text.match(new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)`))
  return match ? str(unescapeJsonString(match[1])) : ''
}

function planBody(raw: string): string {
  const start = raw.indexOf(PLAN_JSON_OPEN)
  if (start < 0) return raw
  const end = raw.indexOf(PLAN_JSON_CLOSE, start)
  return raw.slice(start + PLAN_JSON_OPEN.length, end < 0 ? undefined : end)
}

/**
 * Tolerantno čitanje plana koji se tek strujom stvara: vraća ono što je već cjelovito (teza, pitanje,
 * gotova poglavlja, a zadnje nedovršeno poglavlje s onim što ima). Nikad ne baca.
 */
export function parsePlanLoose(raw: string): AutopilotPlan {
  const body = planBody(raw)
  const chaptersAt = body.indexOf('"chapters"')
  const head = chaptersAt >= 0 ? body.slice(0, chaptersAt) : body
  const perspAt = head.indexOf('"perspectives"')
  const perspectives: PlanPerspective[] = []
  if (perspAt >= 0) {
    for (const match of head.slice(perspAt).matchAll(/\{[^{}]*\}/g)) {
      try {
        const perspective = normalizePerspective(JSON.parse(match[0]))
        if (perspective) perspectives.push(perspective)
      } catch { /* nedovršen objekt */ }
    }
  }
  const chapters: PlanChapter[] = []
  if (chaptersAt >= 0) {
    const tail = body.slice(chaptersAt)
    const bracket = tail.indexOf('[')
    // Poglavlja nose ugniježđena potpoglavlja, pa se objekti čitaju po razini, ne regexom.
    const { complete, open } = bracket >= 0 ? scanArrayObjects(tail.slice(bracket + 1)) : { complete: [], open: null }
    for (const item of complete) {
      try {
        const chapter = normalizeChapter(JSON.parse(item))
        if (chapter) chapters.push(chapter)
      } catch { /* preskoči */ }
    }
    if (open) {
      const title = stripNumbering(openingString(open, 'title'))
      if (title) {
        const role = sectionRole(title)
        chapters.push({ title, role, kind: kindForRole(role), pages: 0, content: openingString(open, 'content'), visuals: [] })
      }
    }
  }
  return { thesis: openingString(head, 'thesis'), question: openingString(head, 'question'), perspectives, chapters, visuals: [], origin: 'ai' }
}

export type PlanParseResult = { ok: true; plan: AutopilotPlan } | { ok: false; reason: string }

function extractPlanJson(raw: string): unknown {
  let body = planBody(raw).trim()
  body = body.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  try { return JSON.parse(body) } catch {
    const object = body.match(/\{[\s\S]*\}/)
    if (!object) throw new Error('JSON nije čitljiv.')
    return JSON.parse(object[0].replace(/,(\s*[}\]])/g, '$1'))
  }
}

/** Strogi parser konačnog odgovora. Nikad ne baca: neuspjeh je vidljiv rezultat i poziva kanonsku strukturu struke. */
export function parsePlan(raw: string, context: { workType: LegacyWorkType; profile?: DoctrineProfileHint | null; requestedLength?: RequestedLength | null }): PlanParseResult {
  let data: unknown
  try { data = extractPlanJson(raw) } catch (error) { return { ok: false, reason: error instanceof Error ? error.message : 'JSON nije čitljiv.' } }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, reason: 'JSON nije objekt.' }
  const row = data as Record<string, unknown>
  const list = Array.isArray(row.chapters) ? row.chapters : null
  if (!list) return { ok: false, reason: 'JSON nema popis poglavlja.' }
  const chapters = list.map(normalizeChapter).filter((chapter): chapter is PlanChapter => Boolean(chapter))
  if (chapters.filter((chapter) => chapter.role !== 'literatura').length < 2) return { ok: false, reason: 'Plan ima manje od dva poglavlja.' }
  const perspectives: PlanPerspective[] = (Array.isArray(row.perspectives) ? row.perspectives : []).map(normalizePerspective).filter((item): item is PlanPerspective => Boolean(item))
  const topVisuals = Array.isArray(row.visuals) ? row.visuals.map(str).filter(Boolean) : []
  const withPages = ensureReferences(fillPages(chapters, targetPages(context.workType, context.profile, context.requestedLength)))
  const visuals = topVisuals.length ? topVisuals : withPages.flatMap((chapter) => chapter.visuals.map((visual) => `${chapter.title}: ${visual}`))
  const thesis = str(row.thesis)
  const question = str(row.question)
  const warnings = methodWarnings(row.methodWarnings)
  const components = taskComponents(row.taskComponents)
  return { ok: true, plan: inWorkLanguage({
    thesis, question, perspectives, chapters: withPages, visuals, origin: 'ai', note: thesis ? undefined : 'Model nije naveo tezu: dopuni je u uvodu.',
    ...(warnings.length ? { methodWarnings: warnings } : {}),
    ...(components.length ? { taskComponents: components } : {}),
  }, context.profile) }
}

const objects = (value: unknown): Array<Record<string, unknown>> => Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item)) : []
const texts = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
const plain = (value: unknown): string => typeof value === 'string' ? value : ''
const amount = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
const optional = <K extends string, V>(key: K, present: unknown, value: V): Partial<Record<K, V>> => present === undefined ? {} : { [key]: value } as Partial<Record<K, V>>

/**
 * Plan koji nije upravo stigao od modela, nego iz pohrane: spremljena sesija ili zapis runa na serveru, možda iz starije
 * inačice bez nekog polja. Obvezna polja se nadopunjuju, jer bi ih sučelje čitalo i srušilo cijeli zaslon. Valjane
 * vrijednosti ostaju znak po znak, pa odobrenje (otisak sadržaja) i dalje vrijedi. Null kad nema nijednog poglavlja.
 */
export function readStoredPlan(value: unknown): AutopilotPlan | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  const chapters = objects(row.chapters).flatMap((item): PlanChapter[] => {
    const title = plain(item.title)
    if (!title.trim()) return []
    const role: SectionRole = typeof item.role === 'string' && SECTION_ROLES.has(item.role) ? item.role as SectionRole : sectionRole(title)
    return [{
      title, role, kind: typeof item.kind === 'string' && SECTION_KINDS.has(item.kind) ? item.kind as ManuscriptSectionKind : kindForRole(role),
      pages: amount(item.pages), content: plain(item.content), visuals: texts(item.visuals),
      ...optional('sources', item.sources, texts(item.sources)),
      ...optional('additionalSources', item.additionalSources, texts(item.additionalSources)),
      ...optional('subchapters', item.subchapters, objects(item.subchapters).flatMap((sub): PlanSubchapter[] => plain(sub.title).trim() ? [{
        title: plain(sub.title), words: amount(sub.words), content: plain(sub.content), sources: texts(sub.sources), ...optional('additionalSources', sub.additionalSources, texts(sub.additionalSources)),
      }] : [])),
      ...(typeof item.sectionId === 'string' ? { sectionId: item.sectionId } : {}),
    }]
  })
  if (!chapters.length) return null
  const [approval] = objects([row.approval])
  const [research] = objects([row.research])
  return {
    thesis: plain(row.thesis), question: plain(row.question),
    perspectives: objects(row.perspectives).flatMap((item) => plain(item.label).trim() ? [{
      label: plain(item.label), position: plain(item.position), ...(typeof item.why === 'string' ? { why: item.why } : {}), ...optional('sources', item.sources, texts(item.sources)),
    }] : []),
    chapters, visuals: texts(row.visuals), origin: row.origin === 'fallback' ? 'fallback' : 'ai',
    ...(typeof row.note === 'string' ? { note: row.note } : {}),
    ...(row.language === 'en' ? { language: 'en' as const } : {}),
    ...(typeof row.minSources === 'number' && Number.isInteger(row.minSources) && row.minSources > 0 ? { minSources: row.minSources } : {}),
    ...optional('methodWarnings', row.methodWarnings, objects(row.methodWarnings).map((item) => ({ claim: plain(item.claim), procedure: plain(item.procedure) }))),
    ...optional('taskComponents', row.taskComponents, objects(row.taskComponents).map((item) => ({ name: plain(item.name), needles: texts(item.needles) }))),
    ...(approval?.actor === 'student' && typeof approval.at === 'string' && typeof approval.fingerprint === 'string' ? { approval: { actor: 'student', at: approval.at, fingerprint: approval.fingerprint } } : {}),
    ...(research?.kind === 'empirijski' || research?.kind === 'teorijski' ? { research: { kind: research.kind, basis: plain(research.basis) } } : {}),
  }
}

/** Kanonska struktura struke kao plan kad AI plan nije čitljiv. Teza i pitanje ostaju prazni, ne izmišljaju se. */
export function fallbackPlan(manuscript: Pick<ManuscriptV1, 'workType' | 'meta'>, profile?: DoctrineProfileHint | null, discipline?: DisciplineId): AutopilotPlan {
  const disc = discipline ?? disciplineFor(manuscript, profile)
  const pack = DISCIPLINES[disc]
  const structure = pack.structure[manuscript.workType]
  const roles = structure.map((item) => item.role)
  const pages = allocatePages(roles, targetPages(manuscript.workType, profile, manuscript.meta?.requestedLength))
  // Uloge s nalazima ostaju bez opisa: hasData je poznat tek serveru, pa opis ondje daje roleContentForData (no-data.ts)
  // po istom prekidaču. Klijent ne smije uvoziti taj modul (bundle-guard), a bezuvjetni ROLE_CONTENT bi bez podataka tražio brojku.
  const chapters: PlanChapter[] = structure.map((item, index) => ({ title: item.title, role: item.role, kind: kindForRole(item.role), pages: pages[index], content: DATA_DEPENDENT_ROLES.has(item.role) ? '' : ROLE_CONTENT[item.role], visuals: [] }))
  return inWorkLanguage({
    thesis: '', question: '', perspectives: [], chapters, visuals: [], origin: 'fallback',
    note: `Plan nije stigao u čitljivom obliku, pa koristim kanonsku strukturu struke "${pack.label}". Teza i istraživačko pitanje nisu postavljeni: dopuni ih u uvodu.`,
  }, profile)
}

/** Naslovi s numeracijom N. za dijelove koji se broje; sažetak, summary, literatura i prilozi ostaju bez broja. */
export function numberedTitles(chapters: Array<Pick<PlanChapter, 'title' | 'role'>>): string[] {
  let number = 0
  return chapters.map((chapter) => UNNUMBERED_ROLES.has(chapter.role) ? chapter.title : `${++number}. ${chapter.title}`)
}

export function planTotalPages(plan: AutopilotPlan): number {
  return plan.chapters.filter((chapter) => chapter.role !== 'literatura').reduce((sum, chapter) => sum + chapter.pages, 0)
}

/** Sekcije iz plana, jedan prema jedan s plan.chapters; targetWords iz budžeta stranica (literatura bez cilja). */
export function planToSections(plan: AutopilotPlan, now = new Date().toISOString()): ManuscriptSectionV1[] {
  const titles = numberedTitles(plan.chapters)
  return plan.chapters.map((chapter, order) => {
    const section = createSection({ title: titles[order], kind: chapter.kind, order, now })
    return chapter.role === 'literatura' || chapter.role === 'prilozi' ? section : { ...section, targetWords: pagesToWords(chapter.pages) }
  })
}

function defaultOutlines(workType: LegacyWorkType): string[][] {
  const base = createManuscript({ projectId: 'default-outline', workType }).sections.map((section) => normalizeSectionTitle(section.title))
  const fromDisciplines = Object.values(DISCIPLINES).map((pack) => pack.structure[workType].map((item) => normalizeSectionTitle(item.title)))
  const outlines = [base, ...fromDisciplines]
  return [...outlines, ...outlines.map((outline) => outline.map((title) => normalizeSectionTitle(englishTitle(title))))]
}

/** `apply`: rukopis nema nijedan tekst i ima samo zadani ili nikakav outline; `context`: ništa se ne preustrojava. */
export function planApplicability(manuscript: ManuscriptV1): 'apply' | 'context' {
  if (manuscript.sections.some((section) => countDocumentWords(section.content) > 0)) return 'context'
  if (!manuscript.sections.some((section) => section.kind === 'chapter' || section.kind === 'conclusion')) return 'apply'
  const titles = manuscript.sections.map((section) => normalizeSectionTitle(section.title))
  return defaultOutlines(manuscript.workType).some((outline) => outline.length === titles.length && outline.every((title, index) => title === titles[index])) ? 'apply' : 'context'
}

/** Isti outline (broj, redoslijed, id, naslov, vrsta) i nijedan tekst: plan se smije primijeniti samo na ono za što je izrađen. */
export function sameOutlineAndEmpty(current: Pick<ManuscriptV1, 'sections'>, baseline: Pick<ManuscriptV1, 'sections'>): boolean {
  if (current.sections.length !== baseline.sections.length) return false
  return current.sections.every((section, index) => {
    const base = baseline.sections[index]
    return section.id === base.id && section.title === base.title && section.kind === base.kind && countDocumentWords(section.content) === 0
  })
}

/** Veže poglavlja plana uz postojeće sekcije (naslov, pa uloga) kad se rukopis ne preustrojava. */
export function attachPlanToSections(plan: AutopilotPlan, manuscript: Pick<ManuscriptV1, 'sections'>): AutopilotPlan {
  const used = new Set<string>()
  const chapters = plan.chapters.map((chapter) => {
    const wanted = normalizeSectionTitle(chapter.title)
    const byTitle = manuscript.sections.find((section) => !used.has(section.id) && normalizeSectionTitle(section.title) === wanted)
    const byRole = byTitle ?? manuscript.sections.find((section) => !used.has(section.id) && chapter.role !== 'razrada' && sectionRole(section.title, section.kind) === chapter.role)
    if (byRole) used.add(byRole.id)
    return byRole ? { ...chapter, sectionId: byRole.id } : chapter
  })
  return { ...plan, chapters }
}

export interface PlanApplication { applied: boolean; manuscript: ManuscriptV1; plan: AutopilotPlan }

/** Čista primjena plana: nova struktura samo kad je rukopis prazan i zadan, inače plan ostaje kontekst. */
export function applyPlanToManuscript(manuscript: ManuscriptV1, plan: AutopilotPlan, now = new Date().toISOString()): PlanApplication {
  if (planApplicability(manuscript) !== 'apply') return { applied: false, manuscript, plan: attachPlanToSections(plan, manuscript) }
  const sections = planToSections(plan, now)
  const chapters = plan.chapters.map((chapter, index) => ({ ...chapter, sectionId: sections[index].id }))
  const first = sections.find((section) => section.kind === 'chapter') ?? sections[0]
  return { applied: true, manuscript: { ...manuscript, sections, activeSectionId: first.id, updatedAt: now }, plan: { ...plan, chapters } }
}

export function planChapterFor(plan: AutopilotPlan | null | undefined, section: Pick<ManuscriptSectionV1, 'id' | 'title' | 'kind'>): PlanChapter | null {
  if (!plan) return null
  const byId = plan.chapters.find((chapter) => chapter.sectionId === section.id)
  if (byId) return byId
  const wanted = normalizeSectionTitle(section.title)
  return plan.chapters.find((chapter) => !chapter.sectionId && normalizeSectionTitle(chapter.title) === wanted) ?? null
}

/** Sekcije koje živi tok piše: prazna poglavlja i zaključak u redoslijedu čitanja, bez sažetka i literature. */
export function chapterSectionsToWrite(manuscript: Pick<ManuscriptV1, 'sections'>): ManuscriptSectionV1[] {
  return manuscript.sections.filter((section) => {
    if (section.kind !== 'chapter' && section.kind !== 'conclusion') return false
    if (countDocumentWords(section.content) > 0) return false
    const role = sectionRole(section.title, section.kind)
    return !isSummaryRole(role) && role !== 'literatura' && role !== 'prilozi'
  })
}

/** Uloge sažetaka koje živi tok piše, redom pisanja: hrvatski, na jeziku studija, pa engleski Summary (oba se prevode iz hrvatskog). */
export type SummaryWriteRole = 'sazetak' | 'sazetak_strani' | 'summary'
const SUMMARY_WRITE_ORDER: Record<SummaryWriteRole, number> = { sazetak: 0, sazetak_strani: 1, summary: 2 }

/** Prazni sažeci: hrvatski prije sažetka na jeziku studija, ta dva prije Summary; unutar iste uloge redoslijed rukopisa (sort je stabilan). */
export function summarySectionsToWrite(manuscript: Pick<ManuscriptV1, 'sections'>): Array<{ section: ManuscriptSectionV1; role: SummaryWriteRole }> {
  const found: Array<{ section: ManuscriptSectionV1; role: SummaryWriteRole }> = []
  for (const section of manuscript.sections) {
    if (countDocumentWords(section.content) > 0) continue
    const role = sectionRole(section.title, section.kind)
    if (role === 'sazetak' || role === 'summary' || role === 'sazetak_strani') found.push({ section, role })
  }
  return found.sort((a, b) => SUMMARY_WRITE_ORDER[a.role] - SUMMARY_WRITE_ORDER[b.role])
}

/**
 * Kratka poruka studentu kad izvori koje plan imenuje ne nose opseg (savjetodavno, ne blokira). Prima izračunatu procjenu
 * (planEvidenceEstimate); null kad je građa dovoljna. Ne obećava opseg: dio koji građa ne nosi piše se kraće.
 */
export function planEvidenceNote(estimate: { level: 'dovoljno' | 'manjak' | 'velik_manjak'; carriedWords: number; targetWords: number }): string | null {
  if (estimate.level === 'dovoljno' || !(estimate.targetWords > 0)) return null
  const base = `Izvori u planu nose oko ${estimate.carriedWords} od ${estimate.targetWords} riječi opsega.`
  return estimate.level === 'velik_manjak'
    ? `${base} Prije pisanja dodaj izvore ili priloži puni tekst, inače će veći dio rada ostati kraći uz oznaku [TREBA IZVOR].`
    : `${base} Dodaj još izvora ako želiš puni opseg; dio koji građa ne nosi piše se kraće, do najmanjeg opsega koji rad dopušta, uz oznaku [TREBA IZVOR].`
}

export interface BodyText { title: string; text: string }

/** Tekst tijela rada po redoslijedu rukopisa: prijedlog iz studija ima prednost pred rukopisom; sažetak i literatura se preskaču. */
export function assembleBody(manuscript: Pick<ManuscriptV1, 'sections'>, proposed: Record<string, string> = {}, options: { includeSummary?: boolean } = {}): BodyText[] {
  const body: BodyText[] = []
  for (const section of manuscript.sections) {
    const role = sectionRole(section.title, section.kind)
    if ((isSummaryRole(role) && !options.includeSummary) || role === 'literatura' || role === 'prilozi') continue
    const text = (proposed[section.id] ?? documentText(section.content)).trim()
    if (text) body.push({ title: section.title, text })
  }
  return body
}

export type AiStatementNeed = 'required' | 'unknown'

const AI_STATEMENT_RE = /(izjav\w*[^.|]{0,80}(?:\bAI\b|umjetn\w* inteligen\w*|generativn\w*|chatgpt|jezičn\w* model\w*)|(?:\bAI\b|umjetn\w* inteligen\w*|generativn\w*|chatgpt)[^.|]{0,80}izjav\w*)/i

/** Traži li profil izjavu o korištenju AI alata; bez dokaza u profilu odgovor je `unknown`, nikad tvrdnja da ne traži. */
export function aiStatementNeed(profile?: DoctrineProfileHint | null): { need: AiStatementNeed; evidence?: string } {
  if (!profile) return { need: 'unknown' }
  const candidates = [...(profile.sections ?? []), ...(profile.manualChecks ?? []), ...(profile.submissionFacts ?? [])]
  const hit = candidates.find((item) => AI_STATEMENT_RE.test(item))
  return hit ? { need: 'required', evidence: clip(hit, 200) } : { need: 'unknown' }
}

export type AuditSeverity = 'kriticno' | 'vazno' | 'sitno'

export interface AuditFinding {
  severity: AuditSeverity
  place: string
  quote: string
  note: string
  /** Smije li automatska faza popraviti (mehanicki) ili treba autora. */
  fix: 'mehanicki' | 'treba_autora'
}

export interface AuditResult {
  status: 'running' | 'done' | 'failed'
  findings: AuditFinding[]
  summary?: string
  message?: string
  /** Ciljani popravci nakon pregleda: tekst nacrta prije i poslije, da ga student može vratiti. */
  fixes?: Array<{ taskId: string; before: string; after: string }>
}

export type AuditParseResult = { ok: true; findings: AuditFinding[]; summary: string } | { ok: false; reason: string }

export function parseAuditResponse(raw: string): AuditParseResult {
  const start = raw.indexOf(AUDIT_JSON_OPEN)
  const end = raw.indexOf(AUDIT_JSON_CLOSE)
  if (start < 0 || end < 0 || end < start) return { ok: false, reason: 'Nema JSON bloka.' }
  let body = raw.slice(start + AUDIT_JSON_OPEN.length, end).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  let data: unknown
  try { data = JSON.parse(body) } catch {
    body = body.match(/\{[\s\S]*\}/)?.[0]?.replace(/,(\s*[}\]])/g, '$1') ?? ''
    try { data = JSON.parse(body) } catch { return { ok: false, reason: 'JSON nije čitljiv.' } }
  }
  const row = data as { findings?: unknown; summary?: unknown } | null
  if (!row || !Array.isArray(row.findings)) return { ok: false, reason: 'JSON nema popis nalaza.' }
  const findings: AuditFinding[] = []
  for (const item of row.findings) {
    if (!item || typeof item !== 'object') continue
    const entry = item as Record<string, unknown>
    const note = str(entry.note)
    if (!note) continue
    const severity: AuditSeverity = entry.severity === 'kriticno' || entry.severity === 'vazno' || entry.severity === 'sitno' ? entry.severity : 'vazno'
    findings.push({ severity, place: str(entry.place), quote: clip(str(entry.quote), 220), note: clip(note, 500), fix: entry.fix === 'mehanicki' ? 'mehanicki' : 'treba_autora' })
  }
  const order: Record<AuditSeverity, number> = { kriticno: 0, vazno: 1, sitno: 2 }
  findings.sort((a, b) => order[a.severity] - order[b.severity])
  return { ok: true, findings, summary: clip(str(row.summary), 400) }
}

/** Deklarirane pretpostavke: što na početku nedostaje, bez blokirajućih pitanja. */
export function buildAssumptions({ manuscript, profile, discipline }: { manuscript: ManuscriptV1; profile?: DoctrineProfileHint | null; discipline?: DisciplineId }): string[] {
  const out: string[] = []
  const pack = DISCIPLINES[discipline ?? disciplineFor(manuscript, profile)]
  if (!profile) {
    out.push(manuscript.meta?.profileId
      ? 'Profil fakulteta nije se mogao učitati. Struktura, opseg i citatni stil vode se prema struci, a svaki formalni zahtjev fakulteta treba potvrditi u službenim uputama.'
      : `Rad nije povezan s profilom fakulteta. Struka je prepoznata kao "${pack.label}": struktura, opseg i citatni stil vode se prema njoj, a formalne zahtjeve treba potvrditi u uputama fakulteta.`)
  } else if (profile.status === 'partial') {
    out.push('Profil fakulteta je djelomično potvrđen: formalne zahtjeve tretiram kao "za potvrdu u službenim uputama".')
  }
  if (manuscript.sources.length === 0) out.push('Nema dodanih izvora. Uvod i zaključak pišem bez citata; poglavlja tijela trebaju izvore i bez njih staju prije pisanja. Izvore možeš dodati kad god želiš.')
  if (!manuscript.meta?.mentor?.trim()) out.push('Nema podataka o mentoru ni njegovih uputa. Radim bez mentorovih zahtjeva; kad ih dobiješ, javi ih pa prilagodimo plan.')
  if (!manuscript.title.trim()) out.push('Radni naslov nije zadan. Teza iz plana je radna i možeš je promijeniti.')
  return out
}
