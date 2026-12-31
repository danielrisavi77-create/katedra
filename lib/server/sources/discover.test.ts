import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { allocate, balance, ensureBooks, screenItems, selectFromPool, TOP_UP_LABEL, ensureLanguageShare, ensureTheoryShare, bucketOf, dedupe, discoverSources, filtersFromSpec, GENERAL_REGISTRIES, mergeCandidates, passesFilters, searchDatabases, type RankedSource } from './discover'
import { normalizeCrossrefItem } from './connectors/crossref'
import { normalizeOpenAlexWork } from './connectors/openalex'
import { normalizeS2Paper } from './connectors/semanticscholar'
import { keywordTokens, relevanceOf, scoreCandidate } from './score'
import type { ProviderId, SourceCandidate, SourceConnector } from './types'
import { resolvePaperSpec } from '../writing-engine/paper-spec'
import { testClient } from './testing'
import type { WebHit } from '../../manuscript/source-web'

const NOW = new Date('2026-12-11T10:00:00Z')
// Keep mocked source pools independent of the operator's installed Hrčak catalogue.
const noLocalIndex = { KATEDRA_HRCAK_INDEX: path.join(__dirname, '__fixtures__', 'absent-index.gz') }
const fx = (name: string) => JSON.parse(readFileSync(path.join(__dirname, '__fixtures__', name), 'utf8'))
const TOPIC = 'Euroskepticizam u Hrvatskoj nakon pristupanja Europskoj uniji'
const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'd', topic: TOPIC })

function cand(over: Partial<SourceCandidate> & { title: string }): SourceCandidate {
  return {
    id: over.id ?? `x:${over.title}`, authors: [{ family: 'A', given: 'B' }], year: 2022, venue: null, type: 'article', doi: null, url: null, oaPdfUrl: null,
    abstract: null, language: 'en', citedBy: 0, provider: ['openalex'], peerReviewed: true, retrievedAt: NOW.toISOString(), ...over,
  }
}

function fake(id: ProviderId, results: SourceCandidate[] | Error, extra: Partial<SourceConnector> = {}): SourceConnector & { calls: string[] } {
  const calls: string[] = []
  return { id, label: id, calls, async search(q) { calls.push(q); if (results instanceof Error) throw results; return { candidates: results } }, ...extra }
}

describe('dedupe i spajanje', () => {
  it('isti DOI iz tri registra postaje jedan kandidat s unijom providera i najvecom citiranoscu', () => {
    const a = normalizeOpenAlexWork(fx('openalex.json').results[0], NOW)!
    const b = normalizeCrossrefItem(fx('crossref.json').message.items[0], NOW)!
    const c = normalizeS2Paper(fx('semanticscholar.json').data[0], NOW)!
    const groups = dedupe([{ candidate: a, row: 0 }, { candidate: b, row: 1 }, { candidate: c, row: 2 }])
    expect(groups).toHaveLength(1)
    expect(groups[0].candidate).toMatchObject({ id: 'doi:10.1000/euro.1', provider: ['openalex', 'crossref', 'semanticscholar'], citedBy: 47 })
    expect([...groups[0].rows]).toEqual([0, 1, 2])
    expect(groups[0].candidate.abstract).toBe('Euroskepticism in Croatia is studied with survey data.')
  })

  it('bez DOI-ja spaja po normaliziranom naslovu i godini (razlika do 1), ne i kad se DOI-ji razlikuju', () => {
    const x = cand({ title: 'Euroskepticizam u Hrvatskoj!', year: 2020 })
    const y = cand({ id: 'crossref:y', title: 'euroskepticizam u hrvatskoj', year: 2021, provider: ['crossref'], doi: '10.1/y' })
    const z = cand({ id: 'doi:10.1/z', title: 'Euroskepticizam u Hrvatskoj', year: 2020, doi: '10.1/z' })
    const far = cand({ id: 'a:far', title: 'Euroskepticizam u Hrvatskoj', year: 2010 })
    const groups = dedupe([x, y, z, far].map((candidate, row) => ({ candidate, row })))
    expect(groups.map((g) => g.candidate.id)).toEqual(['doi:10.1/y', 'doi:10.1/z', 'a:far'])
  })

  it('preprint ostaje nerecenziran i nakon spajanja', () => {
    const m = mergeCandidates(cand({ title: 't', type: 'preprint', peerReviewed: false }), cand({ title: 't', peerReviewed: true }))
    expect(m).toMatchObject({ type: 'preprint', peerReviewed: false })
  })
})

describe('filtri iz specifikacije', () => {
  const f = filtersFromSpec(spec, NOW)
  it('godina, jezik i autor dolaze iz kriterija ukljucivanja/iskljucivanja', () => {
    const years = Number(/zadnjih (\d+) godina/.exec(spec.researchPlan.inclusion.join(' '))?.[1])
    expect(years).toBeGreaterThan(0)
    expect(f).toMatchObject({ yearFrom: 2026 - years, languages: ['hr', 'en'], requireAuthor: true })
  })
  it('odbija staro, krivi jezik, bez godine i bez autora; nepoznat jezik prolazi', () => {
    expect(passesFilters(cand({ title: 'a', year: 2010 }), f)).toBe(false)
    expect(passesFilters(cand({ title: 'a', language: 'de' }), f)).toBe(false)
    expect(passesFilters(cand({ title: 'a', year: null }), f)).toBe(false)
    expect(passesFilters(cand({ title: 'a', authors: [] }), f)).toBe(false)
    expect(passesFilters(cand({ title: 'a', language: null }), f)).toBe(true)
    expect(passesFilters(cand({ title: 'a', type: 'legal', authors: [], year: null }), f)).toBe(true)
  })
})

