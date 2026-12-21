// Pravo, drugi krug (test engina 2026-12-20, t4 pravo diplomski: 20 od 25 izvora). Uzroci su bili u logici probira i dopune,
// ne u modelu: EU pravo i ESLJP su vodili kao "druga regija", AZOP je ostajao "mozda", citiranost je dizala nepravni rad u
// temeljno djelo, a rjecnicki par pojma (Opca uredba / GDPR) i dvostruki pojam kvarili su pojmove.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { discoverSources, filtersFromSpec, isOfficialPrimary, selectFromPool, TOP_UP_LABEL, type RankedSource } from './discover'
import { conceptQueries, topicConcepts, validateProposedConcepts } from './concepts'
import { isLegalWork, isOffTopicReason } from './screen'
import { buildScreenPrompt, LEGAL_SCREEN_LINES } from './screen-prompt'
import { testClient } from './testing'
import type { ProviderId, SourceCandidate, SourceConnector } from './types'
import { resolvePaperSpec } from '../writing-engine/paper-spec'
import type { WebHit } from '../../manuscript/source-web'

const NOW = new Date('2026-12-11T10:00:00Z')
const fx = (name: string) => JSON.parse(readFileSync(path.join(__dirname, '__fixtures__', name), 'utf8'))
const TOPIC = 'Granice nadzora poslodavca nad zaposlenicima u hrvatskom pravu nakon stupanja na snagu GDPR-a'
const QUESTION = 'Gdje su granice dopuštenog nadzora poslodavca nad zaposlenicima prema GDPR-u i hrvatskom Zakonu o radu?'
const lawSpec = resolvePaperSpec({ discipline: 'pravo', workType: 'd', topic: TOPIC })

function cand(over: Partial<SourceCandidate> & { title: string }): SourceCandidate {
  return {
    id: over.id ?? `x:${over.title}`, authors: [{ family: 'A', given: 'B' }], year: 2022, venue: null, type: 'article', doi: null, url: null, oaPdfUrl: null,
    abstract: null, language: 'en', citedBy: 0, provider: ['openalex'], peerReviewed: true, retrievedAt: NOW.toISOString(), ...over,
  }
}
function fake(id: ProviderId, results: SourceCandidate[]): SourceConnector {
  return { id, label: id, async search() { return { candidates: results } } }
}

describe('minimum za pravni diplomski dolazi iz tablice struke, ne iz probira', () => {
  it('profil bez minimuma: 25 izvora za diplomski rad iz prava (DEFAULT_MIN_SOURCES)', () => {
    expect(lawSpec.minSources.total).toBe(25)
    expect(lawSpec.provenance.minSources).toBe('struka')
  })
})

describe('"druga regija" za pravo: EU pravo, ESLJP i usporedna pravna literatura nisu druga regija', () => {
  it('razlog koji sam imenuje EU pravo, ESLJP ili usporedbu nije izvan teme samo za pravo', () => {
    for (const reason of ['druga regija: praksa ESLJP o članku 8. Konvencije', 'druga regija (EU), uredba o zaštiti podataka', 'druga regija, usporedno pravo o videonadzoru']) {
      expect(isOffTopicReason(reason, { discipline: 'pravo' })).toBe(false)
      expect(isOffTopicReason(reason)).toBe(true) // bez konteksta ponasanje je staro
      expect(isOffTopicReason(reason, { discipline: 'drustvene' })).toBe(true)
    }
  })
  it('pravni rad o istom institutu iz druge zemlje ne ispada, nepravni empirijski rad iz druge zemlje i dalje ispada (negativna kontrola)', () => {
    const legal = cand({ title: 'Video surveillance of workers under Serbian law', abstract: 'Legal analysis of the Labour Act.' })
    const empirical = cand({ title: 'Employee perceptions of monitoring and trust in Australian firms', abstract: 'Survey of 400 employees.' })
    expect(isLegalWork(legal)).toBe(true)
    expect(isLegalWork(empirical)).toBe(false)
    expect(isOffTopicReason('nadzor zaposlenika, druga regija (Srbija)', { discipline: 'pravo', candidate: legal })).toBe(false)
    expect(isOffTopicReason('nadzor zaposlenika i povjerenje, druga regija (Australija)', { discipline: 'pravo', candidate: empirical })).toBe(true)
  })
  it('dopuna do minimuma uvrstava pravni rad "druge regije" za pravo, a nepravni rad ostaje izvan nje', () => {
    const mk = (id: string, title: string, abstract: string, score: number): RankedSource => ({ ...cand({ id, doi: id.slice(4), title, abstract }), score, relevance: 0.5, bucket: 'peerReviewed', relevanceLevel: 'maybe', relevanceBasis: 'pojmovi', relevanceReason: 'Djelomicno.', headHit: true, screening: 'maybe' })
    const ranked = [
      mk('doi:10.1/a', 'Employee monitoring and the ECtHR: Barbulescu v Romania', 'Case law on Article 8 ECHR.', 0.9),
      mk('doi:10.1/b', 'Employee monitoring under the GDPR: comparative law', 'Legal comparison of data protection law.', 0.8),
      mk('doi:10.1/c', 'Employee perceptions of monitoring in Australian firms', 'Survey of employees.', 0.7),
    ]
    const small = { ...lawSpec, minSources: { ...lawSpec.minSources, total: 3 } }
    const pool = { ranked, coverage: [], queries: [], filters: filtersFromSpec(lawSpec, NOW), warnings: [], retrievedAt: NOW.toISOString(), excluded: [], concepts: ['nadzor zaposlenika'], rows: {} }
    const verdicts = new Map(ranked.map((r) => [r.id, 'maybe' as const]))
    const reasons = new Map([['doi:10.1/a', 'druga regija (ESLJP), pravo na privatnost'], ['doi:10.1/b', 'druga regija, usporedno pravo o istom institutu'], ['doi:10.1/c', 'druga regija (Australija)']])
    const res = selectFromPool(pool, { spec: small, screening: { verdicts, reasons } })
    expect(res.candidates.map((c) => c.id).sort()).toEqual(['doi:10.1/a', 'doi:10.1/b'])
    expect(res.candidates.every((c) => c.relevanceReason?.startsWith(TOP_UP_LABEL))).toBe(true)
    // negativna kontrola: ista ocjena u drustvenim znanostima isklucuje sva tri, uz poruku
    const soc = resolvePaperSpec({ discipline: 'drustvene', workType: 'd', topic: TOPIC })
    const socSmall = { ...soc, minSources: { ...soc.minSources, total: 3 } }
    const none = selectFromPool(pool, { spec: socSmall, screening: { verdicts, reasons } })
    expect(none.candidates).toEqual([])
    expect(none.warnings.join(' ')).toContain('namjerno')
  })
})

