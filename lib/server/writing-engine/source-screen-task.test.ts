// Zadaci koraka izvora kroz /api/chat (source_concepts, source_screen): ugovor, provjera tijela, upute i granica izlaza.
import { describe, expect, it } from 'vitest'

import { WRITING_TASK_KINDS, WRITING_TASK_LIMITS as L } from '../../manuscript/ai-task-contract'
import { roleForTask } from '../ai/model-router'
import { SCREEN_DIRECT_LINE, screenMaxOutputTokens } from '../sources/screen-prompt'
import { buildTaskMessages, capabilityForTask, parseWritingTaskRequest, taskOutputTokens, type EngineContext } from './index'

const manuscript = { title: 'Intergovernmentalizam i ZVSP', workType: 'd', sections: [{ id: 's1', title: '1. Uvod', kind: 'chapter', text: '' }], sources: [], meta: {} }
const cand = (n: number, extra: Record<string, unknown> = {}) => ({ id: `doi:10.1/${n}`, title: `Naslov ${n}`, year: 2020, abstract: `Sažetak ${n}.`, ...extra })
const screen = (extra: Record<string, unknown> = {}) => ({ topic: 'Intergovernmentalizam i ZVSP nakon Lisabona', researchQuestion: 'Nadnacionalni akter ili okvir?', concepts: ['intergovernmentalizam'], candidates: [cand(1, { foundational: true, year: 1993 }), cand(2)], ...extra })
const body = (kind: string, sourceScreen: unknown) => ({ projectId: 'p1', task: { kind }, context: { manuscript, sourceScreen } })

function engine(kind: string, sourceScreen: unknown): { task: Parameters<typeof buildTaskMessages>[0]; ctx: EngineContext } {
  const parsed = parseWritingTaskRequest(body(kind, sourceScreen))
  if (parsed.ok === false) throw new Error(parsed.error)
  return { task: parsed.value.task, ctx: { ...parsed.value, profile: null, overlay: null } }
}

describe('ugovor zadataka koraka izvora', () => {
  it('obje vrste su u ugovoru, idu u ulogu checks (Haiku) i naplacuju se kao kontekstualna pomoc (kao provjera citata)', () => {
    for (const kind of ['source_concepts', 'source_screen'] as const) {
      expect(WRITING_TASK_KINDS).toContain(kind)
      expect(roleForTask(kind)).toBe('checks')
      expect(capabilityForTask(kind)).toBe(capabilityForTask('citation_check'))
    }
  })
})

describe('provjera tijela', () => {
  it('prihvaca valjan probir i cuva oznaku temeljnog djela', () => {
    const parsed = parseWritingTaskRequest(body('source_screen', screen()))
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(parsed.value.sourceScreen?.candidates?.[0]).toMatchObject({ id: 'doi:10.1/1', foundational: true, year: 1993 })
  })
  it.each([
    ['probir bez podataka', body('source_screen', undefined)],
    ['probir bez kandidata', body('source_screen', screen({ candidates: [] }))],
    ['dvaput isti id', body('source_screen', screen({ candidates: [cand(1), cand(1)] }))],
    ['tema kraca od 3 znaka', body('source_screen', screen({ topic: 'x' }))],
    ['prijedlog pojmova s kandidatima', body('source_concepts', screen())],
    ['podaci probira uz drugi zadatak', { projectId: 'p1', task: { kind: 'plan' }, context: { manuscript, sourceScreen: screen() } }],
    ['oznaka temeljnog djela koja nije boolean', body('source_screen', screen({ candidates: [cand(1, { foundational: 'da' })] }))],
  ])('odbija %s (400)', (_label, input) => {
    expect(parseWritingTaskRequest(input)).toMatchObject({ ok: false, status: 400 })
  })
  it('odbija previse kandidata i predug sazetak (413), ne reze tiho', () => {
    expect(parseWritingTaskRequest(body('source_screen', screen({ candidates: Array.from({ length: L.screenCandidates + 1 }, (_, i) => cand(i)) })))).toMatchObject({ ok: false, status: 413 })
    expect(parseWritingTaskRequest(body('source_screen', screen({ candidates: [cand(1, { abstract: 'x'.repeat(L.screenAbstractChars + 1) })] })))).toMatchObject({ ok: false, status: 413 })
  })
})

