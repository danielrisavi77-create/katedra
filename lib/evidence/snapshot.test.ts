import { describe, expect, it } from 'vitest'

import { WRITING_TASK_LIMITS } from '../manuscript/ai-task-contract'
import { evidenceForSection, looksLikeReferences, PLAN_SNAPSHOT_CHARS, planEvidence, recordForSource, SNAPSHOT_PASSAGE_CHARS, SNAPSHOT_PER_SOURCE } from './snapshot'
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
    const many = Array.from({ length: 12 }, (_, i) => `${POP} ${'populism elite people '.repeat(60)} ${i}`)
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
    const out = evidenceForSection({ records: [record('doi:a', [strong(1), strong(2), strong(3)]), record('doi:b', ['populism once.'])], sourceIds: ['doi:a', 'doi:b'], focus: { title: 'populism elite' } })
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
