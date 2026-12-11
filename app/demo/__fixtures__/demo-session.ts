import type { AutopilotPlan } from '../../../lib/manuscript/autopilot'
import type { CitationCounts } from '../../../lib/manuscript/citation-check'
import type { LiveSession } from '../../../lib/manuscript/live-writing'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'

const counts = (total: number, kriticno: number, vazno: number, sitno: number, markers = 0): CitationCounts => ({ total, kriticno, vazno, sitno, markers })

export const DEMO_PLAN_FIXTURE: AutopilotPlan = {
  thesis: 'Teza',
  question: 'Pitanje',
  perspectives: [],
  visuals: [],
  origin: 'ai',
  chapters: [
    { title: 'Uvod', role: 'uvod', kind: 'chapter', pages: 2, content: '', visuals: [] },
    { title: 'Analiza', role: 'analiza', kind: 'chapter', pages: 6, content: '', visuals: [] },
    { title: 'Literatura', role: 'literatura', kind: 'chapter', pages: 1, content: '', visuals: [] },
  ],
}

/** Gotova sesija: dva prihvaćena poglavlja (jedno s oznakom), jedno odbačeno, izjava i pregled. */
export function finishedSessionFixture(): LiveSession {
  return {
    source: 'chat',
    phase: 'completed',
    activeTaskId: null,
    error: null,
    plan: { plan: DEMO_PLAN_FIXTURE, streaming: false },
    tasks: [
      { id: 'plan', kind: 'plan', title: 'Plan rada', status: 'done' },
      { id: 'chapter:s1', kind: 'chapter', title: 'Uvod', status: 'done', sectionId: 's1' },
      { id: 'chapter:s2', kind: 'chapter', title: 'Analiza', status: 'done', sectionId: 's2' },
      { id: 'chapter:s3', kind: 'chapter', title: 'Rasprava', status: 'done', sectionId: 's3' },
      { id: 'statement', kind: 'statement', title: 'Izjava o korištenju AI alata', status: 'done' },
      { id: 'audit', kind: 'audit', title: 'Završni pregled', status: 'done' },
      { id: 'review', kind: 'review', title: 'Tvoj pregled', status: 'done' },
    ],
    chapters: {
      'chapter:s1': { taskId: 'chapter:s1', sectionId: 's1', title: 'Uvod', text: 'jedan dva tri četiri pet', decision: 'accepted', citations: { status: 'done', findings: [], counts: counts(1, 0, 1, 0), uncitedSources: [] } },
      'chapter:s2': { taskId: 'chapter:s2', sectionId: 's2', title: 'Analiza', text: 'šest sedam osam [TREBA IZVOR]', decision: 'accepted', citations: { status: 'done', findings: [], counts: counts(2, 1, 0, 1), uncitedSources: [] } },
      'chapter:s3': { taskId: 'chapter:s3', sectionId: 's3', title: 'Rasprava', text: 'odbačeno odbačeno odbačeno', decision: 'rejected', citations: { status: 'done', findings: [], counts: counts(9, 9, 0, 0), uncitedSources: [] } },
    },
    statement: { text: 'Prijedlog izjave.', verify: false },
    audit: { status: 'done', findings: [{ severity: 'vazno', place: 'Uvod', quote: '', note: 'Teza', fix: 'treba_autora' }], summary: '' },
  }
}

export function demoManuscriptFixture(): ManuscriptV1 {
  return {
    schemaVersion: 1,
    projectId: '7f1c1e2a-0d5b-4b7e-9a51-3c2d1e0f9a8b',
    title: 'DEMO Populizam u Hrvatskoj',
    workType: 'z',
    activeSectionId: 's1',
    sections: [],
    sources: [
      { id: 'a', title: 'Izvor A', verified: true },
      { id: 'b', title: 'Izvor B', verified: false },
      { id: 'c', title: 'Izvor C', verified: true },
    ],
    meta: { institution: 'Fakultet političkih znanosti', program: 'Politologija', unitId: 'fpzg', profileId: 'fpzg-politologija-zavrsni' },
    createdAt: '2026-12-11T10:00:00.000Z',
    updatedAt: '2026-12-11T10:00:00.000Z',
  }
}
