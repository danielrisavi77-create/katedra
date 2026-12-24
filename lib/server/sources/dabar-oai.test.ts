import { describe, expect, it } from 'vitest'

import { createDabarClient, parseDabarUrl } from './dabar-oai'
import { fakeFetch, type FakeRoute } from './testing'

const URL_OK = 'https://repozitorij.ffzg.unizg.hr/object/ffzg:4660'
const role = (code: string) => `<role><roleTerm valueURI="http://id.loc.gov/vocabulary/relators/${code}">x</roleTerm></role>`
const name = (code: string, family: string) => `<name type="personal">${role(code)}<namePart type="given">Ana</namePart><namePart type="family">${family}</namePart></name>`
const access = (value: string) => `<accessCondition type="restriction on access">${value}</accessCondition>`
const oai = (rights = 'openAccess', file = 'https://repozitorij.ffzg.unizg.hr/object/ffzg:4660/FILE0') => `<?xml version="1.0"?>
<OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/"><GetRecord><record><metadata><modsCollection xmlns="http://www.loc.gov/mods/v3">
<mods ID="master"><originInfo><dateOther>2021-03-11</dateOther></originInfo>${name('aut', 'Horvat')}${name('ths', 'Mentorić')}${name('dgc', 'Član')}
<titleInfo usage="primary"><title>Zaštita građe</title></titleInfo><abstract type="primary">Sažetak rada.</abstract>${access(rights)}</mods>
<mods ID="FILE0"><location><url access="primary display">${file}</url></location>${access(rights)}</mods>
</modsCollection></metadata></record></GetRecord></OAI-PMH>`

const client = (record: Partial<FakeRoute>, robots = 'User-agent: *\nCrawl-delay: 30\nDisallow: /search\n', clock = { at: 0 }) => {
  const log: Array<{ url: string; headers: Record<string, string> }> = []
  const dabar = createDabarClient({ fetchImpl: fakeFetch([{ match: '/robots.txt', body: robots }, { match: '/oai/', body: oai(), ...record }], log), now: () => clock.at, env: {} })
  return { dabar, log, clock }
}

describe('Dabar OAI GetRecord', () => {
  it('reads one record: authors, title, year, abstract, mentor, rights and full text link', async () => {
    const { dabar, log } = client({})
    expect(await dabar.getRecord(URL_OK)).toEqual({ ok: true, record: { authors: ['Horvat, Ana'], title: 'Zaštita građe', year: 2021, abstract: 'Sažetak rada.', mentors: ['Mentorić, Ana'], access: 'openAccess', fileUrl: `${URL_OK}/FILE0`, pageUrl: URL_OK } })
    expect(log.map((call) => call.url)).toEqual(['https://repozitorij.ffzg.unizg.hr/robots.txt', 'https://repozitorij.ffzg.unizg.hr/oai/?verb=GetRecord&metadataPrefix=mods&identifier=oai:repozitorij.ffzg.unizg.hr:ffzg_4660'])
  })

  it('gives no file link for restricted records or files on another host', async () => {
    for (const body of [oai('restrictedAccess'), oai('openAccess', 'https://evil.example/x.pdf')]) {
      const got = await client({ body }).dabar.getRecord(URL_OK)
      expect(got.ok && got.record.fileUrl).toBeNull()
    }
  })

  it.each([403, 418, 429])('stops on %i: one attempt, then no further requests to that host', async (status) => {
    const { dabar, log, clock } = client({ status })
    expect(await dabar.getRecord(URL_OK)).toEqual({ ok: false, code: 'refused' })
    clock.at += 60_000
    expect(await dabar.getRecord(URL_OK)).toEqual({ ok: false, code: 'refused' })
    expect(log).toHaveLength(2)
  })

  it('treats an HTML challenge page as a refusal', async () => {
    expect(await client({ body: '<!DOCTYPE html><html>Provjera</html>' }).dabar.getRecord(URL_OK)).toEqual({ ok: false, code: 'refused' })
  })

  it('obeys robots.txt and Crawl-delay', async () => {
    const blocked = client({}, 'User-agent: *\nDisallow: /oai\n')
    expect(await blocked.dabar.getRecord(URL_OK)).toEqual({ ok: false, code: 'robots_disallowed' })
    expect(blocked.log).toHaveLength(1)
    const { dabar, log, clock } = client({})
    await dabar.getRecord(URL_OK)
    clock.at += 29_000
    expect(await dabar.getRecord(URL_OK)).toEqual({ ok: false, code: 'too_soon', retryAfterMs: 1000 })
    clock.at += 1000
    expect((await dabar.getRecord(URL_OK)).ok).toBe(true)
    expect(log).toHaveLength(3)
  })

  it('reports a missing record', async () => {
    expect(await client({ body: '<OAI-PMH><error code="idDoesNotExist">x</error></OAI-PMH>' }).dabar.getRecord(URL_OK)).toEqual({ ok: false, code: 'not_found' })
  })

  it('accepts only repozitorij.<ustanova>.hr record addresses', () => {
    expect(parseDabarUrl('https://repozitorij.unizd.hr/islandora/object/unizd%3A12/datastream')).toEqual({ host: 'repozitorij.unizd.hr', collection: 'unizd', number: '12' })
    for (const bad of ['https://repozitorij.fpzg.unizg.hr.evil.com/object/a:1', 'https://example.hr/object/a:1', 'file:///object/a:1', 'https://repozitorij.ffzg.unizg.hr/search']) expect(parseDabarUrl(bad)).toBeNull()
  })
})
