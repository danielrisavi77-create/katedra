// Serverski stroj za upute modelu. Kako rad nastaje (doktrina, protokoli dijelova, struka,
// razina, citatni dijalekt i sloj fakulteta) živi samo ovdje; klijent šalje vrstu zadatka i
// podatke rada (lib/manuscript/ai-task-contract.ts). Nikad se ne uvozi iz klijentskog koda:
// bundle-guard.test.ts to provjerava nad grafom uvoza svih 'use client' datoteka.
import type { DisciplineId } from '../../academic/disciplines'
import type { DoctrineProfileHint } from '../../academic/profile-hint'
import { hasStudentData } from '../../academic/level-registry'
import { displaysFor } from '../../empirical/data/assign'
import { studentResults } from '../../empirical/data/student-data'
import { studentDataBlock } from './student-data-prompt'
import { sectionRole } from '../../academic/section-roles'
import { AgentInputUnavailableError } from '../../agents/billing-errors'
import { parseShortenFinding } from '../../agents/length-budget'
import { packProfileRecord, unitCitation } from '../../agents/pack-profile.server'
import type { WritingTaskKind } from '../../manuscript/ai-task-contract'
import { countDocumentWords, documentText } from '../../manuscript/model'
import { aiStatementNeed, assembleBody, disciplineFor, pagesToWords, planChapterFor, type PlanChapter, type PlanSubchapter } from '../../manuscript/autopilot'
import type { ManuscriptAiAction } from '../../manuscript/context'
import type { EvidenceSnapshot } from '../../manuscript/ai-task-contract'
import type { ManuscriptV1 } from '../../manuscript/types'
import { materialProblem } from './material-preflight'
import { chapterEvidence } from '../../academic/evidence-coverage'
import {
  buildAuditMessages, buildChapterInstruction, buildEnglishSummaryInstruction, buildFixInstruction, buildForeignSummaryInstruction, buildShortenInstruction, buildPlanMessages, dominantSources, partMaterialNote, reviewMaterialLine,
  buildStatementInstruction, buildSummaryInstruction,
} from './autopilot-prompts'
import { DEFAULT_LEVEL } from '../../agents/doctrine'
import { isLegalReading, isTheoreticalWork } from './legal-reading'
import { citingNames, focusMissing, numberCover, orderForClaims, passagesForFocus } from '../../evidence/focus'
import { ownMaterial, plannedSourceIds, SNAPSHOT_PER_SOURCE, tableFocus, visualsByPart } from '../../evidence/snapshot'
import { cleanAbstract, familyNames } from '../../academic/source-names'
import { legalEvidence, legalMissingArticles, legalMissingNote } from '../legal-texts'
import { ContextTooLargeError, EVIDENCE_TOP, fitToCap, TASK_INPUT_CAP, OUTLINE_FLOOR, PLAN_FLOOR, PREVIOUS_FLOOR, CARRIED_FLOOR, type ContextLimits, type CutStep } from './budget'
import { buildDiagramPrompt } from './diagram-prompt'
import { buildCitationReviewPrompt, citationReviewOutputTokens } from './citation-review-prompt'
import { buildCitationCheckMessages } from './citation-prompt'
import { carriedFor, carriedItems } from '../../manuscript/carry-over'
import { workDecisions } from '../../manuscript/consistency'
import { type PaperSpecInput, resolvePaperSpec, specSectionFor, type PaperSpec } from './paper-spec'
import { REVIEW_SECTIONS } from './paper-spec/tables'
import { requestedWords } from '../../academic/requested-length'
import { foreignAbstractLanguage } from './foreign-abstract'
import { BASE_OUTPUT_TOKENS, MAX_SIZED_OUTPUT_TOKENS, PLAN_RANGE_FACTOR, SCREEN_THINKING_RESERVE_TOKENS, sizedOutputTokens, withThinkingReserve } from './output-cap'
import { resolveFacultyOverlay, type FacultyOverlay } from './faculties'
import { buildSourceRepairPrompt, sourceRepairOutputTokens } from './source-repair'
import { buildMentorPhotoPrompt, MENTOR_PHOTO_MAX_OUTPUT_TOKENS } from './mentor-photo'
import type { ParsedWritingTask } from './request'
import { buildSectionMessages, DRAFT_INSTRUCTION, ENGLISH_TYPOGRAPHY_PROMPT_LINE } from './section-prompt'
import { TYPOGRAPHY_PROMPT_LINE } from '../../language/prompt-line'
import { workLanguage } from '../../academic/work-language'
import { CROATIAN_ABSTRACT_DIRECTIVE, ENGLISH_ADVICE_DIRECTIVE, ENGLISH_WORK_DIRECTIVE } from './english-work'
import { buildConceptPrompt, buildScreenPrompt, CONCEPT_MAX_OUTPUT_TOKENS, screenMaxOutputTokens } from '../sources/screen-prompt'
import { buildWebSearchPrompt, WEB_SEARCH_MAX_OUTPUT_TOKENS } from '../sources/web-search'

export { isWritingTaskBody, parseWritingTaskRequest, type ParsedWritingTask } from './request'
export { TASK_INPUT_CAP } from './budget'
export { BASE_OUTPUT_TOKENS, chainOutputCeiling, outputTokensForWords, withThinkingReserve } from './output-cap'
export { resolvePaperSpec, type PaperSpec } from './paper-spec'

/** Vrsta istraživanja kojom se gradi plan i obrazloženje (za prikaz studentu uz plan). */
export function researchKindFor(ctx: EngineContext): { kind: 'empirijski' | 'teorijski'; basis: string } | null {
  const method = specFor(ctx).method
  return method ? { kind: method.kind, basis: method.basis ?? '' } : null
}
/** Najmanji broj izvora iz iste specifikacije koju model dobiva uz plan (fakultet, struka, profil). */
export function minSourcesFor(ctx: EngineContext): number {
  return specFor(ctx).minSources.total
}
export { applySafeFixes, fixCroatian, lintCroatian, lintReport } from '../../language'

export type TaskMessage = { role: 'user'; content: string }

/** Zadaci koji vraćaju tekst rada za predaju; ostalo je kontekstualna pomoć (pitanja, recenzija, plan). */
const GENERATION_TASKS: ReadonlySet<WritingTaskKind> = new Set<WritingTaskKind>(['chapter_draft', 'expand', 'improve', 'summary', 'summary_en', 'diagram', 'source_repair'])

/**
 * Mogućnost (capability) za naplatu i politiku ustanove izvodi se iz vrste zadatka, nikad iz
 * tijela zahtjeva. shorten i ai_statement ostaju contextual_ai kao i prije premještanja.
 */
