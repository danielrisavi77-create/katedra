import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { bookQueries, legalQueries, conceptQueries, conceptVerdict, croatianQueries, titleFocus, topicConcepts } from './concepts'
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

describe('ostaci recenice kraj pojmova modela i naziv zemlje (test engina 2026-12-20, treci krug)', () => {
  const topic = 'Primjena alata digitalnog marketinga u malim i srednjim poduzećima u istočnoj Hrvatskoj.'
  const rq = 'Koje alate digitalnog marketinga mala i srednja poduzeća u Osječko-baranjskoj županiji najčešće koriste?'
  const msp = { hr: 'mala i srednja poduzeća', en: 'small and medium-sized enterprises', strong: true }
  const dm = { hr: 'digitalni marketing', en: 'digital marketing', strong: true }
  const words = (t: ReturnType<typeof topicConcepts>) => t.groups.map((g) => g.hr)

  it('rijeci teme koje pojam modela pokriva u drugom obliku (malim, srednjim) nisu zasebni pojmovi', () => {
    const t = topicConcepts(topic, rq, [dm, msp])
    expect(words(t)).toEqual(['digitalni marketing', 'mala i srednja poduzeća', 'Hrvatska'])
    expect(croatianQueries(t)).not.toContain('malim')
    expect(croatianQueries(t)).not.toContain('srednjim')
  })

  it('negativna kontrola: bez pojma modela koji ih pokriva, rijeci teme ostaju pojmovi (pokrivanje je uzrok, ne opce gasenje)', () => {
    const t = topicConcepts(topic, rq, [dm])
    expect(words(t)).toEqual(expect.arrayContaining(['malim', 'srednjim']))
  })

  it('ucestalost, pridjev jezika (francuskim) i vremenski pridjev (dnevnim) nisu pojmovi, a rijec struke ostaje', () => {
    const t = topicConcepts('Učestalost i prilagodba anglicizama u francuskim dnevnim novinama nakon 2010.', 'Kako se anglicizmi u francuskom dnevnom tisku prilagođavaju francuskom jezičnom sustavu i normi?',
      [{ hr: 'anglicizmi', en: 'anglicisms', strong: true }, { hr: 'jezična norma', en: 'linguistic norm', strong: true }])
    expect(words(t).join(' ')).not.toMatch(/ucestalost|francuskim|dnevnim/)
    expect(words(t)).toContain('prilagodba')
  })

  it('naziv zemlje je okvir: ostaje u upitu uz glavni pojam, ali nije samostalan upit ni samostalan pojam u popisu za probir', () => {
    const t = topicConcepts(topic, rq, [dm, msp])
    const country = t.groups.find((g) => g.key === 'croatia')
    expect(country?.geo).toBe(true)
    expect(croatianQueries(t)).toContain('digitalni marketing Hrvatska')
    expect(croatianQueries(t)).not.toContain('Hrvatska')
    expect(t.groups.filter((g) => !g.geo).map((g) => g.hr)).not.toContain('Hrvatska')
  })
})

describe('knjiga o glavnom pojmu teme (test engina 2026-12-20: FPZG i EFOS 0 knjiga)', () => {
  const t = topicConcepts('Primjena alata digitalnog marketinga u malim i srednjim poduzećima u istočnoj Hrvatskoj.', '', [{ hr: 'digitalni marketing', en: 'digital marketing', strong: true }, { hr: 'mala i srednja poduzeća', en: 'small and medium-sized enterprises', strong: true }])
  const book = { title: 'Digital Marketing: A Practical Approach', abstract: null, type: 'book' as const }

  it('knjiga bez sazetka s glavnim pojmom u usmjerenom naslovu je relevantna (teorijski okvir)', () => {
    expect(conceptVerdict(book, t)).toMatchObject({ level: 'relevant', basis: 'pojmovi' })
    expect(conceptVerdict({ ...book, type: 'chapter' }, t)?.level).toBe('relevant')
  })

  it('negativne kontrole: isti naslov kao clanak je "mozda"; knjiga s pojmom usput u dugom naslovu i knjiga o drugoj temi nisu relevantne', () => {
    expect(conceptVerdict({ ...book, type: 'article' }, t)?.level).toBe('maybe')
    expect(conceptVerdict({ title: 'Digital Marketing Excellence: Planning, Optimizing and Integrating Online Marketing', abstract: null, type: 'book' }, t)?.level).toBe('maybe')
    expect(conceptVerdict({ title: 'Medieval Pottery of the Adriatic', abstract: null, type: 'book' }, t)).toBeNull()
  })
})

