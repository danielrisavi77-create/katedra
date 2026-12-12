import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { isMislabelledBook, MISLABEL_MIN_CITED, normalizeOpenAlexWork } from './connectors/openalex'

const NOW = new Date('2026-12-12T10:00:00Z')
type Work = Parameters<typeof normalizeOpenAlexWork>[0]
const recorded = JSON.parse(readFileSync(path.join(__dirname, '__fixtures__', 'openalex-book-review-mislabel.json'), 'utf8')) as { results: Work[] }
const byId = (id: string) => recorded.results.find((w) => w.id === `https://openalex.org/${id}`)!

describe('knjiga koju OpenAlex vodi kao prikaz knjige (snimljeni zapisi, Moravcsik "The Choice for Europe")', () => {
  it('zapis s 648 citata, bez oznake prikaza i bez imena autora na pocetku naslova je knjiga; DOI prikaza se ne preuzima', () => {
    const work = byId('W2060433779')
    expect(isMislabelledBook(work)).toBe(true)
    const c = normalizeOpenAlexWork(work, NOW)!
    expect(c).toMatchObject({ type: 'book', doi: null, venue: null, peerReviewed: false, citedBy: 648, id: 'openalex:W2060433779' })
    expect(c.authors[0].family).toBe('Moravcsik')
    expect(c.registryNote).toContain('prikaz knjige')
  })
  it('negativna kontrola: pravi prikazi iste knjige ostaju prikazi (ime autora na pocetku, "review", malo citata)', () => {
    for (const id of ['W2807743427', 'W2100981798', 'W2475961034', 'W2313681318']) {
      expect(isMislabelledBook(byId(id))).toBe(false)
      expect(normalizeOpenAlexWork(byId(id), NOW)?.type).not.toBe('book')
    }
    // Prikaz s naslovom knjige ali ispod praga citiranosti (APSR, 5 citata) nije knjiga.
    expect(byId('W2475961034').cited_by_count).toBeLessThan(MISLABEL_MIN_CITED)
    // Clanak nikad nije "prikaz koji je knjiga", koliko god bio citiran.
    expect(isMislabelledBook({ ...byId('W2060433779'), type: 'article' })).toBe(false)
  })
})
