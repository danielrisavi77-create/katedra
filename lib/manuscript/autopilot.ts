/**
 * Autopilot (val 1b, docs/product/KAKO_NASTAJE_RAD.md): čiste funkcije za plan rada iz doktrine,
 * primjenu plana na rukopis, upute po poglavlju, sažetak zadnji i završni pregled.
 * Bez I/O. Katedra radi sadržaj i proces; formu dokumenta provjerava samo Lekta.
 */

import { DISCIPLINES, detectDiscipline, type DisciplineId } from '../academic/disciplines'
import { normalizeSectionTitle, sectionRole, type SectionRole } from '../academic/section-roles'
import { citationDialectText, citationLine, DEFAULT_LEVEL, levelBlock, MARKERS, WORK_TYPE_LABEL, type DoctrineProfileHint } from '../agents/doctrine'
import { countDocumentWords, createManuscript, createSection, documentText } from './model'
import type { LegacyWorkType, ManuscriptSectionKind, ManuscriptSectionV1, ManuscriptV1 } from './types'

export const WORDS_PER_PAGE = 300
export const PLAN_JSON_OPEN = '<!-- PLAN:JSON -->'
export const PLAN_JSON_CLOSE = '<!-- /PLAN:JSON -->'
export const AUDIT_JSON_OPEN = '<!-- PREGLED:JSON -->'
export const AUDIT_JSON_CLOSE = '<!-- /PREGLED:JSON -->'

const DEFAULT_PAGES: Record<LegacyWorkType, number> = { s: 10, z: 30, d: 60 }
const SUMMARY_ROLES: ReadonlySet<SectionRole> = new Set(['sazetak', 'summary'])
const UNNUMBERED_ROLES: ReadonlySet<SectionRole> = new Set(['sazetak', 'summary', 'literatura', 'prilozi'])
const SECTION_ROLES: ReadonlySet<string> = new Set(['uvod', 'cilj', 'teorija', 'pregled_literature', 'metodologija', 'rezultati', 'analiza', 'rasprava', 'zakljucak', 'sazetak', 'summary', 'literatura', 'prilozi', 'razrada'])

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
  /** Postavlja se kad plan dobije svoje sekcije u rukopisu. */
  sectionId?: string
}

export interface PlanPerspective { label: string; position: string }

export interface AutopilotPlan {
  thesis: string
  question: string
  perspectives: PlanPerspective[]
  chapters: PlanChapter[]
  visuals: string[]
  /** `fallback`: model nije vratio čitljiv plan pa je uzeta kanonska struktura struke. */
  origin: 'ai' | 'fallback'
  note?: string
}

export function isSummaryRole(role: SectionRole): boolean { return SUMMARY_ROLES.has(role) }

export function kindForRole(role: SectionRole): ManuscriptSectionKind {
  if (role === 'zakljucak') return 'conclusion'
  if (role === 'literatura' || role === 'prilozi') return 'references'
  if (role === 'sazetak' || role === 'summary') return 'frontmatter'
  return 'chapter'
}

export function disciplineFor(manuscript: Pick<ManuscriptV1, 'meta'>, profile?: DoctrineProfileHint | null): DisciplineId {
  return detectDiscipline({ profileLabel: profile?.label, unitId: manuscript.meta?.unitId, institution: manuscript.meta?.institution, program: manuscript.meta?.program })
}

/** Ukupan broj stranica za plan: iz profila (sredina raspona) ili zadano po vrsti rada. */
export function targetPages(workType: LegacyWorkType, profile?: DoctrineProfileHint | null): number {
  if (profile?.pageMin && profile?.pageMax) return Math.max(1, Math.round((profile.pageMin + profile.pageMax) / 2))
  if (profile?.pageMax) return Math.max(1, Math.round(profile.pageMax))
  if (profile?.pageMin) return Math.max(1, Math.round(profile.pageMin))
  if (profile?.wordMin && profile?.wordMax) return Math.max(1, Math.round((profile.wordMin + profile.wordMax) / 2 / WORDS_PER_PAGE))
  if (profile?.wordMax) return Math.max(1, Math.round(profile.wordMax / WORDS_PER_PAGE))
  return DEFAULT_PAGES[workType]
}

