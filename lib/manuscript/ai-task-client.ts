/**
 * Tanki klijent za AI zadatke: šalje vrstu zadatka i podatke rada na /api/chat i struji odgovor.
 * Ne sastavlja upute modelu; to radi server (lib/server/writing-engine). Ovdje nema doktrine.
 */

import {
  WRITING_TASK_LIMITS,
  type ManuscriptSnapshot,
  type SourceSnapshot,
  type WritingTask,
  type WritingTaskContext,
  type WritingTaskRequest,
} from './ai-task-contract'
import { streamChatBody } from './chat-stream'
import { documentText } from './model'
import type { ManuscriptSourceV1, ManuscriptV1 } from './types'

export type { WritingTask, WritingTaskContext, WritingTaskKind } from './ai-task-contract'

/**
 * Izvori za zadatak: metapodaci, porijeklo i sažetak. Sažeci idu redom popisa dok ne potroše
 * zajedničku granicu; server bi veće odbio (413).
 */
export function sourceSnapshots(sources: readonly ManuscriptSourceV1[]): SourceSnapshot[] {
  let abstractRoom: number = WRITING_TASK_LIMITS.sourceAbstractsChars
  const field = (value: string | undefined) => value?.trim().slice(0, WRITING_TASK_LIMITS.sourceFieldChars) || undefined
  return sources.map((source) => {
    const abstract = source.abstract?.trim().slice(0, Math.min(WRITING_TASK_LIMITS.sourceAbstractChars, abstractRoom)) || undefined
    abstractRoom -= abstract?.length ?? 0
    const urlOrDoi = field(source.urlOrDoi)
    const venue = field(source.venue)
    const type = source.type?.trim().slice(0, WRITING_TASK_LIMITS.sourceTypeChars) || undefined
    return {
      id: source.id,
      title: source.title,
      ...(source.authors ? { authors: source.authors } : {}),
      ...(source.year ? { year: source.year } : {}),
      ...(urlOrDoi ? { urlOrDoi } : {}),
      ...(venue ? { venue } : {}),
      ...(type ? { type } : {}),
      ...(abstract ? { abstract } : {}),
      ...(source.firstPage?.trim() ? { firstPage: source.firstPage.trim().slice(0, WRITING_TASK_LIMITS.sourceFirstPageChars) } : {}),
      ...(source.origin === 'registry' || source.origin === 'student' ? { origin: source.origin } : {}),
      verified: source.verified,
    }
  })
}

/** Snimak rukopisa za zadatak: čisti tekst sekcija, izvori i podaci rada potrebni za profil. */
export function manuscriptSnapshot(manuscript: ManuscriptV1): ManuscriptSnapshot {
  const meta = manuscript.meta ?? {}
  return {
    title: manuscript.title,
    workType: manuscript.workType,
    sections: manuscript.sections.map((section) => ({
      id: section.id,
      title: section.title,
      kind: section.kind,
      ...(section.targetWords ? { targetWords: section.targetWords } : {}),
      text: documentText(section.content),
    })),
    sources: sourceSnapshots(manuscript.sources),
    meta: {
      ...(meta.institution ? { institution: meta.institution } : {}),
      ...(meta.program ? { program: meta.program } : {}),
      ...(meta.mentor ? { mentor: meta.mentor } : {}),
      ...(meta.citationStyle ? { citationStyle: meta.citationStyle } : {}),
      ...(meta.unitId ? { unitId: meta.unitId } : {}),
      ...(meta.profileId ? { profileId: meta.profileId } : {}),
      ...(meta.researchKind ? { researchKind: meta.researchKind } : {}),
    },
  }
}

/** Tijelo zahtjeva za /api/chat. Studentove riječi skraćuju se na granicu servera umjesto odbijanja. */
export function aiTaskRequest(manuscript: ManuscriptV1, task: WritingTask, context: Omit<WritingTaskContext, 'manuscript'> = {}): WritingTaskRequest {
  const bounded: WritingTask = { ...task }
  if (bounded.instruction) bounded.instruction = bounded.instruction.slice(0, WRITING_TASK_LIMITS.instructionChars)
  if (bounded.selection) bounded.selection = bounded.selection.slice(0, WRITING_TASK_LIMITS.selectionChars)
  const previous = context.previousChapter
  // Materijali se i prije slanja skraćuju kao što ih je skraćivao kontekst urednika (30k po materijalu, 60k ukupno).
  let room = 60_000
  const materials = context.materials?.slice(0, WRITING_TASK_LIMITS.materials).map((material) => {
    const text = material.text?.slice(0, Math.max(0, Math.min(30_000, room)))
    room -= text?.length ?? 0
    return { ...material, ...(material.text !== undefined ? { text } : {}) }
  })
  return {
    projectId: manuscript.projectId,
    task: bounded,
    context: {
      ...context,
      ...(materials ? { materials } : {}),
      ...(previous ? { previousChapter: { title: previous.title, text: previous.text.slice(-WRITING_TASK_LIMITS.previousChapterChars) } } : {}),
      manuscript: manuscriptSnapshot(manuscript),
    },
  }
}

/** Jedan strujani AI zadatak; isti put, autentikacija i naplata kao urednik. */
export function streamAiTask(input: {
  manuscript: ManuscriptV1
  task: WritingTask
  context?: Omit<WritingTaskContext, 'manuscript'>
  signal?: AbortSignal
  onResponse?: (response: Response) => void
  onText: (fullText: string) => void
}): Promise<string> {
  return streamChatBody({
    body: aiTaskRequest(input.manuscript, input.task, input.context),
    signal: input.signal,
    onResponse: input.onResponse,
    onText: input.onText,
  })
}
