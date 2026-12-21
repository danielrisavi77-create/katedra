import { WORDS_PER_PAGE } from '../../../../lib/manuscript/autopilot'
import { isChapterTask, undecidedChapterIds, type LiveSession } from '../../../../lib/manuscript/live-writing'
import { withoutFootnoteBodies } from '../../../../lib/quality/style/text'
import type { ManuscriptV1 } from '../../../../lib/manuscript/types'
import { countOpenMarkers } from './studio-changes'

/** Riječi proze poglavlja: tekst fusnota ^[...] ne ulazi u opseg (kao u pisanju i u spremljenom rukopisu). */
export function wordCount(text: string): number { return (withoutFootnoteBodies(text).match(/\S+/g) ?? []).length }

/** Procjena stranica iz broja riječi (300 riječi po stranici, kao u planu). */
export function estimatePages(words: number): number { return words > 0 ? Math.max(1, Math.round(words / WORDS_PER_PAGE)) : 0 }

/** Minute čitanja na 200 riječi u minuti, zaokruženo na 5. */
export function readingMinutes(words: number): number { return words > 0 ? Math.max(5, Math.round(words / 200 / 5) * 5) : 0 }

export interface FinishedSummary {
  complete: boolean
  words: number
  pages: number
  sources: number
  /** Oznake u tekstu plus nalazi provjere citata koje može riješiti samo student. */
  needsYou: number
  chaptersWithMarkers: Array<{ taskId: string; title: string; markers: number }>
  markers: number
  pageChecks: number
  auditSerious: number
  undecided: number
  minutes: number
}

/** Podaci za zaslon "Gotovo": sve se izvodi iz sesije i rukopisa, ništa se ne procjenjuje modelom. Odbačena poglavlja ne računaju. */
export function summarizeFinished(session: LiveSession, manuscript: ManuscriptV1): FinishedSummary {
  const tasks = session.tasks.filter(isChapterTask)
  let words = 0
  let markers = 0
  let pageChecks = 0
  let otherFindings = 0
  const chaptersWithMarkers: FinishedSummary['chaptersWithMarkers'] = []
  for (const task of tasks) {
    const chapter = session.chapters[task.id]
    if (!chapter || chapter.decision === 'rejected' || !chapter.text.trim()) continue
    words += wordCount(chapter.text)
    const open = countOpenMarkers(chapter.text)
    markers += open
    if (open > 0) chaptersWithMarkers.push({ taskId: task.id, title: chapter.title, markers: open })
    for (const finding of chapter.citations?.findings ?? []) {
      if (finding.problem === 'oznaka') continue
      if (finding.problem === 'provjeri_stranicu') pageChecks += 1
      else otherFindings += 1
    }
  }
  const audit = session.audit
  const auditSerious = audit?.status === 'done' ? audit.findings.filter((item) => item.severity === 'kriticno' || item.severity === 'vazno').length : 0
  return {
    complete: session.phase === 'completed',
    words,
    pages: estimatePages(words),
    sources: manuscript.sources.length,
    needsYou: markers + pageChecks + otherFindings,
    chaptersWithMarkers,
    markers,
    pageChecks,
    auditSerious,
    undecided: undecidedChapterIds(session).length,
    minutes: readingMinutes(words),
  }
}
