// @vitest-environment jsdom
import 'fake-indexeddb/auto'

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { approvePlan, isPlanApproved } from '../../../../lib/academic/plan-gate'
import { parsePlan, readStoredPlan, type AutopilotPlan } from '../../../../lib/manuscript/autopilot'
import { createLiveSessionStore } from '../../../../lib/manuscript/live-session-store'
import { createLiveSession, liveReducer } from '../../../../lib/manuscript/live-writing'
import { createManuscript } from '../../../../lib/manuscript/model'
import { LiveWritingStudio } from './live-writing-studio'

const RAW = `<!-- PLAN:JSON -->{"thesis":"Oporavak je vrijednosni, a ne volumni.","question":"Je li oporavak vrijednosni?","perspectives":[{"label":"A","position":"a","why":"zašto a","sources":["I1"]},{"label":"B","position":"b","why":"zašto b"}],"methodWarnings":[{"claim":"Brojka","procedure":"Ograda"}],"taskComponents":[{"name":"Analiza","needles":["analiza"]}],"chapters":[
{"title":"Uvod","role":"uvod","pages":2,"content":"Kontekst i pitanje."},
{"title":"Analiza","role":"analiza","pages":4,"content":"Nalazi.","visuals":["Tablica prihoda"],"sources":["I1"],"additionalSources":["[E] prihod"],"subchapters":[{"title":"Prihod","words":600,"content":"Prihod.","sources":["I1"],"additionalSources":["[E] prihod"]},{"title":"Gosti","words":600,"content":"Gosti.","sources":["I1"],"additionalSources":["[E] dolasci"]}]},
{"title":"Zaključak","role":"zakljucak","pages":2,"content":"Odgovor."}]}<!-- /PLAN:JSON -->`
const parsed = parsePlan(RAW, { workType: 'z' })
if (!parsed.ok) throw new Error('Probni plan mora biti čitljiv.')
const plan: AutopilotPlan = { ...parsed.plan, research: { kind: 'teorijski', basis: 'Tema.' } }

/** Svaki put do polja u planu: "chapters.1.visuals", "chapters.1.subchapters.0.sources" ... */
function paths(value: unknown, prefix: string[] = []): string[][] {
  if (!value || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, item]) => [...(Array.isArray(value) ? [] : [[...prefix, key]]), ...paths(item, [...prefix, key])])
}
function changed(path: string[], put: unknown): unknown {
  const copy = structuredClone(plan) as unknown as Record<string, unknown>
  const parent = path.slice(0, -1).reduce<Record<string, unknown>>((at, key) => at[key] as Record<string, unknown>, copy)
  if (put === undefined) delete parent[path.at(-1) as string]
  else parent[path.at(-1) as string] = put
  return copy
}
const mount = (stored: AutopilotPlan | null, compact: boolean) => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: compact, media: query, addEventListener: () => {}, removeEventListener: () => {} }))
  let session = liveReducer(createLiveSession('chat'), { type: 'init', source: 'chat', tasks: [{ id: 'plan', kind: 'plan', title: 'Plan rada', status: 'pending' }, { id: 't1', kind: 'chapter', title: 'Uvod', status: 'pending', sectionId: 's1' }] })
  session = liveReducer(session, { type: 'start_task', taskId: 'plan' })
  session = liveReducer(session, { type: 'set_plan', plan: stored, streaming: false })
  return render(<LiveWritingStudio session={session} variant="overlay" manuscript={createManuscript({ projectId: 'p', title: 'Rad', workType: 'z' })} signedIn planAwaitingApproval onApprovePlan={() => true} onRevisePlan={() => {}} onClose={() => {}} />)
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('plan iz pohrane', () => {
  it('potpun plan ostaje isti, a odobrenje vrijedi', () => {
    const approved = approvePlan(plan, 'z')
    expect(approved).not.toBeNull()
    expect(readStoredPlan(JSON.parse(JSON.stringify(approved)))).toEqual(JSON.parse(JSON.stringify(approved)))
    expect(isPlanApproved(readStoredPlan(approved), 'z')).toBe(true)
    // Negativna kontrola: plan promijenjen nakon odobrenja ne prolazi ni kad je nadopunjen.
    expect(isPlanApproved(readStoredPlan({ ...approved, thesis: 'Druga teza.' }), 'z')).toBe(false)
  })

  it.each([['nedostaje', undefined], ['je null', null], ['je krivog tipa', 7]])('zaslon se ne ruši kad bilo koje polje plana %s', (_name, put) => {
    const all = paths(plan)
    expect(all.length).toBeGreaterThan(35)
    for (const path of all) for (const compact of [false, true]) {
      const stored = readStoredPlan(changed(path, put))
      expect(() => mount(stored, compact), path.join('.')).not.toThrow()
      cleanup()
    }
  }, 60000)

  it('negativna kontrola: bez nadopune isti plan ruši zaslon', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => mount(changed(['chapters', '1', 'visuals'], undefined) as AutopilotPlan, false)).toThrow()
    cleanup()
    mount(readStoredPlan(changed(['chapters', '1', 'visuals'], undefined)), false)
    expect(screen.getByRole('button', { name: /Odobri plan/ })).toBeTruthy()
  })

  it('plan bez poglavlja nije plan', () => {
    for (const value of [null, 'x', [], {}, { chapters: 'x' }, { chapters: [{ content: 'bez naslova' }] }]) expect(readStoredPlan(value)).toBeNull()
  })

  it('spremljena sesija starije inačice vraća se s potpunim planom', async () => {
    const store = createLiveSessionStore('stored-plan-test')
    const broken = changed(['chapters', '1', 'visuals'], undefined) as AutopilotPlan
    await store.save({ schemaVersion: 1, projectId: 'p', savedAt: '', session: { ...createLiveSession('chat'), plan: { plan: broken, streaming: false, basis: 'x' } }, lastPlan: broken })
    const loaded = await store.load('p')
    expect(loaded?.session.plan).toMatchObject({ basis: 'x', plan: { chapters: [{}, { visuals: [] }, {}, {}] } })
    expect(loaded?.lastPlan?.chapters[1].visuals).toEqual([])
  })
})
