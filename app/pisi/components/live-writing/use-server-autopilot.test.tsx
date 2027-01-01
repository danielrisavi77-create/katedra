// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useState } from 'react'

import { countDocumentWords, createManuscript, plainTextDocument } from '../../../../lib/manuscript/model'
import { SERVER_AUTOPILOT_PROVIDER, serverAutopilotStorageKey } from '../../../../lib/manuscript/server-autopilot'
import type { ManuscriptV1 } from '../../../../lib/manuscript/types'
import { readAiLedger } from '../../../../lib/manuscript/ai-ledger'
import { json, screenedTestSource, streamOf, TEST_SOURCE, useApprovedPlan } from './test-fetch'
import { createMemoryEvidenceStore } from '../../../../lib/evidence/store'
import { useChatLiveWriting } from './use-chat-live-writing'
import { skipStudioHold } from '../../../../test/short-pacing'

const PLAN = `<!-- PLAN:JSON -->{"thesis":"Teza.","question":"Pitanje?","perspectives":[{"label":"A","position":"a","why":"zašto a"},{"label":"B","position":"b","why":"zašto b"}],"chapters":[
{"title":"Uvod","role":"uvod","pages":2,"content":"Kontekst."},
{"title":"Analiza","role":"analiza","pages":4,"content":"Nalazi.","subchapters":[{"title":"Nalaz","words":1200,"content":"Glavni nalaz.","sources":["I1"],"additionalSources":["[E] građa"]}]},
{"title":"Zaključak","role":"zakljucak","pages":2,"content":"Odgovor."}]}<!-- /PLAN:JSON -->`

// Izvor sa sažetkom: tijelo rada bez ikakve građe staje prije pisanja (pokrivenost dokazima).
// Izvor s presudom probira za temu: samo takav ide serveru (manuscriptForAi) i daje odlomke.
const fixed: ManuscriptV1 = { ...createManuscript({ projectId: 'p1', title: 'Turizam', workType: 'z' }), sources: [screenedTestSource('Turizam')] }
const fetchMock = vi.fn()
beforeEach(() => { skipStudioHold(); vi.stubGlobal('fetch', fetchMock); fetchMock.mockReset(); window.localStorage.clear() })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

type Sent = { url: string; method: string; body: Record<string, unknown> | null }

/** Server run built from the manuscript the studio sent: every writing step done, review and statement too. */
const POLICY_FACT = { capability: 'generate_large_sections', stance: 'banned', sourceFactId: 'fpzg-ai-2026', mentorUnlockable: true, statementVersion: 'mentor-ai-v1' }
const BEFORE_BLOCK = 'Ovaj tekst nastao je i naplaćen prije nego što su pravila fakulteta zaustavila pisanje. Prije nego što ga prihvatiš, provjeri smiješ li ga koristiti.'
const AI_CHECK = '<!-- CITATI:JSON -->{"findings":[{"quote":"Serverski tekst","problem":"bez_izvora","note":"Tvrdnja nema izvor.","severity":"kriticno"}]}<!-- /CITATI:JSON -->'

type RunOptions = { status?: string; blockAt?: number; policy?: Record<string, unknown> | null; check?: (sectionId: string) => Record<string, unknown> | undefined; notice?: (agent: string, sectionId: string | null) => boolean; exclude?: readonly string[]; runId?: string }

function serverRun(manuscript: ManuscriptV1, options: RunOptions = {}) {
  const writing = manuscript.sections.filter((section) => (section.kind === 'chapter' || section.kind === 'conclusion') && !options.exclude?.includes(section.id))
  const agents = ['intake', 'sources', 'structure', 'planning', ...writing.map(() => 'writing'), 'citation', 'review', 'export']
  let writingIndex = -1
  const steps = agents.map((agent, order) => {
    const sectionId = agent === 'writing' ? writing[++writingIndex].id : null
    const blocked = options.blockAt !== undefined && agent === 'writing' && writingIndex === options.blockAt
    const after = options.blockAt !== undefined && agent === 'writing' && writingIndex > options.blockAt
    const status = blocked ? 'blocked' : after || (options.blockAt !== undefined && order > 3 + writing.length) ? 'pending' : 'verified'
    return {
      step_id: `step-${order}`, agent, verifier: `${agent}_verifier`, section_id: sectionId, step_order: order, attempt: 1, status,
      provider: ['intake', 'sources', 'structure', 'planning', 'citation'].includes(agent) ? SERVER_AUTOPILOT_PROVIDER : 'anthropic',
      last_verification: blocked ? { status: 'blocked', issues: [{ code: 'academic_policy_block', message: 'Pravila tvog fakulteta ne dopuštaju da AI piše tekst rada.', ...(options.policy ? { policy: options.policy } : {}) }] } : null,
    }
  })
  const results = steps.filter((step) => step.status === 'verified').map((step) => ({
    stepId: step.step_id, agent: step.agent, sectionId: step.section_id ?? undefined, attempt: 1, provider: step.provider,
    verification: { status: 'verified', issues: [], evidence: [] },
    ...(step.agent === 'writing' && step.section_id && options.check?.(step.section_id) ? { citationCheck: options.check(step.section_id) } : {}),
    ...(options.notice?.(step.agent, step.section_id) ? { policyNotice: { kind: 'produced_before_policy_block', message: BEFORE_BLOCK } } : {}),
    output: step.agent === 'writing' ? `Serverski tekst ${step.section_id}.`
      : step.agent === 'review' ? '<!-- PREGLED:JSON -->{"summary":"Stoji.","findings":[]}<!-- /PREGLED:JSON -->'
        : step.agent === 'export' ? 'Izjava sa servera.'
          : step.agent === 'planning' ? PLAN.replace(/\n/g, '') : `Napomena ${step.agent}.`,
  }))
  return { run: { run_id: options.runId ?? 'run-1', project_id: 'p1', status: options.status ?? 'completed' }, steps, results }
}