export function pagesToWords(pages: number): number { return Math.max(0, Math.round(pages * WORDS_PER_PAGE)) }

const ROLE_WEIGHT: Partial<Record<SectionRole, number>> = { uvod: 1.2, zakljucak: 1.2, sazetak: 0.3, summary: 0.3, literatura: 0.5, prilozi: 0.5 }

/** Raspodjela ukupnog budžeta po ulogama: uvod i zaključak lakši, ostalo ravnomjerno; zaokruženo na pola stranice. */
export function allocatePages(roles: SectionRole[], total: number): number[] {
  const weights = roles.map((role) => ROLE_WEIGHT[role] ?? 3)
  const sum = weights.reduce((a, b) => a + b, 0) || 1
  return weights.map((weight) => Math.max(0.5, Math.round((weight / sum) * total * 2) / 2))
}

const ROLE_CONTENT: Record<SectionRole, string> = {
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
  literatura: 'Popis citiranih izvora.',
  prilozi: 'Građa koja nije dio argumenta.',
  razrada: 'Razrada teme korak po korak prema tezi, s izvorima iz konteksta.',
}

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}

function stripNumbering(title: string): string {
  return title.replace(/^\s*(?:\d+(?:\.\d+)*[.)]?|[IVXL]+[.)])\s+/, '').trim()
}

export function planProfileLines(profile?: DoctrineProfileHint | null): string[] {
  if (!profile) return []
  const lines: string[] = []
  if (profile.label) lines.push(`PROFIL FAKULTETA: ${profile.label}${profile.status ? ` (status: ${profile.status})` : ''}`)
  const scope: string[] = []
  if (profile.pageMin || profile.pageMax) scope.push(`${profile.pageMin ?? '?'} do ${profile.pageMax ?? '?'} stranica`)
  if (profile.wordMin || profile.wordMax) scope.push(`${profile.wordMin ?? '?'} do ${profile.wordMax ?? '?'} riječi`)
  if (profile.minReferences) scope.push(`najmanje ${profile.minReferences} bibliografskih jedinica`)
  if (scope.length) lines.push(`OPSEG PO PROFILU: ${scope.join(', ')}`)
  if (profile.sections?.length) lines.push(`OBVEZNI DIJELOVI PO PROFILU: ${profile.sections.join(', ')}`)
  if (profile.status === 'partial') lines.push('Profil je djelomično potvrđen: formalne zahtjeve označi kao "za potvrdu u službenim uputama".')
  return lines
}

export interface PlanMessageInput {
  manuscript: ManuscriptV1
  profile?: DoctrineProfileHint | null
  discipline?: DisciplineId
  /** Što student želi promijeniti u prethodnom planu. */
  changeRequest?: string
  previousPlan?: AutopilotPlan | null
}

const PLAN_SCHEMA = `{"thesis":"obranjiva teza","question":"istraživačko pitanje","perspectives":[{"label":"kratko ime","position":"što tvrdi i zašto je relevantna"}],"chapters":[{"title":"naslov bez numeracije","role":"uvod|cilj|teorija|pregled_literature|metodologija|rezultati|analiza|rasprava|zakljucak|sazetak|summary|literatura|razrada","pages":2,"content":"1 do 3 rečenice što točno ide u poglavlje","visuals":["Tablica: što prikazuje i iz kojeg izvora"]}],"visuals":["popis svih planiranih tablica, grafikona i slika"]}`

