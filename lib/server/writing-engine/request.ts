// Provjera tijela zadatka za /api/chat. Klijentu se ne vjeruje ni oblik ni veličina: sve što
// stigne prolazi kroz ovu funkciju, a rukopis se iz snimka gradi iznova (samo čisti tekst).
import { normalizeRequestedLength } from '../../academic/requested-length'
import { parseStudentData } from '../../empirical/data/student-data'
import { DOCUMENT_PARTS } from '../../evidence/document-parts'
import { normalizeAuthorStyle } from '../../quality/style/author-style'
import type { SectionRole } from '../../academic/section-roles'
import {
  SECTION_TASK_KINDS, WRITING_TASK_KINDS, WRITING_TASK_LIMITS as L,
  type EvidenceSnapshot, type MaterialSnapshot, type SourceScreenSnapshot, type WritingTask, type WritingTaskKind,
} from '../../manuscript/ai-task-contract'
import { planChapterFor, type AutopilotPlan, type PlanApproval, type PlanChapter, type PlanMethodWarning, type PlanPerspective, type PlanSubchapter, type PlanTaskComponent } from '../../manuscript/autopilot'
import { DIAGRAM_KINDS } from '../../manuscript/diagrams'
import { plainTextDocument } from '../../manuscript/model'
import type { LegacyWorkType, ManuscriptSectionKind, ManuscriptSourceV1, ManuscriptV1 } from '../../manuscript/types'
import { isScreenSourceType } from '../../manuscript/screen-meta'
import { sectionLabel } from '../sources/html-text'
import { firstPageOf } from '../sources/normalize'
import { abstractRef, passageRef, type SourceRepairItem } from '../../manuscript/source-repair/contract'
import { parseReviewSentences } from './citation-review-prompt'
import { parseRepairItems } from './source-repair'
import { MENTOR_PHOTO_TASK, parseMentorPhoto, type MentorPhoto } from './mentor-photo'

export interface ParsedWritingTask {
  projectId: string
  task: WritingTask
  manuscript: ManuscriptV1
  plan: AutopilotPlan | null
  previousChapter: { title: string; text: string } | null
  proposed: Record<string, string>
  chapterText: string
  reviewScope?: 'dio' | 'medjusobni'
  draftedChapters: number
  totalChapters: number
  materials: MaterialSnapshot[]
  evidence: EvidenceSnapshot[]
  /** Izvori s pročitanim punim tekstom: iz polja zahtjeva i iz priloženih odlomaka. */
  fullTextIds?: ReadonlySet<string>
  /** improve: nalazi za jedan ciljani mehanički popravak (RP7); prazno za običan zadatak. */
  fixFindings?: string[]
  /** chapter_draft s potpoglavljem: ciljana revizija nakon blokirajućeg nalaza prethodnog pokušaja. */
  revision?: { findings: string[]; previous: string }
  /** source_concepts i source_screen: tema, pitanje, pojmovi i kandidati iz registra. */
  sourceScreen?: SourceScreenSnapshot
  /** source_repair: rečenice s nalazom i oznake odlomaka iz istog zahtjeva. */
  repairItems?: SourceRepairItem[]
  /** citation_check: prijavljene rečenice za drugi pogled. */
  reviewSentences?: string[]
  /** mentor_photo: provjerena slika bez metapodataka. */
  photo?: MentorPhoto
}

export type ParseResult = { ok: true; value: ParsedWritingTask } | { ok: false; status: 400 | 413; error: string }

const KINDS: ReadonlySet<string> = new Set(WRITING_TASK_KINDS)
const SECTION_KINDS: ReadonlySet<string> = new Set(['frontmatter', 'chapter', 'conclusion', 'references'])
const WORK_TYPES: ReadonlySet<string> = new Set(['s', 'z', 'd', 'p', 'r'])
const ROLES: ReadonlySet<string> = new Set(['uvod', 'cilj', 'teorija', 'pregled_literature', 'metodologija', 'rezultati', 'analiza', 'rasprava', 'zakljucak', 'sazetak', 'summary', 'sazetak_strani', 'literatura', 'prilozi', 'razrada'])
const PAGE_KINDS: ReadonlySet<string> = new Set(['printed', 'physical', 'none'])
const META_KEYS = ['institution', 'program', 'mentor', 'citationStyle', 'unitId', 'profileId'] as const

