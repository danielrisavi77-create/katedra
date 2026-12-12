// Pojmovi teme izvan politologije: ekonomija, pravo, medicina i tehnika nad snimljenim OpenAlex odgovorima
// (__fixtures__/disciplines, snimljeno zivo 2026-12-12). Prijedlog pojmova je u obliku odgovora modela (source_concepts)
// i vrijedi samo nakon deterministicke provjere; bez prijedloga vrijedi rjecnik struke.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { DISCIPLINE_DOMAINS } from './classics'
import { foldText, topicConcepts, type ProposedConcept } from './concepts'
import { discoverSources } from './discover'
import { createHttpClient } from './http'
import { CASES, fixtureSpec, NOW, type DisciplineCase } from './__fixtures__/disciplines/cases'

interface Fixture { routes: Array<{ url: string; body: unknown }> }
const fixture = (id: string) => JSON.parse(readFileSync(path.join(__dirname, '__fixtures__', 'disciplines', `${id}.json`), 'utf8')) as Fixture

function replay(id: string) {
  const routes = new Map(fixture(id).routes.map((r) => [r.url, r.body]))
  const urls: string[] = []
  const missing: string[] = []
  const http = createHttpClient({
    env: {}, intervals: { openalex: 0 },
    fetchImpl: (async (input: RequestInfo | URL) => {
      const url = String(input)
      urls.push(url)
      const body = routes.get(url)
      if (body === undefined) { missing.push(url); return new Response('nije snimljeno', { status: 404 }) }
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch,
  })
  return { http, urls, missing }
}

const run = (c: DisciplineCase, proposedConcepts?: ProposedConcept[]) => {
  const r = replay(c.id)
  return discoverSources({ spec: fixtureSpec(c), topic: c.topic, researchQuestion: c.researchQuestion, proposedConcepts, limit: 15, now: NOW, http: r.http, env: {} }).then((res) => ({ res, ...r }))
}

/** Rucno oznaceni radovi iz snimljenih odgovora koji nisu o temi (citanjem naslova); nikad u radu ni u pricuvi. */
const OFF_TOPIC: Record<string, RegExp[]> = {
  ekonomija: [/^Higgs Inflation$/, /^Holographic inflation$/, /^Hyperbolic Inflation$/, /EMPATIJA I EMOCIONALIZACIJA/i],
  pravo: [/Pravo na žalbu i konsenzualne forme u kaznenom postupku/, /RAWLSOVU DJELU/, /služnost vidika/],
  medicina: [/medicinske sestre u izvanbolničkoj hitnoj/, /povjerenja kao ključni faktor/],
  tehnika: [/slavonske Vojne krajine/, /Raspberry Pi/, /detekcija plagijata/, /zuba na panoramskim/],
}

/** Neispravni prijedlozi modela (pojam kojeg nema u temi, kriv prijevod): provjera ih mora odbiti. */
const BAD: Record<string, ProposedConcept[]> = {
  ekonomija: [{ hr: 'monetarna politika', en: 'monetary policy', strong: true }],
  pravo: [{ hr: 'kazneni postupak', en: 'criminal procedure', strong: true }],
  medicina: [{ hr: 'telemedicina', en: 'diabetes care', strong: true }],
  tehnika: [{ hr: 'kibernetička sigurnost', en: 'cybersecurity', strong: true }, { hr: 'detekcija anomalija', en: 'fraud detection banking', strong: true }],
}

describe.each(CASES)('pojmovi teme za struku: $id', (c) => {
  it('prijedlog modela prolazi provjeru; glavni pojam je pojam teme s engleskim strucnim oblikom', () => {
    const t = topicConcepts(c.topic, c.researchQuestion, c.proposal)
    expect(t.proposal?.rejected.filter((r) => r.reason !== 'već je pojam teme')).toEqual([])
    expect(t.head?.strong).toBe(true)
    expect(foldText(t.head?.en ?? '')).not.toBe(foldText(t.head?.hr ?? ''))
    expect(foldText(c.topic)).toMatch(t.head!.re)
  })

  it('negativna kontrola: pojam kojeg nema u temi i kriv engleski oblik su odbijeni, a ishod je isti kao bez prijedloga', () => {
    const bad = topicConcepts(c.topic, c.researchQuestion, BAD[c.id])
    expect(bad.proposal?.accepted).toEqual([])
    expect(bad.proposal?.rejected).toHaveLength(BAD[c.id].length)
    expect(bad.groups.map((g) => g.key)).toEqual(topicConcepts(c.topic, c.researchQuestion).groups.map((g) => g.key))
  })

  it('i bez modela rjecnik struke daje engleske oblike (nijedan pojam nije samo hrvatska rijec kao engleski upit)', () => {
    const plain = topicConcepts(c.topic, c.researchQuestion)
    const strong = plain.groups.filter((g) => g.strong)
    expect(strong.length).toBeGreaterThan(0)
    for (const g of strong) expect(foldText(g.en)).not.toBe(foldText(g.hr))
  })

  it('snimljeni OpenAlex: izvori u radu pogadaju jezgru teme, rucno oznaceni radovi izvan teme ne ulaze ni u pricuvu', async () => {
    const { res, urls, missing } = await run(c, c.proposal)
    expect(missing).toEqual([])
    expect(res.candidates.length).toBeGreaterThanOrEqual(10)
    const t = topicConcepts(c.topic, c.researchQuestion, c.proposal)
    const core = t.groups.filter((g) => g.strong)
    for (const s of res.candidates.filter((x) => x.relevanceBasis === 'pojmovi')) {
      expect(core.some((g) => g.re.test(foldText(s.title))), s.title).toBe(true)
    }
    const listed = [...res.candidates, ...res.reserve].map((s) => s.title)
    for (const re of OFF_TOPIC[c.id]) expect(listed.filter((title) => re.test(title))).toEqual([])
    // Rucno oznaceni radovi su stvarno u snimljenom skupu (inace bi kontrola bila prazna).
    const pool = fixture(c.id).routes.flatMap((r) => ((r.body as { results?: Array<{ title?: string }> }).results ?? []).map((w) => w.title ?? ''))
    for (const re of OFF_TOPIC[c.id]) expect(pool.some((title) => re.test(title)), String(re)).toBe(true)
    // Najcitiraniji radovi samo iz domene struke (inace "inflation" daje kozmologiju).
    const seeds = urls.filter((u) => decodeURIComponent(u).includes('title_and_abstract.search.exact'))
    expect(seeds.length).toBeGreaterThan(0)
    for (const u of seeds) expect(decodeURIComponent(u)).toContain(`primary_topic.domain.id:${DISCIPLINE_DOMAINS[c.discipline].join('|')}`)
  })
})