export function capabilityForTask(kind: WritingTaskKind): 'generate_large_sections' | 'contextual_ai' {
  return GENERATION_TASKS.has(kind) ? 'generate_large_sections' : 'contextual_ai'
}

export class WritingTaskInputError extends Error {
  readonly status = 400
  constructor(message: string, readonly reason?: string) { super(message) }
}

export interface EngineContext extends Omit<ParsedWritingTask, 'projectId' | 'task'> {
  /** Supplied by production entrypoints only. Offline evaluation builds use trusted fixtures. */
  projectUnitId?: string | null
  profile: DoctrineProfileHint | null
  overlay: FacultyOverlay | null
  discipline?: DisciplineId
  /** Specifikacija rada; bez nje se izračuna iz profila, struke i vrste rada. */
  spec?: PaperSpec
}

/**
 * Profil (Lekta katedra-pack) i sloj fakulteta za rad. unitId iz Lektina profila ima prednost pred
 * onim iz snimka rukopisa. Sloj ne otključava ništa (naplata i politika ostaju na unit_id iz baze),
 * pa klijentski profileId ovdje smije birati samo kućni stil.
 *
 * Deterministično (RP11, kao provider-worker): profil je dio uputa, a upute autopilota dio identiteta
 * naplaćenog koraka. Prolazni pad čitanja paketa baca AgentInputUnavailableError (worker: isti pokušaj
 * nakon isteka leasea; /api/chat: 503 prije rezervacije), nikad tihe upute bez profila. Profil koji
 * paket ne poznaje ili paket koji ne postoji ostaje null.
 */
export async function resolveEngineProfile(input: { profileId?: string; unitId?: string | null }): Promise<{ profile: DoctrineProfileHint | null; overlay: FacultyOverlay | null }> {
  let record: Awaited<ReturnType<typeof packProfileRecord>>
  let shared: Awaited<ReturnType<typeof unitCitation>> = null
  const overlayFor = () => engineOverlay(input, record?.unitId)
  const unitId = () => record?.unitId || String(input.unitId || '').trim().toLowerCase()
  try {
    record = await packProfileRecord(input.profileId)
    // Fakultet za ovu vrstu rada ili studij ne navodi stil: vrijedi onaj na kojem se slažu ostali profili ustanove, ispred zadanog za struku.
    if (unitId() && !overlayFor() && !record?.hint.citation && !record?.hint.draft?.citation) shared = await unitCitation(unitId())
  } catch {
    throw new AgentInputUnavailableError()
  }
  const overlay = overlayFor() ?? (shared ? { id: `ustanova-${unitId()}`, unitId: unitId(), label: 'opće pravilo ustanove', source: `citatni stil na kojem se slaže svih ${shared.profiles} profila ustanove koji ga navode; za ovu vrstu rada nije potvrđen`, citation: shared.citation } : null)
  return { profile: record?.hint ?? null, overlay }
}

/**
 * Sloj fakulteta točno kao u resolveEngineProfile: unitId iz Lektina profila (kad je poznat) ima
 * prednost pred onim iz snimka rukopisa. Sinkrono, za pozivatelje koji profil već imaju (benchmark).
 */
export function engineOverlay(input: { profileId?: string; unitId?: string | null }, profileUnitId?: string | null): FacultyOverlay | null {
  return resolveFacultyOverlay({ unitId: profileUnitId || input.unitId, profileId: input.profileId })
}

/** Plan nosi tezu ili pitanje, pa ih zadatak navodi i brief ih ne smije proglasiti nezapisanima. */
function planStatesThesis(plan: EngineContext['plan']): boolean {
  return Boolean(plan?.thesis || plan?.question)
}

/** Hrvatski sažetak iz kojeg se prevodi engleski: nacrt iz studija ili tekst iz rukopisa. */
function croatianSummary(manuscript: ManuscriptV1, proposed: Record<string, string>): string {
  for (const section of manuscript.sections) {
    if (sectionRole(section.title, section.kind) !== 'sazetak' || foreignAbstractLanguage(section.title)) continue
    const text = (proposed[section.id] ?? '').trim() || assembleBody({ sections: [section] }, {}, { includeSummary: true }).map((item) => item.text).join('\n\n')
    if (text) return text
  }
  return ''
}

const SECTION_ACTION: Partial<Record<WritingTaskKind, ManuscriptAiAction>> = {
  expand: 'expand',
  shorten: 'shorten',
  improve: 'improve',
  review_section: 'review',
  question: 'question',
  mentor: 'mentor',
  coach: 'coach',
  next: 'next',
}

/** Odlomci po proračunu: najboljih `top` (do EVIDENCE_TOP) i `extra` iza njih, redom kako ih je klijent rangirao. */
function evidenceFor(passages: ParsedWritingTask['evidence'], limits: Readonly<ContextLimits>): ParsedWritingTask['evidence'] {
  return [...passages.slice(0, Math.min(EVIDENCE_TOP, limits.evidenceTop)), ...passages.slice(EVIDENCE_TOP, EVIDENCE_TOP + limits.evidenceExtra)]
}

/**
 * Provjera citata (RP8): popis necitiranih izvora reže se prvi, građa citiranih izvora (sažeci, odlomci) zadnja;
 * tekst poglavlja se ne reže.
 */
export const CITATION_ORDER: readonly CutStep[] = ['metadataOnlyChars', 'sourcesChars']

/**
 * Redoslijed rezanja konteksta, najniži prioritet prvi (budget.ts). RP3 (katedra-pkg pisanje.md §1.1:
 * pisanje kreće od plana i stanja prethodnog koraka): kratki retci izvora bez građe režu se prije
 * prethodnog poglavlja, plana i outlinea; ta tri imaju rezervirani minimum koji pada tek iza izvadaka
 * sažetaka. Najbolji odlomci izvora ostaju zadnji.
 */
export const SECTION_ORDER: readonly CutStep[] = [
  // Raniji rezultati iznad minimuma ustupaju mjesto odlomcima izvora; minimum (glavne tablice i izračuni) ostaje.
  'materialsChars', { key: 'carriedChars', floor: CARRIED_FLOOR }, 'evidenceExtra', 'metadataOnlyChars',
  { key: 'previousChars', floor: PREVIOUS_FLOOR }, { key: 'planChars', floor: PLAN_FLOOR }, { key: 'outlineChars', floor: OUTLINE_FLOOR },
  'sourcesChars', 'carriedChars', 'previousChars', 'planChars', 'outlineChars', 'evidenceTop',
]
/** Izvaci sažetaka i retci koji ostaju dok se ne potroše odlomci dijela: oko deset izvora, planirani prvi. */
const OTHER_EXCERPTS_FLOOR = 9_000

