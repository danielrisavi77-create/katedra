// @vitest-environment jsdom
import 'fake-indexeddb/auto'

import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { readAiLedger } from '../../../../lib/manuscript/ai-ledger'
import { citationKeyTag } from '../../../../lib/manuscript/citation-keys'
import { createLiveSessionStore, type LiveSessionStore } from '../../../../lib/manuscript/live-session-store'
import { acceptLiveChaptersInto } from '../../../../lib/manuscript/live-acceptance'
import { createManuscript } from '../../../../lib/manuscript/model'
import { citedReferenceList, manuscriptBodyText } from '../../../../lib/manuscript/reference-list'
import type { LockManagerLike } from '../../../../lib/manuscript/tab-lock'
import type { ManuscriptV1 } from '../../../../lib/manuscript/types'
import { fakeLocks } from '../../../../test/fake-locks'
import { skipStudioHold } from '../../../../test/short-pacing'
import { callsOf, routeFetch, streamOf, TEST_SOURCE, useApprovedPlan } from './test-fetch'
import { useChatLiveWriting } from './use-chat-live-writing'

const PLAN = `<!-- PLAN:JSON -->{"thesis":"Oporavak je vrijednosni.","question":"Je li?","perspectives":[{"label":"A","position":"a","why":"zašto a"},{"label":"B","position":"b","why":"zašto b"}],"chapters":[
{"title":"Uvod","role":"uvod","pages":2,"content":"Kontekst i pitanje."},
{"title":"Analiza","role":"analiza","pages":4,"content":"Nalazi.","subchapters":[{"title":"Prihod","words":600,"content":"Prihod.","sources":["I1"],"additionalSources":["[E] prihod"]},{"title":"Gosti","words":600,"content":"Gosti.","sources":["I1"],"additionalSources":["[E] dolasci"]}]},
{"title":"Zaključak","role":"zakljucak","pages":2,"content":"Odgovor."}]}<!-- /PLAN:JSON -->`

const fetchMock = vi.fn()
let databases = 0
let store: LiveSessionStore
let locks: LockManagerLike
let saved: ManuscriptV1

beforeEach(() => {
  skipStudioHold()
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockReset()
  localStorage.clear()
  databases += 1
  store = createLiveSessionStore(`live-test-${databases}`)
  locks = fakeLocks()
  Object.defineProperty(navigator, 'locks', { value: locks, configurable: true })
  saved = { ...createManuscript({ projectId: 'p1', title: 'Turizam', workType: 'z' }), sources: [TEST_SOURCE] }
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); Reflect.deleteProperty(navigator, 'locks') })

/** Kartica: rukopis koji se sprema (kao IndexedDB) i pisanje uživo; `approve` odmah odobrava plan. */
function openTab({ approve = true, sessionStore = store as LiveSessionStore | null, confirmDiscard = undefined as ((count: number) => boolean) | undefined } = {}) {
  return renderHook(() => {
    const [manuscript, setManuscript] = useState(saved)
    const keep = (next: ManuscriptV1) => { saved = next; setManuscript(next) }
    const live = useChatLiveWriting({
      manuscript, signedIn: true, sessionStore: sessionStore ?? undefined, confirmDiscard,
      onApplyPlan: async (next) => { keep(next); return true },
      onAccept: async (items) => { const outcome = acceptLiveChaptersInto(saved, items, '2026-12-22T10:00:00.000Z'); if (outcome.ok) keep(outcome.manuscript); return outcome.ok },
    })
    const approved = useApprovedPlan(approve ? live : { awaitingPlanApproval: false, approvePlan: () => false })
    void approved
    return live
  })
}
const never = () => new Promise<Response>(() => {})
const drafts = () => callsOf(fetchMock, 'draft').map((call) => `${saved.sections.find((section) => section.id === call.task.sectionId)?.title}${call.task.part ? `/${call.task.part}` : ''}`)
const start = async (tab: ReturnType<typeof openTab>) => { await act(async () => { tab.result.current.start() }) }

