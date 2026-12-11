import { describe, expect, it } from 'vitest'
import { buildQueries, contentTerms, englishTerms, lemmaGuess } from './queries'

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