describe('bodovanje: engleski upiti iz plana', () => {
  const EDU = 'Obrazovanje u školama'
  const eduSpec = resolvePaperSpec({ discipline: 'drustvene', workType: 'd', topic: EDU })
  const english = cand({ title: 'Education in schools', abstract: 'A study of education policy in primary schools.' })
  it('engleski rad mjeri se engleskim pojmovima plana i prolazi prag relevantnosti', async () => {
    expect(eduSpec.researchPlan.queries.en.length).toBeGreaterThan(0)
    const res = await discoverSources({ spec: eduSpec, topic: EDU, now: NOW, http: undefined as never, env: noLocalIndex,
      connectors: Object.fromEntries((['openalex', 'crossref', 'semanticscholar', 'pubmed', 'europepmc', 'core', 'doaj'] as ProviderId[]).map((id) => [id, fake(id, id === 'openalex' ? [english] : [])])) })
    expect(res.candidates.map((c) => c.title)).toContain('Education in schools')
  })
  it('negativna kontrola: samo hrvatski pojmovi teme daju relevantnost 0', () => {
    expect(relevanceOf(english, keywordTokens(EDU, eduSpec.researchPlan.keywords))).toBe(0)
  })
})

describe('bodovanje', () => {
  const tokens = keywordTokens(TOPIC, spec.researchPlan.keywords)
  const ctx = { keywords: spec.researchPlan.keywords, now: NOW, recencyYears: 10 }
  it('je deterministicko i redoslijed ne ovisi o ulazu', () => {
    const c = cand({ title: 'Euroskepticizam u Hrvatskoj', abstract: 'stavovi o Europskoj uniji', citedBy: 100, oaPdfUrl: 'https://x.org/a.pdf' })
    expect(scoreCandidate(c, tokens, ctx)).toEqual(scoreCandidate({ ...c }, tokens, ctx))
    expect(scoreCandidate(c, tokens, ctx).score).toBeGreaterThan(scoreCandidate(cand({ title: 'Euroskepticizam u Hrvatskoj', abstract: 'stavovi o Europskoj uniji' }), tokens, ctx).score)
  })
  it('relevantnost raste s pogotcima u naslovu; nepovezan naslov ima 0', () => {
    expect(relevanceOf(cand({ title: 'Euroskepticizam u Hrvatskoj' }), tokens)).toBeGreaterThan(relevanceOf(cand({ title: 'Euroskepticizam', abstract: 'Hrvatska' }), tokens))
    expect(relevanceOf(cand({ title: 'Quantum dots in graphene' }), tokens)).toBe(0)
  })
  it('svjezije i citiranije je bolje, recenzirano i OA donose bonus', () => {
    const base = { title: 'Euroskepticizam u Hrvatskoj' }
    const s = (o: Partial<SourceCandidate>) => scoreCandidate(cand({ ...base, ...o }), tokens, ctx).score
    expect(s({ year: 2026 })).toBeGreaterThan(s({ year: 2018 }))
    expect(s({ citedBy: 500 })).toBeGreaterThan(s({ citedBy: 1 }))
    expect(s({ peerReviewed: true })).toBeGreaterThan(s({ peerReviewed: false }))
    expect(s({ oaPdfUrl: 'https://x.org/a.pdf' })).toBeGreaterThan(s({}))
  })
})

describe('uravnotezenje po sourceMix', () => {
  it('najveci ostatak daje tocno n mjesta', () => {
    const t = allocate({ primary: 10, peerReviewed: 50, books: 30, other: 10 }, 10)
    expect(t).toEqual({ primary: 1, peerReviewed: 5, books: 3, other: 1 })
    const odd = allocate({ primary: 10, peerReviewed: 50, books: 25, other: 15 }, 15)
    expect(Object.values(odd).reduce((a, b) => a + b, 0)).toBe(15)
  })
  it('popunjava manjak iz drugih kosara i prijavljuje nedostatak', () => {
    const ranked: RankedSource[] = Array.from({ length: 10 }, (_, i) => ({ ...cand({ id: `p${i}`, title: `p${i}` }), score: 1 - i / 100, relevance: 1, bucket: bucketOf(cand({ title: 'p' })) }))
    const { picked, report } = balance(ranked, { primary: 0, peerReviewed: 50, books: 50, other: 0 }, 6)
    expect(picked).toHaveLength(6)
    expect(report.target.books).toBe(3)
    expect(report.actual.books).toBe(0)
    expect(report.shortfall.books).toBe(3)
    expect(picked.map((p) => p.id)).toEqual(['p0', 'p1', 'p2', 'p3', 'p4', 'p5'])
  })
})