/**
 * Pisanje dijela: prvo mjesto gube cijeli sažeci neplaniranih izvora, zatim dopuna odlomcima ispod praga (iza `strong`),
 * zatim cijeli sažeci planiranih izvora i izvaci sažetaka najmanje važnih neplaniranih; tek onda vrijedi uobičajeni redoslijed,
 * u kojem padaju odlomci koje dio nosi.
 */
export const draftOrder = (strong: number, planned: boolean): readonly CutStep[] => [
  'materialsChars', 'otherAbstractsChars', { key: 'evidenceExtra', floor: Math.max(0, strong - EVIDENCE_TOP) }, 'plannedAbstractsChars', ...(planned ? [{ key: 'sourcesChars', floor: OTHER_EXCERPTS_FLOOR } as const] : []), ...SECTION_ORDER.slice(1),
]
const BODY_ORDER: readonly CutStep[] = ['materialsChars', 'evidenceExtra', 'metadataOnlyChars', 'outlineChars', 'sourcesChars', 'evidenceTop', 'bodyChars']
const PLAN_ORDER: readonly CutStep[] = ['outlineChars', 'sourcesChars', 'previousPlanChars']

const TOO_LONG: Partial<Record<WritingTaskKind, string>> & { default: string } = {
  default: 'Tekst aktivne sekcije (ili označeni tekst) predug je za jedan AI zadatak. Označi kraći dio teksta ili podijeli sekciju na manje dijelove.',
  citation_check: 'Poglavlje je predugo za jednu provjeru citata. Podijeli ga na manje dijelove i provjeri svaki posebno.',
  summary_en: 'Hrvatski sažetak predug je za prijevod u jednom zadatku. Skrati ga pa pokušaj ponovno.',
  plan_revision: 'Opis promjene plana predug je za jedan AI zadatak. Skrati ga pa pokušaj ponovno.',
  plan: 'Podaci rada preveliki su za plan u jednom AI zadatku.',
  ai_statement: 'Podaci rada preveliki su za izjavu u jednom AI zadatku.',
  diagram: 'Tekst je predug za jedan dijagram. Označi odlomak koji dijagram treba prikazati.',
  final_review: 'Podaci rada preveliki su za završni pregled u jednom AI zadatku.',
  source_repair: 'Previše rečenica za jedan popravak izvora.',
  source_screen: 'Previše kandidata za jedan probir izvora. Smanji popis pa pokušaj ponovno.',
}

/**
 * Sastavi poruke za jedan zadatak. Čisto i determinističko; profil i sloj razrješava pozivatelj.
 * Poruke uvijek stanu pod TASK_INPUT_CAP (granica /api/chat): kontekst se reže po prioritetu, a ako
 * ne stane ni sam tekst sekcije s uputom, baca WritingTaskInputError (400) umjesto da ruta vrati 413.
 */
export function buildTaskMessages(task: ParsedWritingTask['task'], ctx: EngineContext, cap: number = TASK_INPUT_CAP): TaskMessage[] {
  try {
    // Nikad iznad granice rute: manja granica služi samo mjerenju (npr. usporedba sa starom granicom u testovima).
    const language = languageDirective(task, ctx)
    const limit = Math.min(cap, TASK_INPUT_CAP)
    if (!language) return buildFitted(task, ctx, limit)
    return withDirective(buildFitted(task, ctx, limit - language.text.length - 2), language)
  } catch (error) {
    if (error instanceof ContextTooLargeError) throw new WritingTaskInputError(TOO_LONG[task.kind] ?? TOO_LONG.default)
    throw error
  }
}

/** Zadaci čiji tekst ulazi u rad i zadaci koji studentu samo pomažu; ostali (izvori, provjere, prijepis) ne nose jezik rada. */
const PAPER_TEXT_TASKS = new Set(['plan', 'plan_revision', 'chapter_draft', 'summary', 'summary_en', 'expand', 'improve', 'shorten', 'diagram', 'source_repair', 'ai_statement'])
const ADVICE_TASKS = new Set(['question', 'mentor', 'coach', 'next', 'review_section', 'final_review'])

interface LanguageDirective { text: string; typography: boolean }

/** Uputa o jeziku za rad na engleskom (profil); hrvatski sažetak takvog rada izrijekom ostaje hrvatski. */
function languageDirective(task: ParsedWritingTask['task'], ctx: EngineContext): LanguageDirective | null {
  if (workLanguage(ctx.profile?.writing) !== 'en') return null
  if (ADVICE_TASKS.has(task.kind)) return { text: ENGLISH_ADVICE_DIRECTIVE, typography: false }
  if (!PAPER_TEXT_TASKS.has(task.kind)) return null
  const section = ctx.manuscript.sections.find((item) => item.id === task.sectionId)
  if (section && task.kind !== 'summary_en' && sectionRole(section.title, section.kind) === 'sazetak') return { text: CROATIAN_ABSTRACT_DIRECTIVE, typography: false }
  return { text: ENGLISH_WORK_DIRECTIVE, typography: true }
}

function withDirective(messages: TaskMessage[], { text, typography }: LanguageDirective): TaskMessage[] {
  return messages.map((message, index) => {
    // Hrvatsku tipografsku uputu zamjenjuje engleska, da model ne dobije dva pravila za decimalni znak.
    const content = typography ? message.content.replace(TYPOGRAPHY_PROMPT_LINE, ENGLISH_TYPOGRAPHY_PROMPT_LINE) : message.content
    return { ...message, content: index === messages.length - 1 ? `${content}\n\n${text}` : content }
  })
}

/** Specifikacija rada iz konteksta: zadana ili izračunata iz profila, struke i vrste rada. */
function specFor(ctx: EngineContext): PaperSpec {
  return ctx.spec ?? specForManuscript(ctx)
}

/**
 * Specifikacija iz rukopisa i profila; isti put koristi i upit agenata (provider-worker), pa vrsta istraživanja
 * ne ovisi o tome tko pita. Studentova potvrđena vrsta (meta.researchKind) ima prednost pred procjenom.
 */
export function specForManuscript(input: { manuscript: ManuscriptV1; profile?: DoctrineProfileHint | null; overlay?: FacultyOverlay | null; discipline?: DisciplineId | null }): PaperSpec {
  const { manuscript, profile, overlay } = input
  return specFromProfile({
    profile, overlay,
    discipline: input.discipline ?? disciplineFor(manuscript, profile),
    workType: manuscript.workType,
    topic: manuscript.title,
    // Vrsta istraživanja: studentov izbor, inače priloženi podaci i naslov (istraživačko pitanje rukopis još ne nosi prije plana).
    research: manuscript.meta?.researchKind ?? null,
    hasData: hasStudentData(manuscript),
    citationStyle: manuscript.meta?.citationStyle,
    studyText: [manuscript.meta?.program, manuscript.meta?.institution].filter(Boolean).join(' '),
    requestedWords: requestedWords(manuscript.meta?.requestedLength),
    outline: manuscript.sections.map((item) => ({ title: item.title, words: countDocumentWords(item.content) })),
  })
}