class Reject extends Error {
  constructor(readonly status: 400 | 413, message: string) { super(message) }
}
function bad(message: string): never { throw new Reject(400, message) }
function tooBig(message = 'Zahtjev je prevelik.'): never { throw new Reject(413, message) }

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/** Neobavezan tekst: undefined/null daju '', drugi tip je greška, predug tekst je 413. */
function text(value: unknown, max: number, field: string): string {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') bad(`Neispravno polje: ${field}.`)
  if ((value as string).length > max) tooBig()
  return value as string
}

function int(value: unknown, min: number, max: number, field: string): number {
  if (value === undefined || value === null) return 0
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) bad(`Neispravno polje: ${field}.`)
  return value as number
}

function list(value: unknown, max: number, field: string): unknown[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) bad(`Neispravno polje: ${field}.`)
  if ((value as unknown[]).length > max) tooBig()
  return value as unknown[]
}

function parseManuscript(raw: unknown, projectId: string, activeSectionId: string): ManuscriptV1 {
  if (!isObject(raw)) bad('Nedostaje snimak rukopisa.')
  const snapshot = raw as Record<string, unknown>
  const workType = snapshot.workType
  if (typeof workType !== 'string' || !WORK_TYPES.has(workType)) bad('Neispravna vrsta rada.')
  const rawSections = list(snapshot.sections, L.sections, 'sections')
  if (!rawSections.length) bad('Rukopis nema sekcija.')
  let total = 0
  const seen = new Set<string>()
  const sections = rawSections.map((item, order) => {
    if (!isObject(item)) bad('Neispravna sekcija.')
    const row = item as Record<string, unknown>
    const id = text(row.id, 200, 'section.id').trim()
    if (!id || seen.has(id)) bad('Neispravna sekcija.')
    seen.add(id)
    const kind = typeof row.kind === 'string' && SECTION_KINDS.has(row.kind) ? row.kind as ManuscriptSectionKind : bad('Neispravna vrsta sekcije.')
    const body = text(row.text, L.manuscriptChars, 'section.text')
    total += body.length
    if (total > L.manuscriptChars) tooBig()
    const targetWords = row.targetWords === undefined || row.targetWords === null ? undefined : int(row.targetWords, 0, 200_000, 'section.targetWords')
    return {
      id,
      title: text(row.title, L.sectionTitleChars, 'section.title'),
      kind: kind as ManuscriptSectionKind,
      order,
      status: body.trim() ? 'draft' as const : 'empty' as const,
      ...(targetWords ? { targetWords } : {}),
      content: plainTextDocument(body),
      updatedAt: '',
    }
  })
  let abstracts = 0
  const sources: ManuscriptSourceV1[] = list(snapshot.sources, L.sources, 'sources').map((item) => {
    if (!isObject(item)) bad('Neispravan izvor.')
    const row = item as Record<string, unknown>
    const source: ManuscriptSourceV1 = {
      id: text(row.id, 200, 'source.id'),
      title: text(row.title, L.sourceFieldChars, 'source.title'),
      verified: false,
      ...(typeof row.sourceProof === 'string' && row.sourceProof.length <= 160 ? { sourceProof: row.sourceProof } : {}),
    }
    const authors = text(row.authors, L.sourceFieldChars, 'source.authors')
    const year = text(row.year, 40, 'source.year')
    const urlOrDoi = text(row.urlOrDoi, L.sourceFieldChars, 'source.urlOrDoi').trim()
    const venue = text(row.venue, L.sourceFieldChars, 'source.venue').trim()
    const type = text(row.type, L.sourceTypeChars, 'source.type').trim()
    const abstract = text(row.abstract, L.sourceAbstractChars, 'source.abstract').trim()
    abstracts += abstract.length
    if (abstracts > L.sourceAbstractsChars) tooBig('Sažeci izvora su preveliki.')
    if (authors) source.authors = authors
    if (year) source.year = year
    if (urlOrDoi) source.urlOrDoi = urlOrDoi
    if (venue) source.venue = venue
    if (type) source.type = type
    if (abstract) source.abstract = abstract
    // Prva stranica je neobavezna: nevaljan oblik se ne odbija, samo ne ulazi (FPZG pravilo tada ostaje na markeru).
    const firstPage = firstPageOf(text(row.firstPage, L.sourceFirstPageChars, 'source.firstPage'))
    if (firstPage) source.firstPage = firstPage
    // Nepoznato porijeklo se ne odbija, samo ne vrijedi: izvor tada nosi studentovu oznaku.
    if (row.origin === 'registry' || row.origin === 'student') source.origin = row.origin
    // Potpisana presuda probira: neispravan oblik se ne odbija, samo ne vrijedi (izvor je tada neprovjeren i ruta ga
    // odbija u admitSources). Prikazna polja presude server ne prima; vjeruje samo tokenu.
    const screening = parseScreening(row.screening)
    if (screening) source.screening = screening
    return source
  })
  const metaRaw = snapshot.meta === undefined || snapshot.meta === null ? {} : isObject(snapshot.meta) ? snapshot.meta : bad('Neispravni podaci rada.')
  const meta: ManuscriptV1['meta'] = {}
  for (const key of META_KEYS) {
    const value = text((metaRaw as Record<string, unknown>)[key], L.metaFieldChars, `meta.${key}`).trim()
    if (value) meta[key] = value
  }
  // Vrsta istraživanja koju je student potvrdio: nepoznata vrijednost se ne odbija, samo ne vrijedi (odlučuje procjena).
  const researchKind = (metaRaw as Record<string, unknown>).researchKind
  if (researchKind === 'empirijski' || researchKind === 'teorijski') meta.researchKind = researchKind
  // Traženi opseg: neispravan unos se ne odbija, samo ne vrijedi (kao bez polja).
  const requestedLength = normalizeRequestedLength((metaRaw as Record<string, unknown>).requestedLength)
  if (requestedLength) meta.requestedLength = requestedLength
  // Rezultati studentovih podataka: izmijenjena brojka ili prikaz bez retka knjige ruši cijeli zapis, pa rad ostaje bez podataka.
  const studentData = (metaRaw as Record<string, unknown>).studentData
  if (studentData !== undefined) {
    if (JSON.stringify(studentData).length > L.studentDataChars) tooBig('Rezultati podataka su preveliki.')
    const parsed = parseStudentData(studentData)
    if (!parsed) bad('Rezultati iz tvojih podataka nisu valjani. Otvori "Podaci" i izračunaj ih ponovno.')
    meta.studentData = parsed as NonNullable<typeof parsed>
  }
  // Studentov stil: samo provjerene brojke i veznici s popisa, pa polje ne može unijeti tekst u uputu.
  const authorStyle = normalizeAuthorStyle((metaRaw as Record<string, unknown>).authorStyle)
  if (authorStyle) meta.authorStyle = authorStyle
  return {
    schemaVersion: 1,
    projectId,
    title: text(snapshot.title, L.titleChars, 'title'),
    workType: workType as LegacyWorkType,
    activeSectionId: activeSectionId || sections[0].id,
    sections,
    sources,
    meta,
    createdAt: '',
    updatedAt: '',
  }
}

