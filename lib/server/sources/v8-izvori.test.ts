// Osmi val, izvori (test engina out10): naslov u drugom padežu, cijeli sažetak iz Hrčka, naručitelj ankete i zrcalo dokumenta.
import { describe, expect, it } from 'vitest'
import type { EvidencePassage } from '../../evidence/types'
import type { WebHit } from '../../manuscript/source-web'
import { abstractExcerpt } from '../writing-engine/source-context'
import { belongsToWork } from './fulltext-quality'
import { testClient, type FakeRoute } from './testing'
import { fullHrcakAbstract, resolveWebHit, WEB_MIRROR_NOTE } from './web-resolve'

const text = (...parts: string[]) => ({ passages: parts.map((part, i) => ({ text: part, passage: i + 1 }) as EvidencePassage) })
const NOW = new Date('2026-12-22T00:00:00Z')
const hit = (over: Partial<WebHit>): WebHit => ({ url: 'https://primjer.org/x', title: 'x', authors: [], year: null, venue: null, doi: null, language: null, type: 'izvjestaj', why: '', ...over })

describe('naslov na naslovnici u drugom padežu', () => {
  const AZOP = { title: 'Smjernice: obrada osobnih podataka u radnim odnosima', families: ['Agencija za zaštitu osobnih podataka'] }
  it('prihvaća AZOP-ove smjernice s prijelomom retka', () => {
    expect(belongsToWork(text('Smjernice o obradi\nosobnih podataka u\nradnim odnosima\n\nSADRŽAJ'), AZOP)).toBe(true)
  })
  it.each([
    'Smjernice o obradi osobnih podataka putem videonadzora. Agencija za zaštitu osobnih podataka',
    'Smjernice o zaštiti osobnih podataka u radnim odnosima',
    'U radnim odnosima obrada osobnih podataka traži smjernice',
    'Workers Collective Data Access Rights Adding Context to Worker Data Protection JAKE STEIN, DAN CALACCI, MIT Media Lab',
  ])('negativna kontrola: drugi dokument se odbija (%s)', (head) => {
    expect(belongsToWork(text(head), AZOP)).toBe(false)
  })
  it('negativna kontrola: Abraha naspram Stein i Calacci (#208)', () => {
    expect(belongsToWork(text('Workers Collective Data Access Rights Adding Context to Worker Data Protection JAKE STEIN, DAN CALACCI'), { title: 'Regulating algorithmic employment decisions through data protection law', families: ['Abraha'] })).toBe(false)
  })
})

describe('izvadak sažetka', () => {
  const intro = 'Purpose Online social media platforms offer low-cost marketing tools for small enterprises. However, they have been slow to adopt social media marketing as part of their traditional strategy. The purpose of this study is (1) to examine the process of adoption in an emerging market and (2) to investigate its impact on overall firm performance.'
  const methods = 'Design/methodology/approach Data were collected from a registered list of enterprises operating in the country. Structural equation modeling was used to test all relationships identified in the conceptual model.'
  const finding = 'Findings Our findings indicate that perceptions of technological factors positively influence adoption and use of social media marketing.'
  const full = `${intro} ${methods} ${finding} Moreover, adoption significantly enhances overall firm performance.`
  it('nalaz i zaključak ulaze prije uvoda; rečenice su doslovne, a izostavljeno je označeno', () => {
    const cut = abstractExcerpt(full, 500)
    expect(cut).toContain(finding)
    expect(cut).toContain('Moreover, adoption significantly enhances')
    expect(cut).toContain('The purpose of this study is')
    expect(cut).toContain('…')
    expect(cut.length).toBeLessThanOrEqual(500)
    for (const part of cut.split('…').map((item) => item.trim()).filter(Boolean)) expect(full).toContain(part)
  })
  it('kratka granica i dugačak nalaz: počinje nalazom', () => {
    expect(abstractExcerpt(full, 100)).toMatch(/^… Findings Our findings/)
    expect(abstractExcerpt(full, 100).length).toBeLessThanOrEqual(100)
  })
  it('bez prepoznatog nalaza ostaje kraj sažetka, a ne uvod', () => {
    const plain = `${intro} ${methods}`
    expect(abstractExcerpt(plain, 300)).toContain('Structural equation modeling was used')
    expect(abstractExcerpt(plain, 300)).not.toContain('low-cost marketing tools')
  })
})

