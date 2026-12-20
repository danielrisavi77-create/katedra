// Jezik studija: strani jezik iz profila/programa ulazi u filtar, kriterij probira i upite (nalaz testa engina 2026-12-20,
// tema o francuskom tisku je dobivala samo hr/en upite i filter jezika hr/en).
import { describe, expect, it } from 'vitest'
import { discoverSources, filtersFromSpec, passesFilters } from './discover'
import { inclusionWithStudyLanguages, studyLanguageQueries, studyLanguages } from './study-language'
import { buildScreenPrompt } from './screen-prompt'
import { testClient } from './testing'
import { resolvePaperSpec } from '../writing-engine/paper-spec'
import type { SourceCandidate } from './types'

const NOW = new Date('2026-12-11T10:00:00Z')
const TOPIC = 'Anglicizmi u suvremenom francuskom tisku'
const RQ = 'Kako se anglicizmi u francuskom dnevnom tisku prilagođavaju jezičnoj normi?'
const STUDY = 'unizd-francuski-diplomski Francuski jezik i književnost'
const spec = resolvePaperSpec({ discipline: 'humanistika', workType: 'd', topic: TOPIC })

const cand = (over: Partial<SourceCandidate>): SourceCandidate => ({
  id: 'x:1', title: 't', authors: [{ family: 'A', given: 'B' }], year: 2022, venue: null, type: 'article', doi: null, url: null, oaPdfUrl: null,
  abstract: null, language: 'fr', citedBy: 0, provider: ['openalex'], peerReviewed: true, retrievedAt: NOW.toISOString(), ...over,
})

describe('jezik studija iz profila', () => {
  it('prepoznaje strani jezik iz id-a, naziva i programa; hrvatski i opci studij ne dobivaju nista', () => {
    expect(studyLanguages(STUDY).map((l) => l.code)).toEqual(['fr'])
    expect(studyLanguages('unizd-germanistika-diplomski Njemački jezik i književnost').map((l) => l.code)).toEqual(['de'])
    expect(studyLanguages('unizd-hispanistika-diplomski').map((l) => l.code)).toEqual(['es'])
    expect(studyLanguages('unizd-rusistika-diplomski').map((l) => l.code)).toEqual(['ru'])
    // negativne kontrole
    expect(studyLanguages('fpzg-politologija-diplomski Politologija')).toEqual([])
    expect(studyLanguages('unizd-kroatistika-diplomski Hrvatski jezik i književnost')).toEqual([])
    expect(studyLanguages(undefined)).toEqual([])
  })

  it('filtar jezika prihvaca jezik studija; bez profila ostaje hr/en i francuski rad pada', () => {
    const withStudy = filtersFromSpec(spec, NOW, STUDY)
    expect(withStudy.languages).toEqual(['hr', 'en', 'fr'])
    expect(passesFilters(cand({ language: 'fr' }), withStudy)).toBe(true)
    const without = filtersFromSpec(spec, NOW)
    expect(without.languages).toEqual(['hr', 'en'])
    expect(passesFilters(cand({ language: 'fr' }), without)).toBe(false)
    expect(passesFilters(cand({ language: 'de' }), withStudy)).toBe(false)
  })

  it('kriterij probira navodi jezik studija i dolazi do modela; bez profila ostaje hrvatski ili engleski', () => {
    const langs = studyLanguages(STUDY)
    const inclusion = inclusionWithStudyLanguages(spec.researchPlan.inclusion, langs)
    expect(inclusion.join(' | ')).toContain('hrvatski, engleski ili francuski jezik')
    expect(inclusion.join(' | ')).not.toContain('hrvatski ili engleski jezik')
    const base = { topic: TOPIC, inclusion, exclusion: [], items: [] }
    expect(buildScreenPrompt(base).messages[0].content).toContain('francuski jezik')
    expect(inclusionWithStudyLanguages(spec.researchPlan.inclusion, [])).toEqual(spec.researchPlan.inclusion)
  })

  it('upiti na jeziku studija dolaze iz rjecnika pojmova teme; bez pojmova nema upita', () => {
    const [fr] = studyLanguages(STUDY)
    const queries = studyLanguageQueries(fr, `${TOPIC} ${RQ}`)
    expect(queries[0]).toContain('anglicisme')
    expect(queries.join(' ')).toContain('presse')
    expect(queries.join(' ')).toContain('norme')
    expect(studyLanguageQueries(fr, 'Euroskepticizam u Hrvatskoj')).toEqual([])
  })
})

describe('pretraga s jezikom studija', () => {
  const frWork = { id: 'https://openalex.org/W1', doi: 'https://doi.org/10.1/fr', title: 'Anglicismes dans la presse française', publication_year: 2021, language: 'fr', type: 'article',
    authorships: [{ author: { display_name: 'Marie Dupont' } }], primary_location: { source: { display_name: 'Revue' } }, cited_by_count: 3 }
  const run = async (studyText?: string) => {
    const log: Array<{ url: string; headers: Record<string, string> }> = []
    const http = testClient([{ match: 'api.openalex.org', body: { results: [frWork] } }, { match: 'api.crossref.org', body: { message: { items: [] } } }], {}, log)
    const res = await discoverSources({ spec, topic: TOPIC, researchQuestion: RQ, now: NOW, http, env: {}, classics: false, studyText })
    return { res, urls: log.map((l) => decodeURIComponent(l.url)) }
  }

  it('s francuskim studijem OpenAlex dobiva francuske upite uz filtar jezika fr, a francuski rad prolazi filtar', async () => {
    const { res, urls } = await run(STUDY)
    expect(urls.some((u) => u.includes('anglicisme') && u.includes('language:fr'))).toBe(true)
    expect(res.filters.languages).toContain('fr')
    expect(res.coverage.some((r) => r.database.startsWith('OpenAlex (francuski') && r.hits > 0)).toBe(true)
  })

  it('negativna kontrola: bez profila nema francuskih upita ni jezika fr u filtru', async () => {
    const { res, urls } = await run(undefined)
    expect(urls.some((u) => u.includes('language:fr'))).toBe(false)
    expect(res.filters.languages).toEqual(['hr', 'en'])
    expect(res.coverage.some((r) => r.database.includes('francuski'))).toBe(false)
  })
})
