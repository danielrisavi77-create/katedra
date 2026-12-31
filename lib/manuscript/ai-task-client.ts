/**
 * Tanki klijent za AI zadatke: šalje vrstu zadatka i podatke rada na /api/chat i struji odgovor.
 * Ne sastavlja upute modelu; to radi server (lib/server/writing-engine). Ovdje nema doktrine.
 */

import { abstractExcerpt } from '../academic/abstract-excerpt'
import { normalizeRequestedLength } from '../academic/requested-length'
import { normalizeAuthorStyle } from '../quality/style/author-style'
import { AUX_AI_ACTIONS, createAiLedgerAttempt, WHOLE_WORK, type AuxAiAction } from './ai-ledger'
import { getBrowserStorage } from './browser-storage'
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
import { parseVerdictFrame, sourcesForAi, type VerdictFrame } from './source-verdict'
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
    // Dulji sažetak gubi uvod i postupak, a ne nalaz i zaključak s kraja.
    const room = Math.min(WRITING_TASK_LIMITS.sourceAbstractChars, abstractRoom)
    const clipped = (room > 0 && source.abstract?.trim() ? abstractExcerpt(source.abstract.trim(), room, 1) : '') || undefined
    // A cut digest would no longer describe what the server issued.
    const abstract = source.sourceProof && clipped !== source.abstract?.trim() ? undefined : clipped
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
      ...(source.sourceProof ? { sourceProof: source.sourceProof } : {}),
      ...(source.screening?.token ? { screening: {
        token: source.screening.token,
        ...(source.screening.override?.justification ? { override: source.screening.override.justification.slice(0, WRITING_TASK_LIMITS.overrideChars) } : {}),
      } } : {}),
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
      ...(meta.studentData ? { studentData: meta.studentData } : {}),
      ...(normalizeRequestedLength(meta.requestedLength) ? { requestedLength: normalizeRequestedLength(meta.requestedLength) } : {}),
      ...(normalizeAuthorStyle(meta.authorStyle) ? { authorStyle: normalizeAuthorStyle(meta.authorStyle) } : {}),
    },
  }
}

/**
 * Rukopis kakav ide Katedri: samo izvori s presudom "da" za sadašnju temu ili studentovi izvori sa zapisanim
 * obrazloženjem (source-verdict.ts). Neprovjereni i blokirani izvori ostaju u radu i u Literaturi, s oznakom stanja.
 */
export function manuscriptForAi(manuscript: ManuscriptV1): ManuscriptV1 {
  const sources = sourcesForAi(manuscript)
  return sources.length === manuscript.sources.length ? manuscript : { ...manuscript, sources }
}

/**
 * Tijelo zahtjeva za /api/chat. Studentove riječi skraćuju se na granicu servera umjesto odbijanja. Izvori i odlomci idu
 * samo za izvore koje Katedra smije koristiti (manuscriptForAi); server isto provjerava potpisom.
 */
export function aiTaskRequest(input: ManuscriptV1, task: WritingTask, context: Omit<WritingTaskContext, 'manuscript'> = {}): WritingTaskRequest {
  const manuscript = manuscriptForAi(input)
  const usable = new Set(manuscript.sources.map((source) => source.id))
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
      ...(context.evidence ? { evidence: context.evidence.filter((passage) => usable.has(passage.sourceId)) } : {}),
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
  /** Okviri izvan teksta (npr. potpisane presude probira); tekst ide kroz onText. */
  onEvent?: (event: unknown) => void
  /** Korak evidencije kad ga vrsta zadatka ne određuje (obrana koristi opće zadatke). */
  ledger?: AuxAiAction
}): Promise<string> {
  const send = (onResponse = input.onResponse) => streamChatBody({
    body: aiTaskRequest(input.manuscript, input.task, input.context),
    signal: input.signal,
    onResponse,
    onText: input.onText,
    onEvent: input.onEvent,
  })
  const action = input.ledger ?? AUX_AI_ACTIONS.find((kind) => kind === input.task.kind)
  // Nacrte i izmjene teksta bilježi onaj tko vodi studentovu odluku; ovdje samo koraci koje inače nitko ne bi zapisao.
  return action ? recorded(input.manuscript.projectId, input.task.sectionId, action, input.signal, input.onResponse, send) : send()
}

async function recorded(projectId: string, sectionId: string | undefined, action: AuxAiAction, signal: AbortSignal | undefined, onResponse: ((response: Response) => void) | undefined, send: (onResponse: (response: Response) => void) => Promise<string>): Promise<string> {
  const attempt = createAiLedgerAttempt(getBrowserStorage(), { projectId, proposalId: `${action}-${globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`}`, sectionId: sectionId || WHOLE_WORK, action })
  try {
    const text = await send((response) => {
      attempt.setResponseIdentity(response.headers.get('x-katedra-model'), response.headers.get('x-request-id'))
      onResponse?.(response)
    })
    attempt.complete()
    return text
  } catch (error) {
    if (signal?.aborted) attempt.cancel()
    else attempt.fail()
    throw error
  } finally {
    void attempt.settled().then(attempt.dispose)
  }
}

/**
 * Jedan naplaćen probir relevantnosti (source_screen) s potpisanim presudama servera. Okvir presuda stiže tek nakon
 * uspješne naplate; bez njega (pad, prekid, stari server) nema presude i nijedan izvor ne ulazi u rad.
 */
export async function screenSourcesTask(input: {
  manuscript: ManuscriptV1
  sourceScreen: NonNullable<WritingTaskContext['sourceScreen']>
  signal?: AbortSignal
}): Promise<{ raw: string; frame: VerdictFrame | null }> {
  let frame: VerdictFrame | null = null
  const raw = await streamAiTask({
    manuscript: input.manuscript,
    task: { kind: 'source_screen' },
    context: { sourceScreen: input.sourceScreen },
    signal: input.signal,
    onText: () => {},
    onEvent: (event) => { frame = parseVerdictFrame(event) ?? frame },
  })
  return { raw, frame }
}
