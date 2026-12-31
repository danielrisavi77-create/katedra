import { randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolvePaperSpec } from '../../server/writing-engine/paper-spec'
import type { DiscoverOptions, DiscoverPool, DiscoverResult, RankedSource } from '../../server/sources/discover'
import type { SourceCandidate } from '../../server/sources/types'
import { createFileProvider } from './datoteke'
import { WEB_SEARCH_TASK_LINE } from '../../server/sources/web-search'
import { legalEvidence } from '../../server/legal-texts'
import { topicConcepts } from '../../server/sources/concepts'
import { treatyCandidates } from '../../server/sources/primary'
import { pipelineSourceFromCandidate } from './datoteke'
import { runDiscoveryStep, unsignedScreenRows } from './discovery'
import { signScreenAnswer } from '../../server/sources/verdict-token'
import { parseScreenAnswer } from '../../manuscript/source-screening'

const TOPIC = 'Prisutnost i intenzitet populizma u komunikaciji vodećih političara na društvenim mrežama tijekom kampanje za hrvatske parlamentarne izbore 2024.'
const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'z', topic: TOPIC })
const MIN = spec.minSources.total
const testCase = { id: 'pop', topic: TOPIC, researchQuestion: 'Koliko je populizma?' }
const cand = (i: number): SourceCandidate => ({ id: `doi:10.1/${i}`, title: `Populism ${i}`, authors: [{ family: 'A', given: 'B' }], year: 2022, venue: null, type: 'article', doi: `10.1/${i}`, url: null, oaPdfUrl: null, abstract: null, language: 'en', citedBy: 0, provider: ['openalex'], peerReviewed: true, retrievedAt: '2026-12-11T00:00:00Z' })
const many = (n: number) => Array.from({ length: n }, (_, i) => cand(i))
const result = (list: SourceCandidate[], queries: string[] = ['populizam politicari']): DiscoverResult => ({ candidates: list as DiscoverResult['candidates'], coverage: [], mix: { target: { primary: 0, peerReviewed: 0, books: 0, other: 0 }, actual: { primary: 0, peerReviewed: 0, books: 0, other: 0 }, shortfall: { primary: 0, peerReviewed: 0, books: 0, other: 0 } }, queries, filters: { yearFrom: null, languages: null, requireAuthor: false, minRelevance: 0.1 }, meetsMinSources: list.length >= MIN, warnings: [], retrievedAt: '', excluded: [], maybe: [], concepts: [], reserve: [] })

const CONCEPTS = '{"pojmovi":[{"hr":"populizam","en":"populism","jak":true},{"hr":"društvene mreže","en":"social media","jak":false}]}'
const HIT_URL = 'https://hrcak.srce.hr/123456'
const WEB_OK = [
  'UPIT: populizam politički komunikacija site:hrcak.srce.hr',
  'UPIT: populism social media politicians',
  `REZULTAT: ${HIT_URL}`,
  'NASLOV: Populizam u političkoj komunikaciji',
  'ISJECAK: Članak o populizmu.',
  'KANDIDATI:',
  JSON.stringify({ kandidati: [{ url: HIT_URL, naslov: 'Populizam u političkoj komunikaciji', autori: ['Horvat, Ana'], godina: 2021, izvor: 'Politička misao', doi: null, jezik: 'hr', vrsta: 'clanak', zasto: 'pojam teme' }, { url: 'https://izmisljeno.example/nije-u-rezultatima', naslov: 'Izmišljen rad', autori: [], godina: 2020, izvor: '', doi: null, jezik: 'hr', vrsta: 'clanak', zasto: 'x' }] }),
].join('\n')

function setup() {
  const out = mkdtempSync(path.join(tmpdir(), 'dis-'))
  const provider = createFileProvider({ outDir: out, constants: { system: 'S', maxOutputTokens: 100 } })
  const write = (step: string, text: string) => { mkdirSync(path.join(out, 'odgovori', 'pop'), { recursive: true }); writeFileSync(path.join(out, 'odgovori', 'pop', `${step}.txt`), text) }
  // Prva dva koraka otkrivanja (pojmovi, web pretraga) odgovorena; web odgovor je zadani ili zadan.
  const answer = (web: string = WEB_OK) => { write('pojmovi', CONCEPTS); write('web-pretraga', web) }
  return { out, provider, answer, write }
}

