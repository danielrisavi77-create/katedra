// Rjecnik struke i opce rijeci (nalazi testa engina 2026-12-20): opce rijeci teme nisu pojam, kratica GDPR potvrduje
// puni i engleski oblik, pojam na jeziku studija prolazi presudu, a model ne spusta primarni izvor na "mozda".
import { describe, expect, it } from 'vitest'
import { conceptQueries, conceptVerdict, legalQueries, topicConcepts, withStudyForms } from './concepts'
import { selectFromPool, filtersFromSpec, type DiscoverPool, type RankedSource } from './discover'
import { buildQueries } from './queries'
import { studyLanguages } from './study-language'
import { resolvePaperSpec } from '../writing-engine/paper-spec'

const GDPR_TOPIC = 'Granice nadzora poslodavca nad zaposlenicima u hrvatskom pravu i praksi nakon stupanja na snagu GDPR-a'
const NOW = new Date('2026-12-11T10:00:00Z')

describe('opce rijeci teme nisu pojam', () => {
  it('"primjena" i "alata" ne postaju pojmovi ni upiti (EFOS: GIS, CAM, telemedicina)', () => {
    const c = topicConcepts('Primjena digitalnih alata u računovodstvu malih poduzeća')
    const hr = c.groups.map((g) => g.hr).join(' ')
    expect(hr).not.toMatch(/primjen|alat/i)
    expect(hr).toMatch(/digital|racunovod|računovod/i)
    const q = buildQueries({ topic: 'Primjena digitalnih alata u računovodstvu malih poduzeća' }).hr.join(' | ')
    expect(q).not.toMatch(/primjena|alata/i)
  })
  it('negativna kontrola: razlikovna rijec teme i dalje postaje pojam', () => {
    expect(topicConcepts('Primjena telemedicine u primarnoj skrbi').groups.map((g) => g.hr).join(' ')).toMatch(/telemedic/i)
  })
})

describe('pravni pojmovi: GDPR', () => {
  const c = topicConcepts(GDPR_TOPIC)
  it('kratica u temi daje pojam GDPR s engleskim oblikom, a upiti nemaju "granice"', () => {
    const gdpr = c.groups.find((g) => g.key === 'gdpr')
    expect(gdpr?.en).toBe('General Data Protection Regulation')
    expect(c.groups.some((g) => g.key === 'employeeMonitoring')).toBe(true)
    const all = [...conceptQueries(c, 6).en, ...conceptQueries(c, 6).hr, ...buildQueries({ topic: GDPR_TOPIC }).hr, ...buildQueries({ topic: GDPR_TOPIC }).en].join(' | ')
    expect(all).not.toMatch(/granic|employment/i)
    expect(all).toMatch(/GDPR|General Data Protection/)
  })
  it('puni oblik i engleski oblik u naslovu potvrduju pojam', () => {
    expect(conceptVerdict({ title: 'Employee monitoring under the General Data Protection Regulation', abstract: null }, c)?.level).toBe('relevant')
  })
  it('prijedlozi modela (puni naziv, osobni podaci, videonadzor, privatnost) vrijede jer kratica potvrduje srodne oblike', () => {
    const withProposal = topicConcepts(GDPR_TOPIC, '', [
      { hr: 'zaštita osobnih podataka zaposlenika', en: 'employee data protection', strong: true },
      { hr: 'video nadzor', en: 'video surveillance', strong: true },
      { hr: 'privatnost na radnom mjestu', en: 'privacy at work', strong: false },
    ])
    expect(withProposal.proposal?.rejected.filter((r) => /nije u temi ni pitanju/.test(r.reason))).toEqual([])
  })
  it('negativna kontrola: tema bez GDPR-a ga ne dobiva, a prijedlog bez uporista u temi ostaje odbijen', () => {
    const other = topicConcepts('Granice nadzora poslodavca nad radnim vremenom zaposlenika')
    expect(other.groups.some((g) => g.key === 'gdpr')).toBe(false)
    const refused = topicConcepts('Turizam u Dalmaciji', '', [{ hr: 'zaštita osobnih podataka zaposlenika', en: 'employee data protection', strong: true }])
    expect(refused.proposal?.rejected.length).toBe(1)
  })
})

describe('pojmovi na jeziku studija', () => {
  const topic = 'Anglicizmi u suvremenom francuskom tisku'
  const french = { title: "Les anglicismes dans la presse quotidienne française", abstract: "Étude des anglicismes et de la langue de la presse." }
  it('francuski kandidat prolazi presudu s oblikom na jeziku studija, bez njega pada', () => {
    const base = topicConcepts(topic)
    expect(conceptVerdict(french, base)?.level).not.toBe('relevant')
    const widened = withStudyForms(base, studyLanguages('unizd-francuski-diplomski Francuski jezik'))
    expect(conceptVerdict(french, widened)?.level).toBe('relevant')
  })
  it('negativna kontrola: tema bez jezika studija se ne mijenja, a nepovezan francuski rad ostaje bez presude', () => {
    const base = topicConcepts(topic)
    expect(withStudyForms(base, [])).toBe(base)
    const widened = withStudyForms(base, studyLanguages('unizd-francuski-diplomski'))
    expect(conceptVerdict({ title: 'La cuisine provençale au XIXe siècle', abstract: null }, widened)).toBeNull()
  })
})