describe('Hrčak: cijeli sažetak', () => {
  const page = '<h6>Sažetak</h6>\n <p>Cilj rada je opisati nadzor. Rezultati pokazuju da je &quot;nadzor&quot; čest.</p>'
  it('skraćena meta oznaka zamjenjuje se tekstom stranice', () => {
    expect(fullHrcakAbstract(page, 'Cilj rada je opisati...')).toBe('Cilj rada je opisati nadzor. Rezultati pokazuju da je "nadzor" čest.')
  })
  it('negativne kontrole: cijela oznaka, drugi tekst i stranica bez sažetka ostaju kakvi jesu', () => {
    expect(fullHrcakAbstract(page, 'Cilj rada je opisati nadzor.')).toBe('Cilj rada je opisati nadzor.')
    expect(fullHrcakAbstract(page, 'Posve drugi rad...')).toBe('Posve drugi rad...')
    expect(fullHrcakAbstract('<p>x</p>', 'Cilj rada...')).toBe('Cilj rada...')
    expect(fullHrcakAbstract(page, null)).toBeNull()
  })
})

describe('naručitelj ankete i zrcalo', () => {
  const TITLE = 'Youth and democracy: Eurobarometer report'
  const work = (author: string): FakeRoute => ({ match: 'api.openalex.org', body: { results: [{ id: 'https://openalex.org/W1', doi: 'https://doi.org/10.2766/5739162', title: TITLE, display_name: TITLE, publication_year: 2026, type: 'report', authorships: [{ author: { display_name: author } }] }] } })
  const resolve = async (author: string, csl: FakeRoute) => (await resolveWebHit(hit({ title: TITLE, year: 2026 }), { http: testClient([work(author), csl]), env: {}, now: NOW })).candidate
  const csl = (author: object[]): FakeRoute => ({ match: 'doi.org/10.2766', body: { author } })
  const BODY = { literal: 'European Commission. Directorate-General for Education, Youth, Sport and Culture' }

  it('autor je institucija iz zapisa DOI-ja, izvođač ide u napomenu', async () => {
    const c = await resolve('Demoscopy', csl([BODY, { literal: 'Demoscopy' }]))
    expect(c.authors).toEqual([{ family: 'European Commission', given: '' }])
    expect(c.registryNote).toContain('Demoscopy')
  })
  it('bez pouzdanog zapisa autor ostaje, uz oznaku za provjeru', async () => {
    for (const route of [{ match: 'doi.org/10.2766', status: 404, body: '' }, csl([{ literal: 'Demoscopy' }])]) {
      const c = await resolve('Demoscopy', route)
      expect(c.authors).toEqual([{ family: 'Demoscopy', given: '' }])
      expect(c.registryNote).toMatch(/izvođač, a ne naručitelj/)
    }
  })
  it('negativna kontrola: studija s imenovanom osobom ostaje kakva je', async () => {
    const c = await resolve('Franz Eiffe', csl([BODY]))
    expect(c.authors).toEqual([{ family: 'Eiffe', given: 'Franz' }])
    expect(c.registryNote).toBeUndefined()
  })
  it('PDF ustanove na tuđoj domeni nosi oznaku; na vlastitoj ne', async () => {
    const note = async (url: string, author: string) => (await resolveWebHit(hit({ url, title: 'Izvor', authors: [author], year: 2024 }), { http: testClient([]), env: {}, now: NOW })).candidate.registryNote
    expect(await note('https://cdn-images.rtp.pt/icm/a.pdf', 'European Commission')).toContain(WEB_MIRROR_NOTE)
    expect(await note('https://ec.europa.eu/a.pdf', 'European Commission')).not.toContain(WEB_MIRROR_NOTE)
    expect(await note('https://library.fes.de/a.pdf', 'Friedrich Ebert Stiftung')).not.toContain(WEB_MIRROR_NOTE)
  })
})