describe('discoverSources', () => {
  const euro = cand({ id: 'doi:10.1/e', doi: '10.1/e', title: 'Euroskepticizam u Hrvatskoj nakon pristupanja', abstract: 'Europska unija i Hrvatska', citedBy: 30 })
  const dup = cand({ id: 'crossref:e', doi: '10.1/e', title: 'Euroskepticizam u Hrvatskoj nakon pristupanja', provider: ['crossref'] })
  const old = cand({ id: 'doi:10.1/old', doi: '10.1/old', title: 'Euroskepticizam stari rad Hrvatska', year: 2005 })
  const offTopic = cand({ id: 'doi:10.1/q', doi: '10.1/q', title: 'Quantum dots in graphene', abstract: 'physics' })
  const book = cand({ id: 'doi:10.1/b', doi: '10.1/b', title: 'Hrvatska i Europska unija: euroskepticizam', type: 'book', peerReviewed: false, year: 2021 })

  const run = (connectors: Partial<Record<ProviderId, SourceConnector>>, extra: Record<string, unknown> = {}) =>
    discoverSources({ spec, topic: TOPIC, now: NOW, env: noLocalIndex, http: undefined, connectors, limit: 5, ...extra })

  it('redom ide po bazama plana, dedupe, filtrira i vraca zapis pretrage po bazi i upitu', async () => {
    const openalex = fake('openalex', [euro, old, offTopic, book])
    const crossref = fake('crossref', [dup])
    const res = await run({ openalex, crossref })
    expect(res.candidates.map((c) => c.id).sort()).toEqual(['doi:10.1/b', 'doi:10.1/e'])
    expect(res.candidates.find((c) => c.id === 'doi:10.1/e')?.provider).toEqual(['crossref', 'openalex'])
    const row = res.coverage.find((r) => r.connector === 'openalex')!
    expect(row).toMatchObject({ database: 'Crossref i OpenAlex', status: 'ok', hits: 4 })
    expect(row.passedFilters).toBe(2) // staro i izvan teme otpadaju
    expect(row.kept).toBe(2)
    expect(openalex.calls.length).toBeGreaterThan(0)
    expect(openalex.calls.every((q) => !/\bAND\b|\*/.test(q))).toBe(true) // ociscen upit
    expect(res.queries.length).toBeGreaterThan(0)
  })

  it('baze izvan plana se ne pretrazuju: redoslijed je redoslijed plana, nepodrzane su oznacene', async () => {
    const order: string[] = []
    const mk = (id: ProviderId) => fake(id, [], { async search() { order.push(id); return { candidates: [] } } })
    const res = await run({ openalex: mk('openalex'), crossref: mk('crossref'), semanticscholar: mk('semanticscholar') })
    // Izvedeni retci (hrvatski radovi iz istih registara) dolaze iza baza plana.
    const dbs = res.coverage.map((r) => r.database).filter((v, k, all) => all.indexOf(v) === k && !v.endsWith('(hrvatski radovi)'))
    expect(dbs).toEqual(spec.researchPlan.databases.map((d) => d.name))
    expect(res.coverage.find((r) => r.database === 'katalog NSK')).toMatchObject({ status: 'skipped', connector: null })
    // Bez lokalnog indeksa Hrčak nije "ok s 0 pogodaka" nego rucna pretraga (nalaz testa engina 2026-12-20).
    expect(res.coverage.find((r) => r.connector === 'hrcak')).toMatchObject({ status: 'manual', hits: 0 })
    expect(order).not.toContain('semanticscholar')
    expect(res.coverage.findIndex((r) => r.connector === 'hrcak')).toBeLessThan(res.coverage.findIndex((r) => r.database === 'katalog NSK'))
  })

  it('greska konektora ne ruši pretragu i vidi se u pokrivenosti i upozorenjima', async () => {
    const { SourceError } = await import('./types')
    const res = await run({ openalex: fake('openalex', new SourceError('timeout', 'x')), crossref: fake('crossref', [euro]) })
    expect(res.coverage.some((r) => r.status === 'error' && r.error === 'timeout')).toBe(true)
    expect(res.candidates.map((c) => c.id)).toContain('doi:10.1/e')
    expect(res.warnings.join(' ')).toContain('nije uspjelo')
  })

  it('manje od minimuma izvora daje upozorenje i meetsMinSources=false; nedostaje mjesavina', async () => {
    const res = await run({ openalex: fake('openalex', [euro]), crossref: fake('crossref', []) })
    expect(res.meetsMinSources).toBe(false)
    expect(res.warnings.join(' ')).toContain(`od najmanje ${spec.minSources.total}`)
    expect(res.mix.shortfall.books).toBeGreaterThan(0)
  })

  it('konektor s obveznim kljucem se preskace bez kljuca', async () => {
    const needsKey = fake('core', [euro], { requiresEnv: 'CORE_API_KEY' })
    const withDb = { ...spec, researchPlan: { ...spec.researchPlan, databases: [{ order: 1, name: 'CORE', role: 'recenzirani' as const, access: 'otvoreno' as const, note: '' }] } }
    const general = { openalex: fake('openalex', []), crossref: fake('crossref', []) }
    const res = await discoverSources({ spec: withDb, topic: TOPIC, now: NOW, env: noLocalIndex, connectors: { core: needsKey, ...general } })
    expect(needsKey.calls).toEqual([])
    expect(res.coverage[0]).toMatchObject({ status: 'skipped', database: 'CORE' })
    expect(res.coverage[0].note).toContain('CORE_API_KEY')
    // Plan bez opceg registra dobiva OpenAlex i Crossref na kraju (nadopuna, vidljiva u zapisu pretrage).
    expect(res.coverage.some((r) => r.database === GENERAL_REGISTRIES && r.connector === 'openalex')).toBe(true)
    expect(general.openalex.calls.length).toBeGreaterThan(0)
  })

  it('nadopuna opcim registrima samo kad plan nema OpenAlex; plan s OpenAlexom ostaje kakav jest', () => {
    const lawSpec = resolvePaperSpec({ discipline: 'pravo', workType: 's', topic: 'Pravo na zaborav' })
    expect(searchDatabases(lawSpec).at(-1)?.name).toBe(GENERAL_REGISTRIES)
    expect(searchDatabases(lawSpec).slice(0, -1).map((d) => d.name)).toEqual([...lawSpec.researchPlan.databases].sort((a, b) => a.order - b.order).map((d) => d.name))
    expect(searchDatabases(spec).map((d) => d.name)).not.toContain(GENERAL_REGISTRIES)
  })

  it('isti ulaz daje isti izlaz (deterministicki)', async () => {
    const make = () => run({ openalex: fake('openalex', [euro, book]), crossref: fake('crossref', [dup]) })
    expect(await make()).toEqual(await make())
  })
})

describe('upiti iz teme (regresija: cijela recenica kao jedini upit)', () => {
  const LONG = 'Prisutnost i intenzitet populizma u komunikaciji vodećih političara na društvenim mrežama tijekom kampanje za hrvatske parlamentarne izbore 2024.'
  const longSpec = resolvePaperSpec({ discipline: 'drustvene', workType: 'z', topic: LONG })
  const pop = cand({ id: 'doi:10.1/pop', doi: '10.1/pop', title: 'Populism and social media: how politicians communicate', abstract: 'populism politicians communication campaign', language: 'en' })

  it('registri dobivaju kratke hrvatske i engleske upite, nikad samo cijelu recenicu', async () => {
    const openalex = fake('openalex', [pop])
    const res = await discoverSources({ spec: longSpec, topic: LONG, now: NOW, env: noLocalIndex, connectors: { openalex, crossref: fake('crossref', []) } })
    expect(res.queries.length).toBeGreaterThanOrEqual(4)
    expect(res.queries).not.toContain(LONG)
    expect(openalex.calls.every((q) => q.split(/\s+/).length <= 5)).toBe(true)
    expect(res.queries.some((q) => /populism/.test(q))).toBe(true)
    expect(res.queries.some((q) => /populizam/.test(q))).toBe(true)
  })

  it('engleski rad prolazi relevantnost zahvaljujuci engleskim upitima graditelja', async () => {
    const res = await discoverSources({ spec: longSpec, topic: LONG, now: NOW, env: noLocalIndex, connectors: { openalex: fake('openalex', [pop]), crossref: fake('crossref', []) } })
    expect(res.candidates.map((c) => c.id)).toContain('doi:10.1/pop')
  })

  it('istrazivacko pitanje se predaje graditelju; model dopunjuje, ne zamjenjuje', async () => {
    const openalex = fake('openalex', [])
    const res = await discoverSources({ spec: longSpec, topic: LONG, researchQuestion: 'Koliko je zastupljena retorika elite?', now: NOW, env: noLocalIndex, connectors: { openalex, crossref: fake('crossref', []) }, expand: async () => ['Mudde populism ideational approach'] })
    expect(res.queries).toContain('Mudde populism ideational approach')
    expect(res.queries.some((q) => /retorika/.test(q))).toBe(true)
  })

  it('negativna kontrola: tema bez pojmova ne salje cijelu recenicu', async () => {
    const openalex = fake('openalex', [])
    const res = await discoverSources({ spec: longSpec, topic: 'u i na za', now: NOW, env: noLocalIndex, connectors: { openalex, crossref: fake('crossref', []) } })
    expect(res.queries).not.toContain('u i na za')
    expect(res.queries.every((q) => !/\bna za\b/.test(q))).toBe(true)
  })
})

