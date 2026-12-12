import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { classicReason, findClassics } from './classics'
import { topicConcepts } from './concepts'
import { testClient } from './testing'

const NOW = new Date('2026-12-12T10:00:00Z')
const fx = (name: string) => JSON.parse(readFileSync(path.join(__dirname, '__fixtures__', name), 'utf8'))
const concepts = topicConcepts('Koliko teorije intergovernmentalizma objašnjavaju zajedničku vanjsku i sigurnosnu politiku EU nakon Lisabonskog ugovora')
// Lazni radovi uz snimljene: "Intergovernmental Panel" nije pojam teme, recenzija knjige nije rad.
const ipcc = { id: 'https://openalex.org/W1', title: 'Intergovernmental Panel on Climate Change report', publication_year: 2014, type: 'report', cited_by_count: 99999, authorships: [], referenced_works: [] }
const review = { id: 'https://openalex.org/W2', title: 'Review: The New Intergovernmentalism', publication_year: 2016, type: 'book-review', cited_by_count: 5000, authorships: [], referenced_works: [] }

function client(log: Array<{ url: string }>) {
  const seeds = fx('openalex-classics-seeds.json')
  return testClient([
    { match: /filter=title_and_abstract\.search\.exact/, body: { results: [ipcc, review, ...seeds.results] } },
    { match: /filter=openalex%3A/, body: fx('openalex-classics-refs.json') },
  ], {}, log as never)
}

describe('temeljni radovi (snimljeni OpenAlex odgovori)', () => {
  it('najcitiraniji s pojmom u naslovu i zajednicko citiranje: Moravcsik 1993, Bickerton i dr. 2014, bez upisanih naslova', async () => {
    const log: Array<{ url: string }> = []
    const res = await findClassics({ http: client(log), env: {}, concepts, now: NOW })
    const titles = res.hits.map((h) => h.candidate.title)
    expect(titles.some((t) => /Preferences and Power in the European Community/.test(t))).toBe(true)
    expect(titles.some((t) => /The New Intergovernmentalism/.test(t))).toBe(true)
    const moravcsik = res.hits.find((h) => /Preferences and Power/.test(h.candidate.title))!
    expect(moravcsik.evidence.kind).toBe('cocited')
    expect(moravcsik.evidence.count).toBeGreaterThanOrEqual(3)
    expect(classicReason(moravcsik.evidence)).toContain('zajedničko citiranje')
    // bez godisnjeg filtra (temeljni radovi su stari), sortirano po citiranosti, knjige ukljucene
    expect(log[0].url).toContain('sort=cited_by_count%3Adesc')
    expect(log[0].url).not.toContain('from_publication_date')
    expect(res.rows.every((r) => r.status === 'ok')).toBe(true)
  })

  it('negativna kontrola: "Intergovernmental Panel", recenzija knjige i referenca bez pojma teme u naslovu ne postaju temeljni rad', async () => {
    const res = await findClassics({ http: client([]), env: {}, concepts, now: NOW })
    const titles = res.hits.map((h) => h.candidate.title)
    expect(titles.some((t) => /Intergovernmental Panel/.test(t))).toBe(false)
    expect(titles.some((t) => /^Review/.test(t))).toBe(false)
    expect(titles.some((t) => /Europe Before the Court/.test(t))).toBe(false) // pravna integracija: pojam teme nije u naslovu
    expect(titles.some((t) => /two-level games/i.test(t))).toBe(false)
  })

  it('kvar OpenAlexa daje redak s greskom, ne rusi otkrivanje; bez glavnog pojma nema poziva', async () => {
    const failing = testClient([{ match: /api\.openalex\.org/, status: 500, body: 'x' }])
    const res = await findClassics({ http: failing, env: {}, concepts, now: NOW })
    expect(res.hits).toEqual([])
    expect(res.rows[0].status).toBe('error')
    const log: Array<{ url: string }> = []
    expect((await findClassics({ http: client(log), env: {}, concepts: topicConcepts(''), now: NOW })).hits).toEqual([])
    expect(log).toEqual([])
  })
})