describe('korak otkrivanja izvora u datoteke-nacinu', () => {
  it('bez odgovora "pojmovi" slucaj ceka; zahtjev ide ulozi checks (Haiku), s ogradenom temom', async () => {
    const { out, provider } = setup()
    let discovered = 0
    const step = await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: null, cached: null, discover: async () => { discovered += 1; return result(many(MIN)) } })
    expect(step).toMatchObject({ status: 'ceka', pending: ['pojmovi'] })
    expect(discovered).toBe(0)
    const req = JSON.parse(readFileSync(path.join(out, 'zahtjevi', 'pop', 'pojmovi.json'), 'utf8'))
    expect(req).toMatchObject({ role: 'checks', model: 'claude-haiku-5-5' })
    expect(req.messages[0].content).toContain('<<<PODACI: tema>>>')
    expect(existsSync(path.join(out, 'zahtjevi', 'pop', 'upiti.json'))).toBe(false)
  })

  it('s pojmovima, a bez web odgovora slucaj ceka na "web-pretraga": uputa trazi stvarni WebSearch, najvise 5 pretraga i format datoteke', async () => {
    const { out, provider, write } = setup()
    write('pojmovi', CONCEPTS)
    const step = await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: null, cached: null, discover: async () => result(many(MIN)) })
    expect(step).toMatchObject({ status: 'ceka', pending: ['web-pretraga'] })
    const req = JSON.parse(readFileSync(path.join(out, 'zahtjevi', 'pop', 'web-pretraga.json'), 'utf8'))
    expect(req).toMatchObject({ role: 'checks', model: 'claude-haiku-5-5', maxOutputTokens: 8000 + 6144 })
    expect(req.system).toContain('WebSearch')
    expect(req.system).toContain('najviše 5 pretraga')
    expect(req.system).toContain('REZULTAT:')
    expect(req.system).toContain('KANDIDATI:')
    expect(req.system).toContain('mcp__remote-devices__')
    expect(req.system).toContain(WEB_SEARCH_TASK_LINE)
    // pojmovi iz odgovora koraka "pojmovi" ulaze u web upit kao u produkciji
    expect(req.messages[0].content).toContain('populizam')
  })

  it('profil i program slucaja idu u otkrivanje kao jezik studija; bez njih studyText je prazan', async () => {
    const { provider, answer } = setup()
    answer()
    let seen: DiscoverOptions | null = null
    const discover = async (o: DiscoverOptions) => { seen = o; return result(many(MIN)) }
    await runDiscoveryStep({ provider, testCase: { ...testCase, profileId: 'unizd-francuski-diplomski', programme: 'Francuski jezik i književnost' }, spec, exclusion: undefined, supplied: null, cached: null, discover })
    expect(seen!.studyText).toContain('unizd-francuski-diplomski')
    await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: null, cached: null, discover })
    expect(seen!.studyText).toBe('')
  })

  it('s odgovorima ide u otkrivanje: pojmovi i web pogoci (samo poveznice iz rezultata) u opcijama, izvjesce nosi oznaku nacina', async () => {
    const { provider, answer } = setup()
    answer()
    let seen: DiscoverOptions | null = null
    const step = await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: null, cached: null, discover: async (o) => { seen = o; return result(many(MIN)) } })
    expect(step).toMatchObject({ status: 'gotovo', origin: 'registri' })
    expect(seen!.researchQuestion).toBe('Koliko je populizma?')
    expect(seen!.proposedConcepts).toEqual([{ hr: 'populizam', en: 'populism', strong: true }, { hr: 'društvene mreže', en: 'social media', strong: false }])
    expect(seen!.web?.map((h) => h.url)).toEqual([HIT_URL]) // izmisljena poveznica nije medu rezultatima
    expect((seen as unknown as { expand?: unknown }).expand).toBeUndefined()
    const done = step as { modelStep?: { step: string }; webStep?: { step: string; model: string }; webReport?: { mode: string; searches: number; hits: number; rejected: number; results: number; queries: string[] } }
    expect(done.modelStep).toMatchObject({ step: 'pojmovi', model: 'claude-haiku-5-5' })
    expect(done.webStep).toMatchObject({ step: 'web-pretraga', model: 'claude-haiku-5-5' })
    expect(done.webReport).toMatchObject({ searches: 2, hits: 1, rejected: 1, results: 1 })
    expect(done.webReport?.mode).toContain('pretplatnički alat WebSearch')
    expect(done.webReport?.mode).toContain('NE kroz API alat web_search')
  })

  it('negativna kontrola: kad agent ne upise nijedan rezultat, nijedan kandidat ne prolazi (web pogoci prazni), a registri nose pretragu', async () => {
    const { provider, answer } = setup()
    answer(`UPIT: x\nKANDIDATI:\n${JSON.stringify({ kandidati: [{ url: HIT_URL, naslov: 'Populizam u političkoj komunikaciji' }] })}`)
    let seen: DiscoverOptions | null = null
    await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: null, cached: null, discover: async (o) => { seen = o; return result(many(MIN)) } })
    expect(seen!.web).toEqual([])
  })

  it('premalo izvora staje slucaj s jasnim razlogom, ne ide dalje u plan', async () => {
    const { provider, answer } = setup()
    answer()
    const step = await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: null, cached: null, discover: async () => result(many(MIN - 1), ['q1', 'q2']) })
    expect(step.status).toBe('ceka')
    expect((step as { reason: string }).reason).toContain(`premalo izvora: ${MIN - 1} od najmanje ${MIN}`)
    expect((step as { reason: string }).reason).toContain('q1 | q2')
  })

  it('premalo izvora zbog izvora druge regije: razlog slucaja nosi poruku i prijedlog, bez te poruke razloga nema', async () => {
    const { provider, answer } = setup()
    answer()
    const note = 'Popis staje ispod najmanjeg broja namjerno: 3 izvora koje je model označio kao drugu regiju, populaciju ili jezik ne pogađa pitanje rada. Prijedlog: proširi upite.'
    const withNote = await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: null, cached: null, discover: async () => ({ ...result(many(MIN - 1)), warnings: [note] }) })
    expect((withNote as { reason: string }).reason).toContain('drugu regiju, populaciju ili jezik')
    expect((withNote as { reason: string }).reason).toContain('Prijedlog')
    const without = await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: null, cached: null, discover: async () => result(many(MIN - 1)) })
    expect((without as { reason: string }).reason).not.toContain('drugu regiju')
  })

  it('0 kandidata (izvorni kvar) takoder staje; pad otkrivanja daje razlog', async () => {
    const { provider, answer } = setup()
    answer('smece bez formata')
    expect(await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: null, cached: null, discover: async () => result([]) })).toMatchObject({ status: 'ceka' })
    const failed = await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: null, cached: null, discover: async () => { throw new Error('mreza') } })
    expect((failed as { reason: string }).reason).toContain('otkrivanje nije uspjelo: mreza')
  })

  it('dostavljeni i predmemorirani izvori: dovoljno prolazi, premalo staje ili se predmemorija zanemaruje', async () => {
    const { provider, answer } = setup()
    expect(await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: many(MIN), cached: null })).toMatchObject({ status: 'gotovo', origin: 'dostavljeno' })
    expect(await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: many(MIN - 1), cached: null })).toMatchObject({ status: 'ceka' })
    expect(await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: null, cached: many(MIN) })).toMatchObject({ status: 'gotovo', origin: 'predmemorija' })
    answer()
    let called = 0
    const stale = await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: null, cached: [], discover: async () => { called += 1; return result(many(MIN)) } })
    expect(called).toBe(1)
    expect(stale).toMatchObject({ status: 'gotovo', origin: 'registri' })
  })

  it('bez kuke discover: skup kandidata (mreza) pa ocjena modelom "probir"; bez odgovora slucaj ceka i vraca skup za predmemoriju', async () => {
    const { out, provider, answer } = setup()
    answer()
    const ranked = (i: number, level: 'relevant' | 'maybe'): RankedSource => ({ ...cand(i), score: 1 - i / 100, relevance: 1, bucket: 'peerReviewed', relevanceLevel: level, relevanceReason: 'Pogađa jezgru teme.', relevanceBasis: 'pojmovi' })
    const pool: DiscoverPool = { ranked: [...Array.from({ length: MIN + 2 }, (_, i) => ranked(i, 'relevant')), ranked(99, 'maybe')], coverage: [], queries: ['populizam'], filters: { yearFrom: null, languages: null, requireAuthor: false, minRelevance: 0.1 }, warnings: [], retrievedAt: '2026-12-12T00:00:00Z', excluded: [], concepts: ['populizam'], rows: {} }
    const waiting = await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: null, cached: null, cachedPool: pool })
    expect(waiting).toMatchObject({ status: 'ceka', pending: ['probir'] })
    expect((waiting as { pool?: DiscoverPool }).pool).toBe(pool)
    const req = JSON.parse(readFileSync(path.join(out, 'zahtjevi', 'pop', 'probir.json'), 'utf8'))
    expect(req).toMatchObject({ role: 'checks', model: 'claude-haiku-5-5' })
    expect(req.messages[0].content).toContain('<<<PODACI: kandidati')

    // Model prihvaca sve osim jednog, jedan bez razloga; "mozda" ostaje izvan rada.
    const verdicts = pool.ranked.map((r, i) => ({ id: r.id, ocjena: i === 0 ? 'ne' : 'da', ...(i === 1 ? {} : { razlog: 'teorijski okvir: populizam' }) }))
    writeFileSync(path.join(out, 'odgovori', 'pop', 'probir.txt'), JSON.stringify({ ocjene: verdicts }))
    const done = await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: null, cached: null, cachedPool: pool })
    expect(done.status).toBe('gotovo')
    const ids = (done as { candidates: SourceCandidate[] }).candidates.map((c) => c.id)
    expect(ids).toHaveLength(MIN)
    expect(ids).not.toContain(pool.ranked[0].id) // "ne"
    expect(ids).not.toContain(pool.ranked[1].id) // "da" bez razloga ide na "mozda"
    expect(ids).not.toContain('doi:10.1/99') // pojmovno "mozda" ni s "da" ne ulazi u rad
    expect((done as { result: DiscoverResult }).result.maybe.map((c) => c.id)).toEqual(expect.arrayContaining([pool.ranked[1].id, 'doi:10.1/99']))
    expect((done as { screenStep?: { step: string } }).screenStep).toMatchObject({ step: 'probir' })
  })

  it('bazen veci od 40 ide u vise poziva probira (kao studio), a ne u jedan', async () => {
    const { out, provider, answer } = setup()
    answer()
    const ranked = (i: number): RankedSource => ({ ...cand(i), score: 1 - i / 100, relevance: 1, bucket: 'peerReviewed', relevanceLevel: 'relevant', relevanceReason: 'Pogađa jezgru teme.', relevanceBasis: 'pojmovi' })
    const pool: DiscoverPool = { ranked: Array.from({ length: 90 }, (_, i) => ranked(i)), coverage: [], queries: ['populizam'], filters: { yearFrom: null, languages: null, requireAuthor: false, minRelevance: 0.1 }, warnings: [], retrievedAt: '2026-12-12T00:00:00Z', excluded: [], concepts: ['populizam'], rows: {} }
    const waiting = await runDiscoveryStep({ provider, testCase, spec: { ...spec, minSources: { ...spec.minSources, total: 90 } }, exclusion: undefined, supplied: null, cached: null, cachedPool: pool })
    expect(waiting).toMatchObject({ status: 'ceka', pending: ['probir', 'probir-2', 'probir-3'] })
    for (const step of ['probir', 'probir-2', 'probir-3']) {
      const lines: string[] = JSON.parse(readFileSync(path.join(out, 'zahtjevi', 'pop', `${step}.json`), 'utf8')).messages[0].content.split('\n')
      expect(lines.filter((line) => line.startsWith('{"id"')).length).toBeLessThanOrEqual(40)
    }
  })

  it('benchmark upit probira nosi oznaku temeljnog djela i citiranost kao produkcija (Moravcsik 1993), a obican kandidat ih nema', async () => {
    const { out, provider, answer } = setup()
    answer()
    const base = { score: 1, relevance: 1, bucket: 'peerReviewed' as const, relevanceLevel: 'relevant' as const, relevanceReason: 'x' }
    const classic: RankedSource = { ...cand(1), ...base, year: 1993, title: 'Preferences and Power in the European Community', citedBy: 9000, foundational: true, classicRank: 0 }
    const plain: RankedSource = { ...cand(2), ...base }
    const pool: DiscoverPool = { ranked: [classic, plain], coverage: [], queries: ['q'], filters: { yearFrom: null, languages: null, requireAuthor: false, minRelevance: 0.1 }, warnings: [], retrievedAt: '2026-12-12T00:00:00Z', excluded: [], concepts: ['populizam'], rows: {} }
    await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: null, cached: null, cachedPool: pool })
    const lines: string[] = JSON.parse(readFileSync(path.join(out, 'zahtjevi', 'pop', 'probir.json'), 'utf8')).messages[0].content.split('\n')
    const c = lines.find((l) => l.includes('doi:10.1/1"'))!
    expect(c).toContain('"temeljno_djelo":true')
    expect(c).toContain('"citiranost":9000')
    expect(lines.find((l) => l.includes('doi:10.1/2"'))).not.toMatch(/temeljno_djelo|citiranost/)
  })

  it('negativna kontrola: kad model odbije dovoljno izvora, slucaj staje (nema dopune sumnjivima)', async () => {
    const { out, provider, answer } = setup()
    answer()
    const pool: DiscoverPool = { ranked: Array.from({ length: MIN }, (_, i) => ({ ...cand(i), score: 1, relevance: 1, bucket: 'peerReviewed' as const, relevanceLevel: 'relevant' as const, relevanceReason: 'x' })), coverage: [], queries: ['q'], filters: { yearFrom: null, languages: null, requireAuthor: false, minRelevance: 0.1 }, warnings: [], retrievedAt: '2026-12-12T00:00:00Z', excluded: [], concepts: ['populizam'], rows: {} }
    await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: null, cached: null, cachedPool: pool })
    writeFileSync(path.join(out, 'odgovori', 'pop', 'probir.txt'), JSON.stringify({ ocjene: pool.ranked.map((r, i) => ({ id: r.id, ocjena: i < 2 ? 'ne' : 'da', razlog: 'teorijski okvir: populizam' })) }))
    const step = await runDiscoveryStep({ provider, testCase, spec, exclusion: undefined, supplied: null, cached: null, cachedPool: pool })
    expect(step.status).toBe('ceka')
    expect((step as { reason: string }).reason).toContain(`premalo izvora: ${MIN - 2} od najmanje ${MIN}`)
  })
})


