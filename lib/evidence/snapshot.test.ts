import { describe, expect, it } from 'vitest'

import { WRITING_TASK_LIMITS } from '../manuscript/ai-task-contract'
import { evidenceForSection, looksLikeReferences, PLAN_SNAPSHOT_CHARS, planEvidence, plannedSourceIds, recordForSource, sectionEvidence, SNAPSHOT_PASSAGE_CHARS, SNAPSHOT_PER_SOURCE } from './snapshot'
import type { AutopilotPlan } from '../manuscript/autopilot'
import type { EvidenceSourceRecord } from './types'

function record(sourceId: string, texts: string[]): EvidenceSourceRecord {
  return {
    sourceId, fileName: `${sourceId}.pdf`, pageCount: texts.length, pageKind: 'printed', hints: {}, textChars: texts.join('').length, ingestedAt: '2026-12-11T00:00:00.000Z',
    passages: texts.map((text, index) => ({ id: `p${index}`, sourceId, pageLabel: String(index + 1), pageKind: 'printed', passage: 1, text, charStart: 0, charEnd: text.length })),
  }
}

const POP = 'Populism is a thin-centred ideology that considers society separated into the pure people and the corrupt elite.'

describe('evidence snapshot for a chapter (same path in the browser and the benchmark)', () => {
  it('ranks passages for the section and keeps the page locator', () => {
    const out = evidenceForSection({ records: [record('doi:a', ['Weather in spring is mild.', POP])], sourceIds: ['doi:a'], focus: { title: 'Populizam kao ideologija', text: 'populism elite' } })
    expect(out).toEqual([{ sourceId: 'doi:a', pageLabel: '2', pageKind: 'printed', passage: 1, text: POP }])
  })

  it('drops passages of sources that are not on the manuscript list (removed sources never reach the model)', () => {
    const records = [record('doi:a', [POP]), record('doi:b', [`${POP} Second.`])]
    expect(evidenceForSection({ records, sourceIds: ['doi:a'], focus: { title: 'populism' } }).map((p) => p.sourceId)).toEqual(['doi:a'])
    // Negativna kontrola: bez filtra (oba na popisu) prolaze oba izvora.
    expect(new Set(evidenceForSection({ records, sourceIds: ['doi:a', 'doi:b'], focus: { title: 'populism' } }).map((p) => p.sourceId))).toEqual(new Set(['doi:a', 'doi:b']))
  })

  it('caps passages per source and the request limits; long passages are clipped', () => {
    const many = Array.from({ length: 12 }, (_, i) => `Study ${i + 10} on populism. ${POP} ${Array.from({ length: 10 }, (_, k) => `In the group ${'abcdefghijkl'[i].repeat(5)}${'mnopqrstuv'[k].repeat(3)} the people and the elite are the two sides of populism.`).join(' ')}`)
    const out = evidenceForSection({ records: [record('doi:a', many), record('doi:b', many), record('doi:c', many)], sourceIds: ['doi:a', 'doi:b', 'doi:c'], focus: { title: 'populism' } })
    expect(out.every((p) => p.text.length <= SNAPSHOT_PASSAGE_CHARS)).toBe(true)
    expect(out.reduce((n, p) => n + p.text.length, 0)).toBeLessThanOrEqual(WRITING_TASK_LIMITS.evidenceChars)
    expect(out.length).toBeLessThanOrEqual(WRITING_TASK_LIMITS.evidencePassages)
    for (const id of ['doi:a', 'doi:b', 'doi:c']) expect(out.filter((p) => p.sourceId === id).length).toBeLessThanOrEqual(SNAPSHOT_PER_SOURCE)
    // Od granice ulaza od 60.000 znakova po izvoru ide pet odlomaka (prije tri), a granice zahtjeva ostaju gornji rub.
    expect(SNAPSHOT_PER_SOURCE).toBe(5)
    for (const id of ['doi:a', 'doi:b', 'doi:c']) expect(out.filter((p) => p.sourceId === id).length).toBe(SNAPSHOT_PER_SOURCE)
    // Negativna kontrola: s tri po izvoru isti ulaz daje manje građe.
    const legacy = evidenceForSection({ records: [record('doi:a', many), record('doi:b', many), record('doi:c', many)], sourceIds: ['doi:a', 'doi:b', 'doi:c'], focus: { title: 'populism' }, perSource: 3, maxChars: 12_000 })
    expect(legacy.length).toBeLessThan(out.length)
  })

  it('the best passage of each source comes first, so the server top keeps several sources', () => {
    const strong = (n: number) => `${POP} populism populism elite ${n}`
    const out = evidenceForSection({ records: [record('doi:a', [strong(1), strong(2), strong(3)]), record('doi:b', ['Populism is mentioned here only once, in passing, by the author.'])], sourceIds: ['doi:a', 'doi:b'], focus: { title: 'populism elite' } })
    expect(out.slice(0, 2).map((p) => p.sourceId)).toEqual(['doi:a', 'doi:b'])
    expect(out.map((p) => p.sourceId)).toEqual(['doi:a', 'doi:b', 'doi:a', 'doi:a'])
  })

  it('reference lists are not evidence', () => {
    const refs = 'Mudde, C. (2004). The populist zeitgeist. https://doi.org/10.1111/x Kaltwasser, C. (2017). Populism. https://doi.org/10.1093/y Laclau 2005; Canovan 1999; Taggart 2000.'
    expect(looksLikeReferences(refs)).toBe(true)
    expect(looksLikeReferences(POP)).toBe(false)
    expect(evidenceForSection({ records: [record('doi:a', [refs])], sourceIds: ['doi:a'], focus: { title: 'populism' } })).toEqual([])
  })

  it('a server record is filed under the manuscript source id', () => {
    const remapped = recordForSource(record('src_abc', [POP]), 'doi:10.1/x')
    expect(remapped.sourceId).toBe('doi:10.1/x')
    expect(remapped.passages.every((p) => p.sourceId === 'doi:10.1/x')).toBe(true)
  })
})

