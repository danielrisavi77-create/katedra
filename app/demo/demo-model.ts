import { planTotalPages } from '../../lib/manuscript/autopilot'
import type { AcademicProfile, AcademicUnit } from '../../lib/manuscript/academic-catalog'
import { displayAcademicProfile } from '../../lib/manuscript/academic-catalog'
import { isChapterTask, type LiveSession } from '../../lib/manuscript/live-writing'
import { migrateLegacyProject } from '../../lib/manuscript/migration'
import type { LegacyWorkType, ManuscriptV1 } from '../../lib/manuscript/types'
import { authorPlaces } from '../pisi/components/live-writing/studio-model'
import { summarizeFinished, type FinishedSummary } from '../pisi/components/live-writing/studio-stats'

/** Oznaka demo projekta u naslovu: jedini trag "demo" koji postojeci /api/state ugovor nosi bez promjene. */
export const DEMO_TITLE_PREFIX = 'DEMO'
export const DEMO_TOPIC_MAX = 200

export const DEMO_WORK_TYPES: Array<{ value: LegacyWorkType; label: string }> = [
  { value: 's', label: 'Seminarski rad' },
  { value: 'z', label: 'Završni rad' },
  { value: 'd', label: 'Diplomski rad' },
]

export function demoTitle(topic: string): string {
  const clean = topic.replace(/\s+/g, ' ').trim().slice(0, DEMO_TOPIC_MAX)
  return `${DEMO_TITLE_PREFIX} ${clean}`
}

export interface DemoSelection {
  projectId: string
  topic: string
  workType: LegacyWorkType
  unit: AcademicUnit
  /** Bez profila rad se piše prema općim pravilima struke; stranica to kaže prije pokretanja. */
  profile: AcademicProfile | null
}

/** Isti oblik rukopisa kao onboarding u /pisi (migrateLegacyProject), samo s demo naslovom. */
export function createDemoManuscript(selection: DemoSelection, now = new Date().toISOString()): ManuscriptV1 {
  const program = selection.profile ? displayAcademicProfile(selection.profile) : undefined
  return migrateLegacyProject({
    manifest: {
      projectId: selection.projectId,
      topic: demoTitle(selection.topic),
      workType: selection.workType,
      institution: selection.unit.name,
      program,
      unitId: selection.unit.id,
      profileId: selection.profile?.id,
    },
    legacyState: { gen: { f_fakultet: selection.unit.name, f_smjer: program } },
    now,
  })
}

export interface DemoSummary {
  finished: FinishedSummary
  durationMs: number | null
  sources: { total: number; verified: number; unverified: number }
  /**
   * Nalazi provjere citata po težini, zbrojeni iz poglavlja koja nisu odbačena. `checkedChapters` broji
   * samo dovršene provjere; poglavlja u kojima AI provjera nije uspjela broje se u `failedChapters`
   * (njihovi lokalni nalazi ulaze u zbroj, ali se ne prikazuju kao dovršena provjera).
   */
  citationFindings: { total: number; kriticno: number; vazno: number; sitno: number; checkedChapters: number; failedChapters: number }
  /** Opseg iz plana (stranice bez literature) prema napisanom; null kad plana nema. */
  plannedPages: number | null
  statementWritten: boolean
  auditDone: boolean
  auditFindings: number
  /** Vlastiti podaci i pitanja koja zna samo autor; mjesta o izvorima ovdje nisu. */
  authorPlaces: number
}

/** Sve vrijednosti završnog zaslona izvode se iz sesije i rukopisa; ništa se ne procjenjuje modelom. */
export function summarizeDemo(session: LiveSession, manuscript: ManuscriptV1, timing: { startedAt: number | null; finishedAt: number | null }): DemoSummary {
  const finished = summarizeFinished(session, manuscript)
  const verified = manuscript.sources.filter((source) => source.verified).length
  const citationFindings = { total: 0, kriticno: 0, vazno: 0, sitno: 0, checkedChapters: 0, failedChapters: 0 }
  for (const task of session.tasks.filter(isChapterTask)) {
    const chapter = session.chapters[task.id]
    const check = chapter?.citations
    if (!chapter || chapter.decision === 'rejected' || !check || check.status === 'running' || check.status === 'idle') continue
    if (check.status === 'failed' || check.aiFailed) citationFindings.failedChapters += 1
    else citationFindings.checkedChapters += 1
    citationFindings.total += chapter.citations.counts.total
    citationFindings.kriticno += chapter.citations.counts.kriticno
    citationFindings.vazno += chapter.citations.counts.vazno
    citationFindings.sitno += chapter.citations.counts.sitno
  }
  const plan = session.plan?.plan ?? null
  const durationMs = timing.startedAt !== null && timing.finishedAt !== null && timing.finishedAt >= timing.startedAt
    ? timing.finishedAt - timing.startedAt
    : null
  return {
    finished,
    durationMs,
    sources: { total: manuscript.sources.length, verified, unverified: manuscript.sources.length - verified },
    citationFindings,
    plannedPages: plan ? planTotalPages(plan) : null,
    statementWritten: Boolean(session.statement?.text.trim()),
    auditDone: session.audit?.status === 'done',
    auditFindings: session.audit?.status === 'done' ? session.audit.findings.length : 0,
    authorPlaces: authorPlaces(session).length,
  }
}

/** "12 min 5 s" ili "45 s"; bez mjerenja crtica nije dopuštena pa vraća "nije izmjereno". */
export function formatDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return 'nije izmjereno'
  const totalSeconds = Math.round(ms / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) return `${hours} h ${minutes} min`
  if (minutes > 0) return `${minutes} min ${seconds} s`
  return `${seconds} s`
}