describe('probir bez potpisa: ista odluka kao potpisani probir na serveru', () => {
  const candidates = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, title: `Rad ${id}`, year: 2021 }))
  // a: da s razlogom, b: da s prekratkim razlogom, c: ne, d: dvostruka ocjena, e: bez ocjene; "x" nije dan kandidat
  const answer = JSON.stringify({ ocjene: [
    { id: 'a', ocjena: 'da', razlog: 'teorijski okvir: intergovernmentalizam' }, { id: 'b', ocjena: 'da', razlog: 'ok' }, { id: 'c', ocjena: 'ne', razlog: 'druga tema' },
    { id: 'd', ocjena: 'da', razlog: 'teorijski okvir: pojam' }, { id: 'd', ocjena: 'ne', razlog: 'druga tema' }, { id: 'x', ocjena: 'da', razlog: 'izmisljeni kandidat' },
  ] })

  it('presude jednake potpisanima (kratkotrajni kljuc samo u testu), a "da" bez razloga je "mozda"', () => {
    const unsigned = unsignedScreenRows(candidates, answer)
    const frame = signScreenAnswer({ key: randomBytes(32), binding: { userId: 'u', projectId: 'p', title: 'Naslov rada' }, candidates, answer, model: 'm', at: '2026-12-12T00:00:00Z' })
    expect(unsigned).toEqual(frame.verdicts.map((v) => ({ id: v.id, verdict: v.verdict, reason: v.reason })))
    expect(unsigned.map((r) => `${r.id}:${r.verdict}`)).toEqual(['a:yes', 'b:maybe', 'c:no'])
  })

  it('negativna kontrola: kad bi se razlog ignorirao, "b" bi prosao kao "da" (provjera razlikuje)', () => {
    expect(parseScreenAnswer(answer).find((r) => r.id === 'b')?.verdict).toBe('yes')
    expect(unsignedScreenRows(candidates, answer).find((r) => r.id === 'b')?.verdict).toBe('maybe')
  })
})

