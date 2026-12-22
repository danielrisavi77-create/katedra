// Upute engina 3, točka 5: doktrina stila ne proturječi sama sebi ni provjeri stila (lib/quality/style, prag se ne mijenja).
import { describe, expect, it } from 'vitest'
import { AI_STYLE_THRESHOLDS, aiStyleFindings, measureAiStyle } from '../../quality/style/ai-style'
import { TRAP_THRESHOLDS } from '../../quality/style/prose-traps'
import { buildWritingDoctrine, COLON_THRESHOLDS, cohesionLines, HEDGE_THRESHOLDS, promptMedian, RHYTHM_THRESHOLDS } from './writing-doctrine'

describe('doktrina i provjera stila imaju iste pragove', () => {
  it('ograde i najdulja rečenica su isti brojevi kao u provjeri', () => {
    expect(HEDGE_THRESHOLDS.per1000).toBe(AI_STYLE_THRESHOLDS.hedgesPer1000Max)
    expect(RHYTHM_THRESHOLDS.longestMax).toBe(AI_STYLE_THRESHOLDS.sentenceMaxWords)
    expect(RHYTHM_THRESHOLDS.complex[1]).toBeLessThan(AI_STYLE_THRESHOLDS.sentenceMaxWords)
  })

  it('dvotočka u uputi nije blaža od provjere: 3 na 1.000 riječi (prose-traps) i 4 na 100 rečenica (repetition.ts, oko 2 na 1.000)', () => {
    expect(COLON_THRESHOLDS.per1000Words).toBeLessThanOrEqual(TRAP_THRESHOLDS.colonPer1000)
    expect(COLON_THRESHOLDS.per100Sentences).toBe(4)
    const text = buildWritingDoctrine(null)
    expect(text).toContain('oko 2 na 1.000 riječi')
    // Negativna kontrola: stara uputa je "4 na 100 rečenica" i "3 na 1.000" istodobno, što se ne može oboje ostvariti.
    expect(text).not.toContain('oko 3 na 1.000 riječi')
  })

  // Popis veznika u uputi postane popis za punjenje: "jer" i "pa" su bili ograničeni, pa su prevladali nabrojeni "budući da",
  // "zbog čega", "dok" i "premda" (2 do 3 na 1.000 riječi u četiri probna rada).
  it('uputa ne imenuje veznike ni kvotu po riječi, nego jedno pravilo razmaka za sva vezna sredstva', () => {
    const connectives = /"(?:jer|pa|budući da|zbog čega|dok|premda|iako|tako da|stoga|međutim)"|razlog \(|suprotnost \(/
    const text = cohesionLines().join('\n')
    expect(text).not.toMatch(connectives)
    expect(text).toContain('ne ponavlja se u istom ni u susjednom odlomku')
    // Negativna kontrola: prijašnji redak uzorak hvata.
    expect('Veznik biraj po odnosu: razlog (budući da, zbog toga)').toMatch(connectives)
  })

  it('raspon medijana u uputi nije kraći od onoga koji provjera prihvaća, ni u strukama s kraćom rečenicom', () => {
    for (const discipline of ['medicina', 'tehnika', 'pravo'] as const) expect(promptMedian({ workType: 'z', discipline })[0]).toBeGreaterThanOrEqual(20)
    expect(promptMedian({ workType: 'd', discipline: 'humanistika' })[1]).toBe(28)
  })

  it('ograde: u kratkom dijelu jedna, obrazloženje dizajna je ta jedna ograda', () => {
    const text = buildWritingDoctrine(null)
    expect(text).toContain('najviše oko 4 na 1.000 riječi, a u dijelu do 1.000 riječi najviše 1')
    expect(text).toContain('obrazloženje dizajna je ta jedna ograda')
  })

  it('ritam: uputa traži složenu rečenicu i izmjenu duljine, a gornju granicu dijeli s provjerom', () => {
    const line = cohesionLines().join('\n')
    expect(line).toContain('iznad 45')
    expect(line).toContain('28 do 40 riječi')
    expect(line).toContain('duljine izmjenjuj')
  })
})

// Ostvarivost: tekst od oko 300 riječi koji slijedi upute prolazi dimenzije kohezije u provjeri.
describe('doktrina je ostvariva u dijelu od 300 riječi (provjera stila)', () => {
  const FILL = ['norma', 'jezik', 'tekst', 'uporaba', 'pojam', 'struka', 'izvor', 'rad', 'analiza', 'građa', 'korpus', 'oblik', 'značenje', 'razdoblje', 'pitanje', 'nalaz']
  const sentence = (index: number, connective: string, size: number) => {
    const body = Array.from({ length: size - 2 }, (_, i) => FILL[(index * 3 + i * 5) % FILL.length])
    return `${body.slice(0, 8).join(' ')} ${connective} ${body.slice(8).join(' ')}.`
  }
  const cap = (value: string) => value.replace(/^./, (c) => c.toUpperCase())
  // 13 rečenica od 21 do 25 riječi (oko 300 riječi); veznici na prvih n mjesta, ostale rečenice su bez veznika.
  const make = (connectives: string[]) => Array.from({ length: 13 }, (_, i) => cap(sentence(i, connectives[i] ?? 'građa', 21 + (i % 3) * 2))).join(' ')
  const ids = (text: string) => aiStyleFindings(measureAiStyle([text])).map((f) => f.id)
  const good = ['jer', 'stoga', 'međutim', 'iako', 'naime', 'dok', 'pritom', 'ujedno', 'usto', 'pa', 'dakle', 'ipak', 'budući da', 'zato što']

  it('upute za 300 riječi (cilj 5 do 7 veznih sredstava, najmanje 4 različita, "pa" jednom) ne daju nalaz kohezije', () => {
    const text = make(good.slice(0, 6))
    const found = ids(text)
    for (const id of ['kohezija-niska', 'kohezija-visoka', 'veznici-malo-razlicitih', 'veznik-dominira']) expect(found).not.toContain(id)
  })

  it('negativna kontrola: jedan veznik 5 puta u istom dijelu (iznad 3 po dijelu iz upute) provjera hvata', () => {
    const text = make(['jer', 'jer', 'jer', 'jer', 'jer', 'stoga'])
    expect(ids(text)).toContain('veznik-dominira')
  })
})