describe('hrvatski udio i upiti modela u relevantnosti', () => {
  const ranked = (id: string, language: string, score: number): RankedSource => ({ ...cand({ id, title: id, language }), score, relevance: 0.5, bucket: 'peerReviewed' })
  const filters = { yearFrom: null, languages: ['hr', 'en'], requireAuthor: false, minRelevance: 0.1 }
  const pool = [...Array.from({ length: 10 }, (_, i) => ranked(`en${i}`, 'en', 1 - i / 100)), ranked('hr1', 'hr', 0.2), ranked('hr2', 'hr', 0.19), ranked('hr3', 'hr', 0.18), ranked('hr4', 'hr', 0.17)]

  it('kad filtar dopusta hr, bar petina popisa (najmanje 3) je hrvatska; zamjenjuju se najslabiji nehrvatski', () => {
    const picked = ensureLanguageShare(pool.slice(0, 10), pool, filters, 10)
    expect(picked).toHaveLength(10)
    expect(picked.filter((p) => p.language === 'hr').map((p) => p.id)).toEqual(['hr1', 'hr2', 'hr3'])
    expect(picked.map((p) => p.id)).toContain('en0')
    expect(picked.map((p) => p.id)).not.toContain('en9')
  })
  it('negativna kontrola: bez hr u filtru ili bez hr kandidata popis se ne mijenja', () => {
    const head = pool.slice(0, 10)
    expect(ensureLanguageShare(head, pool, { ...filters, languages: ['en'] }, 10)).toBe(head)
    expect(ensureLanguageShare(head, head, filters, 10)).toBe(head)
  })
  it('hrvatski rad zamjenjuje samo unutar svoje kosare: sourceMix kvote ostaju', () => {
    const books = Array.from({ length: 4 }, (_, i) => ({ ...ranked(`bk${i}`, 'en', 0.5 - i / 100), bucket: 'books' as const }))
    const arts = Array.from({ length: 6 }, (_, i) => ranked(`ar${i}`, 'en', 1 - i / 100))
    const hrArticle = [ranked('hrA', 'hr', 0.2), ranked('hrB', 'hr', 0.19), ranked('hrC', 'hr', 0.18)]
    const picked = [...arts, ...books]
    const out = ensureLanguageShare(picked, [...picked, ...hrArticle], filters, 10)
    expect(out.filter((p) => p.bucket === 'books')).toHaveLength(4) // staro ponasanje je ispraznilo knjige
    expect(out.filter((p) => p.bucket === 'peerReviewed')).toHaveLength(6)
    expect(out.filter((p) => p.language === 'hr')).toHaveLength(3)
  })
  it('primarni izvor na hrvatskom (ugovor EU iz kataloga) nije hrvatska literatura i ne puni udio', () => {
    const treaties = [ranked('ueu', 'hr', 0.9), ranked('ufeu', 'hr', 0.89), ranked('ugovor3', 'hr', 0.88)].map((t) => ({ ...t, bucket: 'primary' as const }))
    const picked = [...treaties, ...Array.from({ length: 7 }, (_, i) => ranked(`en${i}`, 'en', 1 - i / 100))]
    const out = ensureLanguageShare(picked, [...picked, ranked('hr1', 'hr', 0.2), ranked('hr2', 'hr', 0.19), ranked('hr3', 'hr', 0.18)], filters, 10)
    expect(out.filter((p) => p.language === 'hr' && p.bucket !== 'primary').map((p) => p.id)).toEqual(['hr1', 'hr2', 'hr3'])
    expect(out.filter((p) => p.bucket === 'primary')).toHaveLength(3)
  })
  it('kandidat iz kosare koje nema medu odabranima ne ulazi (nema zamjene preko kosara)', () => {
    const picked = Array.from({ length: 10 }, (_, i) => ranked(`ar${i}`, 'en', 1 - i / 100))
    const hrBook = { ...ranked('hrBook', 'hr', 0.9), bucket: 'books' as const }
    expect(ensureLanguageShare(picked, [...picked, hrBook], filters, 10).map((p) => p.id)).not.toContain('hrBook')
  })
  it('temeljni radovi o pojmu teme dobivaju zajamceno mjesto po citiranosti, unutar svoje kosare', () => {
    const t = (id: string, title: string, score: number, citedBy: number): RankedSource => ({ ...ranked(id, 'en', score), title, citedBy })
    const topical = Array.from({ length: 10 }, (_, i) => t(`s${i}`, `Social media campaigns number ${i}`, 1 - i / 100, 5))
    const theory = [t('th1', 'Populism: An Ideational Approach', 0.2, 900), t('th2', 'Populist communication in Europe', 0.19, 300), t('th3', 'Book review: Populism', 0.18, 999)]
    const topicalPop = topical.map((c, i) => (i < 3 ? { ...c, title: `Populism and social media ${i}` } : c))
    const out = ensureTheoryShare(topicalPop, [...topicalPop, ...theory], ['populi'], 10, ['social', 'media'])
    expect(out.map((p) => p.id)).toEqual(expect.arrayContaining(['th1', 'th2']))
    expect(out.map((p) => p.id)).not.toContain('th3') // recenzija knjige nije temeljni rad
    expect(out).toHaveLength(10)
    expect(ensureTheoryShare(topical, [...topical, ...theory], [], 10)).toBe(topical)
    // primijenjeni radovi o pojmu (isti pojam + drugi pojmovi teme) ne ispunjavaju kvotu pa je mjesto zajamceno
    expect(topicalPop.slice(0, 3).map((p) => p.id).every((id) => out.map((o) => o.id).includes(id))).toBe(true) // negativna kontrola: bez pojma nema promjene
  })
  it('upit modela ne stvara relevantnost: rad izvan pojmova teme ne ulazi ni s upitom modela koji ga pogada (odluka 2026-12-12)', async () => {
    const mudde = cand({ id: 'doi:10.1/m', doi: '10.1/m', title: 'Populism: An Ideational Approach', abstract: null })
    const onTopic = cand({ id: 'doi:10.1/sm', doi: '10.1/sm', title: 'Politicians on social media: communication strategies', abstract: null })
    const topic = 'Komunikacija političara na društvenim mrežama'
    const run = (expand?: () => Promise<string[]>) => discoverSources({ spec: resolvePaperSpec({ discipline: 'drustvene', workType: 'z', topic }), topic, now: NOW, env: noLocalIndex, limit: 5, connectors: { openalex: fake('openalex', [mudde, onTopic]), crossref: fake('crossref', []) }, expand })
    const withModel = await run(async () => ['populism ideational approach'])
    expect(withModel.candidates.map((c) => c.id)).not.toContain('doi:10.1/m')
    expect(withModel.maybe.map((c) => c.id)).not.toContain('doi:10.1/m')
    // pozitivna kontrola: rad koji pogada pojmove teme ulazi
    expect(withModel.candidates.map((c) => c.id)).toContain('doi:10.1/sm')
  })
})