/** Token i obrazloženje iz snimka izvora; `verdict`, `reason` i `topicKey` dolaze iz tokena (verdict-token.ts). */
function parseScreening(raw: unknown): ManuscriptSourceV1['screening'] {
  if (!isObject(raw) || typeof raw.token !== 'string' || !raw.token || raw.token.length > L.screeningTokenChars) return undefined
  const override = typeof raw.override === 'string' ? raw.override.replace(/\s+/g, ' ').trim().slice(0, L.overrideChars) : ''
  return { token: raw.token, verdict: 'maybe', reason: '', topicKey: '', at: '', ...(override ? { override: { justification: override, at: '' } } : {}) }
}

/** Popis kratkih tekstova (izvori, igle); ne-tekst se preskače kao kod prikaza. */
function strings(value: unknown, max: number, chars: number, field: string): string[] {
  return list(value, max, field).filter((item): item is string => typeof item === 'string').map((item) => item.slice(0, chars)).filter((item) => item.trim())
}

/**
 * Polja plana iz RP4 (izvori, potpoglavlja, upozorenja, komponente, odobrenje) ulaze samo kad postoje:
 * stari plan daje isti objekt kao prije, pa se revizija plana (autopilotPlanRevision) ne mijenja.
 */
function parsePlanSubchapters(value: unknown): PlanSubchapter[] {
  return list(value, 20, 'plan.subchapters').flatMap((item) => {
    if (!isObject(item)) return []
    const title = text(item.title, L.sectionTitleChars, 'plan.subchapter').trim()
    if (!title) return []
    const words = typeof item.words === 'number' && Number.isFinite(item.words) && item.words >= 0 ? Math.min(Math.round(item.words), 20_000) : 0
    const additional = strings(item.additionalSources, 30, 300, 'plan.subchapter.additionalSources')
    return [{ title, words, content: text(item.content, 2_000, 'plan.subchapter.content'), sources: strings(item.sources, 30, 300, 'plan.subchapter.sources'), ...(additional.length ? { additionalSources: additional } : {}) }]
  })
}