/**
 * Zajednički graditelj specifikacije s profilom i slojem fakulteta (profil, minSources/wordRange/structure sloja,
 * metaCitation). Koriste ga engine (specForManuscript) i ruta /api/sources/discover, da minimum izvora, mješavina i
 * kriteriji probira ne divergiraju među njima. Isti graditelj koriste usporedba s obranjenim radovima (caseSpec) i
 * scripts/evals/run.mjs: novo polje sloja fakulteta dodaje se samo ovdje.
 */
export function specFromProfile(input: { profile?: DoctrineProfileHint | null; overlay?: FacultyOverlay | null; discipline: DisciplineId; workType: ManuscriptV1['workType']; topic: string; research?: 'empirijski' | 'teorijski' | null; hasData?: boolean; citationStyle?: string; studyText?: string | null; outline?: ReadonlyArray<{ title: string; words?: number }> | null; requestedWords?: PaperSpecInput['requestedWords'] } & Pick<PaperSpecInput, 'title' | 'researchQuestion' | 'concepts'>): PaperSpec {
  const { profile, overlay } = input
  return resolvePaperSpec({
    profile,
    discipline: input.discipline,
    workType: input.workType,
    topic: input.topic,
    title: input.title ?? null,
    researchQuestion: input.researchQuestion ?? null,
    concepts: input.concepts ?? null,
    research: input.research ?? null,
    hasData: input.hasData ?? false,
    studyText: input.studyText ?? null,
    outline: input.outline ?? null,
    requestedWords: input.requestedWords ?? null,
    level: DEFAULT_LEVEL[input.workType],
    metaCitation: input.citationStyle || overlay?.citation,
    overlayStructure: overlay?.structure?.[input.workType],
    overlayWords: overlay?.wordRange?.[input.workType] ?? null,
    overlayMinSources: overlay?.minSources?.[input.workType] ?? null,
  })
}

/**
 * Gornji rub opsega poglavlja u riječima, iz istog izvora koji uputa modelu navodi: dio specifikacije
 * (raspon wordMin do wordMax), inače opseg iz plana (stranice, uz rezervu jer je to cilj). null kad nije poznat.
 */
export function chapterWordCeiling(task: ParsedWritingTask['task'], ctx: EngineContext): number | null {
  // Jedan ciljani popravak (RP7) vraća cijeli označeni tekst: granica je opseg tog teksta uz istu rezervu.
  if (task.kind === 'improve' && ctx.fixFindings?.length && task.selection) {
    return Math.ceil((task.selection.match(/\S+/g) ?? []).length * PLAN_RANGE_FACTOR)
  }
  if (task.kind !== 'chapter_draft') return null
  const section = ctx.manuscript.sections.find((item) => item.id === task.sectionId)
  if (!section) return null
  if (task.part) {
    // Potpoglavlje (pisanje.md §1.2): opseg iz plana potpoglavlja; bez njega jednak dio opsega poglavlja.
    const subs = planChapterFor(ctx.plan, section)?.subchapters ?? []
    const sub = subs[task.part - 1]
    if (sub && sub.words > 0) return Math.ceil(sub.words * PLAN_RANGE_FACTOR)
    const whole = chapterWordCeiling({ ...task, part: undefined }, ctx)
    return whole !== null && subs.length ? Math.ceil(whole / subs.length) : whole
  }
  const match = specSectionFor(specFor(ctx), section, ctx.manuscript.sections)
  if (match && match.wordTarget) return Math.max(match.wordMax, match.wordTarget)
  const chapter = planChapterFor(ctx.plan, section)
  return chapter && chapter.pages > 0 ? Math.ceil(pagesToWords(chapter.pages) * PLAN_RANGE_FACTOR) : null
}

/**
 * Granica izlaza za zadatak (rezervacija i max_tokens su isti broj). chapter_draft se mjeri po opsegu dijela, a plan
 * dobiva najvecu granicu teksta (plan zavrsnog rada ima oko 8.100 tokena, diplomskog vise); ostali zadaci zadrzavaju
 * `base`. `ceiling` je najveci izlaz modela lanca (chainOutputCeiling). Uz `inputChars` (sve sto model dobije) granica
 * nosi i razmisljanje modela (withThinkingReserve); bez njega je to samo granica teksta.
 */
export function taskOutputTokens(task: ParsedWritingTask['task'], ctx: EngineContext, limits: { ceiling: number; base?: number; inputChars?: number }): number {
  const text = taskTextTokens(task, ctx, limits)
  if (limits.inputChars === undefined) return text
  return withThinkingReserve(text, { ceiling: limits.ceiling, inputChars: limits.inputChars, ...(task.kind === 'source_screen' ? { reserve: SCREEN_THINKING_RESERVE_TOKENS } : {}) })
}

function taskTextTokens(task: ParsedWritingTask['task'], ctx: EngineContext, limits: { ceiling: number; base?: number }): number {
  // Probir i pojmovi: izlaz je JSON po kandidatu, pa granica (i rezervacija) ide po broju kandidata, ne po zadanoj.
  if (task.kind === 'source_screen') return Math.max(1, Math.min(limits.ceiling, screenMaxOutputTokens(ctx.sourceScreen?.candidates ?? [])))
  if (task.kind === 'source_concepts') return Math.max(1, Math.min(limits.ceiling, CONCEPT_MAX_OUTPUT_TOKENS))
  if (task.kind === 'source_web_search') return Math.max(1, Math.min(limits.ceiling, WEB_SEARCH_MAX_OUTPUT_TOKENS))
  if (ctx.reviewSentences) return Math.max(1, Math.min(limits.ceiling, citationReviewOutputTokens(ctx.reviewSentences.length)))
  if (task.kind === 'source_repair') return Math.max(1, Math.min(limits.ceiling, sourceRepairOutputTokens(ctx.repairItems?.length ?? 0)))
  if (task.kind === 'mentor_photo') return Math.max(1, Math.min(limits.ceiling, MENTOR_PHOTO_MAX_OUTPUT_TOKENS))
  const base = task.kind === 'plan' || task.kind === 'plan_revision' ? MAX_SIZED_OUTPUT_TOKENS : limits.base ?? BASE_OUTPUT_TOKENS
  return sizedOutputTokens({ targetWords: chapterWordCeiling(task, ctx), base, ceiling: limits.ceiling })
}