function routeServer(options: { create?: (body: Record<string, unknown>) => Response; runStatus?: string; blockAt?: number; policy?: Record<string, unknown> | null; check?: RunOptions['check']; notice?: RunOptions['notice']; paper?: () => Record<string, unknown> } = {}) {
  const sent: Sent[] = []
  let created: ManuscriptV1 | null = null
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null
    sent.push({ url, method: init?.method ?? 'GET', body })
    if (url.startsWith('/api/chat')) {
      const kind = (body?.task as { kind?: string } | undefined)?.kind
      if (kind === 'plan') return streamOf(PLAN)
      if (kind === 'final_review') return streamOf('<!-- PREGLED:JSON -->{"summary":"","findings":[]}<!-- /PREGLED:JSON -->')
      if (kind === 'citation_check') return streamOf('<!-- CITATI:JSON -->{"findings":[]}<!-- /CITATI:JSON -->')
      return streamOf('Klijentski tekst.')
    }
    if (url.startsWith('/api/agent-runs?') && init?.method === 'POST') {
      created = body?.manuscript as ManuscriptV1
      return options.create ? options.create(body ?? {}) : json(200, { runId: 'run-1', autopilot: true })
    }
    if (url.startsWith('/api/agent-runs?')) return json(200, { runs: [] })
    if (url.startsWith('/api/agent-runs/run-1/')) return json(200, { runId: 'run-1', status: 'cancelled' })
    if (url.startsWith('/api/agent-runs/run-1') && options.paper) {
      const run = serverRun(created ?? stored(), { status: options.runStatus })
      const first = run.results.find((result) => result.agent === 'writing')
      return json(200, { ...run, results: run.results.map((result) => result === first ? { ...result, wholePaper: options.paper?.() } : result) })
    }
    if (url.startsWith('/api/agent-runs/run-1')) return json(200, serverRun(created ?? stored(), { status: options.runStatus, blockAt: options.blockAt, policy: options.policy, check: options.check, notice: options.notice }))
    return json(404, {})
  })
  return { sent, manuscript: () => created }
}

let storedManuscript: ManuscriptV1 = fixed
const stored = () => storedManuscript

const chatDrafts = (sent: Sent[]) => sent.filter((call) => call.url.startsWith('/api/chat') && (call.body?.task as { kind?: string })?.kind === 'chapter_draft')

