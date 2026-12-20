// Upute engina 3, točka 5: doktrina stila ne proturječi sama sebi ni provjeri stila (lib/quality/style, prag se ne mijenja).
import { describe, expect, it } from 'vitest'
import { AI_STYLE_THRESHOLDS, aiStyleFindings, distinctConnectivesMinFor, measureAiStyle } from '../../quality/style/ai-style'
import { TRAP_THRESHOLDS } from '../../quality/style/prose-traps'
import { buildWritingDoctrine, COHESION_THRESHOLDS, COLON_THRESHOLDS, cohesionLines, HEDGE_THRESHOLDS, RHYTHM_THRESHOLDS } from './writing-doctrine'

describe('doktrina i provjera stila imaju iste pragove', () => {
  it('kohezija, različiti veznici, jedan veznik, ograde i ritam su isti brojevi kao u provjeri', () => {
    expect([...COHESION_THRESHOLDS.perThousand]).toEqual([...AI_STYLE_THRESHOLDS.cohesionPer1000])
    expect(COHESION_THRESHOLDS.distinctMin).toBe(AI_STYLE_THRESHOLDS.distinctConnectivesMin)
    expect(COHESION_THRESHOLDS.singleMaxPerThousand).toBe(AI_STYLE_THRESHOLDS.singleConnectiveMaxPer1000)
    expect(HEDGE_THRESHOLDS.per1000).toBe(AI_STYLE_THRESHOLDS.hedgesPer1000Max)
    expect(RHYTHM_THRESHOLDS.sdMin).toBe(AI_STYLE_THRESHOLDS.sentenceSdMin)
    expect(RHYTHM_THRESHOLDS.longestMax).toBe(AI_STYLE_THRESHOLDS.sentenceMaxWords)
    expect(RHYTHM_THRESHOLDS.longShareMax / 100).toBe(AI_STYLE_THRESHOLDS.longShareMax)
    expect(RHYTHM_THRESHOLDS.shortShareMax / 100).toBe(AI_STYLE_THRESHOLDS.shortShareMax)
  })

  it('dvotočka u uputi nije blaža od provjere: 3 na 1.000 riječi (prose-traps) i 4 na 100 rečenica (repetition.ts, oko 2 na 1.000)', () => {
    expect(COLON_THRESHOLDS.per1000Words).toBeLessThanOrEqual(TRAP_THRESHOLDS.colonPer1000)
    expect(COLON_THRESHOLDS.per100Sentences).toBe(4)
    const text = buildWritingDoctrine(null)
    expect(text).toContain('oko 2 na 1.000 riječi')
    // Negativna kontrola: stara uputa je "4 na 100 rečenica" i "3 na 1.000" istodobno, što se ne može oboje ostvariti.
    expect(text).not.toContain('oko 3 na 1.000 riječi')
  })

  it('broj različitih veznika u uputi za dio jednak je pragu provjere za tu duljinu (ne stroži)', () => {
    for (const words of [300, 500, 800, 1000, 2000, 3000]) {
      expect(cohesionLines(words)[0]).toContain(`najmanje ${distinctConnectivesMinFor(words)} različitih`)
    }
        expect(cohesionLines(3000)[0]).toContain('najmanje 20 različitih')
    // Negativna kontrola: stara formula (words/50) tražila je 20 različitih već na 1.000 riječi.
    expect(Math.ceil(1000 / 50)).toBeGreaterThan(distinctConnectivesMinFor(1000))
  })

  it('"pa" i ostala ograničenja ne proturječe: u kratkom dijelu "pa" najviše jednom (prije 1,5 na 1.000 i 2 po dijelu istodobno)', () => {
    const short = cohesionLines(300)[0]
    expect(short).toContain('"pa" najviše 1 puta')
    expect(short).not.toContain('"pa" najviše 2 puta')
    expect(cohesionLines()[0]).toContain('najviše oko 1,5 na 1.000 riječi')
  })

  it('ograde: u kratkom dijelu jedna, obrazloženje dizajna je ta jedna ograda', () => {
    const text = buildWritingDoctrine(null)
    expect(text).toContain('najviše oko 4 na 1.000 riječi, a u dijelu do 1.000 riječi najviše 1')
    expect(text).toContain('obrazloženje dizajna je ta jedna ograda')
  })

  it('ritam: uz medijan 20 do 24 upute traže i promjenjivost duljine (sd, udio dugih i kratkih)', () => {
    const line = cohesionLines(500).join('\n')
    expect(line).toContain('nijedna iznad 45')
    expect(line).toContain('manje od 18 %')
    expect(line).toContain('manje od 15 %')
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