describe('planEvidence', () => {
  it('daje točno jedan kratki odlomak po izvoru, i kad se jezik izvora i naslova razlikuju', () => {
    const records = [record('a', [`${POP} ${POP} ${POP} ${POP}`, POP]), record('b', [POP]), record('uklonjen', [POP])]
    const out = planEvidence({ records, sourceIds: ['a', 'b'], workTitle: 'Nadzor zaposlenika na radu' })
    expect(out.map((item) => item.sourceId)).toEqual(['a', 'b'])
    expect(out.every((item) => item.text.length <= PLAN_SNAPSHOT_CHARS + 1)).toBe(true)
    // Negativna kontrola: izbor po poglavlju bez zajedničke riječi ne vraća ništa, pa bi plan izgubio oznaku punog teksta.
    expect(evidenceForSection({ records, sourceIds: ['a', 'b'], focus: { title: 'Nadzor zaposlenika na radu' } })).toEqual([])
  })
})

// Test engina 2026-12-21 (pravo): poglavlje "Analiza sudske prakse" nije dobilo nijedan odlomak o presudama iz naslova
// svojih potpoglavlja, jer je upit bio naslov poglavlja i upiti pretrage, a pet mjesta po izvoru uzeli su opći odlomci.
describe('poglavlje s potpoglavljima bira građu po potpoglavlju', () => {
  const general = (n: number) => `Employee monitoring and data protection of employees at work, employee monitoring in general, with a longer remark about ordinary practice in companies, number ${n}.`
  const RIBALDA = 'In López Ribalda covert cameras in a supermarket were accepted because of serious thefts.'
  const BARBULESCU = 'In Barbulescu v. Romania the Grand Chamber listed the factors for the monitoring of messages.'
  const records = [record('jak', [...Array.from({ length: 20 }, (_, i) => general(i)), BARBULESCU]), record('slab', [...Array.from({ length: 8 }, (_, i) => general(i + 50)), RIBALDA])]
  const section = { id: 's4', title: 'Analiza sudske prakse', kind: 'chapter' as const }
  const plan = (subchapters: unknown) => ({
    thesis: 't', question: '', perspectives: [], visuals: [], origin: 'ai',
    chapters: [{ title: section.title, role: 'analiza', kind: 'chapter', pages: 5, content: 'Analiza predmeta.', visuals: [], sectionId: 's4', sources: ['I1', 'I2'], subchapters }],
  }) as unknown as AutopilotPlan
  const subs = [{ title: 'Predmet Bărbulescu protiv Rumunjske', words: 1200, content: 'Mjerila.', sources: ['I1'] }, { title: 'Predmet López Ribalda', words: 1100, content: 'Prikriveno snimanje.', sources: ['I2'] }]
  const run = (subchapters: unknown) => sectionEvidence({ records, sourceIds: ['jak', 'slab'], section, plan: plan(subchapters), queries: ['employee monitoring data protection employees'] })

  it('presude iz naslova potpoglavlja stižu, svaka iz svojeg planiranog izvora', () => {
    const texts = run(subs).map((item) => item.text)
    expect(texts).toContain(BARBULESCU)
    expect(texts).toContain(RIBALDA)
    // Negativna kontrola: isto poglavlje bez potpoglavlja u planu dobiva samo opće odlomke.
    const without = run(undefined).map((item) => item.text)
    expect(without).not.toContain(BARBULESCU)
    expect(without).not.toContain(RIBALDA)
  })

  it('jedan izvor ne troši cijeli proračun, a granice zahtjeva vrijede', () => {
    const out = run(subs)
    expect(out.filter((item) => item.sourceId === 'jak').length).toBeLessThanOrEqual(10)
    expect(out.filter((item) => item.sourceId === 'slab').length).toBeGreaterThanOrEqual(1)
    const small = evidenceForSection({ records, sourceIds: ['jak', 'slab'], focus: { title: section.title }, maxPassages: 4, planned: ['jak', 'slab'], parts: subs.map((sub, index) => ({ title: sub.title, planned: [['jak', 'slab'][index]] })) })
    expect(small).toHaveLength(4)
    expect(small.map((item) => item.text)).toEqual(expect.arrayContaining([BARBULESCU, RIBALDA]))
  })

  it('ključevi plana vode na izvor redom popisa', () => {
    expect(plannedSourceIds(['I2', '[I1]', 'I2', 'doi:x'], ['jak', 'slab'])).toEqual(['slab', 'jak', 'doi:x'])
  })
})