describe('server autopilot in the studio', () => {
  it('plans in the studio, then hands the chapters to the server and shows them for decision', async () => {
    const { sent } = routeServer()
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, serverAutopilot: true, onAccept: async () => true, onApplyPlan: async () => true })))
    act(() => result.current.setServerMode(true))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.phase).toBe('completed'), { timeout: 8000 })

    const create = sent.find((call) => call.url.startsWith('/api/agent-runs?') && call.method === 'POST')
    expect(create?.body).toMatchObject({ mode: 'autonomous', sourcePolicy: 'uploaded_only', sectionIds: [], snapshotConsent: { accepted: true }, autopilot: { plan: { thesis: 'Teza.' } } })
    // The prompt never leaves the server: the studio sends the plan as data only.
    expect(JSON.stringify(create?.body)).not.toMatch(/system|messages/)
    expect(chatDrafts(sent)).toHaveLength(0)
    const chapters = result.current.session.tasks.filter((task) => task.kind === 'chapter')
    expect(chapters.length).toBeGreaterThan(1)
    expect(chapters.every((task) => task.status === 'needs_decision')).toBe(true)
    expect(result.current.session.chapters[chapters[0].id].text).toMatch(/^Serverski tekst/)
    // Izjava se slaže iz evidencije, a ne iz teksta koji je poslao model; koraci runa su u evidenciji točno jednom.
    expect(result.current.session.statement?.text).not.toContain('Izjava sa servera.')
    const ledger = () => readAiLedger(window.localStorage, 'p1').entries.filter((entry) => entry.proposalId.startsWith('run:run-1:'))
    await waitFor(() => expect(ledger().map((entry) => entry.action).sort()).toEqual(['ai_statement', ...chapters.map(() => 'draft'), 'final_review'].sort()))
    await act(async () => { await result.current.accept(chapters[0].id) })
    await waitFor(() => expect(ledger().filter((entry) => entry.decision === 'accepted')).toHaveLength(1))
    expect(result.current.session.audit).toMatchObject({ status: 'done', summary: 'Stoji.' })
    expect(window.localStorage.getItem(serverAutopilotStorageKey('p1'))).toBe('run-1')
  }, 15000)

  it('cijeli rad sa servera donosi svoju literaturu jednom i njegovo stanje provjere', async () => {
    const paper = (status: string) => ({
      schemaVersion: 1, provider: 'anthropic', status, texts: [{ sectionId: 'x', text: 'Tekst.' }], sourceIds: ['web:a.hr:1'],
      sources: [{ id: 'web:a.hr:1', title: 'Novo djelo', origin: 'registry', verified: false }], changes: [], unchecked: [],
    })
    const open = async (status: string) => {
      routeServer({ paper: () => paper(status) })
      window.localStorage.setItem(serverAutopilotStorageKey('p1'), 'run-1')
      const onPaperSources = vi.fn(async () => true)
      storedManuscript = { ...fixed, sections: fixed.sections }
      const hook = renderHook(() => useChatLiveWriting({ manuscript: fixed, signedIn: true, serverAutopilot: true, onAccept: async () => true, onPaperSources }))
      await waitFor(() => expect(hook.result.current.session.phase).toBe('completed'), { timeout: 8000 })
      const chapter = Object.values(hook.result.current.session.chapters)[0]
      hook.unmount()
      return { onPaperSources, chapter }
    }
    const first = await open('checked')
    expect(first.onPaperSources).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ sources: [expect.objectContaining({ title: 'Novo djelo' })] }), 'p1')
    expect(first.chapter.citations).toMatchObject({ status: 'done', aiFailed: false })
    // Ponovno otvaranje ne vraća izvor koji je student u međuvremenu uklonio.
    const second = await open('unchecked')
    expect(second.onPaperSources).not.toHaveBeenCalled()
    expect(second.chapter.citations).toMatchObject({ status: 'failed', message: expect.stringContaining('nije dovršena') })
  }, 20000)

  it('a source without a relevance verdict for the topic is neither sent to the server run nor used for its passages', async () => {
    const store = createMemoryEvidenceStore()
    const passage = 'Glavni nalaz analize turizma potvrđuje vrijednosni oporavak.'
    await store.put('p1', {
      sourceId: TEST_SOURCE.id, fileName: 'h.pdf', pageCount: 1, pageKind: 'printed', hints: {}, textChars: passage.length, ingestedAt: '2026-12-11T00:00:00.000Z',
      passages: [{ id: 'a', sourceId: TEST_SOURCE.id, pageLabel: '4', pageKind: 'printed', passage: 1, text: passage, charStart: 0, charEnd: passage.length }],
    })
    const { sent } = routeServer()
    const unscreened = { ...fixed, sources: [TEST_SOURCE] }
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: unscreened, signedIn: true, serverAutopilot: true, evidenceStore: store, onAccept: async () => true, onApplyPlan: async () => true })))
    act(() => result.current.setServerMode(true))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.phase).toBe('completed'), { timeout: 8000 })
    const create = sent.find((call) => call.url.startsWith('/api/agent-runs?') && call.method === 'POST')
    expect((create?.body?.manuscript as ManuscriptV1).sources).toEqual([])
    expect(create?.body?.autopilot).not.toHaveProperty('evidence')
    // Lokalna provjera citata koristi isti popis (i iste redne brojeve) kao run: neprovjeren izvor nije ni "necitiran".
    const checked = Object.values(result.current.session.chapters).filter((chapter) => chapter.citations)
    expect(checked.length).toBeGreaterThan(0)
    expect(checked.flatMap((chapter) => chapter.citations?.uncitedSources ?? [])).toEqual([])
  }, 20000)

  it('freezes the full-text passages of each chapter with the run, and sends none when the device has none (negative control)', async () => {
    const store = createMemoryEvidenceStore()
    const passage = 'Glavni nalaz analize turizma potvrđuje vrijednosni oporavak.'
    await store.put('p1', {
      sourceId: TEST_SOURCE.id, fileName: 'h.pdf', pageCount: 1, pageKind: 'printed', hints: {}, textChars: passage.length, ingestedAt: '2026-12-11T00:00:00.000Z',
      passages: [{ id: 'a', sourceId: TEST_SOURCE.id, pageLabel: '4', pageKind: 'printed', passage: 1, text: passage, charStart: 0, charEnd: passage.length }],
    })
    const { sent } = routeServer()
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, serverAutopilot: true, evidenceStore: store, onAccept: async () => true, onApplyPlan: async () => true })))
    act(() => result.current.setServerMode(true))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.phase).toBe('completed'), { timeout: 8000 })
    const create = sent.find((call) => call.url.startsWith('/api/agent-runs?') && call.method === 'POST')
    const evidence = (create?.body?.autopilot as { evidence?: Record<string, Array<{ sourceId: string; text: string }>> }).evidence ?? {}
    expect(Object.values(evidence).flat().map((item) => [item.sourceId, item.text])).toContainEqual([TEST_SOURCE.id, passage])
    expect((create?.body?.manuscript as ManuscriptV1).sources.map((source) => source.id)).toEqual([TEST_SOURCE.id])
    cleanup()
    window.localStorage.clear()

    const empty = routeServer()
    const second = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, serverAutopilot: true, evidenceStore: createMemoryEvidenceStore(), onAccept: async () => true, onApplyPlan: async () => true })))
    act(() => second.result.current.setServerMode(true))
    act(() => second.result.current.start())
    await waitFor(() => expect(second.result.current.session.phase).toBe('completed'), { timeout: 8000 })
    const bare = empty.sent.find((call) => call.url.startsWith('/api/agent-runs?') && call.method === 'POST')
    expect(bare?.body?.autopilot).not.toHaveProperty('evidence')
  }, 20000)

  it('keeps writing in the browser when the server path is unavailable', async () => {
    const { sent } = routeServer({ create: () => json(503, { error: 'Pisanje na serveru još nije uključeno.', reason: 'server_autopilot_unavailable' }) })
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, serverAutopilot: true, onAccept: async () => true, onApplyPlan: async () => true })))
    act(() => result.current.setServerMode(true))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.phase).toBe('completed'), { timeout: 8000 })
    expect(chatDrafts(sent).length).toBeGreaterThan(0)
    expect(result.current.session.tasks.find((task) => task.id === 'plan')?.activity).toContain('pišem ovdje')
  }, 15000)

  /** Student je zaustavio pisanje u pregledniku i nastavlja ga s ukljucenim serverom. */
  async function interruptedInBrowser(create?: (body: Record<string, unknown>) => Response, breaks: (kind: string | null | undefined, draft: number) => boolean = (kind) => kind === 'chapter_draft') {
    const routed = routeServer({ create })
    const original = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>
    let broken = true
    let drafts = 0
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const kind = init?.body && url.startsWith('/api/chat') ? (JSON.parse(String(init.body)) as { task?: { kind?: string } }).task?.kind : null
      if (kind === 'chapter_draft') drafts += 1
      if (broken && breaks(kind, drafts)) throw new TypeError('Failed to fetch')
      return original(url, init)
    })
    const hook = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, serverAutopilot: true, onAccept: async () => true, onApplyPlan: async () => true })))
    act(() => hook.result.current.start())
    await waitFor(() => expect(hook.result.current.session.phase).toBe('failed'), { timeout: 8000 })
    broken = false
    const posts = () => routed.sent.filter((call) => call.method === 'POST' && call.url.startsWith('/api/agent-runs?'))
    return { ...routed, ...hook, posts }
  }

  it('hands interrupted writing to the server when the student resumes with the server turned on', async () => {
    const { result, sent, posts } = await interruptedInBrowser()
    expect(posts()).toHaveLength(0)
    act(() => result.current.setServerMode(true))
    act(() => result.current.resume())
    await waitFor(() => expect(result.current.serverRunId).toBe('run-1'))
    expect(posts()).toHaveLength(1)
    expect(posts()[0].body?.autopilot).toMatchObject({ plan: expect.anything() })
    expect(chatDrafts(sent)).toHaveLength(0)
  }, 15000)

  it('resumes in the browser when the server is off, and when it is on but unavailable', async () => {
    const off = await interruptedInBrowser()
    act(() => off.result.current.resume())
    await waitFor(() => expect(chatDrafts(off.sent).length).toBeGreaterThan(0), { timeout: 8000 })
    expect(off.posts()).toHaveLength(0)
    off.unmount()
    window.localStorage.clear()
    const down = await interruptedInBrowser(() => json(503, { error: 'Pisanje na serveru još nije uključeno.', reason: 'server_autopilot_unavailable' }))
    act(() => down.result.current.setServerMode(true))
    act(() => down.result.current.resume())
    await waitFor(() => expect(chatDrafts(down.sent).length).toBeGreaterThan(0), { timeout: 8000 })
    expect(down.posts()).toHaveLength(1)
    expect(down.result.current.session.tasks.find((task) => task.id === 'plan')?.activity).toContain('pišem ovdje')
  }, 20000)

  const pause = (ms: number) => act(() => new Promise<void>((resolve) => { setTimeout(resolve, ms) }))
  /** Kao u studiju: dok rad nije gotov, prihvaca se poglavlje po poglavlje. */
  async function acceptWritten(result: { current: ReturnType<typeof useChatLiveWriting> }) {
    const written = result.current.session.tasks.filter((task) => task.kind === 'chapter' && task.status === 'needs_decision')
    expect(written.length).toBeGreaterThan(0)
    for (const task of written) await act(async () => { await result.current.accept(task.id) })
  }
  const secondDraftBreaks = (kind: string | null | undefined, draft: number) => kind === 'chapter_draft' && draft > 1

  it('continues on the server once the written chapter is decided, if nothing else took over the writing', async () => {
    const { result, posts } = await interruptedInBrowser(undefined, secondDraftBreaks)
    act(() => result.current.setServerMode(true))
    act(() => result.current.resume())
    await pause(50)
    expect(posts()).toHaveLength(0)
    await acceptWritten(result)
    await waitFor(() => expect(posts()).toHaveLength(1))
  }, 15000)

  it('never starts a second, server writer after the student retried a chapter in the browser', async () => {
    const { result, posts, sent } = await interruptedInBrowser(undefined, secondDraftBreaks)
    const failed = result.current.session.tasks.find((task) => task.status === 'error')
    const before = chatDrafts(sent).length
    act(() => result.current.setServerMode(true))
    act(() => result.current.resume())
    act(() => result.current.retry(failed?.id ?? ''))
    await waitFor(() => expect(chatDrafts(sent).length).toBeGreaterThan(before), { timeout: 8000 })
    await acceptWritten(result)
    await pause(300)
    expect(posts()).toHaveLength(0)
  }, 15000)

  it.each([['stopped', true], ['turned the server off', false]])('a decision starts nothing after the student %s', async (_name, stops) => {
    const { result, posts, sent } = await interruptedInBrowser(undefined, secondDraftBreaks)
    const before = chatDrafts(sent).length
    act(() => result.current.setServerMode(true))
    act(() => result.current.resume())
    act(() => { if (stops) result.current.stop(); else result.current.setServerMode(false) })
    await acceptWritten(result)
    await pause(200)
    expect(posts()).toHaveLength(0)
    expect(chatDrafts(sent)).toHaveLength(before)
    expect(result.current.session.tasks.filter((task) => task.status === 'error')).toHaveLength(1)
  }, 15000)

  it('finishes only the review in the browser when every chapter is already written', async () => {
    const { result, posts, sent } = await interruptedInBrowser(undefined, (kind) => kind === 'final_review')
    const written = chatDrafts(sent).length
    expect(result.current.session.tasks.some((task) => task.status === 'needs_decision')).toBe(true)
    act(() => result.current.setServerMode(true))
    act(() => result.current.resume())
    await waitFor(() => expect(result.current.session.phase).toBe('completed'), { timeout: 8000 })
    expect(result.current.session.tasks.find((task) => task.kind === 'audit')?.status).toBe('done')
    expect(chatDrafts(sent)).toHaveLength(written)
    expect(posts()).toHaveLength(0)
  }, 15000)

  it('never contacts the server path while the flag is off (negative control)', async () => {
    const { sent } = routeServer()
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, serverAutopilot: false, onAccept: async () => true, onApplyPlan: async () => true })))
    act(() => result.current.setServerMode(true))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.phase).toBe('completed'), { timeout: 8000 })
    expect(sent.some((call) => call.url.startsWith('/api/agent-runs'))).toBe(false)
    expect(chatDrafts(sent).length).toBeGreaterThan(0)
  }, 15000)

  it('resumes the live view of a running server run when the studio is reopened', async () => {
    const withPlan = fixed
    storedManuscript = withPlan
    window.localStorage.setItem(serverAutopilotStorageKey('p1'), 'run-1')
    const { sent } = routeServer({ runStatus: 'running' })
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: withPlan, signedIn: true, serverAutopilot: true, onAccept: async () => true })))
    await waitFor(() => expect(result.current.serverRunId).toBe('run-1'))
    await waitFor(() => expect(result.current.session.tasks.some((task) => task.kind === 'chapter' && task.status === 'needs_decision')).toBe(true))
    expect(result.current.session.phase).toBe('running')
    expect(sent.some((call) => call.url.startsWith('/api/chat'))).toBe(false)
  })

  it('does not offer again a chapter that is already in the manuscript (no duplicated text after reopening)', async () => {
    const { sent } = routeServer()
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, serverAutopilot: true, onAccept: async () => true, onApplyPlan: async () => true })))
    act(() => result.current.setServerMode(true))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.phase).toBe('completed'), { timeout: 8000 })
    const created = sent.find((call) => call.method === 'POST' && call.url.startsWith('/api/agent-runs?'))?.body?.manuscript as ManuscriptV1
    const first = created.sections.find((section) => section.kind === 'chapter') as ManuscriptV1['sections'][number]
    // Another device already accepted the first chapter: the reopened studio must not offer it.
    storedManuscript = { ...created, sections: created.sections.map((section) => section.id === first.id ? { ...section, content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Već u rukopisu.' }] }] } } : section) }
    cleanup()
    window.localStorage.setItem(serverAutopilotStorageKey('p1'), 'run-1')
    const reopened = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: storedManuscript, signedIn: true, serverAutopilot: true, onAccept: async () => true })))
    await waitFor(() => expect(reopened.result.current.session.tasks.length).toBeGreaterThan(0))
    const task = reopened.result.current.session.tasks.find((item) => item.sectionId === first.id)
    expect(task?.status).toBe('done')
    expect(reopened.result.current.session.chapters[task?.id ?? '']?.text ?? '').toBe('')
  }, 15000)

  it('cancels the server run when the student stops', async () => {
    const { sent } = routeServer({ runStatus: 'running' })
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, serverAutopilot: true, onAccept: async () => true, onApplyPlan: async () => true })))
    act(() => result.current.setServerMode(true))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.serverRunId).toBe('run-1'), { timeout: 8000 })
    act(() => result.current.stop())
    await waitFor(() => expect(sent.some((call) => call.url.startsWith('/api/agent-runs/run-1/cancel') && call.method === 'POST')).toBe(true))
  }, 15000)

  it('stops and reports the faculty rule when the server blocks a chapter mid-run', async () => {
    routeServer({ runStatus: 'blocked', blockAt: 1 })
    const onPolicyBlock = vi.fn()
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, serverAutopilot: true, onPolicyBlock, onAccept: async () => true, onApplyPlan: async () => true })))
    act(() => result.current.setServerMode(true))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.phase).toBe('failed'), { timeout: 8000 })
    expect(result.current.session.error).toMatchObject({ kind: 'policy' })
    expect(onPolicyBlock).toHaveBeenCalledTimes(1)
    // The chapter written before the block stays decidable; nothing is retried in the browser.
    expect(result.current.session.tasks.filter((task) => task.kind === 'chapter' && task.status === 'needs_decision')).toHaveLength(1)
    act(() => result.current.retry(result.current.session.tasks.find((task) => task.status === 'error')?.id ?? ''))
    expect(chatDrafts(fetchMock.mock.calls.map(([url, init]) => ({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null })))).toHaveLength(0)
  }, 15000)

  it('restores a saved run when the manuscript arrives after the first render', async () => {
    storedManuscript = fixed
    window.localStorage.setItem(serverAutopilotStorageKey('p1'), 'run-1')
    routeServer({ runStatus: 'running' })
    const { result, rerender } = renderHook(({ manuscript }: { manuscript: ManuscriptV1 | null }) => useApprovedPlan(useChatLiveWriting({ manuscript, signedIn: true, serverAutopilot: true, onAccept: async () => true })), { initialProps: { manuscript: null as ManuscriptV1 | null } })
    rerender({ manuscript: fixed })
    await waitFor(() => expect(result.current.serverRunId).toBe('run-1'))
    await waitFor(() => expect(result.current.session.tasks.some((task) => task.kind === 'chapter')).toBe(true))
  })

  it('keeps asking until an active run that has not run its first step shows it is an autopilot run', async () => {
    storedManuscript = fixed
    let details = 0
    fetchMock.mockImplementation(async (url: string) => {
      if (url.startsWith('/api/agent-runs?')) return json(200, { runs: [{ run_id: 'run-1', status: 'pending' }] })
      if (url.startsWith('/api/agent-runs/run-1')) {
        details += 1
        const body = serverRun(fixed, { status: 'pending' })
        // Prvi odgovor: intake jos nije izveden i kontekst nije odlucio.
        return details === 1
          ? json(200, { ...body, flow: 'unknown', steps: body.steps.map((step) => ({ ...step, provider: null, status: 'pending' })), results: [] })
          : json(200, { ...body, flow: 'autopilot' })
      }
      return json(404, {})
    })
    // Druga provjera ide tek nakon POLL_MS (4 s): sat se pomiče umjesto da se čeka.
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, serverAutopilot: true, onAccept: async () => true })))
    await waitFor(() => expect(details).toBe(1))
    expect(result.current.serverRunId).not.toBe('run-1')
    await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
    await waitFor(() => expect(result.current.serverRunId).toBe('run-1'))
    expect(details).toBeGreaterThanOrEqual(2)
    vi.useRealTimers()
  }, 15000)

  it('adopts the run instead of writing in the browser when creation answered 5xx after activating it', async () => {
    let created = false
    const { sent } = routeServer({ create: () => { created = true; return json(503, { error: 'Koraci pokrenutog agenta nisu moguće učitati.' }) } })
    const base = fetchMock.getMockImplementation()
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/agent-runs?') && (init?.method ?? 'GET') === 'GET') {
        sent.push({ url, method: 'GET', body: null })
        return json(200, { runs: created ? [{ run_id: 'run-1', status: 'running' }] : [] })
      }
      return base?.(url, init)
    })
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, serverAutopilot: true, onAccept: async () => true, onApplyPlan: async () => true })))
    act(() => result.current.setServerMode(true))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.serverRunId).toBe('run-1'), { timeout: 8000 })
    expect(chatDrafts(sent)).toHaveLength(0)
  }, 15000)

  it('does not write in the browser when it cannot tell whether the server run started', async () => {
    const { sent } = routeServer({ create: () => { throw new TypeError('Failed to fetch') } })
    const base = fetchMock.getMockImplementation()
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/agent-runs?') && (init?.method ?? 'GET') === 'GET') return json(503, { error: 'Nedostupno.' })
      return base?.(url, init)
    })
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, serverAutopilot: true, onAccept: async () => true, onApplyPlan: async () => true })))
    act(() => result.current.setServerMode(true))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.tasks.some((task) => task.status === 'error')).toBe(true), { timeout: 8000 })
    expect(result.current.session.tasks.find((task) => task.status === 'error')?.error).toMatch(/Nije jasno/)
    expect(chatDrafts(sent)).toHaveLength(0)
    expect(result.current.serverRunId).toBeNull()
  }, 15000)

  it('cancels a run whose creation finished after the student pressed stop', async () => {
    let release: (() => void) | null = null
    const { sent } = routeServer({ runStatus: 'running' })
    const base = fetchMock.getMockImplementation()
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/agent-runs?') && init?.method === 'POST') {
        sent.push({ url, method: 'POST', body: null })
        await new Promise<void>((resolve) => { release = resolve })
        return json(200, { runId: 'run-1', autopilot: true })
      }
      return base?.(url, init)
    })
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, serverAutopilot: true, onAccept: async () => true, onApplyPlan: async () => true })))
    act(() => result.current.setServerMode(true))
    act(() => result.current.start())
    await waitFor(() => expect(release).not.toBeNull(), { timeout: 8000 })
    act(() => result.current.stop())
    await act(async () => { release?.() })
    await waitFor(() => expect(sent.some((call) => call.url.startsWith('/api/agent-runs/run-1/cancel') && call.method === 'POST')).toBe(true))
    expect(result.current.serverRunId).toBeNull()
    expect(window.localStorage.getItem(serverAutopilotStorageKey('p1')) || '').toBe('')
    expect(chatDrafts(sent)).toHaveLength(0)
  }, 15000)

  it('shows the AI citation check the server stored with each chapter instead of a local-only note', async () => {
    let index = 0
    const checks: Record<string, Record<string, unknown>> = {}
    routeServer({ check: (sectionId) => (checks[sectionId] ??= index++ === 0 ? { status: 'done', output: AI_CHECK } : { status: 'failed', message: 'Poglavlje je predugo za jednu provjeru citata.' }) })
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, serverAutopilot: true, onAccept: async () => true, onApplyPlan: async () => true })))
    act(() => result.current.setServerMode(true))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.phase).toBe('completed'), { timeout: 8000 })
    const chapters = result.current.session.tasks.filter((task) => task.kind === 'chapter').map((task) => result.current.session.chapters[task.id])
    expect(chapters[0].citations).toMatchObject({ status: 'done', aiFailed: false })
    expect(chapters[0].citations?.findings.some((finding) => finding.origin !== 'local' && finding.problem === 'bez_izvora')).toBe(true)
    expect(chapters[1].citations).toMatchObject({ status: 'failed', aiFailed: true, message: expect.stringContaining('predugo') })
    // Nikad stara poruka da AI provjera ne radi na serveru, i nikad poziv provjere iz preglednika.
    expect(chapters.every((chapter) => !/ne provjeravaju modelom/.test(chapter.citations?.message ?? ''))).toBe(true)
    expect(fetchMock.mock.calls.some(([url, init]) => String(url).startsWith('/api/chat') && /citation_check/.test(String(init?.body ?? '')))).toBe(false)
  }, 15000)

  it('shows the produced-before-block notice with a recovered chapter and statement, and keeps it after an edit', async () => {
    let first = true
    routeServer({ notice: (agent) => agent === 'export' || (agent === 'writing' && (first ? !(first = false) : false)) })
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, serverAutopilot: true, onAccept: async () => true, onApplyPlan: async () => true })))
    act(() => result.current.setServerMode(true))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.phase).toBe('completed'), { timeout: 8000 })
    const chapters = result.current.session.tasks.filter((task) => task.kind === 'chapter').map((task) => result.current.session.chapters[task.id])
    // Staro ponasanje: parser je ispustao policyNotice, pa je oporavljeno poglavlje izgledalo kao obican prijedlog.
    expect(chapters[0].policyNotice).toBe(BEFORE_BLOCK)
    expect(result.current.session.statement?.policyNotice).toBe(BEFORE_BLOCK)
    // Negativna kontrola: poglavlje bez oznake je obican prijedlog.
    expect(chapters[1].policyNotice).toBeUndefined()
    act(() => result.current.edit(chapters[0].taskId, 'Studentova izmjena.'))
    expect(result.current.session.chapters[chapters[0].taskId]).toMatchObject({ edited: true, policyNotice: BEFORE_BLOCK })
  }, 15000)

  it('opens the mentor dialog from the blocked step and continues only the unwritten sections after the decision', async () => {
    const { sent } = routeServer({ runStatus: 'blocked', blockAt: 1, policy: POLICY_FACT })
    const onPolicyBlock = vi.fn()
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, serverAutopilot: true, onPolicyBlock, onAccept: async () => true, onApplyPlan: async () => true })))
    act(() => result.current.setServerMode(true))
    act(() => result.current.start())
    await waitFor(() => expect(onPolicyBlock).toHaveBeenCalledTimes(1), { timeout: 8000 })
    expect(onPolicyBlock.mock.calls[0][0]).toMatchObject({ mentorUnlockable: true, block: { reason: 'ACADEMIC_POLICY_BLOCK', capability: 'generate_large_sections', sourceFactId: 'fpzg-ai-2026', mentorUnlockable: true } })
    const posts = () => sent.filter((call) => call.method === 'POST' && call.url.startsWith('/api/agent-runs?'))
    expect(posts()).toHaveLength(1)

    // Mentor je potvrdio: poglavlje isporuceno prije blokade jos ceka odluku, pa nastavak ceka.
    act(() => result.current.resumeAfterPolicyUnlock())
    expect(posts()).toHaveLength(1)
    const delivered = result.current.session.tasks.find((task) => task.kind === 'chapter' && task.status === 'needs_decision')
    const deliveredSection = delivered?.sectionId as string
    act(() => result.current.reject(delivered?.id ?? ''))
    await waitFor(() => expect(posts()).toHaveLength(2))
    expect(posts()[1].body?.autopilot).toMatchObject({ excludeSectionIds: [deliveredSection] })
    expect(chatDrafts(sent)).toHaveLength(0)
  }, 15000)

  it('shows why the continuation after the mentor confirmation did not start', async () => {
    let posts = 0
    routeServer({ runStatus: 'blocked', blockAt: 0, policy: POLICY_FACT, create: () => (++posts === 1 ? json(200, { runId: 'run-1', autopilot: true }) : json(402, { error: 'Aktivan Pass za ovaj projekt je potreban.' })) })
    const onNeedPass = vi.fn()
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, serverAutopilot: true, onNeedPass, onAccept: async () => true, onApplyPlan: async () => true })))
    act(() => result.current.setServerMode(true))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.phase).toBe('failed'), { timeout: 8000 })
    act(() => result.current.resumeAfterPolicyUnlock())
    await waitFor(() => expect(onNeedPass).toHaveBeenCalled())
    expect(result.current.session.error).toMatchObject({ kind: 'billing', message: expect.stringContaining('Pass') })
    expect(chatDrafts(fetchMock.mock.calls.map(([url, init]) => ({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null })))).toHaveLength(0)
  }, 15000)

  it('looks for an active server run before a manual retry after an uncertain start, never writing in the browser first', async () => {
    let runsVisible = false
    const { sent } = routeServer({ runStatus: 'running', create: () => { throw new TypeError('Failed to fetch') } })
    const base = fetchMock.getMockImplementation()
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/agent-runs?') && (init?.method ?? 'GET') === 'GET') {
        sent.push({ url, method: 'GET', body: null })
        return runsVisible ? json(200, { runs: [{ run_id: 'run-1', status: 'running' }] }) : json(503, { error: 'Nedostupno.' })
      }
      if (url.startsWith('/api/agent-runs/run-1') && String(url).includes('flow=1')) return json(200, { ...serverRun(fixed, { status: 'running' }), flow: 'autopilot' })
      return base?.(url, init)
    })
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, serverAutopilot: true, onAccept: async () => true, onApplyPlan: async () => true })))
    act(() => result.current.setServerMode(true))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.tasks.some((task) => task.status === 'error')).toBe(true), { timeout: 8000 })
    const failed = result.current.session.tasks.find((task) => task.status === 'error')?.id ?? ''

    // Server se jos ne zna: retry ne pise ovdje.
    act(() => result.current.retry(failed))
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })
    expect(chatDrafts(sent)).toHaveLength(0)
    expect(result.current.serverRunId).toBeNull()

    // Run je ipak pokrenut: retry ga preuzima umjesto da pise iz preglednika.
    runsVisible = true
    act(() => result.current.retry(result.current.session.tasks.find((task) => task.status === 'error')?.id ?? failed))
    await waitFor(() => expect(result.current.serverRunId).toBe('run-1'))
    expect(chatDrafts(sent)).toHaveLength(0)
  }, 15000)

  it('restarts on the server, not in the browser, after the mentor confirms a block that came at start', async () => {
    let posts = 0
    const { sent } = routeServer({ create: () => (++posts === 1
      ? json(403, { error: 'Pravilo fakulteta.', reason: 'ACADEMIC_POLICY_BLOCK', capability: 'generate_large_sections', stance: 'banned', sourceFactId: 'fpzg-ai-2026', mentorUnlockable: true })
      : json(200, { runId: 'run-1', autopilot: true })) })
    const onPolicyBlock = vi.fn()
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, serverAutopilot: true, onPolicyBlock, onAccept: async () => true, onApplyPlan: async () => true })))
    act(() => result.current.setServerMode(true))
    act(() => result.current.start())
    await waitFor(() => expect(onPolicyBlock).toHaveBeenCalledTimes(1), { timeout: 8000 })
    act(() => result.current.resumeAfterPolicyUnlock())
    await waitFor(() => expect(result.current.serverRunId).toBe('run-1'))
    expect(posts).toBe(2)
    expect(chatDrafts(sent)).toHaveLength(0)
  }, 15000)

  /** Lanac runova: svaki POST stvara novi run iz poslanog rukopisa, uz preskocene sekcije, blokiran na drugom pisanju. */
  function routeChain() {
    const sent: Sent[] = []
    const created: Array<Record<string, unknown>> = []
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null
      sent.push({ url, method: init?.method ?? 'GET', body })
      if (url.startsWith('/api/chat')) return streamOf(PLAN)
      if (url.startsWith('/api/agent-runs?') && init?.method === 'POST') {
        created.push(body ?? {})
        return json(200, { runId: `run-${created.length}`, autopilot: true })
      }
      if (url.startsWith('/api/agent-runs?')) return json(200, { runs: [] })
      const match = /^\/api\/agent-runs\/run-(\d+)(\/)?/.exec(url)
      if (match && match[2]) return json(200, { runId: `run-${match[1]}`, status: 'cancelled' })
      if (match) {
        const request = created[Number(match[1]) - 1]
        const exclude = (request.autopilot as { excludeSectionIds?: string[] }).excludeSectionIds ?? []
        return json(200, serverRun(request.manuscript as ManuscriptV1, { runId: `run-${match[1]}`, status: 'blocked', blockAt: 1, policy: POLICY_FACT, exclude }))
      }
      return json(404, {})
    })
    const posts = () => sent.filter((call) => call.method === 'POST' && call.url.startsWith('/api/agent-runs?'))
    return { sent, posts }
  }

  it('keeps every section a previous run of the chain delivered out of later continuations', async () => {
    const { sent, posts } = routeChain()
    const onPolicyBlock = vi.fn()
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, serverAutopilot: true, onPolicyBlock, onAccept: async () => true, onApplyPlan: async () => true })))
    act(() => result.current.setServerMode(true))
    act(() => result.current.start())
    const rejectDelivered = async (runs: number) => {
      await waitFor(() => expect(onPolicyBlock).toHaveBeenCalledTimes(runs), { timeout: 8000 })
      await waitFor(() => expect(result.current.session.tasks.some((task) => task.kind === 'chapter' && task.status === 'needs_decision')).toBe(true))
      const delivered = result.current.session.tasks.find((task) => task.kind === 'chapter' && task.status === 'needs_decision')
      act(() => result.current.resumeAfterPolicyUnlock())
      act(() => result.current.reject(delivered?.id ?? ''))
      await waitFor(() => expect(posts()).toHaveLength(runs + 1))
      return delivered?.sectionId as string
    }
    const first = await rejectDelivered(1)
    expect(posts()[1].body?.autopilot).toMatchObject({ excludeSectionIds: [first] })
    const second = await rejectDelivered(2)
    expect(second).not.toBe(first)
    // Odbaceno poglavlje prvog runa ne smije se u trecem pisati (ni naplatiti) ponovno.
    expect((posts()[2].body?.autopilot as { excludeSectionIds: string[] }).excludeSectionIds.sort()).toEqual([first, second].sort())
    expect(chatDrafts(sent)).toHaveLength(0)
  }, 20000)

  it('freezes the manuscript with the chapters just accepted when the last decision starts the continuation', async () => {
    const { posts } = routeChain()
    const onPolicyBlock = vi.fn()
    const { result } = renderHook(() => {
      const [manuscript, setManuscript] = useState<ManuscriptV1>(fixed)
      return useApprovedPlan(useChatLiveWriting({
        manuscript, signedIn: true, serverAutopilot: true, onPolicyBlock,
        onApplyPlan: async (next) => { setManuscript(next); return true },
        onAccept: async (items) => {
          setManuscript((current) => ({ ...current, sections: current.sections.map((section) => {
            const item = items.find((entry) => entry.sectionId === section.id)
            return item ? { ...section, content: plainTextDocument(item.text) } : section
          }) }))
          return true
        },
      }))
    })
    act(() => result.current.setServerMode(true))
    act(() => result.current.start())
    await waitFor(() => expect(onPolicyBlock).toHaveBeenCalledTimes(1), { timeout: 8000 })
    await waitFor(() => expect(result.current.session.tasks.some((task) => task.kind === 'chapter' && task.status === 'needs_decision')).toBe(true))
    const delivered = result.current.session.tasks.find((task) => task.kind === 'chapter' && task.status === 'needs_decision')
    act(() => result.current.resumeAfterPolicyUnlock())
    await act(async () => { await result.current.accept(delivered?.id ?? '') })
    await waitFor(() => expect(posts()).toHaveLength(2))
    // Sazetak, pregled i izjava novog runa vide prihvaceno poglavlje, ne rukopis od prije prihvata.
    const frozen = posts()[1].body?.manuscript as ManuscriptV1
    const section = frozen.sections.find((item) => item.id === delivered?.sectionId)
    expect(section && countDocumentWords(section.content)).toBeGreaterThan(0)
  }, 20000)

  it('adopts the run the lost request started even when it already finished, instead of starting and charging another', async () => {
    let listing: 'down' | 'finished' = 'down'
    const { sent } = routeServer({ create: () => { throw new TypeError('Failed to fetch') } })
    const base = fetchMock.getMockImplementation()
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/agent-runs?') && (init?.method ?? 'GET') === 'GET') {
        sent.push({ url, method: 'GET', body: null })
        return listing === 'down' ? json(503, { error: 'Nedostupno.' }) : json(200, { runs: [{ run_id: 'run-1', status: 'completed', created_at: new Date().toISOString() }] })
      }
      if (url.startsWith('/api/agent-runs/run-1') && String(url).includes('flow=1')) return json(200, { ...serverRun(fixed, { status: 'completed' }), flow: 'autopilot' })
      return base?.(url, init)
    })
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, serverAutopilot: true, onAccept: async () => true, onApplyPlan: async () => true })))
    act(() => result.current.setServerMode(true))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.tasks.some((task) => task.status === 'error')).toBe(true), { timeout: 8000 })
    listing = 'finished'
    act(() => result.current.retry(result.current.session.tasks.find((task) => task.status === 'error')?.id ?? ''))
    await waitFor(() => expect(result.current.serverRunId).toBe('run-1'))
    expect(sent.filter((call) => call.method === 'POST' && call.url.startsWith('/api/agent-runs?'))).toHaveLength(1)
    expect(chatDrafts(sent)).toHaveLength(0)
  }, 15000)

  it('cancels the replacement run when the student stops while a retry after an uncertain start is creating it', async () => {
    let listing: 'down' | 'empty' = 'down'
    let posts = 0
    let release: (response: Response) => void = () => {}
    const { sent } = routeServer({ create: () => { throw new TypeError('Failed to fetch') } })
    const base = fetchMock.getMockImplementation()
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/agent-runs?') && init?.method === 'POST' && ++posts === 2) {
        sent.push({ url, method: 'POST', body: null })
        return new Promise<Response>((resolve) => { release = resolve })
      }
      if (url.startsWith('/api/agent-runs?') && (init?.method ?? 'GET') === 'GET') return listing === 'down' ? json(503, {}) : json(200, { runs: [] })
      if (url.startsWith('/api/agent-runs/run-2/cancel')) { sent.push({ url, method: 'POST', body: null }); return json(200, { runId: 'run-2', status: 'cancelled' }) }
      return base?.(url, init)
    })
    const { result } = renderHook(() => useApprovedPlan(useChatLiveWriting({ manuscript: fixed, signedIn: true, serverAutopilot: true, onAccept: async () => true, onApplyPlan: async () => true })))
    act(() => result.current.setServerMode(true))
    act(() => result.current.start())
    await waitFor(() => expect(result.current.session.tasks.some((task) => task.status === 'error')).toBe(true), { timeout: 8000 })
    listing = 'empty'
    act(() => result.current.retry(result.current.session.tasks.find((task) => task.status === 'error')?.id ?? ''))
    await waitFor(() => expect(posts).toBe(2))
    act(() => result.current.stop())
    await act(async () => { release(json(200, { runId: 'run-2', autopilot: true })); await new Promise((resolve) => setTimeout(resolve, 20)) })
    await waitFor(() => expect(sent.some((call) => call.url.startsWith('/api/agent-runs/run-2/cancel'))).toBe(true))
    expect(result.current.serverRunId).toBeNull()
    expect(chatDrafts(sent)).toHaveLength(0)
  }, 15000)
})