describe('upute i granica izlaza', () => {
  it('probir: upute gradi server, kandidati su ograda podataka, kriteriji iz specifikacije rada, temeljno djelo oznaceno', () => {
    const { task, ctx } = engine('source_screen', screen())
    const [message, ...rest] = buildTaskMessages(task, ctx)
    expect(rest).toEqual([])
    expect(message.content).toContain('<<<PODACI: kandidati (jedan JSON po retku)>>>')
    expect(message.content).toContain('"temeljno_djelo":true')
    expect(message.content).toContain('<<<PODACI: ukljuci>>>')
    expect(message.content).toMatch(/ISKLJUČIVO JSON-om oblika \{"ocjene"/)
    expect(taskOutputTokens(task, ctx, { ceiling: 64_000, base: 8_192 })).toBe(screenMaxOutputTokens(ctx.sourceScreen?.candidates ?? []))
  })
  it('probir 40 kandidata: granica nosi i najdulje izmjereno razmišljanje (12.800), a uputa traži izravne odluke', () => {
    const { task, ctx } = engine('source_screen', screen({ candidates: Array.from({ length: 40 }, (_, n) => cand(n + 1)) }))
    const message = buildTaskMessages(task, ctx)[0].content
    // Cijeli odgovori istog probira trošili su do 15.411 tokena; stara granica od 10.858 rezala ih je prije prve ocjene.
    expect(taskOutputTokens(task, ctx, { ceiling: 64_000, inputChars: 31_600 })).toBeGreaterThan(15_411)
    expect(message.indexOf(SCREEN_DIRECT_LINE)).toBeGreaterThan(-1)
    expect(message.indexOf(SCREEN_DIRECT_LINE)).toBeLessThan(message.indexOf('ISKLJUČIVO JSON-om'))
  })
  it('citiranost kandidata prolazi provjeru tijela do upute (Moravcsik 1993), a bez nje nema polja; neispravna vrijednost se odbija', () => {
    const { task, ctx } = engine('source_screen', screen({ candidates: [cand(1, { foundational: true, year: 1993, citedBy: 9000 }), cand(2)] }))
    const lines = buildTaskMessages(task, ctx)[0].content.split('\n')
    expect(lines.find((l) => l.includes('doi:10.1/1"'))).toContain('"citiranost":9000')
    expect(lines.find((l) => l.includes('doi:10.1/2"'))).not.toContain('citiranost')
    expect(parseWritingTaskRequest(body('source_screen', screen({ candidates: [cand(1, { citedBy: -3 })] }))).ok).toBe(false)
  })
  it('pojmovi: tema i pitanje kao ograda podataka; izlaz je malen', () => {
    const { task, ctx } = engine('source_concepts', { topic: 'Pravo na zaborav i zaštita osobnih podataka', researchQuestion: 'Kako se uravnotežuje?' })
    const [message] = buildTaskMessages(task, ctx)
    expect(message.content).toContain('<<<PODACI: tema>>>')
    expect(message.content).toContain('"pojmovi"')
    expect(taskOutputTokens(task, ctx, { ceiling: 64_000, base: 8_192 })).toBeLessThan(1_000)
  })
  it('negativna kontrola: granica izlaza nikad iznad najveceg izlaza modela lanca', () => {
    const { task, ctx } = engine('source_screen', screen({ candidates: Array.from({ length: L.screenCandidates }, (_, i) => cand(i)) }))
    expect(taskOutputTokens(task, ctx, { ceiling: 1_000, base: 8_192 })).toBe(1_000)
  })
})

describe('bibliografski podaci kandidata kroz zadatak probira', () => {
  const meta = { authors: 'Moravcsik', venue: 'JCMS', type: 'article', doi: true, language: 'en' }
  it('prolaze provjeru tijela do upute modelu (autori, izdanje, vrsta, doi, jezik)', () => {
    const { task, ctx } = engine('source_screen', screen({ candidates: [cand(1, meta), cand(2)] }))
    const lines = buildTaskMessages(task, ctx)[0].content.split('\n')
    expect(JSON.parse(lines.find((l) => l.includes('doi:10.1/1"'))!)).toMatchObject({ autori: 'Moravcsik', izdanje: 'JCMS', vrsta: 'članak', doi: true, jezik: 'en' })
    expect(JSON.parse(lines.find((l) => l.includes('doi:10.1/2"'))!)).toMatchObject({ autori: null, izdanje: null })
  })
  it('odbija predug zapis autora ili izdanja (413, ne reze tiho), nepoznatu vrstu, doi koji nije true i los jezik (400)', () => {
    expect(parseWritingTaskRequest(body('source_screen', screen({ candidates: [cand(1, { authors: 'x'.repeat(L.screenAuthorsChars + 1) })] })))).toMatchObject({ ok: false, status: 413 })
    expect(parseWritingTaskRequest(body('source_screen', screen({ candidates: [cand(1, { venue: 'x'.repeat(L.screenVenueChars + 1) })] })))).toMatchObject({ ok: false, status: 413 })
    for (const bad of [{ type: 'knjiga' }, { doi: false }, { doi: 'da' }, { language: 'hrv' }]) {
      expect(parseWritingTaskRequest(body('source_screen', screen({ candidates: [cand(1, bad)] }))), JSON.stringify(bad)).toMatchObject({ ok: false, status: 400 })
    }
    // Negativna kontrola: na samoj granici zahtjev prolazi.
    expect(parseWritingTaskRequest(body('source_screen', screen({ candidates: [cand(1, { authors: 'x'.repeat(L.screenAuthorsChars), venue: 'x'.repeat(L.screenVenueChars) })] }))).ok).toBe(true)
  })
})