/**
 * Izvori koje plan dodjeljuje dijelu, redom plana: potpoglavlje (`part`) svoje izvore pa izvore poglavlja; cijelo
 * poglavlje izvore poglavlja pa izvore svih potpoglavlja. U bloku izvora idu prvi i izvan proračuna (source-context).
 */
export function plannedSourcesFor(chapter: ReturnType<typeof planChapterFor>, part?: number): string[] {
  if (!chapter) return []
  const subs = chapter.subchapters ?? []
  const own = part ? subs[part - 1]?.sources ?? [] : subs.flatMap((sub) => sub.sources ?? [])
  const list = part ? [...own, ...(chapter.sources ?? [])] : [...(chapter.sources ?? []), ...own]
  return [...new Set(list.map((item) => item.trim()).filter(Boolean))]
}

/**
 * Odlomci s najboljim odlomkom svakog planiranog izvora dijela naprijed (redom plana), ostali redom klijenta. evidenceFor
 * uvijek zadrži prve, pa proračun ne izbaci građu izvora koji plan dodjeljuje dijelu. Bez planiranih isti redoslijed.
 */
export function plannedFirst(passages: ParsedWritingTask['evidence'], planned: readonly string[], sources: ReadonlyArray<{ id: string }>): ParsedWritingTask['evidence'] {
  if (!planned.length || !passages.length) return passages
  const ids = planned.map((item) => {
    const key = /^\[?I(\d+)\]?$/.exec(item)
    return key ? sources[Number(key[1]) - 1]?.id ?? item : item
  })
  const leads: ParsedWritingTask['evidence'] = []
  for (const id of new Set(ids)) {
    const lead = passages.find((passage) => passage.sourceId === id)
    if (lead) leads.push(lead)
  }
  return leads.length ? [...leads, ...passages.filter((passage) => !leads.includes(passage))] : passages
}

/**
 * Pravni izvori za odlomke službenog teksta: kad plan dodjeljuje dijelu izvore, samo oni među njima (ključ "I3" ili id),
 * inače svi; odlomak akta koji dio ne koristi ne smije istisnuti građu izvora koje dio koristi.
 */
export function legalSourcesFor<T extends { id: string }>(sources: readonly T[], planned: readonly string[]): T[] {
  if (!planned.length) return [...sources]
  const wanted = new Set(planned.map((item) => {
    const key = /^\[?I(\d+)\]?$/.exec(item.trim())
    return key ? sources[Number(key[1]) - 1]?.id ?? item : item.trim()
  }))
  return sources.filter((source) => wanted.has(source.id))
}

/** Dio koji opisuje kako je građa pregleda tražena i odabrana: metodologija, ili uvod bez nje. */
function carriesSearch(role: string | undefined, part: { title: string; content?: string } | undefined): boolean {
  if (role !== 'uvod' && role !== 'metodologija') return false
  return !part || /pretra[gž]|odabir|građ|pristup|metod|tražen/i.test(`${part.title} ${part.content ?? ''}`)
}

/**
 * Koliko riječi proze nosi građa potpoglavlja: odlomci (parafraza s tumačenjem duga je otprilike kao odlomak) i sažeci
 * planiranih izvora. null kad potpoglavlje nema planiranih izvora ili ih nosi samo službeni tekst propisa.
 */
export function materialWords(planned: readonly string[], evidence: ReadonlyArray<{ sourceId: string; text: string }>, sources: ReadonlyArray<{ id: string; abstract?: string; type?: string }>): number | null {
  if (!planned.length || planned.some((id) => sources.find((source) => source.id === id)?.type === 'legal')) return null
  const count = (text: string) => text.split(/\s+/).filter(Boolean).length
  const passages = evidence.reduce((sum, item) => sum + count(item.text), 0)
  const abstracts = sources.filter((source) => planned.includes(source.id)).reduce((sum, source) => sum + Math.min(MATERIAL_ABSTRACT_WORDS, count(cleanAbstract(source.abstract))), 0)
  return Math.round((passages + abstracts) * MATERIAL_WORD_SHARE / 10) * 10
}
/** Najviše odlomaka po aktu koji plan daje poglavlju, a ne dijelu: uz vlastite akte dijela, i kad dio nema nijednog. */
const CHAPTER_ACT_PASSAGES = 2
const PART_WITHOUT_ACT_PASSAGES = 3
/**
 * Opseg koji nosi građa potpoglavlja, istom mjerom kao procjena u planu i pokrivenost poglavlja (chapterEvidence): prije je uputa
 * brojila samo riječi odlomaka (a u pravnom radu, gdje dio nose propisi, ništa) i tražila puni opseg, a izvješće je za isto poglavlje javljalo da građa nosi dvije trećine.
 */
function partSupport(part: { title: string; words: number }, role: PlanChapter['role'], planned: readonly string[], passages: ReadonlyArray<{ sourceId: string; text: string }>, sources: ManuscriptV1['sources'], material: number | null): number | null {
  if (!planned.length || !(part.words > 0)) return material
  const coverage = chapterEvidence({ title: part.title, role, words: part.words, sources: planned }, sources, passages.map(({ sourceId, text }) => ({ sourceId, text }) as EvidenceSnapshot))
  return coverage.verdict === 'smanjen_opseg' && coverage.recommendedWords !== null ? Math.min(material ?? Number.POSITIVE_INFINITY, Math.round(coverage.recommendedWords / 10) * 10) : material
}
/**
 * Zbroj potpoglavlja ne smije tražiti više nego što izvješće kaže da građa poglavlja nosi. Isti jaki izvor nosi više potpoglavlja,
 * pa svako za sebe izgleda pokriveno, a poglavlje nije (pravo out13: građa nosi 3.428 od 4.850 riječi, uputa je tražila sve).
 */