describe('stroga presuda bez modela (produkcijska ruta)', () => {
  const topic = 'Populizam u komunikaciji političara na društvenim mrežama'
  const popSpec = resolvePaperSpec({ discipline: 'drustvene', workType: 'z', topic })
  const withHead = cand({ id: 'doi:10.1/p', doi: '10.1/p', title: 'Populism and social media: how politicians communicate', abstract: null })
  const noHead = cand({ id: 'doi:10.1/n', doi: '10.1/n', title: 'Following politicians on social media: effects on political information', abstract: null })
  const run = (screen?: import('./screen').ScreenFn) => discoverSources({ spec: popSpec, topic, now: NOW, env: noLocalIndex, limit: 5, connectors: { openalex: fake('openalex', [withHead, noHead]), crossref: fake('crossref', []) }, screen })

  it('bez ocjene modelom rad bez glavnog pojma teme ide na "mozda", s razlogom', async () => {
    const res = await run()
    expect(res.candidates.map((c) => c.id)).toEqual(['doi:10.1/p'])
    expect(res.maybe.map((c) => c.id)).toEqual(['doi:10.1/n'])
    expect(res.maybe[0].relevanceReason).toContain('Bez glavnog pojma teme')
    expect(res.candidates[0].relevanceReason).toContain('populizam')
  })
  it('negativna kontrola: s ocjenom modelom (da + razlog) isti rad moze u rad', async () => {
    const res = await run(async (req) => req.items.map((i) => ({ id: i.id, verdict: 'yes', reason: 'komunikacija političara na mrežama' })))
    expect(res.candidates.map((c) => c.id).sort()).toEqual(['doi:10.1/n', 'doi:10.1/p'])
  })
})

