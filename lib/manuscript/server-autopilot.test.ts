// RP7: zadnji nacrt koraka koji je stao na blokirajucem nalazu nakon treceg pokusaja ide studentu na odluku.
import { describe, expect, it } from 'vitest'

import { summarizeChecks } from '../agents/autopilot-checks'
import { createLiveSession, liveReducer } from './live-writing'
import { mapServerAutopilot, parseServerRun } from './server-autopilot'

const sections = [{ id: 'sec-a', title: '2. Analiza', kind: 'chapter' as const }]
const DRAFT = '2.1. Stavovi\n\nGrađani podržavaju socijalnu Europu (Horvat, 2020). Napomena za studenta: dopuni primjer.'
const ISSUE = 'Blokirajući nalaz: napomena autoru stoji usred proze rada. Ovo je bio treći pokušaj; pisanje ovog poglavlja staje.'

const checks = (category: 'mehanicko' | 'treba_autora') => summarizeChecks({
  text: DRAFT,
  run: { findings: [{ id: 'meta-napomena', source: 'stil', level: 'HARD', category, message: 'napomena autoru stoji usred proze rada' }], questions: [], failed: [], notRun: [], notApplicable: [] },
  coverage: null, parts: null, fix: { attempted: true, applied: false, reasons: ['citati odstupaju'] },
})

function body(result: Record<string, unknown>, code = 'gate_finding') {
  return {
    run: { run_id: 'run-1', status: 'blocked' },
    steps: [
      { step_id: 'step-structure', agent: 'structure', step_order: 1, status: 'verified' },
      { step_id: 'step-w', agent: 'writing', section_id: 'sec-a', step_order: 4, attempt: 3, status: 'blocked', last_verification: { status: 'blocked', issues: [{ code, message: ISSUE }] } },
    ],
    results: [{ stepId: 'step-w', sectionId: 'sec-a', output: DRAFT, provider: 'anthropic', attempt: 3, ...result }],
  }
}

describe('server autopilot: blokiran nacrt nakon treceg pokusaja', () => {
  it('nacrt i njegove provjere stižu studentu na odluku, a run ostaje zaustavljen s nalazom', () => {
    // Worker sprema presudu verifikatora (needs_revision); blokadu nosi status koraka.
    const run = parseServerRun(body({ verification: { status: 'needs_revision' }, autopilotChecks: checks('mehanicko') }))
    if (!run) throw new Error('run nije procitan')
    const view = mapServerAutopilot(run, sections)
    expect(view.texts['chapter:sec-a']).toBe(DRAFT)
    expect(view.contentChecks['chapter:sec-a']).toMatchObject({ status: 'mehanicko', verified: false })
    expect(view.tasks.find((task) => task.id === 'chapter:sec-a')).toMatchObject({ status: 'needs_decision', error: ISSUE })
    expect(view.phase).toBe('failed')
    expect(view.error).toMatchObject({ message: ISSUE, taskId: 'chapter:sec-a' })
  })

  it('negativne kontrole: blokada bez zapisa provjera ili s pitanjem za autora nema teksta', () => {
    for (const result of [
      { verification: { status: 'blocked' } },
      { verification: { status: 'blocked' }, autopilotChecks: checks('treba_autora') },
      { verification: { status: 'failed' }, autopilotChecks: checks('mehanicko') },
    ]) {
      const run = parseServerRun(body(result))
      if (!run) throw new Error('run nije procitan')
      const view = mapServerAutopilot(run, sections)
      expect(view.texts['chapter:sec-a']).toBeUndefined()
      expect(view.tasks.find((task) => task.id === 'chapter:sec-a')?.status).toBe('error')
    }
  })

  it('plan sa servera bez polja starije inačice stiže potpun, a nečitljiv ne stiže', () => {
    const planned = (json: string) => {
      const run = parseServerRun({
        run: { run_id: 'run-1', status: 'running' },
        steps: [{ step_id: 'step-p', agent: 'planning', step_order: 1, status: 'verified' }],
        results: [{ stepId: 'step-p', output: `<!-- PLAN:JSON -->${json}<!-- /PLAN:JSON -->`, provider: 'katedra', attempt: 1, verification: { status: 'verified' } }],
      })
      if (!run) throw new Error('run nije procitan')
      return mapServerAutopilot(run, sections).plan
    }
    expect(planned('{"thesis":"T","chapters":[{"title":"Analiza","subchapters":[{"title":"Prihod"}]}]}')).toMatchObject({
      thesis: 'T', question: '', perspectives: [], visuals: [], origin: 'ai', chapters: [{ pages: 0, content: '', visuals: [], subchapters: [{ words: 0, content: '', sources: [] }] }],
    })
    expect(planned('{"thesis":"T","chapters":[]}')).toBeNull()
  })

  it('nacrt prvog pokusaja ne prikazuje se dok korak pise ponovno', () => {
    const parsed = parseServerRun(body({ verification: { status: 'needs_revision' }, autopilotChecks: checks('mehanicko') }))
    if (!parsed) throw new Error('run nije procitan')
    const running = { ...parsed, status: 'running', steps: parsed.steps.map((step) => step.agent === 'writing' ? { ...step, status: 'running', issue: undefined } : step) }
    const view = mapServerAutopilot(running, sections)
    expect(view.texts['chapter:sec-a']).toBeUndefined()
    expect(view.tasks.find((task) => task.id === 'chapter:sec-a')?.status).toBe('running')
  })
})

describe('server autopilot: izvori prije plana', () => {
  it('studio prikazuje korak izvora prije plana, istim redom kao koraci runa', () => {
    const raw = body({ verification: { status: 'verified' } })
    raw.steps.unshift({ step_id: 'step-sources', agent: 'sources', step_order: 0, status: 'verified' } as (typeof raw.steps)[number])
    const run = parseServerRun(raw)
    if (!run) throw new Error('run nije procitan')
    expect(mapServerAutopilot(run, sections).tasks.slice(0, 2).map((task) => task.kind)).toEqual(['sources', 'plan'])
  })
})

describe('server autopilot: napomene nakon teksta', () => {
  it('napomene rezultata idu uz poglavlje u studiju, ne u tekst', () => {
    const run = parseServerRun({ ...body({ verification: { status: 'verified' }, answerNotes: ['[PROVJERI STR.] uz Horvat (2020).'] }), run: { run_id: 'run-1', status: 'completed' } })
    if (!run) throw new Error('run nije procitan')
    const view = mapServerAutopilot(run, sections)
    expect(view.answerNotes['chapter:sec-a']).toEqual(['[PROVJERI STR.] uz Horvat (2020).'])
    expect(view.texts['chapter:sec-a']).not.toContain('Horvat (2020).\n')
    let session = liveReducer(createLiveSession('chat'), { type: 'sync_server', tasks: view.tasks, texts: view.texts, answerNotes: view.answerNotes, phase: view.phase, error: view.error })
    expect(session.chapters['chapter:sec-a'].notes).toEqual(['[PROVJERI STR.] uz Horvat (2020).'])
    session = liveReducer(session, { type: 'set_notes', taskId: 'chapter:sec-a', notes: [] })
    expect(session.chapters['chapter:sec-a']).not.toHaveProperty('notes')
  })

  it('negativna kontrola: neispravne napomene se ne citaju', () => {
    const run = parseServerRun({ ...body({ verification: { status: 'verified' }, answerNotes: [42] }), run: { run_id: 'run-1', status: 'completed' } })
    expect(run && mapServerAutopilot(run, sections).answerNotes).toEqual({})
  })
})