describe('pravni izvori u benchmark putu: katalog ugovora EU i sluzbeni tekst clanaka', () => {
  const topic = 'Koliko teorije intergovernmentalizma objašnjavaju način na koji se oblikuje zajednička vanjska i sigurnosna politika EU i kakvu ulogu u njoj imaju države članice nakon Lisabonskog ugovora.'
  it('tema o ZVSP-u dobiva ugovor iz kataloga, a izvor iz otkrivanja (pipelineSourceFromCandidate) daje odlomke sluzbenog teksta (eu-treaties) uz poglavlje', () => {
    const hits = treatyCandidates(topicConcepts(topic, 'Djeluje li EU kao nadnacionalni akter?'), new Date('2026-12-12T00:00:00Z'))
    expect(hits.length).toBeGreaterThan(0)
    const source = pipelineSourceFromCandidate(hits[0].candidate)
    const passages = legalEvidence({ sources: [{ ...source, abstract: source.abstract }], query: 'zajednička vanjska i sigurnosna politika odlučivanje država članica' })
    expect(passages.length).toBeGreaterThan(0)
    expect(passages[0].sourceId).toBe(source.id)
  })
  it('negativna kontrola: opca tema o EU (stavovi gradana) ne dobiva ugovor kao izvor', () => {
    expect(treatyCandidates(topicConcepts('Stavovi građana o socijalnoj Europi', ''), new Date())).toEqual([])
  })
})