/** Poruke za korak "Plan rada": doktrina structure + planning u sažetom obliku, jedan poziv (capability contextual_ai). */
export function buildPlanMessages(input: PlanMessageInput): Array<{ role: 'user'; content: string }> {
  const { manuscript, profile } = input
  const discipline = input.discipline ?? disciplineFor(manuscript, profile)
  const pack = DISCIPLINES[discipline]
  const canonical = pack.structure[manuscript.workType].map((item) => item.title).join(', ')
  const pages = targetPages(manuscript.workType, profile)
  const level = levelBlock(DEFAULT_LEVEL[manuscript.workType])
  const sourceList = manuscript.sources.length
    ? manuscript.sources.map((source) => `- ${[source.authors, source.year && `(${source.year})`, source.title].filter(Boolean).join(' ')}${source.verified ? ' [korisnik provjerio]' : ' [neprovjereno]'}`).join('\n')
    : '- Nema dodanih izvora. Ne izmišljaj izvore ni bibliografske podatke.'
  const existing = manuscript.sections.map((section, index) => `${index + 1}. ${section.title} (${countDocumentWords(section.content)} riječi)`).join('\n')
  const mentor = manuscript.meta?.mentor?.trim()
  const lines = [
    'PLAN RADA (prvi korak autopilota). Student ne odobrava plan unaprijed, ali ga može promijeniti prije pisanja: budi konkretan i pošten, pisanje poslije je izvršavanje plana, ne izmišljanje.',
    '',
    `RAD: ${manuscript.title || 'rad bez konačnog naslova (predloži radni naslov kroz tezu)'}`,
    `VRSTA: ${WORK_TYPE_LABEL[manuscript.workType]}`,
    `STRUKA: ${pack.label}`,
    `KANONSKA STRUKTURA STRUKE: ${canonical}`,
    ...planProfileLines(profile),
    ...(manuscript.meta?.institution || manuscript.meta?.program ? [`USTANOVA I STUDIJ: ${[manuscript.meta.institution, manuscript.meta.program].filter(Boolean).join(', ')}`] : []),
    ...(mentor ? [`MENTOR: ${mentor}`] : []),
    level,
    citationLine(profile ?? (manuscript.meta?.citationStyle ? { citation: manuscript.meta.citationStyle } : null)),
    `CILJANI OPSEG: oko ${pages} stranica ukupno (oko ${WORDS_PER_PAGE} riječi po stranici); zbroj stranica poglavlja neka bude blizu toga.`,
    '',
    'OUTLINE KOJI STUDENT VEĆ IMA (ako je samo zadani i prazan, slobodno ga zamijeni boljim):',
    existing,
    '',
    'DOSTUPNI IZVORI:',
    sourceList,
    '',
    'PRAVILA PLANA:',
    '1. Perspektive: za završni i diplomski rad najmanje dvije različite perspektive na temu (što tvrde, zašto su relevantne); za seminarski je jedna dovoljna.',
    '2. Teza: jedna obranjiva tvrdnja koja se provlači kroz sva poglavlja i zatvara u zaključku. Test: može li se netko s njom ne složiti? Ako tema ne daje dovoljno, napiši radnu tezu i označi je "[RADNA TEZA]".',
    '3. Istraživačko pitanje: jedno, na koje zaključak odgovara istim riječima.',
    '4. Poglavlja: redoslijed čitanja, za svako naslov, ulogu, stranice i 1 do 3 rečenice što točno ide unutra (ne samo naslov). Uvod nosi šest elemenata (kontekst i relevantnost, pitanje, cilj, teza, metoda, pregled strukture); teorija se vezuje uz analizu, ne stoji kao zaseban blok; zaključak odgovara na pitanje iz uvoda.',
    '5. Sažetak i Summary uvrsti samo ako ih struka ili profil traže (vidi kanonsku strukturu i obvezne dijelove); oni se pišu zadnji.',
    '6. Prikazi: planiraj tablice, grafikone ili slike gdje ih struka traži (vlastiti izračun gdje je moguće), s poglavljem i izvorom.',
    `7. Ništa se ne izmišlja: izvor, brojku ni pravilo fakulteta kojih nema u kontekstu označi s ${MARKERS.needsSource} umjesto da ih izmisliš.`,
    '8. Samo sadržaj i proces: ne tvrdi ništa o formatu dokumenta (margine, fontovi, polja); to provjerava Lekta.',
    '',
    ...(input.changeRequest?.trim() ? [
      `STUDENT TRAŽI PROMJENU PLANA: ${input.changeRequest.trim()}`,
      ...(input.previousPlan ? ['PRETHODNI PLAN (primijeni promjenu i vrati cijeli novi plan):', JSON.stringify({ thesis: input.previousPlan.thesis, question: input.previousPlan.question, perspectives: input.previousPlan.perspectives, chapters: input.previousPlan.chapters.map((chapter) => ({ title: chapter.title, role: chapter.role, pages: chapter.pages, content: chapter.content, visuals: chapter.visuals })) })] : []),
      '',
    ] : []),
    `Vrati ISKLJUČIVO JSON blok između ${PLAN_JSON_OPEN} i ${PLAN_JSON_CLOSE}, bez ikakva drugog teksta, u obliku:`,
    PLAN_JSON_OPEN,
    PLAN_SCHEMA,
    PLAN_JSON_CLOSE,
  ]
  return [{ role: 'user', content: lines.join('\n') }]
}