describe('probir modelom ne spusta primarni izvor', () => {
  const spec = resolvePaperSpec({ discipline: 'pravo', workType: 'd', topic: GDPR_TOPIC })
  const mk = (id: string, basis: RankedSource['relevanceBasis'], level: 'relevant' | 'maybe'): RankedSource => ({
    id, title: `Akt ${id}`, authors: [], year: 2016, venue: null, type: 'legal', doi: null, url: null, oaPdfUrl: null, abstract: null, language: 'hr', citedBy: null,
    provider: ['eurlex'], peerReviewed: false, retrievedAt: NOW.toISOString(), score: 0.5, relevance: 0.5, bucket: 'primary', relevanceLevel: level, relevanceBasis: basis, relevanceReason: 'x', headHit: true,
  })
  const pool = (ranked: RankedSource[]): DiscoverPool => ({ ranked, coverage: [], queries: [], filters: filtersFromSpec(spec, NOW), warnings: [], retrievedAt: NOW.toISOString(), excluded: [], concepts: ['gdpr'], rows: {} })
  it('"mozda" modela ostavlja primarni izvor relevantnim, "ne" ga izbacuje; ne-primarni na "mozda" ide na popis mozda', () => {
    const ranked = [mk('legal:a', 'primarni', 'relevant'), mk('legal:b', 'primarni', 'relevant'), mk('x:c', 'pojmovi', 'relevant')]
    const screening = { verdicts: new Map<string, 'yes' | 'maybe' | 'no'>([['legal:a', 'maybe'], ['legal:b', 'no'], ['x:c', 'maybe']]), reasons: new Map<string, string>() }
    const res = selectFromPool(pool(ranked), { spec: { ...spec, minSources: { ...spec.minSources, total: 1 } }, screening })
    expect(res.candidates.map((c) => c.id)).toContain('legal:a')
    expect(res.candidates.map((c) => c.id)).not.toContain('legal:b')
    expect(res.candidates.map((c) => c.id)).not.toContain('x:c')
  })
})

describe('nadzor elektroničke komunikacije radnika', () => {
  const topic = 'Granice nadzora službene elektroničke pošte i interneta prema hrvatskom i europskom pravu'
  const question = 'Pod kojim uvjetima poslodavac smije nadzirati elektroničku komunikaciju radnika?'
  const proposed = [{ hr: 'nadzor elektroničke komunikacije', en: 'electronic communications monitoring', strong: true }, { hr: 'službena elektronička pošta', en: 'corporate e-mail', strong: true }]

  it('glavni pojam je nadzor zaposlenika, a nijedan engleski upit ne nosi hrvatsku riječ ni političku komunikaciju', () => {
    const concepts = topicConcepts(topic, question, proposed)
    expect(concepts.head?.key).toBe('employeeMonitoring')
    const legal = legalQueries(concepts, `${topic} ${question}`)
    expect(legal.en).toEqual(['employee monitoring law', 'employee monitoring labour law'])
    expect([...legal.en, ...conceptQueries(concepts).en].join(' ')).not.toMatch(/služben|elektroničk|political/)
  })

  it('pojam bez potvrđenog engleskog oblika traži se prijevodom modela, a bez prijevoda nema engleskog upita', () => {
    const concepts = topicConcepts('Službena elektronička pošta u ugovoru', '', [proposed[1]])
    expect(legalQueries(concepts, 'pravo').en.join(' ')).not.toMatch(/služben/)
  })
})

describe('upozorenje o sudskoj praksi', () => {
  it('pravna tema dobiva upozorenje da presude doda rucno, tema druge struke ne', async () => {
    const { discoverSources } = await import('./discover')
    const { testClient } = await import('./testing')
    const run = async (discipline: 'pravo' | 'humanistika', topic: string) => discoverSources({ spec: resolvePaperSpec({ discipline, workType: 'd', topic }), topic, http: testClient([{ match: '', body: { results: [] } }]), env: {}, now: NOW, classics: false })
    expect((await run('pravo', 'Pravo na zaborav i zaštita osobnih podataka')).warnings.join(' ')).toContain('presude')
    expect((await run('humanistika', 'Anglicizmi u francuskom tisku')).warnings.join(' ')).not.toContain('presude')
  })
})
