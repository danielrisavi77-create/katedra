// Akcije urednika i materijali koje student priloži. Samo tipovi: poruke za model sastavlja
// server (lib/server/writing-engine), klijent šalje zadatak kroz lib/manuscript/ai-task-client.ts.
import type { WritingTaskKind } from './ai-task-contract'

export type ManuscriptAiAction =
  | 'question'
  | 'draft'
  | 'expand'
  | 'shorten'
  | 'improve'
  | 'review'
  | 'mentor'
  | 'coach'
  | 'next'

export type ManuscriptMaterialContext = {
  name: string
  text?: string
  warnings?: string[]
}

const TASK_FOR_ACTION: Record<ManuscriptAiAction, WritingTaskKind> = {
  question: 'question',
  draft: 'chapter_draft',
  expand: 'expand',
  shorten: 'shorten',
  improve: 'improve',
  review: 'review_section',
  mentor: 'mentor',
  coach: 'coach',
  next: 'next',
}

/** Vrsta zadatka za akciju urednika; mogućnost (capability) izvodi server iz vrste. */
export function taskKindForAction(action: ManuscriptAiAction): WritingTaskKind {
  return TASK_FOR_ACTION[action]
}
