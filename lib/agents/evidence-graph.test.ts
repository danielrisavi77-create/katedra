import { describe, expect, it } from 'vitest'

import { buildEvidenceGraph } from './evidence-graph'

describe('evidence graph', () => {
  it('distinguishes verified source identity from missing passage support', () => {
    const graph = buildEvidenceGraph({
      claims: [{ id: 'claim-1', text: 'Tvrdnja.', citationIds: ['source-1'] }],
      citations: [{ id: 'source-1', doi: '10.1234/example', verified: true, verification: {
        status: 'verified', method: 'crossref', checkedAt: '2026-08-16T10:00:00.000Z', evidenceUrl: 'https://api.crossref.org/works/10.1234%2Fexample', titleMatch: true, authorMatch: true, yearMatch: true,
      } }],
    }, { requireIndependentSourceVerification: true })

    expect(graph.status).toBe('needs_passage')
    expect(graph.claims[0]).toMatchObject({ claimId: 'claim-1', status: 'needs_passage' })
  })

  it('does not treat a URL identity flag as independent verification', () => {
    const graph = buildEvidenceGraph({
      claims: [{
        id: 'claim-1',
        text: 'Tvrdnja.',
        citationIds: ['source-1'],
        support: [{ citationId: 'source-1', quote: 'Kratak odlomak iz izvora.', locator: 'p. 4' }],
      }],
      citations: [{ id: 'source-1', url: 'https://example.test/source', verified: true, verification: {
        status: 'verified', method: 'url_fetch', checkedAt: '2026-08-16T10:00:00.000Z',
      } }],
    }, { requireIndependentSourceVerification: true })

    expect(graph.status).toBe('blocked')
    expect(graph.claims[0]).toMatchObject({ claimId: 'claim-1', status: 'blocked' })
    expect(graph.claims[0].support).toEqual([{ citationId: 'source-1', quote: 'Kratak odlomak iz izvora.', locator: 'p. 4' }])
  })

  it('does not treat incomplete Crossref provenance as independent verification', () => {
    const graph = buildEvidenceGraph({
      claims: [{ id: 'claim-1', text: 'Tvrdnja.', citationIds: ['source-1'] }],
      citations: [{ id: 'source-1', doi: '10.1234/example', verified: true, verification: {
        status: 'verified', method: 'crossref', checkedAt: '2026-08-16T10:00:00.000Z', evidenceUrl: 'https://api.crossref.org/works/10.1234%2Fexample',
      } }],
    }, { requireIndependentSourceVerification: true })

    expect(graph.status).toBe('blocked')
    expect(graph.claims[0]).toMatchObject({ claimId: 'claim-1', status: 'blocked' })
  })

  it('blocks support that points to a source outside the claim map', () => {
    const graph = buildEvidenceGraph({
      claims: [{
        id: 'claim-1',
        text: 'Tvrdnja.',
        citationIds: ['source-1'],
        support: [{ citationId: 'source-2', quote: 'Pogrešan izvor.' }],
      }],
      citations: [{ id: 'source-1', url: 'https://example.test/source', verified: true }],
    })

    expect(graph.status).toBe('blocked')
    expect(graph.claims[0]).toMatchObject({ claimId: 'claim-1', status: 'blocked' })
  })
})

it('requires identity and independent support for each cited source', () => {
  const citations = ['A','B'].map(id => ({ id, verified: true, url: 'https://example.test/' + id }))
  const passage = { citationId: 'B', quote: 'Citirani odlomak.', locator: 'str. 2',
    verification: { method: 'independent_gateway' as const, status: 'verified' as const, claimSupported: 'supported' as const, checkedAt: '2026-01-01' } }
  const claim = { id: 'c', text: 'Primjer.', citationIds: ['A','B'], support: [passage] }
  const check = () => buildEvidenceGraph({ claims: [claim], citations }, { requireIndependentPassageVerification: true }).status
  expect(check()).toBe('needs_passage')
  claim.support.push({ ...passage, citationId: 'A' })
  expect(check()).toBe('ready_for_review')
  citations[1].verified = false
  expect(check()).toBe('blocked')
})