function parsePlanApproval(value: unknown): PlanApproval | null {
  if (!isObject(value) || value.actor !== 'student') return null
  const at = text(value.at, 40, 'plan.approval.at')
  const fingerprint = text(value.fingerprint, 100, 'plan.approval.fingerprint')
  return at && fingerprint ? { actor: 'student', at, fingerprint } : null
}

/** Vrsta istraživanja za koju je plan izgrađen; ulazi u otisak odobrenja, pa se mora sačuvati i na serveru. */
function parsePlanResearch(value: unknown): AutopilotPlan['research'] | null {
  if (!isObject(value) || (value.kind !== 'empirijski' && value.kind !== 'teorijski')) return null
  return { kind: value.kind, basis: text(value.basis, 600, 'plan.research.basis') }
}

function parsePlanSnapshot(raw: unknown): AutopilotPlan | null {
  if (raw === undefined || raw === null) return null
  if (!isObject(raw)) bad('Neispravan plan.')
  if (JSON.stringify(raw).length > L.planChars) tooBig()
  const plan = raw as Record<string, unknown>
  const perspectives: PlanPerspective[] = list(plan.perspectives, 20, 'plan.perspectives').flatMap((item) => {
    if (!isObject(item)) return []
    const label = text(item.label, 500, 'plan.perspective').trim()
    if (!label) return []
    const why = text(item.why, 2_000, 'plan.perspective.why')
    const sources = strings(item.sources, 30, 300, 'plan.perspective.sources')
    return [{ label, position: text(item.position, 2_000, 'plan.perspective'), ...(why ? { why } : {}), ...(sources.length ? { sources } : {}) }]
  })
  const chapters: PlanChapter[] = list(plan.chapters, L.planChapters, 'plan.chapters').flatMap((item) => {
    if (!isObject(item)) return []
    const title = text(item.title, L.sectionTitleChars, 'plan.chapter').trim()
    if (!title) return []
    const role = typeof item.role === 'string' && ROLES.has(item.role) ? item.role as SectionRole : 'razrada'
    const kind = typeof item.kind === 'string' && SECTION_KINDS.has(item.kind) ? item.kind as ManuscriptSectionKind : 'chapter'
    const pages = typeof item.pages === 'number' && Number.isFinite(item.pages) && item.pages >= 0 ? Math.min(item.pages, 200) : 0
    const visuals = list(item.visuals, 30, 'plan.visuals').filter((visual): visual is string => typeof visual === 'string').map((visual) => visual.slice(0, 500))
    const sectionId = text(item.sectionId, 200, 'plan.sectionId')
    const sources = strings(item.sources, 30, 300, 'plan.sources')
    const additional = strings(item.additionalSources, 30, 300, 'plan.additionalSources')
    const subchapters = parsePlanSubchapters(item.subchapters)
    return [{
      title, role, kind, pages, content: text(item.content, 2_000, 'plan.content'), visuals,
      ...(sources.length ? { sources } : {}),
      ...(additional.length ? { additionalSources: additional } : {}),
      ...(subchapters.length ? { subchapters } : {}),
      ...(sectionId ? { sectionId } : {}),
    }]
  })
  const visuals = list(plan.visuals, 60, 'plan.visuals').filter((visual): visual is string => typeof visual === 'string').map((visual) => visual.slice(0, 500))
  const methodWarnings: PlanMethodWarning[] = list(plan.methodWarnings, 30, 'plan.methodWarnings').flatMap((item) => {
    if (!isObject(item)) return []
    const claim = text(item.claim, 1_000, 'plan.methodWarning').trim()
    return claim ? [{ claim, procedure: text(item.procedure, 1_000, 'plan.methodWarning') }] : []
  })
  const taskComponents: PlanTaskComponent[] = list(plan.taskComponents, 30, 'plan.taskComponents').flatMap((item) => {
    if (!isObject(item)) return []
    const name = text(item.name, 500, 'plan.taskComponent').trim()
    return name ? [{ name, needles: strings(item.needles, 10, 200, 'plan.taskComponent.needles') }] : []
  })
  const approval = parsePlanApproval(plan.approval)
  const research = parsePlanResearch(plan.research)
  return {
    thesis: text(plan.thesis, 2_000, 'plan.thesis'),
    question: text(plan.question, 2_000, 'plan.question'),
    perspectives,
    chapters,
    visuals,
    origin: plan.origin === 'fallback' ? 'fallback' : 'ai',
    ...(methodWarnings.length ? { methodWarnings } : {}),
    ...(taskComponents.length ? { taskComponents } : {}),
    ...(approval ? { approval } : {}),
    ...(research ? { research } : {}),
  }
}