function str(value: unknown): string { return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '' }

function normalizeChapter(raw: unknown): PlanChapter | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  const title = stripNumbering(str(row.title))
  if (!title) return null
  const role: SectionRole = typeof row.role === 'string' && SECTION_ROLES.has(row.role) ? row.role as SectionRole : sectionRole(title)
  const pagesRaw = typeof row.pages === 'number' ? row.pages : Number.parseFloat(String(row.pages ?? ''))
  const pages = Number.isFinite(pagesRaw) && pagesRaw > 0 ? Math.min(60, Math.round(pagesRaw * 2) / 2 || 0.5) : 0
  const visuals = Array.isArray(row.visuals) ? row.visuals.map(str).filter(Boolean) : []
  return { title, role, kind: kindForRole(role), pages, content: str(row.content), visuals }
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
        const row = JSON.parse(match[0]) as Record<string, unknown>
        const label = str(row.label)
        if (label) perspectives.push({ label, position: str(row.position) })
      } catch { /* nedovršen objekt */ }
    }
  }
  const chapters: PlanChapter[] = []
  if (chaptersAt >= 0) {
    const tail = body.slice(chaptersAt)
    let lastEnd = 0
    for (const match of tail.matchAll(/\{[^{}]*\}/g)) {
      lastEnd = (match.index ?? 0) + match[0].length
      try {
        const chapter = normalizeChapter(JSON.parse(match[0]))
        if (chapter) chapters.push(chapter)
      } catch { /* preskoči */ }
    }
    const open = tail.lastIndexOf('{')
    if (open >= lastEnd) {
      const title = stripNumbering(openingString(tail.slice(open), 'title'))
      if (title) {
        const role = sectionRole(title)
        chapters.push({ title, role, kind: kindForRole(role), pages: 0, content: openingString(tail.slice(open), 'content'), visuals: [] })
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
export function parsePlan(raw: string, context: { workType: LegacyWorkType; profile?: DoctrineProfileHint | null }): PlanParseResult {
  let data: unknown
  try { data = extractPlanJson(raw) } catch (error) { return { ok: false, reason: error instanceof Error ? error.message : 'JSON nije čitljiv.' } }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, reason: 'JSON nije objekt.' }
  const row = data as Record<string, unknown>
  const list = Array.isArray(row.chapters) ? row.chapters : null
  if (!list) return { ok: false, reason: 'JSON nema popis poglavlja.' }
  const chapters = list.map(normalizeChapter).filter((chapter): chapter is PlanChapter => Boolean(chapter))
  if (chapters.filter((chapter) => chapter.role !== 'literatura').length < 2) return { ok: false, reason: 'Plan ima manje od dva poglavlja.' }
  const perspectives: PlanPerspective[] = (Array.isArray(row.perspectives) ? row.perspectives : []).map((item) => typeof item === 'string' ? { label: str(item), position: '' } : item && typeof item === 'object' ? { label: str((item as Record<string, unknown>).label), position: str((item as Record<string, unknown>).position) } : { label: '', position: '' }).filter((item) => item.label)
  const topVisuals = Array.isArray(row.visuals) ? row.visuals.map(str).filter(Boolean) : []
  const withPages = ensureReferences(fillPages(chapters, targetPages(context.workType, context.profile)))
  const visuals = topVisuals.length ? topVisuals : withPages.flatMap((chapter) => chapter.visuals.map((visual) => `${chapter.title}: ${visual}`))
  const thesis = str(row.thesis)
  const question = str(row.question)
  return { ok: true, plan: { thesis, question, perspectives, chapters: withPages, visuals, origin: 'ai', note: thesis ? undefined : 'Model nije naveo tezu: dopuni je u uvodu.' } }
}

/** Kanonska struktura struke kao plan kad AI plan nije čitljiv. Teza i pitanje ostaju prazni, ne izmišljaju se. */
export function fallbackPlan(manuscript: Pick<ManuscriptV1, 'workType' | 'meta'>, profile?: DoctrineProfileHint | null, discipline?: DisciplineId): AutopilotPlan {
  const disc = discipline ?? disciplineFor(manuscript, profile)
  const pack = DISCIPLINES[disc]
  const structure = pack.structure[manuscript.workType]
  const roles = structure.map((item) => item.role)
  const pages = allocatePages(roles, targetPages(manuscript.workType, profile))
  const chapters: PlanChapter[] = structure.map((item, index) => ({ title: item.title, role: item.role, kind: kindForRole(item.role), pages: pages[index], content: ROLE_CONTENT[item.role], visuals: [] }))
  return {
    thesis: '', question: '', perspectives: [], chapters, visuals: [], origin: 'fallback',
    note: `Plan nije stigao u čitljivom obliku, pa koristim kanonsku strukturu struke "${pack.label}". Teza i istraživačko pitanje nisu postavljeni: dopuni ih u uvodu.`,
  }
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
  return [base, ...fromDisciplines]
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

/** Prazni sažetak i summary; hrvatski sažetak ide prije engleskog jer se engleski prevodi iz njega. */
export function summarySectionsToWrite(manuscript: Pick<ManuscriptV1, 'sections'>): Array<{ section: ManuscriptSectionV1; role: 'sazetak' | 'summary' }> {
  const found: Array<{ section: ManuscriptSectionV1; role: 'sazetak' | 'summary' }> = []
  for (const section of manuscript.sections) {
    if (countDocumentWords(section.content) > 0) continue
    const role = sectionRole(section.title, section.kind)
    if (role === 'sazetak' || role === 'summary') found.push({ section, role })
  }
  return found.sort((a, b) => (a.role === b.role ? 0 : a.role === 'sazetak' ? -1 : 1))
}

export interface ChapterInstructionInput {
  base: string
  plan?: AutopilotPlan | null
  section: Pick<ManuscriptSectionV1, 'id' | 'title' | 'kind'>
  previous?: { title: string; text: string } | null
}

/** Uputa za nacrt jednog poglavlja: teza i pitanje iz plana, plan za ovo poglavlje, kraj prethodnog poglavlja. */
export function buildChapterInstruction({ base, plan, section, previous }: ChapterInstructionInput): string {
  const parts = [base]
  if (plan) {
    if (plan.thesis) parts.push(`TEZA RADA (iz plana, provlači se kroz poglavlja): ${plan.thesis}`)
    if (plan.question) parts.push(`ISTRAŽIVAČKO PITANJE: ${plan.question}`)
    const outline = plan.chapters.map((chapter, index) => `${index + 1}. ${chapter.title}`).join('; ')
    if (outline) parts.push(`PLAN POGLAVLJA: ${outline}`)
    const chapter = planChapterFor(plan, section)
    if (chapter) {
      parts.push(`Plan za ovo poglavlje: ${chapter.content || ROLE_CONTENT[chapter.role]}`)
      if (chapter.visuals.length) parts.push(`Planirani prikazi u ovom poglavlju (samo ih najavi i veži uz tekst, ne izmišljaj podatke): ${chapter.visuals.join('; ')}`)
      if (chapter.pages > 0) parts.push(`Opseg prema planu: oko ${chapter.pages} ${chapter.pages === 1 ? 'stranice' : 'stranica'} (oko ${pagesToWords(chapter.pages)} riječi).`)
    }
  }
  if (previous?.text) parts.push(`Prethodno poglavlje ("${previous.title}") završava ovako, nastavi tonom i terminologijom bez ponavljanja:\n${previous.text}`)
  return parts.join('\n\n')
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

function fitBody(body: BodyText[], budget: number): string {
  if (!body.length) return ''
  const each = Math.max(400, Math.floor(budget / body.length))
  return body.map((item) => {
    const text = item.text.length > each ? `${item.text.slice(0, Math.floor(each * 0.7)).trimEnd()} [...] ${item.text.slice(-Math.floor(each * 0.3)).trimStart()}` : item.text
    return `### ${item.title}\n${text}`
  }).join('\n\n')
}

/** Uputa za sažetak: piše se zadnji, samo iz gotovih poglavlja. */
export function buildSummaryInstruction({ plan, body }: { plan?: AutopilotPlan | null; body: BodyText[] }): string {
  return [
    'Napiši sažetak rada (oko 150 do 250 riječi, jedan do dva odlomka, bez citata i bez novih tvrdnji) isključivo iz poglavlja ispod. Navedi istraživačko pitanje, glavnu tezu, što je rad napravio i do kojeg zaključka dolazi, istim riječima kao u tekstu. Ako nešto nije u poglavljima, ne dodaj to. Piši samo tekst sažetka, bez naslova.',
    `Rad ima ${body.length} ${body.length === 1 ? 'poglavlje' : 'poglavlja'} (${body.map((item) => item.title).join('; ')}); sažetak ne smije tvrditi ništa što tijelo rada ne nosi.`,
    ...(plan?.thesis ? [`TEZA IZ PLANA: ${plan.thesis}`] : []),
    ...(plan?.question ? [`ISTRAŽIVAČKO PITANJE IZ PLANA: ${plan.question}`] : []),
    '',
    'POGLAVLJA (nacrti, neka su još bez odluke autora):',
    fitBody(body, 14000),
  ].join('\n')
}

export function buildEnglishSummaryInstruction(croatianSummary: string): string {
  return `Prevedi ovaj hrvatski sažetak na engleski (Summary). Prevedi samo ono što piše: isti sadržaj, isti redoslijed, bez dodavanja i izostavljanja tvrdnji. Piši samo englesku verziju, bez naslova.\n\nHRVATSKI SAŽETAK:\n${croatianSummary}`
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

export function buildStatementInstruction({ need, evidence, draftedChapters, total }: { need: AiStatementNeed; evidence?: string; draftedChapters: number; total: number }): string {
  return [
    'Napiši kratak PRIJEDLOG izjave o korištenju AI alata za ovaj rad (3 do 5 rečenica, prvo lice, hrvatski, bez naslova).',
    `Sadržaj: korišten je Katedrin AI asistent za sadržaj i proces (prijedlozi plana i nacrta poglavlja, provjera potpore citata); nacrta poglavlja uz asistenta ima ${draftedChapters} od ${total}; autor je pročitao, uredio ili odbacio prijedloge i odgovoran je za konačan sadržaj, tvrdnje i izvore.`,
    'Za podatke koje ne znaš (ime i prezime, datum, kolegij, mentor) stavi polja u obliku [DOPUNI: ...]. Ne izmišljaj tekst obrasca fakulteta ni pozivanje na njegove članke.',
    need === 'required'
      ? `Profil fakulteta traži izjavu${evidence ? ` (iz profila: ${evidence})` : ''}. Tvoj tekst je samo podloga: ako fakultet propisuje obrazac, vrijedi njegov.`
      : 'Nije poznato traži li fakultet izjavu. Na kraju dodaj jednu rečenicu u uglatim zagradama: [PROVJERI: traži li fakultet izjavu o korištenju AI alata; ako traži, vrijedi njegov obrazac].',
  ].join('\n')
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
}

const AUDIT_SCHEMA = `{"summary":"jedna do dvije rečenice ukupne ocjene sadržaja","findings":[{"severity":"kriticno|vazno|sitno","place":"poglavlje i odlomak","quote":"doslovan citat problematičnog mjesta, najviše 200 znakova","note":"što je problem i konkretna preporuka","fix":"mehanicki|treba_autora"}]}`

/** Poruke za "Završni pregled": doktrina review sažeta u jedan poziv (capability contextual_ai). */
export function buildAuditMessages({ manuscript, plan, body, profile }: { manuscript: ManuscriptV1; plan?: AutopilotPlan | null; body: BodyText[]; profile?: DoctrineProfileHint | null }): Array<{ role: 'user'; content: string }> {
  const lines = [
    'ZAVRŠNI PREGLED (sadržajna recenzija, kao mentor koji poznaje temu). Ne provjeravaš format dokumenta: margine, fontove, stilove, polja, sadržaj, numeraciju ni bibliografsku mehaniku provjerava isključivo Lekta. Ne izdaješ ocjenu usklađenosti ni tehnički rezultat.',
    '',
    `RAD: ${manuscript.title || 'rad bez konačnog naslova'}`,
    `VRSTA: ${WORK_TYPE_LABEL[manuscript.workType]}`,
    ...planProfileLines(profile),
    ...(citationDialectText(profile?.citation) ? [citationLine(profile)] : []),
    ...(plan?.thesis ? [`TEZA IZ PLANA: ${plan.thesis}`] : []),
    ...(plan?.question ? [`ISTRAŽIVAČKO PITANJE IZ PLANA: ${plan.question}`] : []),
    '',
    'REDOSLIJED PROVJERE:',
    '1. Teza i zatvaranje kruga: postoji li obranjiva teza u uvodu, provlači li se kroz poglavlja, odgovara li zaključak na istraživačko pitanje istim riječima.',
    '2. Vlastiti doprinos naspram deskriptivnosti: ima li rad vlastitu analizu, tablicu ili izračun.',
    '3. Izvori i dokazna potpora: tvrdnje bez izvora, izvori bez citata, brojke koje se ne slažu kroz poglavlja, preostale oznake ' + `${MARKERS.needsSource} i ${MARKERS.checkPage}.`,
    '4. Proturječja među poglavljima i poglavlja koja ne nose svoj dio plana.',
    '5. Jezik: tragovi generiranog teksta (ravnomjerne rečenice, prazni šavovi), ponavljanja.',
    '6. Sažetak naspram tijela rada, ako postoji.',
    'Za svaki nalaz reci je li to nešto što automatska faza smije popraviti (jezik, ponavljanje: "mehanicki") ili treba autora (nedostaje izvor, sadržajna odluka: "treba_autora"). Kriterij za koji nemaš materijal je nepoznat, nikad ispunjen.',
    '',
    'RAD (skraćeni prikaz poglavlja, neka su još bez odluke autora):',
    fitBody(body, 22000) || '[nema teksta]',
    '',
    `Vrati ISKLJUČIVO JSON blok između ${AUDIT_JSON_OPEN} i ${AUDIT_JSON_CLOSE}, bez ikakva drugog teksta, u obliku:`,
    AUDIT_JSON_OPEN,
    AUDIT_SCHEMA,
    AUDIT_JSON_CLOSE,
    'Ako nema nalaza, vrati prazan popis. "quote" mora biti doslovno kopiran iz teksta iznad.',
  ]
  return [{ role: 'user', content: lines.join('\n') }]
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
  if (manuscript.sources.length === 0) out.push('Nema dodanih izvora. Pišem bez citata, a tvrdnje bez potpore nose oznaku [TREBA IZVOR]; izvore možeš dodati kad god želiš.')
  if (!manuscript.meta?.mentor?.trim()) out.push('Nema podataka o mentoru ni njegovih uputa. Radim bez mentorovih zahtjeva; kad ih dobiješ, javi ih pa prilagodimo plan.')
  if (!manuscript.title.trim()) out.push('Radni naslov nije zadan. Teza iz plana je radna i možeš je promijeniti.')
  return out
}