describe('uputa probira za pravo', () => {
  const request = { topic: TOPIC, researchQuestion: QUESTION, inclusion: [], exclusion: [], items: [{ id: 'doi:10.1/a', title: 'x', abstract: null, year: 2020 }] }
  it('za pravo uputa kaze da EU pravo i ESLJP nisu druga regija, da su AZOP i propisi "da" i da citiranost ne podize nepravni rad', () => {
    const { system } = buildScreenPrompt({ ...request, discipline: 'pravo' })
    for (const line of LEGAL_SCREEN_LINES) expect(system).toContain(line)
    expect(system).toMatch(/NISU "druga regija"/)
    expect(system).toMatch(/AZOP/)
    expect(system).toMatch(/ne podiže nepravni empirijski rad/)
  })
  it('negativna kontrola: za druge struke i bez struke uputa nema pravnih redaka', () => {
    for (const discipline of ['drustvene', undefined]) {
      const { system } = buildScreenPrompt({ ...request, ...(discipline ? { discipline } : {}) })
      expect(system).not.toContain('Struka rada je PRAVO')
      expect(system).not.toContain('AZOP')
    }
  })
})

describe('primarna gradja: dokument nadleznog tijela sa sluzbene domene (AZOP)', () => {
  const azop = (title: string, abstract: string | null): WebHit => ({ url: 'https://azop.hr/wp-content/uploads/2023/11/smjernice.pdf', title, authors: [], year: 2023, venue: 'Agencija za zaštitu osobnih podataka', doi: null, language: 'hr', type: 'izvjestaj', why: abstract ?? '' })
  const run = (discipline: 'pravo' | 'drustvene', hit: WebHit) => discoverSources({
    spec: resolvePaperSpec({ discipline, workType: 'd', topic: TOPIC }), topic: TOPIC, researchQuestion: QUESTION, now: NOW, env: {}, limit: 10,
    // Potvrda web pogotka inače ide pravim HTTP klijentom na registre: test je ovisio o mreži i istjecao u CI-ju.
    http: testClient([]),
    proposedConcepts: [{ hr: 'nadzor zaposlenika', en: 'employee monitoring', strong: true }], web: [hit],
    connectors: { openalex: fake('openalex', []), crossref: fake('crossref', []) },
  })
  it('smjernica AZOP-a koja pogada glavni pojam je za pravo relevantna primarna gradja (ne "mozda")', async () => {
    const res = await run('pravo', azop('Smjernice o nadzoru zaposlenika i radni odnosi', 'Nadzor zaposlenika, videonadzor i zaštita osobnih podataka radnika.'))
    const hit = [...res.candidates, ...res.maybe, ...res.reserve].find((c) => c.title.startsWith('Smjernice o nadzoru'))
    expect(hit).toMatchObject({ relevanceLevel: 'relevant', relevanceBasis: 'primarni', bucket: 'primary' })
  })
  it('negativna kontrola: ista smjernica za drugu struku, odnosno dokument izvan sluzbene domene ili bez glavnog pojma, nije primarna gradja', async () => {
    const hit = azop('Smjernice o nadzoru zaposlenika i radni odnosi', 'Nadzor zaposlenika, videonadzor i zaštita osobnih podataka radnika.')
    const soc = await run('drustvene', hit)
    expect([...soc.candidates, ...soc.maybe, ...soc.reserve].find((c) => c.title.startsWith('Smjernice'))?.relevanceBasis).not.toBe('primarni')
    expect(isOfficialPrimary({ type: 'report', url: 'https://repozitorij.example.hr/x.pdf', oaPdfUrl: null })).toBe(false)
    expect(isOfficialPrimary({ type: 'article', url: 'https://azop.hr/x', oaPdfUrl: null })).toBe(false)
    expect(isOfficialPrimary({ type: 'report', url: 'https://azop.hr/x', oaPdfUrl: null })).toBe(true)
    const offTopic = await run('pravo', azop('Godišnje izvješće o poslovanju agencije', 'Proračun i kadrovi.'))
    expect([...offTopic.candidates, ...offTopic.maybe, ...offTopic.reserve].find((c) => c.title.startsWith('Godišnje izvješće'))?.relevanceBasis).not.toBe('primarni')
  })
})

