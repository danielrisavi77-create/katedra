import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { classicReason, COCITED_SHARE, earliestEdition, findClassics, workKey } from './classics'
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

  it('negativna kontrola: "Intergovernmental Panel", recenzija knjige i referenca bez ikakvog sidra u naslovu ne postaju temeljni rad', async () => {
    const res = await findClassics({ http: client([]), env: {}, concepts, now: NOW })
    const titles = res.hits.map((h) => h.candidate.title)
    expect(titles.some((t) => /Intergovernmental Panel/.test(t))).toBe(false)
    expect(titles.some((t) => /^Review/.test(t))).toBe(false)
    expect(titles.some((t) => /two-level games/i.test(t))).toBe(false) // bez pojma teme i bez Europe u naslovu
  })

  it('tema o EU: zajednicki citiran rad kojem je u naslovu samo Europa prolazi visi prag (8 %), izvan EU teme ne', async () => {
    const eu = await findClassics({ http: client([]), env: {}, concepts, now: NOW })
    const court = eu.hits.find((h) => /Europe Before the Court/.test(h.candidate.title))
    expect(court?.evidence.kind).toBe('cocited')
    expect((court?.evidence.count ?? 0) / (court?.evidence.seeds ?? 1)).toBeGreaterThanOrEqual(COCITED_SHARE.region)
    // Negativna kontrola: isti snimljeni odgovori, tema bez EU: Europa u naslovu nije sidro.
    const plain = { ...concepts, eu: false }
    const other = await findClassics({ http: client([]), env: {}, concepts: plain, now: NOW })
    expect(other.hits.some((h) => /Europe Before the Court/.test(h.candidate.title))).toBe(false)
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

describe('isto djelo u vise izdanja (Hoffmann "Obstinate or Obsolete?")', () => {
  const ed = (id: string, year: number, citedBy: number, title = 'Obstinate or Obsolete? The Fate of the Nation-State and the Case of Western Europe') => ({
    id, title, authors: [{ family: 'Hoffmann', given: 'Stanley H.' }], year, venue: null, type: 'chapter' as const, doi: null, url: null, oaPdfUrl: null, abstract: null,
    language: 'en', citedBy, provider: ['openalex' as const], peerReviewed: false, retrievedAt: '',
  })
  it('zapis djela je najranije izdanje, citati se zbrajaju, ostala izdanja su u napomeni', () => {
    const merged = earliestEdition([ed('b', 2006, 279), ed('a', 1998, 336), ed('c', 2019, 10)])
    expect(merged).toMatchObject({ id: 'a', year: 1998, citedBy: 625 })
    expect(merged.registryNote).toContain('2006, 2019')
  })
  it('negativna kontrola: drugi autor ili drugi glavni naslov nije isto djelo; jedno izdanje ostaje bez napomene', () => {
    expect(workKey(ed('a', 1998, 1))).toBe(workKey(ed('b', 2006, 1, 'Obstinate or obsolete? (reprint)')))
    expect(workKey(ed('a', 1998, 1))).not.toBe(workKey({ ...ed('x', 1991, 1), authors: [{ family: 'Tranholm-Mikkelsen', given: 'Jeppe' }] }))
    expect(workKey(ed('a', 1998, 1))).not.toBe(workKey(ed('y', 1998, 1, 'The European Sisyphus: Essays on Europe')))
    expect(earliestEdition([ed('a', 1998, 336)]).registryNote).toBeUndefined()
  })
})

describe('zajednicko citiranje vise izdanja: broji se unija radova koji citiraju', () => {
  const edition = (n: number, year: number) => ({ id: `https://openalex.org/WE${n}`, title: 'Intergovernmentalism Revisited: States and Institutions', publication_year: year, type: 'book', cited_by_count: 50, authorships: [{ author: { display_name: 'Ana Horvat' } }] })
  /** 60 radova o pojmu s referencama (prag: 4 od 60); `cites[i]` su izdanja koja i-ti rad citira. */
  function seeds(cites: string[][]) {
    return Array.from({ length: 60 }, (_, i) => ({ id: `https://openalex.org/WS${i}`, title: `Rad ${i}`, publication_year: 2020, type: 'article', cited_by_count: 1, authorships: [], referenced_works: ['https://openalex.org/W999', ...(cites[i] ?? []).map((e) => `https://openalex.org/${e}`)] }))
  }
  const run = (cites: string[][]) => findClassics({ http: testClient([
    { match: /filter=title_and_abstract\.search\.exact/, body: { results: seeds(cites) } },
    { match: /filter=openalex%3A/, body: { results: [edition(1, 2014), edition(2, 2019)] } },
  ]), env: {}, concepts, now: NOW })

  it('tri rada koja citiraju oba izdanja su tri, ne sest: ispod praga nisu temeljno djelo', async () => {
    const res = await run([['WE1', 'WE2'], ['WE1', 'WE2'], ['WE1', 'WE2']])
    expect(res.hits.filter((h) => h.evidence.kind === 'cocited').map((h) => h.candidate.title)).toEqual([])
  })

  it('negativna kontrola: cetiri razlicita rada (po dva na svako izdanje) prolaze prag, zapis je najranije izdanje', async () => {
    const res = await run([['WE1'], ['WE1'], ['WE2'], ['WE2']])
    const hit = res.hits.find((h) => h.evidence.kind === 'cocited')
    expect(hit?.evidence.count).toBe(4)
    expect(hit?.candidate.year).toBe(2014)
  })
})

describe('granica po zahtjevu koraka temeljnih radova', () => {
  it('timeoutMs iz discover ide u oba zahtjeva OpenAlexu; bez njega vrijedi zadani timeout klijenta', async () => {
    const seen: Array<number | undefined> = []
    const http = {
      userAgent: 'test',
      getJson: async (url: string, options?: { timeoutMs?: number }) => {
        seen.push(options?.timeoutMs)
        return url.includes('title_and_abstract') ? fx('openalex-classics-seeds.json') : fx('openalex-classics-refs.json')
      },
      getText: async () => '', getBytes: async () => { throw new Error('nije potrebno') },
    } as unknown as Parameters<typeof findClassics>[0]['http']
    await findClassics({ http, env: {}, concepts, now: NOW, timeoutMs: 6_500 })
    expect(seen).toEqual([6_500, 6_500])
    // Negativna kontrola: bez granice klijent koristi svoj zadani timeout.
    seen.length = 0
    await findClassics({ http, env: {}, concepts, now: NOW })
    expect(seen).toEqual([undefined, undefined])
  })
})