describe('pisanje uživo nakon osvježavanja', () => {
  it('vraća plan i poglavlja, prekinuto označi, a nastavak plaća samo ono čega nema', async () => {
    // Drugo potpoglavlje Analize nikad ne stigne: stranica se osvježava usred poglavlja.
    routeFetch(fetchMock, { plan: () => streamOf(PLAN), draft: (index, body) => body.task.part === 2 ? never() : streamOf(`Tekst ${index}.`) })
    const first = openTab()
    await start(first)
    await waitFor(() => expect(callsOf(fetchMock, 'draft').at(-1)?.task.part).toBe(2), { timeout: 8000 })
    first.unmount()
    const paidBefore = fetchMock.mock.calls.length

    routeFetch(fetchMock, { plan: () => streamOf(PLAN), draft: (index) => streamOf(`Nastavak ${index}.`) })
    const second = openTab()
    await waitFor(() => expect(second.result.current.recovered).not.toBeNull(), { timeout: 5000 })
    expect(second.result.current.recovered).toMatchObject({ hasPlan: true, written: 2, undecided: 2, interrupted: 1, unfinished: true })
    const analysis = Object.values(second.result.current.session.chapters).find((chapter) => chapter.title === '2. Analiza')
    expect(analysis).toMatchObject({ interrupted: true, text: expect.stringContaining('Tekst 1.') })
    // Ništa se ne nastavlja (ni ne plaća) samo od sebe.
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(fetchMock.mock.calls).toHaveLength(paidBefore)

    act(() => second.result.current.retry(analysis?.taskId as string))
    await waitFor(() => expect(second.result.current.session.phase).toBe('completed'), { timeout: 8000 })
    expect(callsOf(fetchMock, 'plan')).toHaveLength(1)
    expect(drafts().filter((title) => title === '1. Uvod')).toHaveLength(1)
    expect(drafts().filter((title) => title === '2. Analiza/1')).toHaveLength(1)
    expect(second.result.current.session.chapters[analysis?.taskId as string]).toMatchObject({ interrupted: false, text: '2.1. Prihod\n\nTekst 1.\n\n2.2. Gosti\n\nNastavak 0.' })
  }, 25000)

  it('negativna kontrola: bez spremljene sesije isto osvježavanje gubi sve', async () => {
    routeFetch(fetchMock, { plan: () => streamOf(PLAN) })
    const first = openTab({ sessionStore: null })
    await start(first)
    await waitFor(() => expect(first.result.current.session.phase).toBe('completed'), { timeout: 8000 })
    first.unmount()
    const second = openTab()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(second.result.current.session.tasks).toHaveLength(0)
    expect(second.result.current.recovered).toBeNull()
  }, 15000)

  it('plan koji čeka odobrenje ostaje i odobrava se bez novog poziva modela', async () => {
    routeFetch(fetchMock, { plan: () => streamOf(PLAN) })
    const first = openTab({ approve: false })
    await start(first)
    await waitFor(() => expect(first.result.current.awaitingPlanApproval).toBe(true), { timeout: 5000 })
    first.unmount()

    const second = openTab({ approve: false })
    await waitFor(() => expect(second.result.current.recovered?.hasPlan).toBe(true), { timeout: 5000 })
    act(() => second.result.current.resume())
    await waitFor(() => expect(second.result.current.awaitingPlanApproval).toBe(true), { timeout: 5000 })
    expect(second.result.current.session.plan?.plan?.thesis).toContain('vrijednosni')
    expect(callsOf(fetchMock, 'plan')).toHaveLength(1)
    // Izmjena plana i dalje traži novi plan.
    act(() => second.result.current.revisePlan('Dodaj metodologiju'))
    await waitFor(() => expect(callsOf(fetchMock, 'plan')).toHaveLength(2), { timeout: 5000 })
  }, 20000)

  it.each([
    ['podaci', (value: ManuscriptV1): ManuscriptV1 => ({ ...value, meta: { ...value.meta, studentData: { schemaVersion: 1, status: 'prikupit_cu', at: '2026-12-22T10:00:00.000Z' } } })],
    ['citatni stil', (value: ManuscriptV1): ManuscriptV1 => ({ ...value, meta: { ...value.meta, citationStyle: 'vancouver' } })],
  ])('promijenjeno između prekida i nastavka (%s): potpoglavlje se ne spaja sa starim', async (_name, change) => {
    routeFetch(fetchMock, { plan: () => streamOf(PLAN), draft: (index, body) => body.task.part === 2 ? never() : streamOf(`Tekst ${index}.`) })
    const first = openTab()
    await start(first)
    await waitFor(() => expect(callsOf(fetchMock, 'draft').at(-1)?.task.part).toBe(2), { timeout: 8000 })
    first.unmount()
    saved = change(saved)
    routeFetch(fetchMock, { plan: () => streamOf(PLAN), draft: (index) => streamOf(`Nastavak ${index}.`) })
    const second = openTab()
    await waitFor(() => expect(second.result.current.recovered).not.toBeNull(), { timeout: 5000 })
    const analysis = Object.values(second.result.current.session.chapters).find((chapter) => chapter.title === '2. Analiza')
    act(() => second.result.current.retry(analysis?.taskId as string))
    await waitFor(() => expect(second.result.current.session.phase).toBe('completed'), { timeout: 8000 })
    expect(drafts().filter((title) => title === '2. Analiza/1')).toHaveLength(2)
    expect(second.result.current.session.chapters[analysis?.taskId as string].text).not.toContain('Tekst 1.')
  }, 25000)

  it('plan nastao prije studentovih podataka ne nudi se kao gotov nakon osvježavanja', async () => {
    routeFetch(fetchMock, { plan: () => streamOf(PLAN) })
    const first = openTab({ approve: false })
    await start(first)
    await waitFor(() => expect(first.result.current.awaitingPlanApproval).toBe(true), { timeout: 5000 })
    first.unmount()
    saved = { ...saved, meta: { ...saved.meta, studentData: { schemaVersion: 1, status: 'prikupit_cu', at: '2026-12-22T10:00:00.000Z' } } }
    const second = openTab({ approve: false })
    await waitFor(() => expect(second.result.current.recovered?.hasPlan).toBe(true), { timeout: 5000 })
    act(() => second.result.current.resume())
    await waitFor(() => expect(second.result.current.awaitingPlanApproval).toBe(true), { timeout: 5000 })
    expect(callsOf(fetchMock, 'plan')).toHaveLength(2)
  }, 20000)

  it('ključ izvora u vraćenom poglavlju i dalje vodi na isti izvor, i kad se popis izvora promijeni', async () => {
    saved = { ...saved, meta: { ...saved.meta, citationStyle: 'vancouver' } }
    const tag = citationKeyTag(TEST_SOURCE)
    routeFetch(fetchMock, { plan: () => streamOf(PLAN), draft: (index) => streamOf(`Tvrdnja ${index} ${tag}.`) })
    const first = openTab()
    await start(first)
    await waitFor(() => expect(first.result.current.session.phase).toBe('completed'), { timeout: 8000 })
    first.unmount()
    saved = { ...saved, sources: [{ ...TEST_SOURCE, id: 'novi', title: 'Noviji izvor', authors: 'Anić, Ana' }, ...saved.sources] }
    const second = openTab()
    await waitFor(() => expect(second.result.current.recovered?.undecided).toBe(3), { timeout: 5000 })
    const [intro] = Object.values(second.result.current.session.chapters)
    expect(intro.text).toContain(tag)
    await act(async () => { await second.result.current.accept(intro.taskId) })
    const list = citedReferenceList(manuscriptBodyText(saved), saved.sources, 'vancouver')
    expect(list.entries.map((entry) => entry.id)).toEqual([TEST_SOURCE.id])
  }, 20000)

  it('prihvaćeno poglavlje se ne nudi ponovno, a odluka nakon osvježavanja ulazi u istu AI evidenciju', async () => {
    routeFetch(fetchMock, { plan: () => streamOf(PLAN) })
    const first = openTab()
    await start(first)
    await waitFor(() => expect(first.result.current.session.phase).toBe('completed'), { timeout: 8000 })
    const [intro] = Object.values(first.result.current.session.chapters)
    await act(async () => { await first.result.current.accept(intro.taskId) })
    first.unmount()

    const second = openTab()
    await waitFor(() => expect(second.result.current.recovered).toMatchObject({ unfinished: false, undecided: 2 }), { timeout: 5000 })
    expect(second.result.current.session.chapters[intro.taskId].decision).toBe('accepted')
    const next = Object.values(second.result.current.session.chapters).find((chapter) => chapter.decision === 'pending')
    act(() => second.result.current.reject(next?.taskId as string))
    await waitFor(() => expect(readAiLedger(localStorage, 'p1').entries.filter((entry) => entry.action === 'draft').map((entry) => entry.decision)).toEqual(['accepted', 'rejected', 'none']))
  }, 20000)

  it('dvije kartice: druga ne može pisati isti rad, a preuzima ga kad se prva zatvori', async () => {
    routeFetch(fetchMock, { plan: () => streamOf(PLAN) })
    const first = openTab()
    await start(first)
    await waitFor(() => expect(first.result.current.session.phase).toBe('completed'), { timeout: 8000 })
    await act(async () => { window.dispatchEvent(new Event('pagehide')) })
    const paid = fetchMock.mock.calls.length

    const second = openTab()
    await waitFor(() => expect(second.result.current.writingElsewhere).toBe(true), { timeout: 5000 })
    await start(second)
    expect(second.result.current.session.tasks).toHaveLength(0)
    expect(fetchMock.mock.calls).toHaveLength(paid)

    first.unmount()
    // Klik na početak ne prepisuje pisanje zatvorene kartice, nego ga vraća.
    await start(second)
    await waitFor(() => expect(second.result.current.recovered?.undecided).toBe(3), { timeout: 5000 })
    expect(second.result.current.writingElsewhere).toBe(false)
    expect(fetchMock.mock.calls).toHaveLength(paid)
  }, 20000)

  it('povratak u karticu dok se druga još zatvara: pisanje se vraća bez novog klika', async () => {
    routeFetch(fetchMock, { plan: () => streamOf(PLAN) })
    const first = openTab()
    await start(first)
    await waitFor(() => expect(first.result.current.session.phase).toBe('completed'), { timeout: 8000 })
    await act(async () => { window.dispatchEvent(new Event('pagehide')) })
    const second = openTab()
    await waitFor(() => expect(second.result.current.writingElsewhere).toBe(true), { timeout: 5000 })
    // Fokus stiže prije nego što preglednik otpusti bravu zatvorene kartice.
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    await new Promise((resolve) => setTimeout(resolve, 200))
    first.unmount()
    await waitFor(() => expect(second.result.current.recovered?.undecided).toBe(3), { timeout: 3000 })
  }, 20000)

  it('početak ispočetka preko neodlučenih poglavlja traži potvrdu; odbacivanje briše zapis', async () => {
    routeFetch(fetchMock, { plan: () => streamOf(PLAN) })
    const confirmDiscard = vi.fn(() => false)
    const tab = openTab({ confirmDiscard })
    await start(tab)
    await waitFor(() => expect(tab.result.current.session.phase).toBe('completed'), { timeout: 8000 })
    const paid = fetchMock.mock.calls.length
    await start(tab)
    expect(confirmDiscard).toHaveBeenCalledWith(3)
    expect(tab.result.current.session.phase).toBe('completed')
    expect(fetchMock.mock.calls).toHaveLength(paid)
    await act(async () => { tab.result.current.discardRecovered() })
    await waitFor(async () => expect(await store.load('p1')).toBeNull())
    expect(tab.result.current.session.tasks).toHaveLength(0)
  }, 15000)

  it('potrošena granica popravaka preživi osvježavanje i nakon odbacivanja pisanja', async () => {
    routeFetch(fetchMock, { plan: () => streamOf(PLAN) })
    const first = openTab()
    await start(first)
    await waitFor(() => expect(first.result.current.session.phase).toBe('completed'), { timeout: 8000 })
    first.unmount()
    const kept = await waitFor(async () => { const value = await store.load('p1'); expect(value).not.toBeNull(); return value })
    await store.save({ ...kept as NonNullable<typeof kept>, session: { ...(kept as NonNullable<typeof kept>).session, repairBudget: { projectId: 'p1', calls: 7, searches: 2 } } })
    const second = openTab()
    await waitFor(() => expect(second.result.current.recovered).not.toBeNull(), { timeout: 5000 })
    expect(second.result.current.session.repairBudget).toMatchObject({ calls: 7, searches: 2 })
    await act(async () => { second.result.current.discardRecovered() })
    await waitFor(async () => expect((await store.load('p1'))?.session.tasks).toEqual([]))
    second.unmount()
    const third = openTab()
    await waitFor(() => expect(third.result.current.session.repairBudget).toMatchObject({ calls: 7, searches: 2 }), { timeout: 5000 })
    expect(third.result.current.recovered).toBeNull()
  }, 20000)

  it('neuspjelo spremanje pisanja je vidljivo', async () => {
    routeFetch(fetchMock, { plan: () => streamOf(PLAN) })
    const tab = openTab({ sessionStore: { load: async () => null, save: async () => { throw new DOMException('puno', 'QuotaExceededError') }, leave: async () => {}, remove: async () => {} } })
    expect(tab.result.current.sessionSaveFailed).toBe(false)
    await start(tab)
    await waitFor(() => expect(tab.result.current.sessionSaveFailed).toBe(true), { timeout: 5000 })
  }, 15000)
})
