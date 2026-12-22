// Dokaz podrijetla poveznice: samo adresa koju je potpisao poslužitelj, za istog korisnika, projekt, naslov i rok. Svaka zabrana
// ima kontrolu koja pokazuje da ista postavka s valjanim potpisom prolazi.
import { describe, expect, it } from 'vitest'
import { readWebHit, type WebHit } from '../../manuscript/source-web'
import { LINK_TOKEN_TTL_MS, linkKey, provenHits, signLink, signWebAnswer, verifyLink, withReadLink } from './source-link'
import type { SourceCandidate } from './types'

const env = { SUPABASE_SERVICE_ROLE_KEY: 'tajna-samo-za-test' }
const key = linkKey(env) as Buffer
const me = { userId: 'u1', projectId: 'p1' }
const URL = 'https://udruga.example.org/izvjesce'
const TITLE = 'Izvješće o nadzoru radnika'
const NOW = Date.parse('2026-12-22T10:00:00Z')
const subject = { url: URL, title: TITLE, type: 'report', doi: null, openalex: null }
const hit = (over: Partial<WebHit> = {}): WebHit => ({ url: URL, title: TITLE, authors: [], year: 2024, venue: null, doi: null, language: 'hr', type: 'izvjestaj', why: '', ...over })
const candidate = (over: Partial<SourceCandidate> = {}): SourceCandidate => ({ id: 'web:x', title: TITLE, authors: [], year: 2024, venue: null, type: 'report', doi: null, url: URL, oaPdfUrl: null, abstract: null, language: 'hr', citedBy: null, provider: ['web'], peerReviewed: false, retrievedAt: 't', webPageUrl: URL, ...over })

describe('potpis poveznice', () => {
  const token = signLink(key, 'read', me, subject, NOW)
  it('kontrola: valjan potpis prolazi, i kad se naslov razlikuje samo u razmacima', () => {
    expect(verifyLink(key, 'read', me, subject, token, NOW + 1000)).toBe(true)
    expect(verifyLink(key, 'read', me, { ...subject, title: `  ${TITLE.replace(' ', '   ')} ` }, token, NOW)).toBe(true)
  })
  it.each([
    ['druga adresa', me, { ...subject, url: 'https://napadac.example/x' }],
    ['drugi naslov', me, { ...subject, title: 'Nešto drugo o radnicima' }],
    ['druga vrsta', me, { ...subject, type: 'book' }],
    ['podmetnut DOI', me, { ...subject, doi: '10.1000/a' }],
    ['tuđi korisnik', { ...me, userId: 'u2' }, subject],
    ['tuđi projekt', { ...me, projectId: 'p2' }, subject],
  ])('odbija: %s', (_name, binding, other) => {
    expect(verifyLink(key, 'read', binding, other, token, NOW)).toBe(false)
  })
  it('odbija istekao, prerađen, krivotvoren i potpis druge karike, te svaki potpis bez ključa', () => {
    expect(verifyLink(key, 'read', me, subject, token, NOW + LINK_TOKEN_TTL_MS + 1)).toBe(false)
    const [prefix, , sig] = token.split('.')
    expect(verifyLink(key, 'read', me, subject, `${prefix}.${(NOW + 10 * LINK_TOKEN_TTL_MS).toString(36)}.${sig}`, NOW)).toBe(false)
    expect(verifyLink(key, 'read', me, subject, signLink(linkKey({ SUPABASE_SERVICE_ROLE_KEY: 'druga' }) as Buffer, 'read', me, subject, NOW), NOW)).toBe(false)
    expect(verifyLink(key, 'read', me, subject, signLink(key, 'hit', me, subject, NOW), NOW)).toBe(false)
    expect(verifyLink(null, 'read', me, subject, token, NOW)).toBe(false)
    for (const bad of [undefined, '', 'kl1', `${token}x`, 'kl1.abc.def']) expect(verifyLink(key, 'read', me, subject, bad, NOW)).toBe(false)
  })
  it('potpis ne otkriva korisnika, projekt ni adresu', () => {
    expect(token).not.toMatch(/u1|p1|udruga/)
  })
})

describe('lanac pretraga, kandidat, čitanje', () => {
  const answer = { hits: [hit()], rejected: 0, searches: 1, queries: [] }
  it('pogodak potpisan u /api/chat daje kandidatu poveznicu za čitanje, a interno polje ne izlazi', () => {
    const signed = signWebAnswer(answer, me, key, NOW)
    // Klijent pogodak čita i šalje natrag istim parserom.
    const back = readWebHit(JSON.parse(JSON.stringify(signed.hits[0]))) as WebHit
    const proven = provenHits([back], me, key, NOW)
    const out = withReadLink(candidate(), proven, me, key, NOW)
    expect(out.readLink?.url).toBe(URL)
    expect(verifyLink(key, 'read', me, subject, out.readLink?.token, NOW)).toBe(true)
    expect(out).not.toHaveProperty('webPageUrl')
  })
  it('negativna kontrola: pogodak koji je klijent sam složio, s tuđim potpisom ili s drugom adresom ne daje poveznicu', () => {
    const real = signWebAnswer(answer, me, key, NOW).hits[0]
    for (const forged of [hit(), { ...real, url: 'https://napadac.example/x' }, { ...real, title: 'Drugi naslov rada' }, signWebAnswer(answer, { ...me, userId: 'u2' }, key, NOW).hits[0]]) {
      const proven = provenHits([forged], me, key, NOW)
      expect(proven.size).toBe(0)
      expect(withReadLink(candidate({ webPageUrl: forged.url }), proven, me, key, NOW)).not.toHaveProperty('readLink')
    }
  })
  it('bez ključa nema potpisa i ostaje dosadašnje ponašanje', () => {
    expect(linkKey({})).toBeNull()
    expect(linkKey({ SUPABASE_SERVICE_ROLE_KEY: 'REPLACE_ME' })).toBeNull()
    expect(signWebAnswer(answer, me, null, NOW)).toBe(answer)
    const out = withReadLink(candidate({ webPdfUrl: 'https://azop.hr/s.pdf' }), new Set(['udruga.example.org/izvjesce']), me, null, NOW)
    expect(out).not.toHaveProperty('readLink')
    expect(out.webPdfUrl).toBe('https://azop.hr/s.pdf')
  })
  it('odbijeni izvori ne dobivaju potpis ni kad ih pretraga nađe', () => {
    const proven = (url: string) => provenHits(signWebAnswer({ ...answer, hits: [hit({ url })] }, me, key, NOW).hits, me, key, NOW)
    for (const url of ['https://hudoc.echr.coe.int/eng?i=001-1', 'https://curia.europa.eu/juris/document/document.jsf?docid=1', 'https://odluke.sudovi.hr/Document/View?id=1', 'https://www.vsrh.hr/odluka.pdf', 'https://podaci.dzs.hr/x', 'https://www.jutarnji.hr/x', 'https://hr.wikipedia.org/wiki/X']) {
      expect(withReadLink(candidate({ webPageUrl: url }), proven(url), me, key, NOW), url).not.toHaveProperty('readLink')
    }
    const http = 'http://udruga.example.org/izvjesce'
    expect(withReadLink(candidate({ webPageUrl: http }), proven(http), me, key, NOW).readLink?.url).toBe(URL)
  })
})