function withinChapter(chapter: PlanChapter, part: PlanSubchapter, support: number | null, passages: ReadonlyArray<{ sourceId: string; text: string }>, sources: ManuscriptV1['sources']): number | null {
  const parts = (chapter.subchapters ?? []).filter((sub) => sub.words > 0)
  const words = parts.reduce((sum, sub) => sum + sub.words, 0)
  const planned = [...new Set([...(chapter.sources ?? []), ...parts.flatMap((sub) => sub.sources)])]
  if (!words || !planned.length || !part.sources.length) return support
  const snapshots = passages.map(({ sourceId, text }) => ({ sourceId, text }) as EvidenceSnapshot)
  const whole = chapterEvidence({ title: chapter.title, role: chapter.role, words, sources: planned }, sources, snapshots, { chapterPassages: true })
  if (whole.verdict !== 'smanjen_opseg' || whole.recommendedWords === null) return support
  const carries = (sub: PlanSubchapter): number => (sub.sources.length ? partSupport(sub, chapter.role, sub.sources, passages, sources, null) ?? sub.words : sub.words)
  // Potpoglavlje čiji svi izvori imaju odlomke zadržava opseg; manjak poglavlja dijele ostala.
  if (carries(part) >= part.words) return support
  const full = parts.filter((sub) => carries(sub) >= sub.words).reduce((sum, sub) => sum + sub.words, 0)
  const wanted = parts.filter((sub) => carries(sub) < sub.words).reduce((sum, sub) => sum + carries(sub), 0)
  const left = Math.max(0, whole.recommendedWords - full)
  return wanted <= left ? support : Math.round((Math.min(part.words, support ?? part.words) * left) / wanted / 10) * 10
}
const MATERIAL_WORD_SHARE = 0.8
const MATERIAL_ABSTRACT_WORDS = 120

/** Odlomci službenog teksta iza dva najbolja odlomka klijenta (EVIDENCE_TOP drži oboje); bez njih isti popis. */
export function withLegalText(passages: ParsedWritingTask['evidence'], legal: ParsedWritingTask['evidence']): ParsedWritingTask['evidence'] {
  if (!legal.length) return passages
  const at = Math.min(2, passages.length)
  return [...passages.slice(0, at), ...legal, ...passages.slice(at)]
}