function parseProposed(raw: unknown, sectionIds: ReadonlySet<string>): Record<string, string> {
  if (raw === undefined || raw === null) return {}
  if (!isObject(raw)) bad('Neispravni nacrti.')
  const out: Record<string, string> = {}
  let total = 0
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!sectionIds.has(key)) continue
    const body = text(value, L.proposedChars, 'proposed')
    total += body.length
    if (total > L.proposedChars) tooBig()
    out[key] = body
  }
  return out
}

function parseMaterials(raw: unknown): MaterialSnapshot[] {
  let total = 0
  return list(raw, L.materials, 'materials').map((item) => {
    if (!isObject(item)) bad('Neispravan materijal.')
    const body = text(item.text, L.materialsChars, 'material.text')
    total += body.length
    if (total > L.materialsChars) tooBig()
    const warnings = list(item.warnings, 20, 'material.warnings').filter((warning): warning is string => typeof warning === 'string').map((warning) => warning.slice(0, 300))
    return { name: text(item.name, 300, 'material.name'), ...(body ? { text: body } : {}), ...(warnings.length ? { warnings } : {}) }
  })
}

function parseEvidence(raw: unknown): EvidenceSnapshot[] {
  let total = 0
  return list(raw, L.evidencePassages, 'evidence').map((item) => {
    if (!isObject(item)) bad('Neispravan odlomak izvora.')
    const body = text(item.text, L.evidenceChars, 'evidence.text')
    total += body.length
    if (total > L.evidenceChars) tooBig('Odlomci izvora su preveliki.')
    const pageKind = typeof item.pageKind === 'string' && PAGE_KINDS.has(item.pageKind) ? item.pageKind as EvidenceSnapshot['pageKind'] : bad('Neispravan odlomak izvora.')
    const points = item.points === undefined ? null : typeof item.points === 'string' && /^\d{1,4}(?:-\d{1,4})?$/.test(item.points) ? item.points : bad('Neispravan odlomak izvora.')
    const part = item.part === undefined ? null : DOCUMENT_PARTS.find((known) => known === item.part) ?? bad('Neispravan odlomak izvora.')
    const pageLabel = item.pageLabel === null || item.pageLabel === undefined ? null : text(item.pageLabel, 40, 'evidence.pageLabel')
    // Web stranica nema stranica: naslov odjeljka vrijedi samo uz odlomak bez paginacije.
    if (item.webSection !== undefined && (pageKind !== 'none' || pageLabel !== null)) bad('Neispravan odlomak izvora.')
    const webSection = item.webSection === undefined ? undefined : item.webSection === null ? null : sectionLabel(text(item.webSection, 200, 'evidence.webSection'))
    const passageProof = typeof item.passageProof === 'string' && item.passageProof.length === 43 ? item.passageProof : undefined
    return { ...(passageProof ? { passageProof } : {}), sourceId: text(item.sourceId, 200, 'evidence.sourceId'), pageLabel, pageKind: pageKind as EvidenceSnapshot['pageKind'], passage: int(item.passage, 0, 1_000_000, 'evidence.passage'), ...(part ? { part } : {}), ...(points ? { points } : {}), ...(webSection !== undefined ? { webSection } : {}), text: body }
  })
}

