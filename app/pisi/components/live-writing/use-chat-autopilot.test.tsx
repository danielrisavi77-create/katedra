// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AcademicPolicyBlock } from '../../../../lib/academic-suite/mentor-permission-client'
import { createManuscript, plainTextDocument } from '../../../../lib/manuscript/model'
import { MENTOR_PERMISSION_COPY, MentorPermissionDialog } from '../policy/mentor-permission-dialog'
import type { ManuscriptV1 } from '../../../../lib/manuscript/types'
import { callsOf, json, routeFetch, sectionTitleOf, streamOf, TEST_SOURCE, useApprovedPlan } from './test-fetch'
import { useChatLiveWriting } from './use-chat-live-writing'
import { skipStudioHold } from '../../../../test/short-pacing'

const PLAN = `<!-- PLAN:JSON -->{"thesis":"Oporavak je vrijednosni.","question":"Je li?","perspectives":[{"label":"A","position":"a","why":"zašto a"},{"label":"B","position":"b","why":"zašto b"}],"chapters":[
{"title":"Sažetak","role":"sazetak","pages":0.5,"content":"s"},
{"title":"Uvod","role":"uvod","pages":2,"content":"Kontekst i pitanje."},
{"title":"Analiza","role":"analiza","pages":4,"content":"Nalazi o prihodu.","subchapters":[{"title":"Prihod","words":1200,"content":"Prihod po godinama.","sources":["I1"],"additionalSources":["[E] statistika prihoda"]}]},
{"title":"Zaključak","role":"zakljucak","pages":2,"content":"Odgovor."}]}<!-- /PLAN:JSON -->`
const AUDIT = '<!-- PREGLED:JSON -->{"summary":"Teza stoji.","findings":[{"severity":"vazno","place":"Analiza","quote":"x","note":"Nedostaje izvor.","fix":"treba_autora"}]}<!-- /PREGLED:JSON -->'

