import { describe, expect, it } from 'vitest'

import { screenedSource, TEST_BINDING, TEST_SCREENING_KEY } from '../server/sources/__fixtures__/signed-screen'
import { admitSources } from '../server/sources/verdict-token'
import { parseWritingTaskRequest } from '../server/writing-engine/request'
import { aiTaskRequest, manuscriptForAi } from './ai-task-client'
import { validateManuscriptBackup } from './backup-validation'
import { createTextDeltaParser } from './client-sse'
import { createManuscript } from './model'
import { parseVerdictFrame, screeningState, sourcesForAi, topicKey, VERDICT_FRAME_TYPE, withOverride } from './source-verdict'
import type { ManuscriptSourceV1, ManuscriptV1 } from './types'

const TITLE = 'Populizam u izbornoj kampanji'
const registry: ManuscriptSourceV1 = { id: 'doi:10.1000/r1', title: 'Populizam i mediji', year: '2018', origin: 'registry', verified: false }
const mine: ManuscriptSourceV1 = { id: 'source-moj', title: 'Moj intervju', origin: 'student', verified: false }
const justification = 'Intervju je primarni izvor o retorici kandidata koju rad analizira.'
const work = (sources: ManuscriptSourceV1[], title = TITLE): ManuscriptV1 => ({ ...createManuscript({ projectId: TEST_BINDING.projectId, title, workType: 'd' }), sources })

describe('stanje izvora za temu rada', () => {
  it('"da" za temu se koristi; bez presude, druga tema i "ne" bez obrazloženja ne', () => {
    const admitted = screenedSource(registry, TITLE)
    const blocked = screenedSource(mine, TITLE, 'no')
    const kept = withOverride(blocked, justification, '2026-12-12') as ManuscriptSourceV1
    const manuscript = work([admitted, blocked, kept && { ...kept, id: 'source-drugi' }, { ...mine, id: 'source-novi' }])
    expect(manuscript.sources.map((source) => screeningState(source, TITLE))).toEqual(['admitted', 'blocked', 'override', 'unscreened'])
    expect(sourcesForAi(manuscript).map((source) => source.id)).toEqual(['doi:10.1000/r1', 'source-drugi'])
    expect(screeningState(admitted, 'Migracije i tržište rada')).toBe('unscreened')
  })

  it('obrazloženje vrijedi samo za studentov izvor bez "da" i bar minimalne duljine', () => {
    expect(withOverride(screenedSource(registry, TITLE, 'no'), justification, 'x')).toBeNull()
    expect(withOverride(screenedSource(mine, TITLE, 'yes'), justification, 'x')).toBeNull()
    expect(withOverride(screenedSource(mine, TITLE, 'no'), 'Treba mi.', 'x')).toBeNull()
    expect(withOverride(mine, justification, 'x')).toBeNull()
  })
})

describe('zahtjev za /api/chat nosi samo izvore koje Katedra smije koristiti', () => {
  it('neprovjereni i blokirani izvori i njihovi odlomci ne idu; token i obrazloženje idu, prikazna polja ne', () => {
    const admitted = screenedSource(registry, TITLE)
    const kept = withOverride(screenedSource(mine, TITLE, 'no'), justification, 'x') as ManuscriptSourceV1
    const manuscript = work([admitted, { ...mine, id: 'source-novi' }, kept])
    const body = aiTaskRequest(manuscript, { kind: 'chapter_draft', sectionId: manuscript.sections[1].id }, {
      evidence: [
        { sourceId: 'doi:10.1000/r1', pageLabel: '1', pageKind: 'printed', passage: 1, text: 'Dopušteno.' },
        { sourceId: 'source-novi', pageLabel: '1', pageKind: 'printed', passage: 1, text: 'Neprovjereno.' },
      ],
    })
    expect(body.context.manuscript.sources.map((source) => source.id)).toEqual(['doi:10.1000/r1', 'source-moj'])
    expect(body.context.manuscript.sources[0].screening).toEqual({ token: admitted.screening!.token })
    expect(body.context.manuscript.sources[1].screening).toEqual({ token: kept.screening!.token, override: justification })
    expect(body.context.evidence?.map((passage) => passage.sourceId)).toEqual(['doi:10.1000/r1'])
    // Server iz istog tijela provjerava potpis i prihvaća (isti korisnik, projekt, tema).
    const parsed = parseWritingTaskRequest(body)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(admitSources(parsed.value.manuscript, TEST_BINDING, TEST_SCREENING_KEY)).toMatchObject({ ok: true, overrides: [{ id: 'source-moj', justification }] })
    // Negativna kontrola: bez filtra isti rukopis server odbija (neprovjeren izvor).
    const raw = parseWritingTaskRequest({ ...body, context: { ...body.context, manuscript: { ...body.context.manuscript, sources: [...body.context.manuscript.sources, { id: 'source-novi', title: 'Moj intervju', verified: false }] } } })
    if (raw.ok) expect(admitSources(raw.value.manuscript, TEST_BINDING, TEST_SCREENING_KEY)).toMatchObject({ ok: false, refused: [{ id: 'source-novi', code: 'unscreened' }] })
  })

  it('rukopis bez ijednog neprovjerenog izvora ostaje isti objekt', () => {
    const manuscript = work([screenedSource(registry, TITLE)])
    expect(manuscriptForAi(manuscript)).toBe(manuscript)
  })
})

describe('pohrana i stari snimci', () => {
  it('stari rukopis bez presuda je valjan; valjana presuda ostaje; oštećena ispada (izvor postaje neprovjeren), rukopis se otvara', () => {
    const good = screenedSource({ ...registry, id: 'doi:10.1000/r2' }, TITLE)
    const manuscript = work([registry, good, { ...mine, screening: { token: 'nije-token', verdict: 'yes', reason: '', topicKey: topicKey(TITLE), at: '' } } as ManuscriptSourceV1])
    const result = validateManuscriptBackup(manuscript, manuscript.projectId)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.sources[0]).not.toHaveProperty('screening')
    expect(result.value.sources[1].screening).toEqual(good.screening)
    expect(result.value.sources[2]).not.toHaveProperty('screening')
    expect(result.value.sources.map((source) => screeningState(source, TITLE))).toEqual(['unscreened', 'admitted', 'unscreened'])
  })
})

describe('okvir presuda u SSE odgovoru', () => {
  it('parser teksta predaje okvir presuda, a tekst ostaje isti', () => {
    const events: unknown[] = []
    const parser = createTextDeltaParser((event) => events.push(event))
    const frame = { type: VERDICT_FRAME_TYPE, topicKey: 'k', model: 'm', at: 't', verdicts: [{ id: 'a', verdict: 'yes', reason: 'razlog dovoljno dug', token: 'ks1.e30.AAAA' }, { id: 'b', verdict: 'da', reason: '', token: 'ks1.x.y' }, { id: 'c', verdict: 'no', reason: '', token: 'lažni' }] }
    const text = parser.push(`data: {"type":"content_block_delta","delta":{"text":"{}"}}\n\nevent: x\ndata: ${JSON.stringify(frame)}\n\n`)
    expect(text).toBe('{}')
    expect(parseVerdictFrame(events[0])?.verdicts.map((row) => row.id)).toEqual(['a'])
    // Negativna kontrola: okvir koji nije od rute (provider) ne prolazi.
    expect(parseVerdictFrame({ type: 'content_block_delta' })).toBeNull()
  })
})
