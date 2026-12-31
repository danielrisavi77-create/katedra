import { expect, it } from 'vitest'
import { missingReviews } from './passage-audit'

it('ne prenosi pregled između izvora ili izmijenjenih odlomaka', () => {
  const line = { p: 2, text: 'Nova tvrdnja', ids: ['a', 'b'], unmatched: [] }
  const a = { p: 2, id: 'a', text: line.text, note: 'Uže od tvrdnje', locator: '12' }
  const b = { ...a, id: 'b' }
  expect(missingReviews([line], [a, { ...b, text: 'Stara tvrdnja' }, { ...b, locator: '' }])).toEqual([{ p: 2, id: 'b' }])
  expect(missingReviews([line], [a, b])).toEqual([])
})

import { createHash } from 'node:crypto'
import { reviewQueue } from './passage-audit'

it('veže izvadak uz dokument i ne prihvaća tuđu ili zastarjelu potporu', () => {
  const hash = (text: string) => createHash('sha256').update(text).digest('hex')
  const line = { p: 2, text: 'Nova tvrdnja', ids: ['a', 'b'], unmatched: [] }
  const doc = { text: 'Taj odlomak', sha256: hash('pdf'), textSha256: hash('Taj odlomak') }
  const docs = new Map([['a', doc], ['b', { ...doc, sha256: hash('drugi') }]])
  const row = { p: 2, id: 'a', paragraphHash: hash(line.text), sha256: doc.sha256,
    excerpt: 'Taj odlomak', locator: '1', status: 'located' as const, inference: { label: 'entailment' } }
  const [r] = reviewQueue([line], [row, { ...row, id: 'b' }], docs)
  expect(r.claim.citationIds).toEqual(['a', 'b'])
  expect(r.claim.support).toEqual([{ citationId: 'a', quote: row.excerpt, locator: '1' }])
  expect(r.flags).toContain('missing_or_stale')
  expect(r.requiresIndependentReview).toBe(true)
  for (const invalid of [{ ...row, excerpt: 'izmišljeno' }, { ...row, paragraphHash: hash('staro') }]) {
    expect(reviewQueue([line], [invalid], docs)[0].claim.support).toEqual([])
  }
  expect(reviewQueue([line], [row, row], docs)[0].claim.support).toEqual([])
})

it('razdvaja signal jednog modela od slaganja i nikad ne pretvara procjenu u odluku', () => {
  const hash = (text: string) => createHash('sha256').update(text).digest('hex')
  const line = {p: 1, text: 'Primjer', ids: ['s'], unmatched: []}
  const doc = {text:'Dokaz', sha256: hash('html'), textSha256:hash('Dokaz')}
  const check = {p:1,id:'s',paragraphHash:hash(line.text), sha256:doc.sha256, excerpt:doc.text,
    locator:'1',status:'review' as const, inference:{label:'neutral'}, secondInference:{label:'contradiction'},
    triage:{label:'priority_review',semantic_verified:false as const}}
  const docs = new Map([['s',doc]])
  const [single] = reviewQueue([line],[check],docs)
  expect(single.flags).toContain('inspect_context')
  expect(single.flags).toContain('priority_review')
  expect(single.flags).not.toContain('possible_contradiction')
  const [both] = reviewQueue([line],[{...check,inference:check.secondInference}],docs)
  expect(both.flags).toContain('possible_contradiction')
  expect(both.requiresIndependentReview).toBe(true)
  expect(both.claim.support?.[0].verification).toBeUndefined()
})

it('drži trag bez lokatora odvojeno čak i ako se naknadno upiše broj stranice', () => {
  const hash = (s: string) => createHash('sha256').update(s).digest('hex')
  const line = { p: 2, text: 'Tvrdnja', ids: ['a'], unmatched: [] }
  const doc = { text: 'Ulomak', sha256: hash('pdf'), textSha256: hash('Ulomak') }
  const row = { p: 2, id: 'a', paragraphHash: hash(line.text), sha256: doc.sha256, reasons: ['unlocated_search'],
    excerpt: doc.text, excerptHash: doc.textSha256, locator: '1', status: 'review' as const, inference: { label: 'entailment' } }
  const [result] = reviewQueue([line], [row], new Map([['a', doc]]))
  expect(result.searchLeadIds).toEqual(['a'])
  expect(result.claim.support).toEqual([])
})
