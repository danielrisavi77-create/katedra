import { describe, expect, it } from 'vitest'

import type { ManuscriptSourceV1 } from './types'
import { isWholePaper, paperSources, withPaperSources, type WholePaperV1 } from './whole-paper'

const paper = (over: Partial<Record<keyof WholePaperV1, unknown>> = {}) => ({
  schemaVersion: 1, provider: 'anthropic', status: 'checked', texts: [{ sectionId: 's', text: 'Tekst.' }], sourceIds: ['a'],
  sources: [{ id: 'a', title: 'Djelo', origin: 'registry', verified: false }],
  changes: [{ before: 'a', after: 'b', why: 'c' }], unchecked: [{ place: '', reason: 'r' }], ...over,
})

describe('zapis cijelog rada', () => {
  it('prima valjan zapis', () => { expect(isWholePaper(paper())).toBe(true) })

  it.each([
    ['nepoznat status', { status: 'gotovo' }],
    ['bez pružatelja', { provider: '' }],
    ['prazan tekst poglavlja', { texts: [{ sectionId: 's', text: ' ' }] }],
    ['izvor koji se predstavlja kao provjeren', { sources: [{ id: 'a', title: 'Djelo', origin: 'registry', verified: true }] }],
    ['izvor s tuđom presudom', { sources: [{ id: 'a', title: 'Djelo', origin: 'registry', verified: false, screening: {} }] }],
    ['promjena bez razloga', { changes: [{ before: 'a', after: 'b' }] }],
  ])('odbija: %s', (_name, over) => { expect(isWholePaper(paper(over))).toBe(false) })
})

describe('literatura cijelog rada u rukopisu', () => {
  const screening = { token: 'ks1.a.b', verdict: 'yes' as const, reason: 'O temi.', topicKey: 'k', at: '2026-12-31T00:00:00.000Z' }
  const own: ManuscriptSourceV1 = { id: 'moj', title: 'Turizam', authors: 'Horvat, Ana', year: '2020', notes: 'Moja bilješka', verified: true, screening }
  const other: ManuscriptSourceV1 = { id: 'drugi', title: 'Drugo djelo', verified: false }
  const found = (over: Partial<ManuscriptSourceV1>): ManuscriptSourceV1 => ({ id: 'web:a.hr:1', title: 'Novo djelo', origin: 'registry', verified: false, ...over })

  it('novo djelo dolazi na kraj bez presude, a ponovna primjena ga ne udvostručuje', () => {
    const once = withPaperSources([own, other], { sources: [found({})] })
    expect(once).toEqual([own, other, found({})])
    expect(withPaperSources(once, { sources: [found({})] })).toEqual(once)
  })

  it('ispravak mijenja samo podatke djela; porijeklo i bilješka ostaju studentovi', () => {
    const [next] = withPaperSources([own], { sources: [found({ id: 'moj', title: 'Turizam', year: '2020', authors: 'Horvat, Anamarija', place: 'Zagreb' })] })
    expect(next).toEqual({ ...own, authors: 'Horvat, Anamarija', place: 'Zagreb', verified: false })
    expect(withPaperSources([own], { sources: [found({ id: 'moj', title: 'Turizam', bookEditors: 'Perić, Iva', publisher: 'Naklada' })] })[0]).toMatchObject({ bookEditors: 'Perić, Iva', publisher: 'Naklada' })
  })

  it('ispravljena godina poništava presudu jer potpis za nju ne vrijedi', () => {
    const [next] = withPaperSources([own], { sources: [found({ id: 'moj', title: 'Turizam', year: '2021' })] })
    expect(next).toMatchObject({ year: '2021', authors: 'Horvat, Ana' })
    expect(next.screening).toBeUndefined()
  })

  it('literatura rada čuva redoslijed upisa i ispravljene podatke', () => {
    const fixed = found({ id: 'moj', title: 'Turizam', year: '2021' })
    expect(paperSources({ sources: [own, other] }, { sourceIds: ['web:a.hr:1', 'moj', 'nema'], sources: [found({}), fixed] })).toEqual([found({}), fixed])
  })
})
