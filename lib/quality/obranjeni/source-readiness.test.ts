import { it, expect } from 'vitest'
import { reviewQueue } from './passage-audit'
import { sourceReadiness } from './source-readiness'
it('does not count a registered DOI, an unbound lead or a conflicting document as sufficient', () => {
  const q = reviewQueue([{ p: 1, ids: ['a'], text: 'Claim', unmatched: [] }], [], new Map())
  const id = { id: 'a', registryVerified: true, agreed: true }
  expect(sourceReadiness([id], q).eligible).toBe(0)
  const doc = { ...id, documentAudit: { status: 'verified' }, packageIdentity: { status: 'verified' } }
  expect(sourceReadiness([doc], q).eligible).toBe(0)
  q[0].claim.support?.push({ citationId: 'a', locator: '1', quote: 'body' })
  expect(sourceReadiness([doc], q).eligible).toBe(1)
  expect(sourceReadiness([{ ...doc, packageIdentity: { status: 'conflict' } }], q).eligible).toBe(0)
})