// Izvor sa sažetkom: tijelo rada bez ikakve građe staje prije pisanja (pokrivenost dokazima).
const fixed: ManuscriptV1 = { ...createManuscript({ projectId: 'p1', title: 'Turizam', workType: 'z' }), sources: [TEST_SOURCE] }
const fetchMock = vi.fn()
beforeEach(() => { skipStudioHold(); vi.stubGlobal('fetch', fetchMock); fetchMock.mockReset() })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('autopilot: plan, apply, chapters, summary last, statement, review', () => {
  it('runs the whole pipeline in order and uses the plan as context for every draft', async () => {
    routeFetch(fetchMock, { plan: () => streamOf(PLAN), draft: (index) => streamOf(`Tekst dijela ${index}.`), audit: () => streamOf(AUDIT) })
    const applied: ManuscriptV1[] = []
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, onAccept: async () => true, onApplyPlan: async (next) => { applied.push(next); return true } })))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.phase).toBe('completed'), { timeout: 8000 })

    expect(applied).toHaveLength(1)
    expect(applied[0].sections.map((section) => section.title)).toEqual(['Sažetak', '1. Uvod', '2. Analiza', '3. Zaključak', 'Literatura'])
    expect(applied[0].sections[2].targetWords).toBe(1200)

    const { session } = result.current
    expect(session.tasks.map((task) => `${task.kind}:${task.status === 'needs_decision' ? 'decide' : task.status}`)).toEqual(['sources:done', 'plan:done', 'chapter:decide', 'chapter:decide', 'chapter:decide', 'summary:decide', 'statement:done', 'audit:done', 'review:decide'])
    expect(session.plan?.plan?.thesis).toContain('vrijednosni')

    const drafts = callsOf(fetchMock, 'draft')
    expect(drafts).toHaveLength(4)
    expect(drafts.map((draft) => draft.task.kind)).toEqual(['chapter_draft', 'chapter_draft', 'chapter_draft', 'summary'])
    expect(sectionTitleOf(drafts[0])).toBe('1. Uvod')
    // the plan travels as data; the server turns it into "Plan za ovo poglavlje"
    expect(drafts[0].context.plan?.chapters?.map((chapter) => chapter.content)).toContain('Kontekst i pitanje.')
    expect(drafts[1].context.previousChapter?.text).toBe('Tekst dijela 0.')
    expect(sectionTitleOf(drafts[2])).toBe('3. Zaključak')
    // the summary is written last and only from the written chapters
    expect(sectionTitleOf(drafts[3])).toBe('Sažetak')
    // RP7: Analiza ima potpoglavlje u planu, pa se piše po potpoglavlju i slaže s naslovom potpoglavlja.
    expect(drafts[1].task.part).toBe(1)
    expect(Object.values(drafts[3].context.proposed ?? {})).toContain('2.1. Prihod\n\nTekst dijela 1.')
    expect(callsOf(fetchMock, 'plan')[0].task.kind).toBe('plan')
    // Izjava se slaže iz evidencije: nijedan AI poziv, a plan i provjere su u njoj navedeni.
    expect(callsOf(fetchMock, 'statement')).toHaveLength(0)
    expect(session.statement?.text).toContain('Svrha: prijedlog plana i strukture rada')
    expect(session.statement?.text).toContain('Svrha: nacrt ili prerada teksta')
    expect(session.statement?.text).toContain('Svrha: pregled teksta i provjera potpore citata')
    expect(session.statement?.verify).toBe(true)
    expect(Object.values(callsOf(fetchMock, 'audit')[0].context.proposed ?? {})).toContain('Tekst dijela 0.')
    expect(session.audit).toMatchObject({ status: 'done', summary: 'Teza stoji.' })
    expect(session.audit?.findings[0].severity).toBe('vazno')
  }, 15000)

  it('an unreadable plan falls back to the canonical structure, which cannot be approved without a thesis', async () => {
    routeFetch(fetchMock, { plan: () => streamOf('nije plan') })
    const { result } = renderHook(() => useChatLiveWriting({ manuscript: fixed, signedIn: true, onAccept: async () => true, onApplyPlan: async () => true }))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.awaitingPlanApproval).toBe(true), { timeout: 5000 })
    expect(result.current.session.plan?.plan?.origin).toBe('fallback')
    expect(result.current.session.tasks.find((task) => task.id === 'plan')?.activity).toContain('Plan još ne može biti odobren')
    // PLAN GATE: neuspio gate ne smije odobriti plan (plan.md §4), pa se ne piše nijedno poglavlje.
    let approved = true
    act(() => { approved = result.current.approvePlan() })
    expect(approved).toBe(false)
    expect(result.current.awaitingPlanApproval).toBe(true)
    expect(callsOf(fetchMock, 'draft')).toHaveLength(0)
    act(() => result.current.stop())
    await waitFor(() => expect(result.current.awaitingPlanApproval).toBe(false))
  }, 15000)

  it('does not restructure a manuscript that already has chapters: the plan stays context', async () => {
    routeFetch(fetchMock, { plan: () => streamOf(PLAN) })
    const onApplyPlan = vi.fn(async () => true)
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: { ...fixed, sections: fixed.sections.map((section, index) => index === 0 ? { ...section, title: 'Moj uvod' } : section) }, signedIn: true, onAccept: async () => true, onApplyPlan })))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.phase).toBe('completed'), { timeout: 8000 })
    expect(onApplyPlan).not.toHaveBeenCalled()
    expect(result.current.session.tasks.find((task) => task.id === 'plan')?.activity).toContain('plan je kontekst')
  }, 15000)

  it('re-runs the plan with the change request while the plan is still open to changes', async () => {
    routeFetch(fetchMock, { plan: () => streamOf(PLAN) })
    const { result } = renderHook(() => useChatLiveWriting({ manuscript: fixed, signedIn: true, onAccept: async () => true, onApplyPlan: async () => true }))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.awaitingPlanApproval).toBe(true), { timeout: 5000 })
    expect(callsOf(fetchMock, 'draft')).toHaveLength(0)
    act(() => result.current.revisePlan('Dodaj metodologiju'))
    await waitFor(() => expect(callsOf(fetchMock, 'plan')).toHaveLength(2), { timeout: 5000 })
    expect(callsOf(fetchMock, 'plan')[1].task).toEqual({ kind: 'plan_revision', instruction: 'Dodaj metodologiju' })
    expect(callsOf(fetchMock, 'plan')[1].context.plan?.thesis).toContain('vrijednosni')
    act(() => result.current.stop())
  }, 15000)

  it('stops on a policy block, reports it to the host and refuses to resume around it', async () => {
    routeFetch(fetchMock, { plan: () => streamOf(PLAN), draft: () => json(403, { error: 'AI politika ustanove ne dopušta tekst.', reason: 'ACADEMIC_POLICY_BLOCK', capability: 'generate_large_sections', mentorUnlockable: true }) })
    const onPolicyBlock = vi.fn()
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, onAccept: async () => true, onApplyPlan: async () => true, onPolicyBlock })))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.phase).toBe('failed'), { timeout: 8000 })
    expect(result.current.session.error?.kind).toBe('policy')
    await waitFor(() => expect(onPolicyBlock).toHaveBeenCalledWith(expect.objectContaining({ mentorUnlockable: true, capability: 'generate_large_sections' })))
    const calls = fetchMock.mock.calls.length
    act(() => result.current.resume())
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(fetchMock.mock.calls.length).toBe(calls)
    // after a mentor permission the host lifts the block explicitly
    routeFetch(fetchMock, { draft: () => streamOf('Tekst.') })
    act(() => result.current.resumeAfterPolicyUnlock())
    await waitFor(() => expect(callsOf(fetchMock, 'draft').length).toBeGreaterThan(0), { timeout: 5000 })
    act(() => result.current.stop())
  }, 20000)

  it('stops and asks for the Pass when the plan call hits billing', async () => {
    routeFetch(fetchMock, { plan: () => json(402, { reason: 'no-pass' }) })
    const onNeedPass = vi.fn()
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, onAccept: async () => true, onNeedPass })))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.phase).toBe('failed'), { timeout: 5000 })
    expect(result.current.session.error?.kind).toBe('billing')
    expect(onNeedPass).toHaveBeenCalled()
  }, 10000)
})