describe('kvote profila u otkrivanju izvora (nalaz testa 5)', () => {
  const withBooks = { ...spec, minSources: { ...spec.minSources, books: 3 } }
  const list = (books: number, n = MIN) => many(n).map((c, i) => (i < books ? { ...c, type: 'book' as const, peerReviewed: false } : c))
  const step = (s: typeof spec, over: Partial<Parameters<typeof runDiscoveryStep>[0]>) => {
    const { provider, answer } = setup()
    answer()
    return runDiscoveryStep({ provider, testCase, spec: s, exclusion: undefined, supplied: null, cached: null, ...over })
  }
  it('profil trazi 3 knjige: 0 u rezultatu, u dostavljenom popisu ili u predmemoriji zaustavlja slucaj s brojkama i prijedlogom', async () => {
    const found = await step(withBooks, { discover: async () => result(list(0)) })
    expect(found).toMatchObject({ status: 'ceka', pending: [] })
    expect((found as { reason: string }).reason).toMatch(/knjige 0 od 3 \(zahtjev profila\).*Prijedlog: dodaj ih ručno/)
    expect((await step(withBooks, { supplied: list(2) }) as { reason: string }).reason).toContain('knjige 2 od 3')
    // Predmemorija bez knjiga ne vrijedi: otkriva se ponovno.
    expect(await step(withBooks, { cached: list(0), discover: async () => result(list(3)) })).toMatchObject({ status: 'gotovo', origin: 'registri' })
  })
  it('negativna kontrola: dovoljno knjiga prolazi, a bez izricitog zahtjeva manjak prema omjeru struke ne zaustavlja', async () => {
    expect(await step(withBooks, { supplied: list(3) })).toMatchObject({ status: 'gotovo' })
    expect(spec.minSources.books).toBeNull()
    expect(await step(spec, { discover: async () => result(list(0)) })).toMatchObject({ status: 'gotovo' })
  })
})