describe('AI kuke', () => {
  const a = cand({ id: 'doi:10.1/a', doi: '10.1/a', title: 'Euroskepticizam u Hrvatskoj A', abstract: 'Hrvatska' })
  const b = cand({ id: 'doi:10.1/b', doi: '10.1/b', title: 'Euroskepticizam u Hrvatskoj B', abstract: 'Hrvatska' })
  const connectors = { openalex: fake('openalex', [a, b]), crossref: fake('crossref', []) }
  const base = { spec, topic: TOPIC, now: NOW, env: noLocalIndex, connectors, limit: 5 }

  it('screener smije samo ocijeniti dane id-ove: izmisljeni id se odbacuje i ne postaje izvor; neocijenjen ide na "mozda"', async () => {
    const res = await discoverSources({ ...base, screen: async () => [{ id: 'doi:10.1/a', verdict: 'yes', reason: 'teorijski okvir' }, { id: 'doi:10.9/invented', verdict: 'yes', reason: 'x' }, { id: 'doi:10.1/b', verdict: 'banana' }, 'junk'] })
    expect(res.candidates.map((c) => c.id)).toEqual(['doi:10.1/a'])
    expect(res.candidates[0]).toMatchObject({ screening: 'yes', relevanceBasis: 'model' })
    expect(res.candidates[0].relevanceReason).toContain('teorijski okvir')
    expect(res.maybe.map((c) => c.id)).toEqual(['doi:10.1/b'])
    expect([...res.candidates, ...res.maybe].map((c) => c.id)).not.toContain('doi:10.9/invented')
  })

  it('"no" izbacuje, "maybe" i "yes" bez razloga u rad ulaze samo kao oznacena dopuna do minimuma, nikad "no"', async () => {
    const res = await discoverSources({ ...base, screen: async () => [{ id: 'doi:10.1/a', verdict: 'no', reason: 'druga tema' }, { id: 'doi:10.1/b', verdict: 'maybe', reason: 'rubno' }] })
    expect(res.candidates.map((c) => c.id)).toEqual(['doi:10.1/b']) // dopuna: "mozda" je "moguce korisno"
    expect(res.candidates[0].relevanceReason).toContain(TOP_UP_LABEL)
    expect(res.candidates.map((c) => c.id)).not.toContain('doi:10.1/a') // negativna kontrola: "ne" nikad ne ulazi
    expect(res.maybe).toEqual([])
    expect(res.meetsMinSources).toBe(false) // jos premalo do minimuma, upozorenje ostaje
    expect(res.warnings.join(' ')).toContain('dopunjeno')
    const noReason = await discoverSources({ ...base, screen: async () => [{ id: 'doi:10.1/a', verdict: 'yes' }, { id: 'doi:10.1/b', verdict: 'yes', reason: 'pojam teme' }] })
    expect(noReason.candidates.map((c) => c.id)).toEqual(['doi:10.1/b', 'doi:10.1/a'])
    expect(noReason.candidates[0].relevanceReason).not.toContain(TOP_UP_LABEL) // relevantan i prihvacen: bez oznake
    expect(noReason.candidates[1].relevanceReason).toContain(TOP_UP_LABEL)
  })

  it('dopuna do minimuma: "da" modela prije "mozda", rangirano po bodovima, i staje na minimumu', () => {
    const mk = (n: number, screening: 'yes' | 'maybe' | 'no', score: number): RankedSource => ({ ...cand({ id: `doi:10.1/t${n}`, doi: `10.1/t${n}`, title: `Euroskepticizam t${n}` }), score, relevance: 0.5, bucket: 'peerReviewed', relevanceLevel: 'maybe', relevanceBasis: 'pojmovi', relevanceReason: 'Djelomicno.', headHit: true, screening })
    const small = { ...spec, minSources: { ...spec.minSources, total: 3 } }
    const pool = { ranked: [mk(1, 'maybe', 0.9), mk(2, 'yes', 0.2), mk(3, 'yes', 0.4), mk(4, 'maybe', 0.8)], coverage: [], queries: [], filters: filtersFromSpec(spec, NOW), warnings: [], retrievedAt: NOW.toISOString(), excluded: [], concepts: ['euroskepticizam'], rows: {} }
    const screening = { verdicts: new Map(pool.ranked.map((r) => [r.id, r.screening!])), reasons: new Map<string, string>() }
    const res = selectFromPool(pool, { spec: small, screening })
    expect(res.candidates.map((c) => c.id)).toEqual(['doi:10.1/t3', 'doi:10.1/t2', 'doi:10.1/t1'])
    expect(res.candidates.every((c) => c.relevanceReason?.startsWith(TOP_UP_LABEL))).toBe(true)
    expect(res.meetsMinSources).toBe(true)
    // negativna kontrola: bez ocjene modela nema dopune (nema "da" na koji bi se dopuna oslonila)
    expect(selectFromPool(pool, { spec: small }).candidates).toEqual([])
  })

  describe('dopuna do minimuma ne unosi izvore druge regije, populacije ili jezika (nalaz 2026-12-20: FPZG, UNIZD)', () => {
    const mk = (n: number, screening: 'yes' | 'maybe', score: number): RankedSource => ({ ...cand({ id: `doi:10.1/r${n}`, doi: `10.1/r${n}`, title: `Euroskepticizam r${n}` }), score, relevance: 0.5, bucket: 'peerReviewed', relevanceLevel: 'maybe', relevanceBasis: 'pojmovi', relevanceReason: 'Djelomicno.', headHit: true, screening })
    const small = { ...spec, minSources: { ...spec.minSources, total: 3 } }
    const pool = { ranked: [mk(1, 'maybe', 0.9), mk(2, 'maybe', 0.8), mk(3, 'maybe', 0.7), mk(4, 'maybe', 0.6)], coverage: [], queries: [], filters: filtersFromSpec(spec, NOW), warnings: [], retrievedAt: NOW.toISOString(), excluded: [], concepts: ['euroskepticizam'], rows: {} }
    const verdicts = new Map(pool.ranked.map((r) => [r.id, r.screening!]))

    it('"mozda" s razlogom "druga regija/populacija/jezik" ostaje izvan dopune; popis staje ispod minimuma s porukom i prijedlogom', () => {
      const reasons = new Map([['doi:10.1/r1', 'društvene mreže i politička participacija mladih, druga regija; teorijski okvir'], ['doi:10.1/r2', 'mladi u Nigeriji: druga populacija'], ['doi:10.1/r3', 'Drugi jezik (nizozemski), ali pojam teme'], ['doi:10.1/r4', 'društvene mreže i izbori u Hrvatskoj']])
      const res = selectFromPool(pool, { spec: small, screening: { verdicts, reasons } })
      expect(res.candidates.map((c) => c.id)).toEqual(['doi:10.1/r4'])
      expect(res.meetsMinSources).toBe(false)
      const warn = res.warnings.find((w) => w.startsWith('Popis staje ispod najmanjeg broja namjerno'))
      expect(warn).toContain('3 izvora')
      expect(warn).toContain('Prijedlog')
    })

    it('negativna kontrola: isti izvori s razlogom koji ne govori o drugoj regiji i dalje dopunjuju do minimuma', () => {
      const reasons = new Map(pool.ranked.map((r) => [r.id, 'društvene mreže i politička participacija mladih, teorijski okvir']))
      const res = selectFromPool(pool, { spec: small, screening: { verdicts, reasons } })
      expect(res.candidates).toHaveLength(3)
      expect(res.meetsMinSources).toBe(true)
      expect(res.warnings.join(' ')).not.toContain('namjerno')
    })
  })

  it('pad screenera ne rusi pretragu: vrijedi stroga presuda po pojmovima', async () => {
    const res = await discoverSources({ ...base, screen: async () => { throw new Error('model down') } })
    expect(res.candidates).toHaveLength(2)
    expect(res.warnings.join(' ')).toContain('Ocjena relevantnosti modelom nije uspjela')
  })

  it('ScreenPending (datoteke-nacin ceka odgovor) se ne guta: otkrivanje staje', async () => {
    const { ScreenPending } = await import('./screen')
    await expect(discoverSources({ ...base, screen: async () => { throw new ScreenPending('probir') } })).rejects.toBeInstanceOf(ScreenPending)
  })

  it('prosireni upiti su samo tekst: URL-ovi, duplikati i netekst se odbacuju; idu u registre', async () => {
    const oa = fake('openalex', [a])
    await discoverSources({ ...base, connectors: { ...connectors, openalex: oa }, expand: async () => ['populizam Hrvatska', 'http://evil.example/x', 42, 'populizam hrvatska', 'ab'] })
    expect(oa.calls).toContain('populizam Hrvatska')
    expect(oa.calls.some((q) => q.includes('evil'))).toBe(false)
  })
})

