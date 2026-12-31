import { describe, expect, it } from 'vitest'

import { isWholePaper, type WholePaperV1 } from './whole-paper'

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
