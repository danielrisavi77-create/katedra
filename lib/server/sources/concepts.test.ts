import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { conceptQueries, conceptVerdict, croatianQueries, titleFocus, topicConcepts } from './concepts'
import { buildQueries } from './queries'

const INTERGOV = 'Koliko teorije intergovernmentalizma objašnjavaju način na koji se oblikuje zajednička vanjska i sigurnosna politika EU i kakvu ulogu u njoj imaju države članice nakon Lisabonskog ugovora.'
const INTERGOV_RQ = 'Djeluje li Europska unija u području vanjske i sigurnosne politike kao nadnacionalni akter ili ponajprije kao okvir u kojem odlučuju države članice?'
const POP = 'Prisutnost i intenzitet populizma u komunikaciji vodećih političara na društvenim mrežama tijekom kampanje za hrvatske parlamentarne izbore 2024.'
const fixture = JSON.parse(readFileSync(path.join(__dirname, '__fixtures__', 'intergov-baseline.json'), 'utf8')) as { items: Array<{ title: string; abstract: string | null; onTopic: boolean | null }> }

describe('pojmovna jezgra teme', () => {
  const c = topicConcepts(INTERGOV, INTERGOV_RQ)
  it('glavni pojam i skupine iz rjecnika, redom teme; pitanje dodaje nadnacionalnost; tema je o EU s podrucjima ZVSP i Lisabon', () => {
    expect(c.head?.key).toBe('intergov')
    expect(c.groups.map((g) => g.key)).toEqual(['intergov', 'cfsp', 'eu', 'memberStates', 'lisbon', 'supranational', 'foreignPolicy'])
    expect(c.eu).toBe(true)
    expect(c.euAreas).toEqual(['cfsp', 'lisbon'])
  })
  it('upiti su pojmovni: nema opcih "security politics state", ima ZVSP i hrvatskih oblika', () => {
    const all = [...conceptQueries(c).en, ...conceptQueries(c).hr, ...buildQueries({ topic: INTERGOV, researchQuestion: INTERGOV_RQ }).en, ...croatianQueries(c)]
    expect(all.join(' | ')).not.toMatch(/security politics|politics state|\bstate\b(?! )/)
    expect(conceptQueries(c).en).toContain('intergovernmentalism common foreign and security policy')
    expect(croatianQueries(c)).toContain('zajednička vanjska i sigurnosna politika')
    expect(buildQueries({ topic: INTERGOV }).hr.join(' ')).not.toMatch(/teorije|objašnjavaju|način/)
  })
  it('bez pojmova iz rjecnika: razlikovni pojmovi teme s engleskim oblikom, opce rijeci nisu pojam', () => {
    const edu = topicConcepts('Obrazovanje u školama')
    expect(conceptVerdict({ title: 'Education in schools', abstract: null }, edu)?.level).toBe('relevant')
    expect(conceptVerdict({ title: 'Security of the state', abstract: null }, topicConcepts('Sigurnost države i politika'))).toBeNull()
    expect(topicConcepts('').groups).toEqual([])
  })
})

describe('stroga presuda o relevantnosti (snimljeni odabir prije popravka)', () => {
  const c = topicConcepts(INTERGOV, INTERGOV_RQ)
  it('nijedan rad izvan teme iz starog odabira nije "relevantan" (energetska sigurnost, inovacije, migracije, teorije zavjere...)', () => {
    const off = fixture.items.filter((i) => i.onTopic === false)
    expect(off.length).toBeGreaterThanOrEqual(15)
    const leaked = off.filter((i) => conceptVerdict(i, c)?.level === 'relevant').map((i) => i.title)
    expect(leaked).toEqual([])
  })
  it('negativna kontrola: radovi o temi iz istog odabira ostaju bar na popisu "mozda", vecina je relevantna', () => {
    const on = fixture.items.filter((i) => i.onTopic === true)
    expect(on.filter((i) => conceptVerdict(i, c) === null).map((i) => i.title)).toEqual([])
    expect(on.filter((i) => conceptVerdict(i, c)?.level === 'relevant').length).toBeGreaterThanOrEqual(8)
    expect(conceptVerdict({ title: 'Common Foreign, Security and Defence Policy in European Integration: Intergovernmentalism and its Transformation', abstract: null }, c)?.level).toBe('relevant')
  })
  it('jedan jak pojam bez potvrde je "mozda", ne "relevantno"', () => {
    expect(conceptVerdict({ title: 'Judicial Protection in Common Foreign and Security Policy', abstract: null }, c)?.level).toBe('maybe')
  })
  it('opca rijec ("security", "state") nikad sama ne daje presudu', () => {
    expect(conceptVerdict({ title: 'The regulatory security state in Europe', abstract: 'security state governance' }, c)).toBeNull()
    // slabi pojmovi (EU, drzave clanice) bez jakog pojma teme ne nose relevantnost ni kad je naslov njima pun
    expect(conceptVerdict({ title: 'The European Union, its member states and energy security', abstract: null }, c)).toBeNull()
  })
})

describe('usmjerenost naslova', () => {
  const c = topicConcepts(POP)
  it('pojam teme usput u dugom naslovu o drugoj temi je "mozda"', () => {
    const t = 'Internet and Islamic Learning Practices in Indonesia: Social Media, Religious Populism, and Religious Authority'
    expect(titleFocus(t, c.groups).share).toBeLessThan(0.3)
    expect(conceptVerdict({ title: t, abstract: null }, c)?.level).toBe('maybe')
  })
  it('negativna kontrola: naslov usmjeren na temu je relevantan, i hrvatski s predizbornom retorikom', () => {
    expect(conceptVerdict({ title: 'Populism and social media: how politicians spread a fragmented ideology', abstract: null }, c)?.level).toBe('relevant')
    expect(conceptVerdict({ title: 'Populizam u Hrvatskoj između ideologije i političkoga stila: temeljne odrednice predizborne retorike', abstract: null }, c)?.level).toBe('relevant')
  })
})

describe('visecrijecni pojam modela s nepotvrdenim engleskim oblikom (test engina 2026-12-20)', () => {
  const topic = 'Primjena alata digitalnog marketinga u malim i srednjim poduzećima u istočnoj Hrvatskoj.'
  const rq = 'Koje alate digitalnog marketinga mala i srednja poduzeća u Osječko-baranjskoj županiji najčešće koriste?'
  const proposed = [{ hr: 'digitalni marketing', en: 'digital marketing', strong: true }, { hr: 'mala i srednja poduzeća', en: 'small and medium-sized enterprises', strong: true }]

  it('ostaje kao slab pojam samo na hrvatskom, pa pretraga dobiva "mala i srednja poduzeća" umjesto opcih rijeci teme', () => {
    const t = topicConcepts(topic, rq, proposed)
    const msp = t.groups.find((g) => g.hr === 'mala i srednja poduzeća')
    expect(msp).toBeDefined()
    expect(msp!.strong).toBe(false)
    expect(msp!.en).toBe('mala i srednja poduzeća')
    expect(t.head?.hr).toBe('digitalni marketing')
    expect(croatianQueries(t).join(' | ')).toContain('mala i srednja poduzeća')
  })

  it('negativna kontrola: jednorjecni pojam s krivim engleskim oblikom i dalje je odbijen', () => {
    const t = topicConcepts(topic, rq, [{ hr: 'marketing', en: 'advertising budget', strong: true }])
    expect(t.proposal?.accepted).toEqual([])
    expect(t.groups.map((g) => g.en.toLowerCase())).not.toContain('advertising budget')
  })
})