describe('autopilot: plan window, availability and mentor permission', () => {
  it('passes the planning baseline to onApplyPlan so the host can revalidate the outline', async () => {
    routeFetch(fetchMock, { plan: () => streamOf(PLAN) })
    const onApplyPlan = vi.fn(async () => false)
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, onAccept: async () => true, onApplyPlan })))
    act(() => result.current.start())
    await waitFor(() => expect(onApplyPlan).toHaveBeenCalled(), { timeout: 5000 })
    expect((onApplyPlan.mock.calls[0] as unknown[])[1]).toBe(fixed)
    // a refused application keeps the plan as context and the old outline
    await waitFor(() => expect(result.current.session.tasks.find((task) => task.id === 'plan')?.activity).toContain('plan je kontekst'), { timeout: 5000 })
    act(() => result.current.stop())
  }, 15000)

  it('stops after the plan and waits for the explicit approval: no timeout, no chapter before it', async () => {
    routeFetch(fetchMock, { plan: () => streamOf(PLAN) })
    const { result } = renderHook(() => useChatLiveWriting({ manuscript: fixed, signedIn: true, onAccept: async () => true, onApplyPlan: async () => true }))
    expect(result.current.approvePlan()).toBe(false)
    act(() => result.current.start())
    await waitFor(() => expect(result.current.awaitingPlanApproval).toBe(true), { timeout: 5000 })
    expect(result.current.session.tasks.find((task) => task.id === 'plan')?.activity).toContain('čeka tvoje odobrenje')
    await new Promise((resolve) => setTimeout(resolve, 900))
    expect(result.current.session.tasks.find((task) => task.id === 'plan')?.status).toBe('running')
    expect(result.current.session.plan?.plan?.approval).toBeUndefined()
    expect(callsOf(fetchMock, 'draft')).toHaveLength(0)
    let approved = false
    act(() => { approved = result.current.approvePlan() })
    expect(approved).toBe(true)
    await waitFor(() => expect(result.current.session.tasks.find((task) => task.id === 'plan')?.status).toBe('done'), { timeout: 6000 })
    expect(result.current.session.plan?.plan?.approval).toMatchObject({ actor: 'student' })
    expect(result.current.session.tasks.find((task) => task.id === 'plan')?.activity).toContain('Plan si odobrio.')
    await waitFor(() => expect(callsOf(fetchMock, 'draft').length).toBeGreaterThan(0), { timeout: 6000 })
    // Plan putuje s odobrenjem, pa server vidi da je odobren upravo ovaj plan.
    expect((callsOf(fetchMock, 'draft')[0].context.plan as { approval?: { actor: string } } | undefined)?.approval?.actor).toBe('student')
    act(() => result.current.stop())
  }, 15000)

  it('counts a writable Sažetak as available even when every body chapter is written', () => {
    const written = { ...createManuscript({ projectId: 'p2', workType: 'z' }) }
    written.sections = [
      { ...written.sections[0], title: 'Sažetak', kind: 'frontmatter' as const },
      ...written.sections.slice(1).map((section) => ({ ...section, content: plainTextDocument('Napisano.') })),
    ]
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: written, signedIn: true, onAccept: async () => true })))
    expect(result.current.available).toBe(1)
  })

  it('opens the mentor dialog on an unlockable 403 and resumes writing after the confirmation is saved', async () => {
    let allowed = false
    routeFetch(fetchMock, {
      plan: () => streamOf(PLAN),
      draft: () => allowed ? streamOf('Tekst nakon dopuštenja.') : json(403, { error: 'AI politika ustanove ne dopušta tekst.', reason: 'ACADEMIC_POLICY_BLOCK', capability: 'generate_large_sections', stance: 'conditional', sourceFactId: 'fact-1', mentorUnlockable: true }),
    })
    const save = vi.fn(async () => { allowed = true; return { status: 'saved' as const, at: '2026-12-11T10:00:00Z', acknowledged: ['generate_large_sections' as const] } })
    function Host() {
      const [block, setBlock] = useState<AcademicPolicyBlock | null>(null)
      // like the workspace, the host keeps the applied outline so a resumed run still finds its sections
      const [current, setCurrent] = useState(fixed)
      const live = useApprovedPlan(useChatLiveWriting({ manuscript: current, signedIn: true, onAccept: async () => true, onApplyPlan: async (next) => { setCurrent(next); return true }, onPolicyBlock: (info) => { if (info.block?.mentorUnlockable) setBlock(info.block) } }))
      return <>
        <button type="button" onClick={() => live.start()}>start</button>
        <output data-testid="phase">{live.session.phase}</output>
        <output data-testid="chapters">{Object.values(live.session.chapters).filter((chapter) => chapter.text).length}</output>
        <MentorPermissionDialog open={Boolean(block)} projectId="p1" block={block} onClose={() => setBlock(null)} save={save} onUnlocked={() => { setBlock(null); live.resumeAfterPolicyUnlock() }} />
      </>
    }
    render(<Host />)
    fireEvent.click(screen.getByText('start'))
    await screen.findByRole('dialog', {}, { timeout: 8000 })
    expect(screen.getByTestId('phase').textContent).toBe('failed')
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: MENTOR_PERMISSION_COPY.confirm }))
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'p1', capability: 'generate_large_sections', factId: 'fact-1', confirmed: true })))
    await waitFor(() => expect(Number(screen.getByTestId('chapters').textContent)).toBeGreaterThan(0), { timeout: 8000 })
    expect(screen.queryByRole('dialog')).toBeNull()
  }, 20000)

  it('keeps the plain banner state when the block cannot be unlocked by a mentor', async () => {
    routeFetch(fetchMock, { plan: () => streamOf(PLAN), draft: () => json(403, { error: 'Zabranjeno.', reason: 'ACADEMIC_POLICY_BLOCK', capability: 'generate_large_sections', stance: 'banned', mentorUnlockable: false }) })
    const onPolicyBlock = vi.fn()
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, onAccept: async () => true, onApplyPlan: async () => true, onPolicyBlock })))
    act(() => result.current.start())
    await waitFor(() => expect(onPolicyBlock).toHaveBeenCalled(), { timeout: 8000 })
    expect(onPolicyBlock.mock.calls[0][0].block?.mentorUnlockable).toBe(false)
    // onPolicyBlock stize nakon dispatcha, ali prije renderiranja; stanje se ceka, ne cita odmah.
    await waitFor(() => expect(result.current.session.error?.kind).toBe('policy'))
  }, 15000)
})