/** `cap` je granica ulaza; /api/chat i autopilot uvijek koriste TASK_INPUT_CAP, manja vrijednost služi samo mjerenju (testovi). */
function buildFitted(task: ParsedWritingTask['task'], ctx: EngineContext, cap: number): TaskMessage[] {
  const { manuscript, profile, overlay } = ctx
  const discipline = ctx.discipline
  const spec = specFor(ctx)
  const sectionId = task.sectionId ?? ''
  const section = manuscript.sections.find((item) => item.id === sectionId)
  // Izvori se rangiraju za ovaj dio: plan poglavlja i njegova uloga (teorija ili analiza) imaju prednost.
  const chapter = section ? planChapterFor(ctx.plan, section) : null
  const planned = plannedSourcesFor(chapter, task.kind === 'chapter_draft' ? task.part : undefined)
  const partFocus = task.kind === 'chapter_draft' && task.part ? chapter?.subchapters?.[task.part - 1] : undefined
  const sourceFocus = section ? {
    title: section.title,
    text: [chapter?.content, manuscript.title].filter(Boolean).join(' '),
    role: chapter?.role ?? sectionRole(section.title, section.kind, discipline),
    ...(planned.length ? { planned } : {}),
  } : undefined
  // Pravni dogmatski rad: presude i propisi su građa za čitanje, ne podaci koji nedostaju (legal-reading.ts).
  const legal = isLegalReading({ discipline: discipline ?? disciplineFor(manuscript, profile), hasData: hasStudentData(manuscript), research: manuscript.meta?.researchKind, texts: [manuscript.title, ctx.plan?.question] })
  const theoretical = isTheoreticalWork({ kind: spec.method?.kind, discipline: discipline ?? disciplineFor(manuscript, profile), legal })
  // Zahtjev nosi odlomke cijelog poglavlja; potpoglavlje ih dobiva redom svoje teme, planirani izvori ispred ostalih.
  const partSources = plannedSourceIds(partFocus?.sources, manuscript.sources.map((source) => source.id))
  const visuals = visualsByPart(chapter)
  const focusOf = (sub: { title: string; content?: string; sources?: readonly string[] }) => {
    const own = new Set(plannedSourceIds(sub.sources, manuscript.sources.map((source) => source.id)))
    return { title: sub.title, text: sub.content, table: tableFocus(visuals[(chapter?.subchapters ?? []).findIndex((item) => item === sub)]), context: `${section?.title ?? ''} ${manuscript.title}`, topic: manuscript.title, planned: [...own], role: chapter?.role, sourceTitles: manuscript.sources.filter((source) => own.has(source.id)).map((source) => source.title).join('. ') }
  }
  const { strong: partEvidence, filler } = ownMaterial(chapter) ? { strong: [], filler: [] }
    : partFocus && section
      ? passagesForFocus(focusOf(partFocus), ctx.evidence, new Set(partSources), SNAPSHOT_PER_SOURCE, (chapter?.subchapters ?? []).filter((sub) => sub !== partFocus).map(focusOf))
      : { strong: ctx.evidence, filler: [] }
  // Akt koji plan daje samo poglavlju dopunjuje dio s nekoliko stavaka, a akt samog dijela ide u cijelosti: odredbe o radu na
  // daljinu inače pune potpoglavlje o videonadzoru.
  const legalIn = legalSourcesFor(manuscript.sources, planned)
  const ownActs = new Set(partSources)
  const legalFor = (sources: typeof legalIn, max?: number) => (sources.length ? legalEvidence({
    sources,
    ...(max ? { max } : {}),
    // Fokus je dio koji se piše (naslov i sadržaj potpoglavlja, inače poglavlja); plan cijelog poglavlja je drugi prioritet.
    focus: [section?.title, partFocus?.title, partFocus?.content ?? chapter?.content].filter(Boolean).join(' '),
    query: [section?.title, chapter?.content, ...(chapter?.subchapters ?? []).flatMap((sub) => [sub.title, sub.content]), manuscript.title].filter(Boolean).join(' '),
  }) : [])
  const legalText = partFocus && legalIn.some((source) => ownActs.has(source.id))
    ? [...legalFor(legalIn.filter((source) => ownActs.has(source.id))), ...legalFor(legalIn.filter((source) => !ownActs.has(source.id)), CHAPTER_ACT_PASSAGES)]
    : legalFor(legalIn, partFocus ? PART_WITHOUT_ACT_PASSAGES : undefined)
  const protectMaterial = ctx.projectUnitId !== undefined && GENERATION_TASKS.has(task.kind)
      && [ctx.projectUnitId, overlay?.unitId, manuscript.meta.unitId, manuscript.meta.profileId].some(id => /^fpzg(?:-|$)/i.test(id?.trim() ?? ''))
  if (protectMaterial) {
    const problem = materialProblem(task, ctx, planned, legalText)
    if (problem) throw new WritingTaskInputError(problem, 'source_material_required')
  }
  const withActs = plannedFirst(withLegalText(partEvidence, legalText), planned, manuscript.sources)
  const evidenceIn = [...withActs, ...filler.filter((item) => !withActs.includes(item))]
  const fullTextIds = new Set([...(protectMaterial ? [] : ctx.fullTextIds ?? []), ...ctx.evidence.map((item) => item.sourceId)])
  const common = (limits: Readonly<ContextLimits>) => ({
    manuscript, sectionId, profile, overlay, discipline, limits,
    materialContext: ctx.materials,
    studentData: section ? studentDataBlock({ results: studentResults(manuscript.meta), role: sourceFocus?.role ?? null, displays: displaysFor(studentResults(manuscript.meta) ?? { displays: [] }, ctx.plan, section, task.kind === 'chapter_draft' ? task.part : undefined), write: task.kind === 'chapter_draft' }) : null,
    evidence: evidenceFor(evidenceIn, limits),
    fullTextIds,
    sourceFocus,
    legal,
    selectionText: task.selection,
    theoretical,
  })

  switch (task.kind) {
    case 'plan':
      return fitToCap((limits) => buildPlanMessages({ manuscript, profile, overlay, discipline, spec, limits, passages: ctx.evidence }), PLAN_ORDER, cap)
    case 'plan_revision':
      return fitToCap((limits) => buildPlanMessages({ manuscript, profile, overlay, discipline, spec, changeRequest: task.instruction, previousPlan: ctx.plan, limits, passages: ctx.evidence }), PLAN_ORDER, cap)
    case 'chapter_draft': {
      if (!section) throw new WritingTaskInputError('Sekcija ne postoji u rukopisu.')
      const previous = ctx.previousChapter?.text.trim() ? ctx.previousChapter : null
      // Rezultati, tablice i odluke iz ranijih poglavlja i dijelova, doslovno: pisac inače vidi samo kraj prethodnog dijela.
      const chapterRole = chapter?.role ?? sectionRole(section.title, section.kind)
      const carried = carriedFor(chapterRole, carriedItems(manuscript, section.id, ctx.proposed), { studentTables: Boolean(studentResults(manuscript.meta)) })
      const decisions = workDecisions(manuscript, section.id, ctx.proposed)
      // Potpoglavlje o presudi, aktu ili autoru kojeg nema ni u jednom odlomku ni sažetku: uputa ne smije tražiti punu duljinu.
      const uncovered = partFocus ? focusMissing(partFocus.title, [...evidenceIn.map((item) => item.text), ...manuscript.sources.map((source) => `${source.title} ${cleanAbstract(source.abstract)}`)]) : []
      const partPlanned = manuscript.sources.flatMap((source, index) => (partSources.includes(source.id) ? [{ key: `I${index + 1}`, source }] : []))
      const unread = partPlanned.length > 0 && !partPlanned.some(({ source }) => source.type === 'legal' || evidenceIn.some((item) => item.sourceId === source.id))
      const materialNote = unread ? partMaterialNote(partPlanned.filter(({ source }) => cleanAbstract(source.abstract)).map(({ key }) => key), partPlanned.filter(({ source }) => !cleanAbstract(source.abstract)).map(({ key }) => key)) : ''
      return fitToCap((limits) => buildSectionMessages({
        ...common(limits),
        action: 'draft',
        // Dio bez planiranih izvora (vlastiti rezultati, zaključak) i cilj ne grade se na tuđim sažecima.
        fullAbstracts: planned.length > 0 && chapter?.role !== 'cilj',
        thesisInTask: planStatesThesis(ctx.plan),
        scopeInTask: true,
        partOfSection: Boolean(task.part && chapter?.subchapters?.length),
        writingWords: partFocus?.words || undefined,
        instruction: buildChapterInstruction({ base: task.instruction?.trim() || DRAFT_INSTRUCTION, plan: ctx.plan, section, previous, spec, sections: manuscript.sections, limits, part: task.part, revision: ctx.revision, decisions, carried, hasData: hasStudentData(manuscript), dataDisplays: Boolean(studentResults(manuscript.meta)), legal, theoretical, uncovered, materialNote, supportedWords: partFocus && chapter ? withinChapter(chapter, partFocus, partSupport(partFocus, chapter.role, partSources, ctx.evidence, manuscript.sources, materialWords(partSources, partEvidence, manuscript.sources)), ctx.evidence, manuscript.sources) : null, minShare: spec.totalWords.target > 0 ? spec.totalWords.min / spec.totalWords.target : 0, dominant: dominantSources(ctx.plan),
          reviewMaterial: theoretical && !legal && spec.method?.sections === REVIEW_SECTIONS && carriesSearch(chapter?.role, partFocus) ? reviewMaterialLine(manuscript.sources.length, manuscript.sources.filter((source) => fullTextIds.has(source.id)).length) : '' }),
      }), draftOrder(withActs.length, planned.length > 0), cap)
    }
    case 'summary': {
      const body = assembleBody(manuscript, ctx.proposed)
      if (!body.length) throw new WritingTaskInputError('Nema poglavlja iz kojih bi se pisao sažetak.')
      // Sažetak na jeziku studija je zaseban zadatak iste vrste (summary): isti put u studiju i autopilotu, uputa na tom jeziku.
      const foreign = section ? foreignAbstractLanguage(section.title) : null
      if (foreign) {
        const croatian = croatianSummary(manuscript, ctx.proposed)
        return fitToCap((limits) => buildSectionMessages({ ...common(limits), action: 'draft', thesisInTask: planStatesThesis(ctx.plan), scopeInTask: true, instruction: buildForeignSummaryInstruction(foreign, { croatianSummary: croatian, plan: ctx.plan, body, spec, bodyChars: limits.bodyChars, hasData: hasStudentData(manuscript) || legal, technical: spec.method?.design === 'tehnicki', review: theoretical }) }), croatian ? SECTION_ORDER : BODY_ORDER, cap)
      }
      return fitToCap((limits) => buildSectionMessages({ ...common(limits), action: 'draft', thesisInTask: planStatesThesis(ctx.plan), scopeInTask: true, instruction: buildSummaryInstruction({ plan: ctx.plan, body, spec, bodyChars: limits.bodyChars, carried: carriedItems(manuscript, section?.id ?? '', ctx.proposed), carriedChars: limits.carriedChars, hasData: hasStudentData(manuscript) || legal, technical: spec.method?.design === 'tehnicki', review: theoretical }) }), BODY_ORDER, cap)
    }
    case 'summary_en': {
      const croatian = croatianSummary(manuscript, ctx.proposed)
      if (!croatian) throw new WritingTaskInputError('Nema hrvatskog sažetka za prijevod.')
      return fitToCap((limits) => buildSectionMessages({ ...common(limits), action: 'draft', thesisInTask: planStatesThesis(ctx.plan), scopeInTask: true, instruction: buildEnglishSummaryInstruction(croatian, { plan: ctx.plan, spec }) }), SECTION_ORDER, cap)
    }
    case 'citation_check': {
      if (ctx.reviewSentences) {
        const content = buildCitationReviewPrompt({ chapterText: ctx.chapterText, sentences: ctx.reviewSentences })
        return fitToCap((): TaskMessage[] => [{ role: 'user', content }], [], cap)
      }
      // Službeni tekst članaka koje poglavlje citira ide prvi: provjera uspoređuje tvrdnju s tekstom članka.
      const cited = legalEvidence({ sources: manuscript.sources, query: '', cited: ctx.chapterText })
      // Odlomci svakog izvora redom prema rečenicama teksta koje ga citiraju: proračun reže one koji s tvrdnjom nemaju veze.
      const passages = [...cited, ...orderForClaims(ctx.chapterText, ctx.evidence, citingNames(manuscript.sources))]
      const priority = numberCover(ctx.chapterText, passages, citingNames(manuscript.sources))
      const legalNote = legalMissingNote(legalMissingArticles(manuscript.sources, ctx.chapterText))
      return fitToCap((limits) => buildCitationCheckMessages({ manuscript, sectionId, chapterText: ctx.chapterText, profile, overlay, passages, priority, fullTextIds, legalNote, sourcesChars: limits.sourcesChars, listChars: limits.metadataOnlyChars }), CITATION_ORDER, cap)
    }
    case 'source_concepts':
    case 'source_screen': {
      const screen = ctx.sourceScreen
      if (!screen) throw new WritingTaskInputError('Probir izvora traži temu.')
      // Uputa i ograda podataka iz lib/server/sources/screen-prompt.ts; system rute ostaje granica proizvoda, pa uputa
      // probira ide na pocetak poruke. Kriteriji ukljucivanja i iskljucivanja dolaze iz specifikacije rada (server).
      const prompt = task.kind === 'source_concepts'
        ? buildConceptPrompt({ topic: screen.topic, researchQuestion: screen.researchQuestion })
        : buildScreenPrompt({
          topic: screen.topic, researchQuestion: screen.researchQuestion, aspects: screen.concepts,
          inclusion: spec.researchPlan.inclusion, exclusion: spec.researchPlan.exclusion,
          items: (screen.candidates ?? []).map((c) => ({ id: c.id, title: c.title, year: c.year ?? null, abstract: c.abstract ?? null, authors: c.authors ?? null, venue: c.venue ?? null, type: c.type ?? null, ...(c.doi ? { doi: true } : {}), language: c.language ?? null, ...(c.foundational ? { foundational: true } : {}), ...(c.citedBy ? { citedBy: c.citedBy } : {}) })),
        })
      const content = `${prompt.system}\n\n${prompt.messages.map((m) => m.content).join('\n\n')}`
      return fitToCap((): TaskMessage[] => [{ role: 'user', content }], [], cap)
    }
    case 'source_web_search': {
      const screen = ctx.sourceScreen
      if (!screen) throw new WritingTaskInputError('Web pretraga traži temu.')
      // Uputa i ograda iz lib/server/sources/web-search.ts; alat web_search i provjeru poveznica dodaje ruta.
      const prompt = buildWebSearchPrompt({ topic: screen.topic, researchQuestion: screen.researchQuestion, concepts: screen.concepts, discipline: spec.discipline, language: screen.language })
      const content = `${prompt.system}\n\n${prompt.messages.map((m) => m.content).join('\n\n')}`
      return fitToCap((): TaskMessage[] => [{ role: 'user', content }], [], cap)
    }
    case 'diagram': {
      const text = task.selection?.trim() || documentText(section?.content)
      if (!section || !text.trim()) throw new WritingTaskInputError('Sekcija još nema teksta iz kojeg bi se složio dijagram.')
      const content = buildDiagramPrompt({ kind: task.diagramKind, sectionTitle: section.title, text, english: workLanguage(profile?.writing) === 'en' })
      return fitToCap((): TaskMessage[] => [{ role: 'user', content }], [], cap)
    }
    case 'source_repair': {
      if (!section || !ctx.repairItems?.length) throw new WritingTaskInputError('Popravak izvora traži rečenice.')
      const content = buildSourceRepairPrompt({ title: manuscript.title, sectionTitle: section.title, items: ctx.repairItems, sources: manuscript.sources, evidence: ctx.evidence, english: workLanguage(profile?.writing) === 'en' })
      return fitToCap((): TaskMessage[] => [{ role: 'user', content }], [], cap)
    }
    case 'mentor_photo':
      // Sliku poruci dodaje ruta (withMentorPhoto); ovdje je samo tekst upute.
      return fitToCap((): TaskMessage[] => [{ role: 'user', content: buildMentorPhotoPrompt(manuscript) }], [], cap)
    case 'ai_statement': {
      const { need, evidence } = aiStatementNeed(profile)
      const content = [`RAD: ${manuscript.title || 'rad bez konačnog naslova'}`, '', buildStatementInstruction({ need, evidence, draftedChapters: ctx.draftedChapters, total: ctx.totalChapters, english: workLanguage(profile?.writing) === 'en' })].join('\n')
      return fitToCap((): TaskMessage[] => [{ role: 'user', content }], [], cap)
    }
    case 'final_review': {
      // Prolaz pregleda dugog rada: tekst je već podijeljen (lib/manuscript/final-review), pa se ne reže.
      if (ctx.reviewScope) return fitToCap((): TaskMessage[] => buildAuditMessages({ manuscript, plan: ctx.plan, body: [], profile, overlay, pass: { scope: ctx.reviewScope!, text: ctx.chapterText } }), [], cap)
      const body = assembleBody(manuscript, ctx.proposed, { includeSummary: true })
      return fitToCap((limits) => buildAuditMessages({ manuscript, plan: ctx.plan, body, profile, overlay, bodyChars: limits.bodyChars }), ['bodyChars'], cap)
    }
    default: {
      const action = SECTION_ACTION[task.kind]
      if (!action || !section) throw new WritingTaskInputError('Nepodržan zadatak.')
      // Jedan ciljani mehanički popravak (RP7): uputu gradi server iz popisa nalaza; studentova uputa se ne miješa.
      const shorten = task.kind === 'improve' ? parseShortenFinding(ctx.fixFindings) : null
      const instruction = shorten ? buildShortenInstruction(shorten.ceiling, shorten.words)
        : task.kind === 'improve' && ctx.fixFindings?.length ? buildFixInstruction(ctx.fixFindings) : task.instruction
      return fitToCap((limits) => buildSectionMessages({ ...common(limits), action, instruction, planThesis: planStatesThesis(ctx.plan) ? { thesis: ctx.plan?.thesis, question: ctx.plan?.question } : null }), SECTION_ORDER, cap)
    }
  }
}
