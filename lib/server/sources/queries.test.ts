import { describe, expect, it } from 'vitest'
import { buildQueries, contentTerms, englishTerms, lemmaGuess, topicPhrases } from './queries'

// Stvarna tema iz prvog zivog mjerenja (0 kandidata dok je jedini upit bila cijela recenica).
const TOPIC = 'Prisutnost i intenzitet populizma u komunikaciji vodećih političara na društvenim mrežama tijekom kampanje za hrvatske parlamentarne izbore 2024.'
const words = (q: string) => q.split(/\s+/).length

describe('graditelj upita', () => {
  const built = buildQueries({ topic: TOPIC })

  it('daje vise kratkih upita (2 do 5 pojmova), hrvatskih i engleskih', () => {
    expect(built.hr.length).toBeGreaterThanOrEqual(3)
    expect(built.en.length).toBeGreaterThanOrEqual(2)
    for (const q of [...built.hr, ...built.en]) { expect(words(q)).toBeGreaterThanOrEqual(2); expect(words(q)).toBeLessThanOrEqual(5) }
  })

  it('cijela recenica teme nikad nije upit; veznici, opce rijeci i godina su izbaceni', () => {
    const all = [...built.hr, ...built.en].join(' | ').toLowerCase()
    expect(all).not.toContain(TOPIC.toLowerCase())
    for (const stop of ['prisutnost', 'intenzitet', ' u ', ' na ', 'tijekom', '2024']) expect(all).not.toContain(stop)
  })

  it('jezgra teme je u upitima: hrvatski osnovni oblik i engleski pojmovi iz rjecnika', () => {
    expect(built.hr.join(' ')).toContain('populizam')
    expect(built.hr.join(' ')).toContain('društvenim mrežama')
    expect(built.en.join(' ')).toContain('populism')
    expect(built.en.join(' ')).toContain('social media')
  })

  it('deterministicki: isti ulaz daje iste upite', () => {
    expect(buildQueries({ topic: TOPIC })).toEqual(built)
  })

  it('istrazivacko pitanje dodaje pojmove koje tema nema', () => {
    const rq = buildQueries({ topic: 'Populizam u Hrvatskoj', researchQuestion: 'Koliko su zastupljene retorika i polarizacija?' })
    expect(rq.hr.join(' ')).toMatch(/retorika|polarizacija/)
  })

  it('negativna kontrola: prazna tema i tema samo od veznika ne daju upite', () => {
    expect(buildQueries({ topic: '' })).toEqual({ hr: [], en: [] })
    expect(buildQueries({ topic: 'u i na za' })).toEqual({ hr: [], en: [] })
  })

  it('jedan pojam ne postaje beznacajan upit od jedne rijeci s ponavljanjem', () => {
    const one = buildQueries({ topic: 'Populizam' })
    expect(one.hr).toEqual(['populizam'])
  })

  it('pomocne funkcije: osnovni oblik na -izam, pojmovi bez duplikata', () => {
    expect(lemmaGuess('populizma')).toBe('populizam')
    expect(lemmaGuess('populizmu')).toBe('populizam')
    expect(lemmaGuess('stranka')).toBe('stranka')
    expect(contentTerms('Populizam i populizam')).toEqual(['populizam'])
    expect(englishTerms('izbori i kampanja')).toEqual(['elections', 'campaign'])
  })
})

// Nalaz testa engina 2026-12-20 (zahtjevi/plan.json "UPITI"): upiti iz sirovih rijeci teme spajali su pridjev jedne skupine s imenicom druge.
describe('upiti iz imenickih skupina, ne iz sirovih rijeci', () => {
  const EFOS = 'Primjena alata digitalnog marketinga u malim i srednjim poduzećima u istočnoj Hrvatskoj.'
  const UNIZD = 'Učestalost i prilagodba anglicizama u francuskim dnevnim novinama nakon 2010.'
  const FPZG = 'Kako korištenje društvenih mreža povezano s izlaznošću i političkim angažmanom mladih birača u Hrvatskoj nakon 2015.'
  const PRAVO = 'Granice nadzora poslodavca nad zaposlenicima u hrvatskom pravu i praksi nakon stupanja na snagu GDPR-a.'
  const DEGENERATE = ['digitalnog malim', 'digitalnog srednjim', 'učestalost francuskim', 'korištenje povezano', 'korištenje izlaznošću', 'nadzora hrvatskom']

  it('skupine su izmedu zaustavnih rijeci; "i" spaja, pridjev na kraju otpada', () => {
    expect(topicPhrases(EFOS).map((c) => c.join(' '))).toEqual(['digitalnog marketinga', 'malim srednjim poduzećima', 'istočnoj hrvatskoj'])
    expect(topicPhrases(UNIZD).map((c) => c.join(' '))).toEqual(['prilagodba anglicizama', 'francuskim dnevnim novinama'])
    // kratica s hrvatskim nastavkom je kratica; "stupanje na snagu" nije pojam
    expect(topicPhrases(PRAVO).flat()).toContain('gdpr')
    expect(topicPhrases(PRAVO).flat()).not.toContain('stupanja')
  })

  it('EFOS i UNIZD: hrvatski upiti su skupine ili njihovi spojevi, engleski dolaze iz pojmova struke', () => {
    const efos = buildQueries({ topic: EFOS })
    expect(efos.hr[0]).toBe('digitalnog marketinga')
    expect(efos.hr).toContain('digitalnog marketinga malim srednjim poduzećima')
    expect(efos.en[0]).toContain('digital marketing')
    expect(efos.en[0]).toContain('small and medium-sized enterprises')
    const unizd = buildQueries({ topic: UNIZD })
    expect(unizd.hr).toContain('prilagodba anglicizama')
    expect(unizd.en.join(' ')).toContain('anglicisms')
    for (const q of [...efos.hr, ...unizd.hr, ...buildQueries({ topic: FPZG }).hr, ...buildQueries({ topic: PRAVO }).hr]) expect(DEGENERATE).not.toContain(q)
    expect(efos.en).not.toContain('firms Croatia')
  })

  it('pitanje ne dodaje ponovljeni pojam ni opce rijeci; pravni pojmovi daju engleski oblik', () => {
    const rq = buildQueries({ topic: UNIZD, researchQuestion: 'Kako se anglicizmi u francuskom dnevnom tisku prilagođavaju francuskom jezičnom sustavu i normi?' })
    expect(rq.hr.join(' | ')).not.toContain('anglicizmi')
    const law = buildQueries({ topic: PRAVO, researchQuestion: 'Gdje su granice dopuštenog nadzora poslodavca nad zaposlenicima prema GDPR-u i hrvatskom Zakonu o radu?' })
    expect(law.en[0]).toContain('employee monitoring')
    expect(law.hr.join(' | ')).toContain('zakonu o radu')
  })

  it('negativna kontrola: skupina samo od pridjevskih oblika nije upit, a imenica uz pridjev jest', () => {
    expect(topicPhrases('digitalnog malim srednjim')).toEqual([])
    expect(topicPhrases('digitalnog marketinga').map((c) => c.join(' '))).toEqual(['digitalnog marketinga'])
  })
})