describe('zastita od curenja (popis izuzeca)', () => {
  const original = cand({ id: 'hr:orig', title: 'Euroskepticizam i povjerenje u institucije Europske unije u Hrvatskoj', authors: [{ family: 'Kovač', given: 'Ana' }], type: 'thesis', url: 'https://repozitorij.example.hr/islandora/object/fpzg:123', peerReviewed: false })
  const other = cand({ id: 'doi:10.1000/drugi', title: 'Euroskepticizam i izbori u Hrvatskoj', doi: '10.1000/drugi' })
  const run = (exclude?: import('./exclusion').SourceExclusion) => discoverSources({
    spec, topic: TOPIC, now: NOW, env: noLocalIndex, limit: 10, filters: { minRelevance: 0 },
    connectors: { openalex: fake('openalex', [original, other]), crossref: fake('crossref', []) },
    exclude,
  })

  it('izbacuje izvorni rad po naslovu, a ostale zadrzava', async () => {
    const res = await run({ titles: ['Euroskepticizam i povjerenje u institucije Europske unije u Hrvatskoj'] })
    expect(res.candidates.map((c) => c.id)).not.toContain('hr:orig')
    expect(res.candidates.map((c) => c.id)).toContain('doi:10.1000/drugi')
    expect(res.excluded).toEqual([{ id: 'hr:orig', title: original.title, reason: 'naslov' }])
  })
  it('negativna kontrola: bez popisa izuzeca izvorni rad ostaje medu kandidatima', async () => {
    const res = await run(undefined)
    expect(res.candidates.map((c) => c.id)).toContain('hr:orig')
    expect(res.excluded).toEqual([])
  })
})

describe('temeljno djelo i prozor godina (nalaz benchmarka 2026-12-12)', () => {
  const INTERGOV = 'Koliko teorije intergovernmentalizma objašnjavaju zajedničku vanjsku i sigurnosnu politiku EU nakon Lisabonskog ugovora'
  const intergovSpec = resolvePaperSpec({ discipline: 'drustvene', workType: 'd', topic: INTERGOV })
  const http = testClient([
    { match: /filter=title_and_abstract\.search\.exact/, body: fx('openalex-classics-seeds.json') },
    { match: /filter=openalex%3A/, body: fx('openalex-classics-refs.json') },
  ])
  // Isti pojmovi, ista godina, ali iz obicne pretrage (nije korak temeljnih radova): prozor godina vrijedi.
  const old = cand({ id: 'doi:10.1/old', doi: '10.1/old', title: 'Intergovernmentalism and the Common Foreign and Security Policy', year: 1993 })
  const run = (screen?: (r: { items: Array<{ id: string; foundational?: boolean }> }) => Promise<unknown>) => discoverSources({
    spec: intergovSpec, topic: INTERGOV, now: NOW, env: noLocalIndex, http, classics: true, limit: 25,
    connectors: { openalex: fake('openalex', [old]), crossref: fake('crossref', []) }, ...(screen ? { screen: screen as never } : {}),
  })

  it('deterministicki: temeljni rad stariji od prozora ostaje relevantan, ulazi u rad i nosi oznaku temeljnog djela', async () => {
    const yearFrom = filtersFromSpec(intergovSpec, NOW).yearFrom ?? 0
    const res = await run()
    const moravcsik = res.candidates.find((c) => /Preferences and Power in the European Community/.test(c.title))
    expect(moravcsik).toMatchObject({ relevanceLevel: 'relevant', relevanceBasis: 'temeljni', foundational: true })
    expect(moravcsik!.year!).toBeLessThan(yearFrom)
  })
  it('negativna kontrola: isti pojmovi i godina iz obicne pretrage ispadaju na prozoru godina (nije temeljno djelo)', async () => {
    const res = await run()
    expect([...res.candidates, ...res.maybe, ...res.reserve].map((c) => c.id)).not.toContain('doi:10.1/old')
  })
  it('probir modelom dobiva oznaku temeljnog djela samo za radove koraka temeljnih radova', async () => {
    let items: Array<{ id: string; title?: string; foundational?: boolean }> = []
    await run(async (r) => { items = r.items; return [] })
    const classic = items.find((i) => /Preferences and Power/.test(i.title ?? ''))
    expect(classic?.foundational).toBe(true)
    expect(items.filter((i) => !i.foundational).length).toBeGreaterThan(0)
  })
})

describe('rok pretrage i korak temeljnih radova', () => {
  it('dva zahtjeva temeljnih radova zavrsavaju do roka + jednog zadanog timeouta (ruta: rok 40 s, maxDuration 60 s)', async () => {
    const { classicsTimeoutMs } = await import('./discover')
    const { DEFAULT_TIMEOUT_MS } = await import('./http')
    for (const elapsed of [0, 10_000, 25_000, 33_000, 39_999, 40_000]) {
      const t = classicsTimeoutMs(elapsed, 40_000)!
      expect(elapsed + 2 * t, String(elapsed)).toBeLessThanOrEqual(40_000 + DEFAULT_TIMEOUT_MS)
      expect(t).toBeGreaterThanOrEqual(3_000)
    }
    // Negativna kontrola: s dovoljno vremena i bez roka korak dobiva puni zadani timeout (bez gubitka temeljnih radova).
    expect(classicsTimeoutMs(5_000, 40_000)).toBe(DEFAULT_TIMEOUT_MS)
    expect(classicsTimeoutMs(5_000, undefined)).toBeUndefined()
  })
})

