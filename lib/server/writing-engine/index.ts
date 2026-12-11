// Serverski stroj za upute modelu. Kako rad nastaje (doktrina, protokoli dijelova, struka,
// razina, citatni dijalekt i sloj fakulteta) živi samo ovdje; klijent šalje vrstu zadatka i
// podatke rada (lib/manuscript/ai-task-contract.ts). Nikad se ne uvozi iz klijentskog koda:
// bundle-guard.test.ts to provjerava nad grafom uvoza svih 'use client' datoteka.
import type { DisciplineId } from '../../academic/disciplines'
import type { DoctrineProfileHint } from '../../academic/profile-hint'
import { sectionRole } from '../../academic/section-roles'
import { packProfileRecord } from '../../agents/pack-profile.server'
import { EVIDENCE_RULES, evidenceLocator } from '../../evidence/select'
import type { WritingTaskKind } from '../../manuscript/ai-task-contract'
import { aiStatementNeed, assembleBody } from '../../manuscript/autopilot'
import type { ManuscriptAiAction } from '../../manuscript/context'
import type { ManuscriptV1 } from '../../manuscript/types'
import {
  buildAuditMessages, buildChapterInstruction, buildEnglishSummaryInstruction, buildPlanMessages,
  buildStatementInstruction, buildSummaryInstruction,
} from './autopilot-prompts'
import { buildCitationCheckMessages } from './citation-prompt'
import { fenceData } from './fence'
import { resolveFacultyOverlay, type FacultyOverlay } from './faculties'
import type { ParsedWritingTask } from './request'
import { buildSectionMessages, DRAFT_INSTRUCTION } from './section-prompt'

export { isWritingTaskBody, parseWritingTaskRequest, type ParsedWritingTask } from './request'

export type TaskMessage = { role: 'user'; content: string }

/** Zadaci koji vraćaju tekst rada za predaju; ostalo je kontekstualna pomoć (pitanja, recenzija, plan). */
const GENERATION_TASKS: ReadonlySet<WritingTaskKind> = new Set<WritingTaskKind>(['chapter_draft', 'expand', 'improve', 'summary', 'summary_en'])

/**
 * Mogućnost (capability) za naplatu i politiku ustanove izvodi se iz vrste zadatka, nikad iz
 * tijela zahtjeva. shorten i ai_statement ostaju contextual_ai kao i prije premještanja.
 */
export function capabilityForTask(kind: WritingTaskKind): 'generate_large_sections' | 'contextual_ai' {
  return GENERATION_TASKS.has(kind) ? 'generate_large_sections' : 'contextual_ai'
}

export class WritingTaskInputError extends Error {
  readonly status = 400
}

export interface EngineContext extends Omit<ParsedWritingTask, 'projectId' | 'task'> {
  profile: DoctrineProfileHint | null
  overlay: FacultyOverlay | null
  discipline?: DisciplineId
}

/**
 * Profil (Lekta katedra-pack) i sloj fakulteta za rad. unitId iz Lektina profila ima prednost pred
 * onim iz snimka rukopisa. Sloj ne otključava ništa (naplata i politika ostaju na unit_id iz baze),
 * pa klijentski profileId ovdje smije birati samo kućni stil.
 */
export async function resolveEngineProfile(input: { profileId?: string; unitId?: string | null }): Promise<{ profile: DoctrineProfileHint | null; overlay: FacultyOverlay | null }> {
  const record = await packProfileRecord(input.profileId).catch(() => null)
  const overlay = resolveFacultyOverlay({ unitId: record?.unitId || input.unitId, profileId: input.profileId })
  return { profile: record?.hint ?? null, overlay }
}

export function formatEvidence(passages: ParsedWritingTask['evidence']): string | null {
  if (!passages.length) return null
  const lines = passages.map((passage) => `[${evidenceLocator(passage)}] "${passage.text}"`)
  return `${EVIDENCE_RULES}\n\n${fenceData('odlomci izvora', lines.join('\n'))}`
}

/** Hrvatski sažetak iz kojeg se prevodi engleski: nacrt iz studija ili tekst iz rukopisa. */
function croatianSummary(manuscript: ManuscriptV1, proposed: Record<string, string>): string {
  for (const section of manuscript.sections) {
    if (sectionRole(section.title, section.kind) !== 'sazetak') continue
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

/** Sastavi poruke za jedan zadatak. Čisto i determinističko; profil i sloj razrješava pozivatelj. */
export function buildTaskMessages(task: ParsedWritingTask['task'], ctx: EngineContext): TaskMessage[] {
  const { manuscript, profile, overlay, discipline } = ctx
  const sectionId = task.sectionId ?? ''
  const section = manuscript.sections.find((item) => item.id === sectionId)
  const evidenceContext = formatEvidence(ctx.evidence)
  const common = { manuscript, sectionId, profile, overlay, discipline, materialContext: ctx.materials, evidenceContext, selectionText: task.selection }

  switch (task.kind) {
    case 'plan':
      return buildPlanMessages({ manuscript, profile, overlay, discipline })
    case 'plan_revision':
      return buildPlanMessages({ manuscript, profile, overlay, discipline, changeRequest: task.instruction, previousPlan: ctx.plan })
    case 'chapter_draft': {
      if (!section) throw new WritingTaskInputError('Sekcija ne postoji u rukopisu.')
      const previous = ctx.previousChapter?.text.trim() ? { title: ctx.previousChapter.title, text: ctx.previousChapter.text.slice(-1400) } : null
      const instruction = buildChapterInstruction({ base: task.instruction?.trim() || DRAFT_INSTRUCTION, plan: ctx.plan, section, previous })
      return buildSectionMessages({ ...common, action: 'draft', instruction })
    }
    case 'summary': {
      const body = assembleBody(manuscript, ctx.proposed)
      if (!body.length) throw new WritingTaskInputError('Nema poglavlja iz kojih bi se pisao sažetak.')
      return buildSectionMessages({ ...common, action: 'draft', instruction: buildSummaryInstruction({ plan: ctx.plan, body }) })
    }
    case 'summary_en': {
      const croatian = croatianSummary(manuscript, ctx.proposed)
      if (!croatian) throw new WritingTaskInputError('Nema hrvatskog sažetka za prijevod.')
      return buildSectionMessages({ ...common, action: 'draft', instruction: buildEnglishSummaryInstruction(croatian) })
    }
    case 'citation_check':
      return buildCitationCheckMessages({ manuscript, sectionId, chapterText: ctx.chapterText, profile, overlay })
    case 'ai_statement': {
      const { need, evidence } = aiStatementNeed(profile)
      const content = [`RAD: ${manuscript.title || 'rad bez konačnog naslova'}`, '', buildStatementInstruction({ need, evidence, draftedChapters: ctx.draftedChapters, total: ctx.totalChapters })].join('\n')
      return [{ role: 'user', content }]
    }
    case 'final_review':
      return buildAuditMessages({ manuscript, plan: ctx.plan, body: assembleBody(manuscript, ctx.proposed, { includeSummary: true }), profile, overlay })
    default: {
      const action = SECTION_ACTION[task.kind]
      if (!action || !section) throw new WritingTaskInputError('Nepodržan zadatak.')
      return buildSectionMessages({ ...common, action, instruction: task.instruction })
    }
  }
}
