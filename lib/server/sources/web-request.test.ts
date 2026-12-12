// Ugovor zadatka source_web_search (/api/chat) i polja `web` u /api/sources/discover: provjera tijela, uloga, uputa.
import { describe, expect, it } from 'vitest'

import { WRITING_TASK_KINDS } from '../../manuscript/ai-task-contract'
import { roleForTask } from '../ai/model-router'
import { buildTaskMessages, capabilityForTask, parseWritingTaskRequest, taskOutputTokens } from '../writing-engine'
import { parseDiscoverRequest } from './request'
import { WEB_SEARCH_MAX_OUTPUT_TOKENS, WEB_SEARCH_TASK_LINE } from './web-search'

const manuscript = { title: 'Intergovernmentalizam i ZVSP', workType: 'd', sections: [{ id: 's1', title: '1. Uvod', kind: 'chapter', text: '' }], sources: [], meta: {} }
const body = (sourceScreen: unknown, kind = 'source_web_search') => ({ projectId: 'p1', task: { kind }, context: { manuscript, sourceScreen } })
const topic = { topic: 'Intergovernmentalizam i uloga država članica u ZVSP-u', researchQuestion: 'Kako?', concepts: ['intergovernmentalizam'], language: 'hr' }

describe('zadatak source_web_search', () => {
  it('je u ugovoru, uloga checks (Haiku), naplata kao kontekstualna pomoc', () => {
    expect(WRITING_TASK_KINDS).toContain('source_web_search')
    expect(roleForTask('source_web_search')).toBe('checks')
    expect(capabilityForTask('source_web_search')).toBe(capabilityForTask('source_screen'))
  })

  it('prihvaca temu, pitanje, pojmove i jezik; uputa nosi redak zadatka i ogradu, granica izlaza je fiksna', () => {
    const parsed = parseWritingTaskRequest(body(topic))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const ctx = { ...parsed.value, profile: null, overlay: null }
    const text = buildTaskMessages(parsed.value.task, ctx).map((m) => m.content).join('\n')
    expect(text).toContain(WEB_SEARCH_TASK_LINE)
    expect(text).toContain('Intergovernmentalizam i uloga država članica u ZVSP-u')
    expect(taskOutputTokens(parsed.value.task, ctx, { ceiling: 128_000 })).toBe(WEB_SEARCH_MAX_OUTPUT_TOKENS)
  })

  it.each([
    ['kandidati registra uz web pretragu', body({ ...topic, candidates: [{ id: 'doi:10.1/1', title: 'Naslov' }] })],
    ['neispravan jezik', body({ ...topic, language: 'hrvatski' })],
    ['jezik uz probir', body({ ...topic, language: 'hr', candidates: [{ id: 'doi:10.1/1', title: 'Naslov' }] }, 'source_screen')],
    ['bez teme', body(undefined)],
  ])('odbija: %s', (_name, raw) => {
    expect(parseWritingTaskRequest(raw).ok).toBe(false)
  })
})

describe('polje web u /api/sources/discover', () => {
  const base = { projectId: 'p1', topic: 'Intergovernmentalizam i ZVSP', discipline: 'drustvene', workType: 'd' }
  const hit = { url: 'https://hrcak.srce.hr/clanak/312345', title: 'Intergovernmentalizam i ZVSP', authors: ['Špehar, Hrvoje'], year: 2021, venue: null, doi: null, language: 'hr', type: 'clanak', why: 'okvir' }

  it('prihvaca pogotke i uklanja duplikat iste poveznice', () => {
    const parsed = parseDiscoverRequest({ ...base, web: [hit, { ...hit, url: 'http://hrcak.srce.hr/clanak/312345/' }] })
    expect(parsed.ok && parsed.value.web).toEqual([expect.objectContaining({ url: 'https://hrcak.srce.hr/clanak/312345' })])
  })

  it.each([
    ['ne-http poveznica', [{ ...hit, url: 'javascript:alert(1)' }]],
    ['ne-ASCII domena (homograf)', [{ ...hit, url: 'https://hrсak.srce.hr/clanak/1' }]],
    ['previse pogodaka', Array.from({ length: 13 }, (_, i) => ({ ...hit, url: `https://hrcak.srce.hr/clanak/${i}` }))],
    ['nije popis', { ...hit }],
  ])('odbija: %s', (_name, web) => {
    expect(parseDiscoverRequest({ ...base, web }).ok).toBe(false)
  })
})
