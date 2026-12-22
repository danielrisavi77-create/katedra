// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import { createManuscript } from '../../../../lib/manuscript/model'
import type { ManuscriptV1 } from '../../../../lib/manuscript/types'
import { APPROVABLE_PLAN, callsOf, routeFetch, streamOf, TEST_SOURCE } from './test-fetch'
import { useChatLiveWriting } from './use-chat-live-writing'
import { skipStudioHold } from '../../../../test/short-pacing'

type Kind = 'empirijski' | 'teorijski'

// Server javlja vrstu istraživanja kojom je plan izgrađen (x-katedra-research-kind).
const planFor = (kind: Kind) => {
  const body = streamOf(APPROVABLE_PLAN).body
  return new Response(body, { status: 200, headers: { 'x-katedra-research-kind': kind, 'x-katedra-research-basis': encodeURIComponent('tema bez jasnog signala') } })
}
const fixed: ManuscriptV1 = { ...createManuscript({ projectId: 'p1', title: 'Populizam na parlamentarnim izborima u Hrvatskoj 2024. godine', workType: 'z' }), sources: [TEST_SOURCE] }
const sentKind = (index: number, fetchMock: Mock) =>
  ((callsOf(fetchMock, 'plan')[index].context.manuscript as unknown as { meta?: { researchKind?: Kind } }).meta?.researchKind)
const fetchMock = vi.fn()
beforeEach(() => { skipStudioHold(); vi.stubGlobal('fetch', fetchMock); fetchMock.mockReset() })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('vrsta istraživanja uz plan: student potvrđuje ili mijenja prije pisanja', () => {
  it('plan pamti za koju je vrstu izgrađen i sa serverskim obrazloženjem', async () => {
    routeFetch(fetchMock, { plan: () => planFor('teorijski') })
    const { result } = renderHook(() => useChatLiveWriting({ manuscript: fixed, signedIn: true, onAccept: async () => true, onApplyPlan: async () => true }))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.awaitingPlanApproval).toBe(true), { timeout: 5000 })
    expect(result.current.session.plan?.plan?.research).toEqual({ kind: 'teorijski', basis: 'tema bez jasnog signala' })
    act(() => result.current.stop())
  }, 15000)

  it('promjena vrste odbacuje plan za drugu vrstu i gradi novi sa studentovim izborom', async () => {
    routeFetch(fetchMock, { plan: (index) => planFor(index === 0 ? 'teorijski' : 'empirijski') })
    const onResearchKind = vi.fn()
    const { result } = renderHook(() => useChatLiveWriting({ manuscript: fixed, signedIn: true, onAccept: async () => true, onApplyPlan: async () => true, onResearchKind }))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.awaitingPlanApproval).toBe(true), { timeout: 5000 })
    expect(sentKind(0, fetchMock)).toBeUndefined()

    let changed = false
    act(() => { changed = result.current.changeResearchKind('empirijski') })
    expect(changed).toBe(true)
    // Stari plan se ne može odobriti: čekanje je završilo i gradi se novi.
    expect(result.current.approvePlan()).toBe(false)
    await waitFor(() => expect(callsOf(fetchMock, 'plan')).toHaveLength(2), { timeout: 5000 })
    expect(callsOf(fetchMock, 'plan')[1].task).toEqual({ kind: 'plan' })
    expect(sentKind(1, fetchMock)).toBe('empirijski')
    expect(onResearchKind).toHaveBeenCalledWith('empirijski')

    await waitFor(() => expect(result.current.awaitingPlanApproval).toBe(true), { timeout: 5000 })
    expect(result.current.session.plan?.plan?.research?.kind).toBe('empirijski')
    let approved = false
    act(() => { approved = result.current.approvePlan() })
    expect(approved).toBe(true)
    act(() => result.current.stop())
  }, 15000)

  it('plan za drugu vrstu od odabrane ne može se odobriti ni kad ga server vrati ponovno', async () => {
    routeFetch(fetchMock, { plan: () => planFor('teorijski') })
    const { result } = renderHook(() => useChatLiveWriting({ manuscript: fixed, signedIn: true, onAccept: async () => true, onApplyPlan: async () => true }))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.awaitingPlanApproval).toBe(true), { timeout: 5000 })
    act(() => { result.current.changeResearchKind('empirijski') })
    await waitFor(() => expect(callsOf(fetchMock, 'plan')).toHaveLength(2), { timeout: 5000 })
    await waitFor(() => expect(result.current.awaitingPlanApproval).toBe(true), { timeout: 5000 })
    // Server je opet izgradio teorijski plan, a student je tražio empirijski: odobrenje je odbijeno.
    expect(result.current.session.plan?.plan?.research?.kind).toBe('teorijski')
    let approved = true
    act(() => { approved = result.current.approvePlan() })
    expect(approved).toBe(false)
    expect(result.current.session.plan?.plan?.approval).toBeUndefined()
    act(() => result.current.stop())
  }, 15000)

  it('kontrola: bez promjene plan se ne gradi ponovno, a odobrenje potvrđuje vrstu kao studentovu', async () => {
    routeFetch(fetchMock, { plan: () => planFor('teorijski') })
    const onResearchKind = vi.fn()
    const { result } = renderHook(() => useChatLiveWriting({ manuscript: fixed, signedIn: true, onAccept: async () => true, onApplyPlan: async () => true, onResearchKind }))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.awaitingPlanApproval).toBe(true), { timeout: 5000 })
    act(() => { result.current.changeResearchKind('teorijski') })
    expect(callsOf(fetchMock, 'plan')).toHaveLength(1)
    let approved = false
    act(() => { approved = result.current.approvePlan() })
    expect(approved).toBe(true)
    await waitFor(() => expect(onResearchKind).toHaveBeenCalledWith('teorijski'), { timeout: 5000 })
    act(() => result.current.stop())
  }, 15000)
})