describe('profil koji trazi knjige (nalaz 2026-12-20: FPZG 0 knjiga od najmanje 3)', () => {
  const mk = (id: string, bucket: RankedSource['bucket'], screening: 'yes' | 'maybe' | 'no', score: number, type: SourceCandidate['type'] = 'article'): RankedSource => ({ ...cand({ id, doi: id.replace('doi:', ''), title: `Euroskepticizam ${id}`, type }), score, relevance: 0.5, bucket, relevanceLevel: 'maybe', relevanceBasis: 'pojmovi', relevanceReason: 'Djelomicno.', headHit: true, screening })
  const articles = [mk('doi:10.1/a1', 'peerReviewed', 'yes', 0.9), mk('doi:10.1/a2', 'peerReviewed', 'maybe', 0.8), mk('doi:10.1/a3', 'peerReviewed', 'maybe', 0.7)]
  const books = [mk('doi:10.1/b1', 'books', 'maybe', 0.3, 'book'), mk('doi:10.1/b2', 'books', 'maybe', 0.2, 'book'), mk('doi:10.1/b3', 'books', 'no', 0.9, 'book'), mk('doi:10.1/b4', 'books', 'maybe', 0.5, 'book')]
  const judged = [...articles, ...books]
  const reasons = new Map([['doi:10.1/b4', 'druga regija; teorijski okvir']])

  it('manjak knjiga dopunjuje knjigama "mozda" po bodovima, nikad "ne" ni drugom regijom, umjesto najslabijeg clanka', () => {
    const out = ensureBooks(articles, judged, 2, reasons)
    expect(out.added).toBe(2)
    expect(out.picked.filter((p) => p.bucket === 'books').map((p) => p.id).sort()).toEqual(['doi:10.1/b1', 'doi:10.1/b2'])
    expect(out.picked.map((p) => p.id)).not.toContain('doi:10.1/b3')
    expect(out.picked.map((p) => p.id)).not.toContain('doi:10.1/b4')
    expect(out.picked.every((p) => p.bucket !== 'books' || p.relevanceReason?.startsWith(TOP_UP_LABEL))).toBe(true)
    expect(out.picked).toHaveLength(3 + 0) // zamjena, ne rast: dva najslabija clanka su izasla
    expect(out.picked.map((p) => p.id)).toContain('doi:10.1/a1')
  })

  it('negativna kontrola: dovoljno knjiga, profil bez knjiga ili bez prihvatljivih knjiga ne mijenja popis', () => {
    expect(ensureBooks([...articles, books[0]], judged, 1, reasons)).toEqual({ picked: [...articles, books[0]], added: 0 })
    expect(ensureBooks(articles, judged, 0, reasons).added).toBe(0)
    expect(ensureBooks(articles, [...articles, books[2], books[3]], 2, reasons)).toEqual({ picked: articles, added: 0 })
  })

  it('probir dobiva i knjige slabijeg ranga kad profil trazi knjige; bez zahtjeva ne', () => {
    const ranked = [...articles, ...books].map((r) => ({ ...r, relevanceLevel: 'relevant' as const }))
    const pool = { ranked, coverage: [], queries: [], filters: filtersFromSpec(spec, NOW), warnings: [], retrievedAt: NOW.toISOString(), excluded: [], concepts: ['euroskepticizam'], rows: {} }
    expect(screenItems(pool, 1, 2).filter((r) => r.bucket === 'books').length).toBeGreaterThanOrEqual(2)
    expect(screenItems(pool, 1, 0).filter((r) => r.bucket === 'books')).toHaveLength(0)
  })
})

describe('pravo: pravni upiti, filtar podrucja i web pogoci (nalaz 2026-12-20, krug 6)', () => {
  const LAW_TOPIC = 'Granice nadzora poslodavca nad zaposlenicima u hrvatskom pravu nakon stupanja na snagu GDPR-a'
  const lawSpec = resolvePaperSpec({ discipline: 'pravo', workType: 'd', topic: LAW_TOPIC })
  const proposal = [{ hr: 'nadzor zaposlenika', en: 'employee monitoring', strong: true }]

  it('upiti za pravo nose pravni kvalifikator i idu ispred golog pojma; za druge struke ostaju kakvi jesu', async () => {
    const oa = fake('openalex', [])
    await discoverSources({ spec: lawSpec, topic: LAW_TOPIC, now: NOW, env: noLocalIndex, limit: 5, proposedConcepts: proposal, connectors: { openalex: oa, crossref: fake('crossref', []) } })
    expect(oa.calls[0]).toMatch(/law$/)
    expect(oa.calls.slice(0, 3).join(' | ')).toMatch(/labour law/)
    expect(oa.calls).not.toContain('employee monitoring') // gol pojam vraca tehnicke naslove
    const other = fake('openalex', [])
    await discoverSources({ spec, topic: TOPIC, now: NOW, env: noLocalIndex, limit: 5, connectors: { openalex: other, crossref: fake('crossref', []) } })
    expect(other.calls.some((q) => /\blaw\b/.test(q))).toBe(false)
  })

  it('OpenAlex pretraga dobiva filtar podrucja (drustvene znanosti) samo kad se trazi', async () => {
    const { openalexSearch } = await import('./connectors/openalex')
    const log: Array<{ url: string; headers: Record<string, string> }> = []
    const http = testClient([{ match: 'api.openalex.org', body: { results: [] } }], {}, log)
    const ctx = { http, env: noLocalIndex, limit: 10, now: NOW }
    await openalexSearch('employee monitoring law', ctx, { fields: [33] })
    await openalexSearch('employee monitoring law', ctx)
    expect(decodeURIComponent(log[0].url)).toContain('primary_topic.field.id:33')
    expect(log[1].url).not.toContain('primary_topic')
  })

  // Prije je pogodak bez razloga koji pogada pojam tiho otpadao; test 9 je pokazao da tako nestaju bas sluzbeni izvori (DZS, Europski parlament).
  it('web pogodak bez pojma teme u naslovu ide na "mozda" i bez razloga koji ga pogada; zabranjen jezik otpada, s razlogom u rezultatu', async () => {
    const mkHit = (why: string, language = 'hr'): WebHit => ({ url: 'https://repozitorij.example.hr/object/1', title: 'Smjernice radni odnosi', authors: [], year: 2023, venue: 'Agencija', doi: null, language, type: 'izvjestaj', why })
    const run = (h: WebHit) => discoverSources({ spec: lawSpec, topic: LAW_TOPIC, now: NOW, env: noLocalIndex, http: testClient([]), limit: 5, proposedConcepts: proposal, web: [h], connectors: { openalex: fake('openalex', []), crossref: fake('crossref', []) } })
    for (const why of ['Pravni temelji nadzora zaposlenika i videonadzor u radnim prostorijama.', '']) {
      const res = await run(mkHit(why))
      expect(res.maybe.map((c) => c.title)).toContain('Smjernice radni odnosi')
      expect(res.webDropped).toBeUndefined()
    }
    const foreign = await run(mkHit('', 'de'))
    expect([...foreign.maybe, ...foreign.candidates, ...foreign.reserve].map((c) => c.title)).not.toContain('Smjernice radni odnosi')
    expect(foreign.webDropped).toEqual([{ title: 'Smjernice radni odnosi', url: 'https://repozitorij.example.hr/object/1', reason: 'jezik izvora (de) nije među dopuštenima' }])
    expect(foreign.warnings.join(' ')).toContain('Pogoci web pretrage koji nisu ušli na popis (1)')
  })
})
