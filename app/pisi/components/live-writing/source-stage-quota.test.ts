import { afterEach, describe, expect, it, vi } from 'vitest'

import { createMemoryEvidenceStore } from '../../../../lib/evidence/store'
import type { SourceScreenSnapshot } from '../../../../lib/manuscript/ai-task-contract'
import { createManuscript } from '../../../../lib/manuscript/model'
import { foundSources, proposedConceptCache, quotaShortfalls, type SourceCandidate } from '../../../../lib/manuscript/source-discovery'
import { signedScreen } from '../../../../lib/server/sources/__fixtures__/signed-screen'
import { runSourceStage } from './source-stage'

const c = (n: number, type: SourceCandidate['type'] = 'article'): SourceCandidate => ({
  id: `doi:10.1000/q${n}`, title: `Izvor ${n}`, authors: [{ family: 'Horvat', given: 'Ana' }], year: 2020, venue: 'V', type, doi: `10.1000/q${n}`, url: null,
  oaPdfUrl: null, abstract: null, language: 'hr', citedBy: 1, provider: ['openalex'], peerReviewed: true, retrievedAt: '',
})
const screenAll = signedScreen(async (snapshot: SourceScreenSnapshot) => JSON.stringify({ ocjene: (snapshot.candidates ?? []).map((item) => ({ id: item.id, ocjena: 'da', razlog: 'teorijski okvir: tema rada' })) }))
const model = { proposeConcepts: async () => '{"pojmovi":[]}', screenSources: screenAll, updateSources: async () => true }

afterEach(() => { foundSources.resetForTests(); proposedConceptCache.resetForTests() })

function run(quotas: unknown, candidates = [c(1), c(2, 'legal')]) {
  const fetchImpl = vi.fn(async (url: string) => url === '/api/sources/discover'
    ? new Response(JSON.stringify({ candidates, queries: [], warnings: ['Kvote izvora nisu ispunjene: brojke nad kandidatima.', 'Pretraga knjiga nije vratila nijednu knjigu.'], minSources: 1, quotas }), { status: 200 })
    : new Response(JSON.stringify({ results: [] }), { status: 200 })) as unknown as typeof fetch
  const controller = new AbortController()
  const manuscript = createManuscript({ projectId: 'q1', title: 'Tema rada', workType: 'd' })
  return { controller, result: runSourceStage({ manuscript, plan: null, signal: controller.signal, graceMs: 0, setActivity: () => {}, addSources: async () => true, evidenceStore: createMemoryEvidenceStore(), fetchImpl, ...model }) }
}
const line = (needed: number) => ({ need: needed, have: 0 })
const awaiting = () => vi.waitFor(() => expect(foundSources.get('q1').awaitingQuota).toBe(true))

describe('kvote izvora u koraku izvora', () => {
  it('omjer struke samo upozorava: korak ide dalje, s brojkama nad izvorima rada', async () => {
    const result = await run({ profileBooks: null, books: line(2), primary: line(4), reviewed: null }).result
    expect(result.kind).toBe('ok')
    expect(result.kind === 'ok' && result.note).toContain('knjige 0 od 2; službeni i primarni izvori 1 od 4')
    // Poslužiteljeve brojke nad kandidatima ne ponavljaju se; ostala upozorenja stižu do studenta.
    expect(foundSources.get('q1').warnings).toEqual(['Pretraga knjiga nije vratila nijednu knjigu.'])
  })

  it('negativna kontrola: ispunjene kvote nemaju napomene ni čekanja', async () => {
    const result = await run({ profileBooks: line(1), books: line(1), primary: line(1), reviewed: null }, [c(1, 'book'), c(2, 'legal')]).result
    expect(result.kind === 'ok' && result.note).not.toContain('Manjak')
  })

  it('pravilo profila čeka studentovu odluku: svjesni nastavak prolazi', async () => {
    const { result } = run({ profileBooks: line(3), books: line(3), primary: line(0), reviewed: null })
    await awaiting()
    foundSources.answerQuota('q1', true)
    const done = await result
    expect(done.kind).toBe('ok')
    expect(done.kind === 'ok' && done.note).toContain('knjige 0 od 3 (pravilo profila)')
    expect(done.kind === 'ok' && done.note).toContain('svjesno')
    expect(foundSources.get('q1').awaitingQuota).toBe(false)
  })

  it('pravilo profila: stani zaustavlja prije plana, prekid ne ostavlja čekanje', async () => {
    const quotas = { profileBooks: line(3), books: line(3), primary: line(0), reviewed: null }
    const stopped = run(quotas)
    await awaiting()
    foundSources.answerQuota('q1', false)
    const outcome = await stopped.result
    expect(outcome.kind).toBe('pause')
    expect(outcome.kind === 'pause' && outcome.message).toContain('knjige 0 od 3')
    foundSources.resetForTests()
    const aborted = run(quotas)
    await awaiting()
    aborted.controller.abort()
    expect((await aborted.result).kind).toBe('aborted')
  })

  it('recenziranost se mjeri samo kad je poznata za svaki izvor', () => {
    const needs = { profileBooks: 0, books: 0, primary: 0, halfReviewed: true }
    const sources = [{ id: 'a' }, { id: 'b' }]
    expect(quotaShortfalls(needs, sources, new Map([['a', false], ['b', false]]))).toMatchObject([{ id: 'reviewed', have: 0, need: 1 }])
    expect(quotaShortfalls(needs, sources, new Map([['a', false]]))).toEqual([])
  })
})