/** Ciljana revizija potpoglavlja: nalazi prethodnog pokušaja (bar jedan) i njegov tekst; samo uz chapter_draft s dijelom. */
function parseRevision(raw: unknown, task: WritingTask): { findings: string[]; previous: string } | null {
  if (raw === undefined || raw === null) return null
  if (!isObject(raw)) bad('Neispravna revizija potpoglavlja.')
  if (task.kind !== 'chapter_draft' || task.part === undefined) bad('Revizija ide samo uz pisanje potpoglavlja.')
  const value = raw as Record<string, unknown>
  const findings = list(value.findings, L.fixFindings, 'revision.findings').map((item) => text(item, L.fixFindingChars, 'revision.findings').trim()).filter(Boolean)
  if (!findings.length) bad('Revizija traži nalaze prethodnog pokušaja.')
  return { findings, previous: text(value.previous, L.revisionPreviousChars, 'revision.previous') }
}

/**
 * Odlomci izvora po istim pravilima i granicama kao `context.evidence`. Autopilot na serveru njima provjerava odlomke
 * koje studio zamrzava po poglavlju pri pokretanju runa (lib/agents/autopilot-run), pa poglavlje na serveru dobiva
 * točno ono što bi isti zahtjev kroz /api/chat smio nositi.
 */
export function parseEvidenceSnapshots(raw: unknown): { ok: true; value: EvidenceSnapshot[] } | { ok: false; status: 400 | 413; error: string } {
  try {
    return { ok: true, value: parseEvidence(raw) }
  } catch (error) {
    if (error instanceof Reject) return { ok: false, status: error.status, error: error.message }
    throw error
  }
}

const SOURCE_TASKS: ReadonlySet<string> = new Set(['source_concepts', 'source_screen', 'source_web_search'])

/**
 * Podaci za korak izvora: obvezni za source_concepts i source_screen, zabranjeni za ostale zadatke. Kandidati imaju
 * jedinstven id; sazetak se ne reze tiho nego je predug zahtjev 413 (klijent ga skracuje unaprijed).
 */
function parseSourceScreen(raw: unknown, kind: WritingTaskKind): SourceScreenSnapshot | undefined {
  if (!SOURCE_TASKS.has(kind)) {
    if (raw !== undefined && raw !== null) bad('Podaci probira izvora idu samo uz probir izvora.')
    return undefined
  }
  if (!isObject(raw)) bad('Probir izvora traži temu.')
  const value = raw as Record<string, unknown>
  const topic = text(value.topic, L.screenTopicChars, 'sourceScreen.topic').replace(/\s+/g, ' ').trim()
  if (topic.length < 3) bad('Probir izvora traži temu.')
  const researchQuestion = text(value.researchQuestion, L.screenQuestionChars, 'sourceScreen.researchQuestion').replace(/\s+/g, ' ').trim()
  const concepts = list(value.concepts, L.screenConcepts, 'sourceScreen.concepts').map((item) => text(item, L.screenConceptChars, 'sourceScreen.concepts').trim()).filter(Boolean)
  const rawCandidates = list(value.candidates, L.screenCandidates, 'sourceScreen.candidates')
  if (kind === 'source_concepts' && rawCandidates.length) bad('Prijedlog pojmova ne prima kandidate.')
  // Web pretraga trazi izvore sama: kandidati registra ne idu uz nju (model ne smije "potvrditi" dani popis).
  if (kind === 'source_web_search' && rawCandidates.length) bad('Web pretraga ne prima kandidate.')
  const languageRaw = value.language === undefined || value.language === null ? '' : value.language
  if (typeof languageRaw !== 'string' || (languageRaw && !/^[a-z]{2}$/.test(languageRaw))) bad('Neispravan jezik rada.')
  if (languageRaw && kind !== 'source_web_search') bad('Jezik rada ide samo uz web pretragu.')
  if (kind === 'source_screen' && !rawCandidates.length) bad('Probir izvora traži kandidate.')
  const ids = new Set<string>()
  const candidates = rawCandidates.map((item) => {
    if (!isObject(item)) bad('Neispravan kandidat za probir.')
    const c = item as Record<string, unknown>
    const id = text(c.id, 200, 'sourceScreen.candidates.id').trim()
    const title = text(c.title, L.screenTitleChars, 'sourceScreen.candidates.title').replace(/\s+/g, ' ').trim()
    if (!id || !title || ids.has(id)) bad('Neispravan kandidat za probir.')
    ids.add(id)
    const year = c.year === undefined || c.year === null ? 0 : int(c.year, 1000, 2100, 'sourceScreen.candidates.year')
    const abstract = text(c.abstract, L.screenAbstractChars, 'sourceScreen.candidates.abstract').trim()
    if (c.foundational !== undefined && typeof c.foundational !== 'boolean') bad('Neispravan kandidat za probir.')
    const citedBy = c.citedBy === undefined || c.citedBy === null ? 0 : int(c.citedBy, 0, 100_000_000, 'sourceScreen.candidates.citedBy')
    if (c.origin !== undefined && c.origin !== 'registry' && c.origin !== 'student') bad('Neispravan kandidat za probir.')
    const authors = text(c.authors, L.screenAuthorsChars, 'sourceScreen.candidates.authors').replace(/\s+/g, ' ').trim()
    const venue = text(c.venue, L.screenVenueChars, 'sourceScreen.candidates.venue').replace(/\s+/g, ' ').trim()
    if (c.type !== undefined && c.type !== null && !isScreenSourceType(c.type)) bad('Neispravan kandidat za probir.')
    if (c.doi !== undefined && c.doi !== null && c.doi !== true) bad('Neispravan kandidat za probir.')
    if (c.language !== undefined && c.language !== null && (typeof c.language !== 'string' || !/^[a-z]{2}$/.test(c.language))) bad('Neispravan kandidat za probir.')
    return { id, title, ...(year ? { year } : {}), ...(abstract ? { abstract } : {}), ...(authors ? { authors } : {}), ...(venue ? { venue } : {}), ...(c.type ? { type: c.type as string } : {}), ...(c.doi === true ? { doi: true as const } : {}), ...(c.language ? { language: c.language as string } : {}), ...(c.foundational === true ? { foundational: true } : {}), ...(citedBy ? { citedBy } : {}), ...(c.origin === 'student' ? { origin: 'student' as const } : {}) }
  })
  return { topic, ...(researchQuestion ? { researchQuestion } : {}), ...(concepts.length ? { concepts } : {}), ...(candidates.length ? { candidates } : {}), ...(languageRaw ? { language: languageRaw as string } : {}) }
}

