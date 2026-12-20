// Potvrda web pogodaka meta oznakama stranice rada (nalaz testa engina 2026-12-20: "12 kandidata, potvrdeno u registru 1";
// Hrcak i repozitoriji ustanova nisu u OpenAlexu/Crossrefu pa pogoci nisu stigli do probira).
import { describe, expect, it } from 'vitest'
import type { WebHit } from '../../manuscript/source-web'
import { isLandingHost, landingMetadata } from './landing'
import { testClient } from './testing'
import { resolveWebHit } from './web-resolve'

const NOW = new Date('2026-12-20T10:00:00Z')
const TITLE = 'Nadzor zaposlenika videonadzorom i zaštita osobnih podataka'
const page = (extra = '') => `<html><head>
<meta name="citation_title" content="${TITLE}">
<meta name="citation_author" content="Gumzej, Nina">
<meta name="citation_author" content="Dragičević, Dražen">
<meta name="citation_publication_date" content="2019/05/12">
<meta name="citation_journal_title" content="Zbornik Pravnog fakulteta u Zagrebu">
<meta name="citation_language" content="hr">
<meta name="citation_pdf_url" content="/file/123456">
<meta name="DC.description" content="Sa&#382;etak o nadzoru &amp; privatnosti.">
${extra}</head><body>x</body></html>`
const hit = (over: Partial<WebHit> = {}): WebHit => ({ url: 'https://repozitorij.pravo.unizg.hr/islandora/object/pravo:1', title: TITLE, authors: [], year: null, venue: null, doi: null, language: null, type: 'clanak', why: 'nadzor', ...over })
const open = { env: {}, now: NOW }

describe('meta oznake stranice rada', () => {
  it('cita naslov, autore, godinu, casopis, jezik, sazetak i PDF; entiteti su dekodirani', () => {
    const m = landingMetadata(page(), 'https://repozitorij.pravo.unizg.hr/islandora/object/pravo:1')
    expect(m).toMatchObject({ title: TITLE, authors: ['Gumzej, Nina', 'Dragičević, Dražen'], year: 2019, venue: 'Zbornik Pravnog fakulteta u Zagrebu', language: 'hr', pdfUrl: 'https://repozitorij.pravo.unizg.hr/file/123456' })
    expect(m.abstract).toBe('Sažetak o nadzoru & privatnosti.')
  })
  it('Dublin Core kad nema citation_*; stranica bez oznaka daje prazno', () => {
    const m = landingMetadata('<meta name="DC.title" content="Naslov"><meta name="DC.creator" content="Horvat, Ivo"><meta name="DC.date" content="2021-03-01"><meta name="DC.identifier" content="https://doi.org/10.1234/ABC.5">', 'https://dabar.srce.hr/x')
    expect(m).toMatchObject({ title: 'Naslov', authors: ['Horvat, Ivo'], year: 2021, doi: '10.1234/abc.5' })
    expect(landingMetadata('<html><title>x</title></html>', 'https://dabar.srce.hr/x')).toMatchObject({ title: null, authors: [], year: null })
  })
  it('prepoznaje Hrcak, repozitorije, Dabar i ZIR, ne opce stranice', () => {
    for (const u of ['https://hrcak.srce.hr/clanak/1', 'https://repozitorij.pravo.unizg.hr/x', 'https://dabar.srce.hr/islandora/object/x', 'https://zir.nsk.hr/islandora/object/x']) expect(isLandingHost(u)).toBe(true)
    for (const u of ['https://example.com/hrcak.srce.hr', 'https://www.jutarnji.hr/clanak', 'https://hrcak.srce.hr.evil.example/x']) expect(isLandingHost(u)).toBe(false)
  })
})

describe('potvrda pogotka stranicom', () => {
  it('stranica repozitorija potvrduje pogodak: izvor web + web-landing, metapodaci sa stranice, bez napomene o nepotvrdenom', async () => {
    const http = testClient([{ match: '/robots.txt', body: 'User-agent: *\nAllow: /' }, { match: '/islandora/object/pravo:1', body: page(), headers: { 'content-type': 'text/html' } }])
    const r = await resolveWebHit(hit(), { http, ...open })
    expect(r.via).toBe('landing')
    expect(r.candidate.provider).toEqual(['web', 'web-landing'])
    expect(r.candidate).toMatchObject({ title: TITLE, year: 2019, venue: 'Zbornik Pravnog fakulteta u Zagrebu', language: 'hr', oaPdfUrl: 'https://repozitorij.pravo.unizg.hr/file/123456', authors: [{ family: 'Gumzej', given: 'Nina' }, { family: 'Dragičević', given: 'Dražen' }] })
    expect(r.candidate.registryNote).toBeUndefined()
  })
  it('negativne kontrole: naslov stranice se ne slaze, robots zabranjuje, stranica bez autora i godine, host izvan popisa', async () => {
    const html = { 'content-type': 'text/html' }
    const log: Array<{ url: string; headers: Record<string, string> }> = []
    const other = await resolveWebHit(hit(), { http: testClient([{ match: '/robots.txt', body: '' , status: 404 }, { match: 'pravo:1', body: page().replace(TITLE, 'Posve druga tema o turizmu na Jadranu'), headers: html }]), ...open })
    expect(other.via).toBeNull()
    expect(other.candidate.registryNote).toBeTruthy()
    const blocked = await resolveWebHit(hit(), { http: testClient([{ match: '/robots.txt', body: 'User-agent: *\nDisallow: /' }, { match: 'pravo:1', body: page(), headers: html }], {}, log), ...open })
    expect(blocked.via).toBeNull()
    expect(log.some((l) => l.url.includes('pravo:1'))).toBe(false)
    const bare = await resolveWebHit(hit(), { http: testClient([{ match: '/robots.txt', body: '', status: 404 }, { match: 'pravo:1', body: `<meta name="citation_title" content="${TITLE}">`, headers: html }]), ...open })
    expect(bare.via).toBeNull()
    const log2: Array<{ url: string; headers: Record<string, string> }> = []
    const generic = await resolveWebHit(hit({ url: 'https://www.jutarnji.hr/clanak/1' }), { http: testClient([{ match: 'jutarnji', body: page(), headers: html }], {}, log2), ...open })
    expect(generic.via).toBeNull()
    expect(log2.some((l) => l.url.includes('jutarnji'))).toBe(false)
  })
  it('privatna adresa se ne dohvaca', async () => {
    const log: Array<{ url: string; headers: Record<string, string> }> = []
    const r = await resolveWebHit(hit({ url: 'https://repozitorij.localhost/x' }), { http: testClient([{ match: '', body: page() }], {}, log), ...open })
    expect(r.via).toBeNull()
    expect(log.some((l) => l.url.includes('localhost'))).toBe(false)
  })
})