describe('temeljno djelo po citiranosti u pravu', () => {
  const INTERGOV = 'Koliko teorije intergovernmentalizma objašnjavaju zajedničku vanjsku i sigurnosnu politiku EU nakon Lisabonskog ugovora'
  const http = testClient([
    { match: /filter=title_and_abstract\.search\.exact/, body: fx('openalex-classics-seeds.json') },
    { match: /filter=openalex%3A/, body: fx('openalex-classics-refs.json') },
  ])
  const run = (discipline: 'pravo' | 'drustvene') => discoverSources({
    spec: resolvePaperSpec({ discipline, workType: 'd', topic: INTERGOV }), topic: INTERGOV, now: NOW, env: {}, http, classics: true, limit: 25,
    connectors: { openalex: fake('openalex', []), crossref: fake('crossref', []) },
  })
  it('negativna kontrola: za drustvene znanosti isti nepravni radovi su temeljna djela', async () => {
    const res = await run('drustvene')
    expect(res.candidates.some((c) => c.foundational === true)).toBe(true)
  })
  it('za pravo nepravni empirijski rad s visokom citiranoscu ne postaje temeljno djelo', async () => {
    const res = await run('pravo')
    const all = [...res.candidates, ...res.maybe, ...res.reserve]
    expect(all.filter((c) => c.foundational === true || c.relevanceBasis === 'temeljni').filter((c) => !isLegalWork(c))).toEqual([])
  })
})

describe('pojmovi teme: rjecnicki par i dvostruki pojam', () => {
  it('hrvatski naziv Opce uredbe ne biva odbijen kad tema kaze GDPR (i obrnuto)', () => {
    const viaGdpr = validateProposedConcepts([{ hr: 'Opća uredba o zaštiti podataka', en: 'General Data Protection Regulation', strong: true }], 'Nadzor zaposlenika nakon GDPR-a', '', topicConcepts('Nadzor zaposlenika nakon GDPR-a').groups)
    expect(viaGdpr.rejected).toEqual([])
    expect(viaGdpr.covered.map((c) => c.hr)).toEqual(['Opća uredba o zaštiti podataka'])
    const reverse = validateProposedConcepts([{ hr: 'GDPR', en: 'GDPR', strong: true }], 'Nadzor zaposlenika prema Općoj uredbi o zaštiti podataka', '', topicConcepts('Nadzor zaposlenika prema Općoj uredbi o zaštiti podataka').groups)
    expect(reverse.rejected).toEqual([])
    const t = topicConcepts(TOPIC, QUESTION, [{ hr: 'Opća uredba o zaštiti podataka', en: 'General Data Protection Regulation', strong: true }])
    expect(t.proposal?.accepted).toContain('Opća uredba o zaštiti podataka')
    expect(t.proposal?.rejected.map((r) => r.hr)).not.toContain('Opća uredba o zaštiti podataka')
  })
  it('negativna kontrola: pojam kojeg nema u temi i dalje se odbija', () => {
    const t = topicConcepts(TOPIC, QUESTION, [{ hr: 'porez na dohodak', en: 'income tax', strong: true }])
    expect(t.proposal?.rejected.map((r) => r.hr)).toContain('porez na dohodak')
  })
  it('videonadzor se ne pojavljuje dvaput (pojam modela i srodni pojam rjecnika) ni u upitima', () => {
    const t = topicConcepts(TOPIC, QUESTION, [
      { hr: 'nadzor poslodavca nad zaposlenicima', en: 'employee monitoring', strong: true },
      { hr: 'videonadzor', en: 'video surveillance', strong: true },
    ])
    expect(t.groups.filter((g) => !g.geo && /videon/.test(g.hr.toLowerCase().replace(/\s/g, ''))).length).toBeLessThanOrEqual(1)
    const q = conceptQueries(t, 10)
    for (const list of [q.hr, q.en]) for (const query of list) {
      const words = query.toLowerCase().split(' ')
      expect(new Set(words).size, query).toBe(words.length)
    }
  })
  it('negativna kontrola: bez prijedloga modela srodni videonadzor se i dalje dodaje jednom uz nadzor zaposlenika', () => {
    const t = topicConcepts('Nadzor zaposlenika na radnom mjestu')
    expect(t.groups.filter((g) => g.key === 'videoSurveillance')).toHaveLength(1)
  })
})