/** Je li tijelo zahtjeva novi oblik (zadatak) umjesto naslijeđenih poruka. */
export function isWritingTaskBody(body: unknown): boolean {
  return isObject(body) && body.task !== undefined
}

export function parseWritingTaskRequest(body: unknown): ParseResult {
  try {
    if (!isObject(body)) bad('Neispravan zahtjev.')
    const request = body as Record<string, unknown>
    if (request.messages !== undefined) bad('Zadatak se šalje bez poruka.')
    const projectId = text(request.projectId, 200, 'projectId').trim()
    if (!projectId) bad('Nedostaje projekt.')
    if (!isObject(request.task)) bad('Neispravan zadatak.')
    const rawTask = request.task as Record<string, unknown>
    if (typeof rawTask.kind !== 'string' || !KINDS.has(rawTask.kind)) bad('Nepodržana vrsta zadatka.')
    const kind = rawTask.kind as WritingTaskKind
    const task: WritingTask = { kind }
    const sectionId = text(rawTask.sectionId, 200, 'task.sectionId').trim()
    const instruction = text(rawTask.instruction, L.instructionChars, 'task.instruction')
    const selection = text(rawTask.selection, L.selectionChars, 'task.selection')
    if (sectionId) task.sectionId = sectionId
    if (instruction.trim()) task.instruction = instruction
    if (selection.trim()) task.selection = selection
    if (rawTask.part !== undefined && rawTask.part !== null) {
      if (kind !== 'chapter_draft') bad('Potpoglavlje se zadaje samo uz pisanje poglavlja.')
      task.part = int(rawTask.part, 1, L.parts, 'task.part')
    }
    if (rawTask.diagramKind !== undefined && rawTask.diagramKind !== null) {
      const diagramKind = DIAGRAM_KINDS.find((item) => item === rawTask.diagramKind)
      if (kind !== 'diagram' || !diagramKind) bad('Neispravna vrsta dijagrama.')
      task.diagramKind = diagramKind
    }
    if (SECTION_TASK_KINDS.has(kind) && !task.sectionId) bad('Zadatak traži sekciju.')
    if (kind === 'plan_revision' && !task.instruction) bad('Promjena plana traži opis promjene.')
    if (!isObject(request.context)) bad('Nedostaje kontekst zadatka.')
    const context = request.context as Record<string, unknown>
    const manuscript = parseManuscript(context.manuscript, projectId, task.sectionId ?? '')
    if (task.sectionId && !manuscript.sections.some((section) => section.id === task.sectionId)) bad('Sekcija ne postoji u rukopisu.')
    const sectionIds = new Set(manuscript.sections.map((section) => section.id))
    const previousRaw = context.previousChapter
    const previousChapter = previousRaw === undefined || previousRaw === null
      ? null
      : isObject(previousRaw)
        ? { title: text(previousRaw.title, L.sectionTitleChars, 'previousChapter.title'), text: text(previousRaw.text, L.previousChapterChars, 'previousChapter.text') }
        : bad('Neispravno prethodno poglavlje.')
    const chapterText = text(context.chapterText, L.chapterTextChars, 'chapterText')
    if (kind === 'citation_check' && !chapterText.trim()) bad('Provjera citata traži tekst poglavlja.')
    const reviewScope = context.reviewScope
    if (reviewScope !== undefined && (kind !== 'final_review' || (reviewScope !== 'dio' && reviewScope !== 'medjusobni') || !chapterText.trim())) bad('Neispravan opseg pregleda.')
    const plan = parsePlanSnapshot(context.plan)
    if (task.part !== undefined) {
      const section = manuscript.sections.find((item) => item.id === task.sectionId)
      const subchapters = section ? planChapterFor(plan, section)?.subchapters ?? [] : []
      if (task.part > subchapters.length) bad('Potpoglavlje ne postoji u planu poglavlja.')
    }
    const fixFindings = list(context.fixFindings, L.fixFindings, 'fixFindings').map((item) => text(item, L.fixFindingChars, 'fixFindings').trim()).filter(Boolean)
    if (fixFindings.length && kind !== 'improve') bad('Popis nalaza za popravak ide samo uz popravak teksta.')
    if (fixFindings.length && !task.selection) bad('Popravak traži tekst koji se popravlja.')
    const revision = parseRevision(context.revision, task)
    const sourceScreen = parseSourceScreen(context.sourceScreen, kind)
    if (context.photo !== undefined && kind !== MENTOR_PHOTO_TASK) bad('Slika ide samo uz čitanje primjedbi.')
    const evidence = parseEvidence(context.evidence)
    if (context.repairItems !== undefined && kind !== 'source_repair') bad('Rečenice za popravak idu samo uz popravak izvora.')
    const repairItems = kind === 'source_repair'
      ? parseRepairItems(context.repairItems, new Set([...evidence.map(passageRef), ...manuscript.sources.map((source) => abstractRef(source.id))]), (message, large) => (large ? tooBig(message) : bad(message)))
      : null
    if (context.reviewSentences !== undefined && kind !== 'citation_check') bad('Pregled nalaza ide samo uz provjeru citata.')
    const reviewSentences = context.reviewSentences === undefined ? null : parseReviewSentences(context.reviewSentences, chapterText, (message, large) => (large ? tooBig(message) : bad(message)))
    const photo = kind === MENTOR_PHOTO_TASK ? parseMentorPhoto(context.photo) : null
    if (photo?.ok === false) throw new Reject(photo.status, photo.error)
    return {
      ok: true,
      value: {
        projectId,
        task,
        manuscript,
        plan,
        previousChapter: previousChapter as ParsedWritingTask['previousChapter'],
        proposed: parseProposed(context.proposed, sectionIds),
        chapterText,
        ...(reviewScope ? { reviewScope: reviewScope as 'dio' | 'medjusobni' } : {}),
        draftedChapters: int(context.draftedChapters, 0, 1_000, 'draftedChapters'),
        totalChapters: int(context.totalChapters, 0, 1_000, 'totalChapters'),
        materials: parseMaterials(context.materials),
        evidence,
        ...(context.fullTextIds === undefined ? {} : { fullTextIds: new Set(list(context.fullTextIds, L.sources, 'fullTextIds').map((item) => text(item, 200, 'fullTextIds'))) }),
        ...(fixFindings.length ? { fixFindings } : {}),
        ...(revision ? { revision } : {}),
        ...(sourceScreen ? { sourceScreen } : {}),
        ...(repairItems ? { repairItems } : {}),
        ...(reviewSentences ? { reviewSentences } : {}),
        ...(photo?.ok ? { photo: photo.value } : {}),
      },
    }
  } catch (error) {
    if (error instanceof Reject) return { ok: false, status: error.status, error: error.message }
    throw error
  }
}