describe('upiti iz pojmova s modelom: jedan jezik po upitu, knjige uz svaki jak pojam (nalaz 2026-12-20, FPZG)', () => {
  const TOPIC = 'Kako korištenje društvenih mreža povezano s izlaznošću i političkim angažmanom mladih birača u Hrvatskoj nakon 2015.'
  const RQ = 'Je li intenzitet političkog sadržaja na društvenim mrežama povezan s vjerojatnošću izlaska mladih na izbore u Hrvatskoj?'
  const proposal = [{ hr: 'politički angažman mladih', en: 'youth political engagement', strong: true }, { hr: 'izborna izlaznost', en: 'voter turnout', strong: true }, { hr: 'mladi birači', en: 'young voters', strong: false }]
  const concepts = topicConcepts(TOPIC, RQ, proposal)

  it('engleski upit nikad ne sadrzi hrvatski pojam; engleski oblici pojmova teme su potvrdeni rjecnikom', () => {
    expect(concepts.groups.find((g) => g.hr === 'politički angažman mladih')?.en).toBe('youth political engagement')
    const { en } = conceptQueries(concepts, 6)
    expect(en.some((q) => /mladi|angažman|birači/.test(q))).toBe(false)
    expect(en.join(' | ')).toContain('social media youth political engagement')
  })

  it('knjige: glavni pojam uz svaki jak pojam teme, bez opceg upita kao jedinog', () => {
    const b = bookQueries(concepts, 4)
    expect(b.en[0]).toBe('social media youth political engagement')
    expect(b.en).toContain('social media elections')
    expect(b.en.every((q) => !/mladi|angažman|birači/.test(q))).toBe(true)
    expect(b.hr[0]).toContain('društvene mreže')
  })

  it('negativna kontrola: bez prijedloga modela pojmovi bez engleskog oblika ne ulaze u engleske upite', () => {
    const plain = topicConcepts(TOPIC, RQ)
    for (const q of [...bookQueries(plain, 4).en, ...conceptQueries(plain, 6).en]) expect(q).not.toMatch(/mladih|angažman|birača/)
  })
})

describe('pravo: videonadzor i radno mjesto su nadzor zaposlenika (nalaz 2026-12-20, krug 6)', () => {
  const concepts = topicConcepts('Granice nadzora poslodavca nad zaposlenicima u hrvatskom pravu nakon stupanja na snagu GDPR-a', 'Gdje su granice dopuštenog nadzora poslodavca nad zaposlenicima prema GDPR-u i hrvatskom Zakonu o radu?')

  it('naslovi o videonadzoru i nadzoru na radnom mjestu dobivaju presudu (barem "mozda"), tehnicki naslov ne', () => {
    for (const title of ['Videonadzor na radnom mjestu', "Surveillance in the workplace and the protection of the employee's right to privacy"]) expect(conceptVerdict({ title, abstract: null }, concepts), title).not.toBeNull()
    expect(conceptVerdict({ title: 'Smjernice radni odnosi', abstract: null }, concepts)).toBeNull()
    // negativna kontrola: tema bez nadzora zaposlenika ne dobiva videonadzor kao pojam
    expect(topicConcepts('Pravo na zaborav i zaštita osobnih podataka').groups.map((g) => g.key)).not.toContain('videoSurveillance')
  })

  it('pravni upiti: glavni pojam s kvalifikatorima (law, labour law, data protection law), hrvatski s pravo i zakon', () => {
    const q = legalQueries(concepts, 'nadzor poslodavca nad zaposlenicima GDPR Zakon o radu')
    expect(q.en).toEqual(['employee monitoring law', 'employee monitoring labour law', 'employee monitoring data protection law'])
    expect(q.hr).toContain('nadzor zaposlenika pravo')
    expect(legalQueries(topicConcepts('Pravo na zaborav'), 'pravo na zaborav').en.join(' ')).not.toContain('labour')
    expect(legalQueries({ ...concepts, head: null }, 'x')).toEqual({ hr: [], en: [] })
  })
})
