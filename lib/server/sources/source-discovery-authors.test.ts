// Imena iz registra ulaze u rukopis normalizirana (titule van, prezime ispred imena); datum dohvata nosi izvor.
import { describe, expect, it } from 'vitest'

import { candidateToManuscriptSource, type SourceCandidate } from './types'

const candidate = (authors: SourceCandidate['authors']): SourceCandidate => ({
  id: 'x', title: 'T', authors, year: 2026, venue: null, type: 'article', doi: null, url: 'https://e.org/x', oaPdfUrl: null,
  abstract: null, language: null, citedBy: null, provider: ['openalex'], peerReviewed: true, retrievedAt: '2026-12-11T00:00:00.000Z',
})

describe('candidateToManuscriptSource i imena autora', () => {
  it('"Javed Iqbal", "Dr. Fouzia Naz" postaju "Prezime, Ime" bez titule, a retrievedAt se prenosi', () => {
    const source = candidateToManuscriptSource(candidate([{ family: 'Javed Iqbal', given: '' }, { family: 'Dr. Fouzia Naz', given: '' }, { family: 'Matthes', given: 'Jörg' }]))
    expect(source.authors).toBe('Iqbal, Javed; Naz, Fouzia; Matthes, Jörg')
    expect(source.retrievedAt).toBe('2026-12-11T00:00:00.000Z')
  })
})
