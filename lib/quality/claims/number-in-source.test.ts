// Port `check_tvrdnja_izvor.py` (rad-audit faza D2). Fikstura je test R28 iz rad-audit/scripts/tests/test_all.py.
import { describe, expect, it } from 'vitest'

import { checkNumbersInSources, claimNumbers, materialNumbers, sourceMaterials, type CitedSentence } from './number-in-source'

const CLOSA = 'Council held 12 hearings. Support stood at 62,1 %.'
const THINUS = 'Compliance improved by 16,3 percentage points.'
const materials = sourceMaterials([{ id: 'closa', abstract: CLOSA }, { id: 'thinus', abstract: THINUS }])
const cite = (sentence: string, cited: string[]): CitedSentence => ({ sentence, claimText: sentence, cited })

describe('brojka mora biti u izvoru koji rečenica citira (R28)', () => {
  const result = checkNumbersInSources([
    cite('Vijeće je održalo 12 saslušanja.', ['closa']),
    cite('Usklađenost se popravila za 16,3 postotnih bodova.', ['closa']),
    cite('Potpora je iznosila 88,4 %.', ['thinus']),
  ], materials)

  it('točno pripisana brojka je potvrđena', () => {
    expect(result.confirmed).toBe(1)
  })

  it('brojka iz izvora A (Thinus) pripisana izvoru B (Closa) je krivi izvor, ne potvrda', () => {
    expect(result.findings.find((finding) => finding.number === '16,3')).toMatchObject({ verdict: 'krivi_izvor', cited: ['closa'], foundIn: ['thinus'] })
  })

  it('brojka koje nema ni u jednom izvoru nije nađena', () => {
    expect(result.findings.find((finding) => finding.number === '88,4')).toMatchObject({ verdict: 'nije_nadeno', foundIn: [], citedFullText: false })
  })

  it('negativna kontrola: ista brojka pripisana izvoru u kojem stoji je potvrđena', () => {
    const right = checkNumbersInSources([cite('Usklađenost se popravila za 16,3 postotnih bodova.', ['thinus'])], materials)
    expect(right).toMatchObject({ confirmed: 1, findings: [] })
  })

  it('negativna kontrola: neusmjerena pretraga (cross_check, svi izvori zajedno) brojku iz krivog izvora propušta', () => {
    const everywhere = new Map([['svi', { text: `${CLOSA}\n${THINUS}`, fullText: false }]])
    expect(checkNumbersInSources([cite('Usklađenost se popravila za 16,3 postotnih bodova.', ['svi'])], everywhere).findings).toEqual([])
  })
})

describe('granice se broje, ne prešućuju', () => {
  it('rečenica bez citata i citirani izvor bez građe su nepokriveni, ne nalaz', () => {
    const result = checkNumbersInSources([
      cite('Udio je 45 %.', []),
      cite('Udio je 45 %.', ['bez-gradje']),
    ], sourceMaterials([{ id: 'bez-gradje' }]))
    expect(result.findings).toEqual([])
    expect(result.uncovered).toEqual({ sentencesWithoutCitation: 1, citedWithoutMaterial: ['bez-gradje'] })
  })

  it('odlomak punog teksta je građa: brojka iz odlomka je potvrđena, a izostanak se označava kao pročitan puni tekst', () => {
    const withPassage = sourceMaterials([{ id: 'a', abstract: 'Kratki sažetak.' }], [{ sourceId: 'a', text: 'U uzorku je bilo 1.204 objave.' }, { sourceId: 'nepoznat', text: '77' }])
    expect(withPassage.get('a')?.fullText).toBe(true)
    expect(withPassage.has('nepoznat')).toBe(false)
    const result = checkNumbersInSources([cite('Uzorak ima 1 204 objave.', ['a']), cite('Udio je 31 %.', ['a'])], withPassage)
    expect(result.confirmed).toBe(1)
    expect(result.findings).toEqual([expect.objectContaining({ number: '31', verdict: 'nije_nadeno', citedFullText: true })])
  })
})

describe('brojke u tekstu i u građi', () => {
  it('preskače godine, jednoznamenkaste i redne brojeve; drži tisućice i decimale', () => {
    expect(claimNumbers('U 2019. godini 7 stranaka osvojilo je 12,5 % i 4 000 glasova u 21. stoljeću, a 30 % je ostalo.')).toEqual(['12,5', '4 000', '30'])
  })

  it('oznaka poglavlja nije brojka tvrdnje (nalaz iz benchmarka); decimalni zarez i tisućice s točkom jesu', () => {
    expect(claimNumbers('U potpoglavlju 2.1 i odjeljku 3.12 pojam se razrađuje.')).toEqual([])
    expect(claimNumbers('Udio je 2,1 % od 4.000 objava.')).toEqual(['2,1', '4.000'])
  })

  it('decimalni zarez i točka te razmak tisućica su isti broj; zaokružena cijela brojka odgovara decimalnoj', () => {
    const numbers = materialNumbers('anti-elitism in 62.1 % of 4,000 posts')
    const result = checkNumbersInSources([cite('Udio je 62,1 %, oko 62 % od 4.000 objava.', ['x'])], new Map([['x', { text: 'anti-elitism in 62.1 % of 4,000 posts', fullText: false }]]))
    expect(numbers.exact.has('621')).toBe(true)
    expect(result).toMatchObject({ confirmed: 3, findings: [] })
  })

  it('negativna kontrola odstupanja od Pythona: "12" nije potvrđen godinom 2012 ni brojem 120 (usporedba po tokenu, ne podnizu)', () => {
    const result = checkNumbersInSources([cite('Održano je 12 saslušanja.', ['x'])], new Map([['x', { text: 'In 2012 there were 120 hearings.', fullText: false }]]))
    expect(result.findings).toEqual([expect.objectContaining({ number: '12', verdict: 'nije_nadeno' })])
  })
})

describe('zapis broja u stranom izvoru', () => {
  it('".75", "-.11" i engleski broj riječima su isti broj kao u hrvatskom tekstu', () => {
    const { exact } = materialNumbers('Correlations were approximately -.75 (d = .11). One hundred and seventy students and forty-five employees took part; two thousand three hundred were invited.')
    for (const number of ['075', '011', '170', '45', '2300']) expect(exact.has(number), number).toBe(true)
  })
  it('negativna kontrola: kraj rečenice i broj ispod deset ne postaju nov broj', () => {
    const { exact } = materialNumbers('It was in 2019.75 people came. Two groups were seen.')
    expect(exact.has('075')).toBe(false)
    expect(exact.has('2')).toBe(false)
  })
})
