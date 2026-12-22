// Upute engina 4, točke 2, 3 i 5: jedan prag dvotočke s izuzecima, teza i pitanje izvan kvota, ponavljanja s zamjenama.
import { describe, expect, it } from 'vitest'
import { AI_STYLE_THRESHOLDS } from '../../quality/style/ai-style'
import { FPZG_OVERLAY } from './faculties/fpzg'
import { CONDITIONAL_IMPLICATIONS } from './no-data'
import { buildWritingDoctrine, COLON_THRESHOLDS, REPEAT_THRESHOLDS, WRITING_DOCTRINE_LINES } from './writing-doctrine'

const doctrine = buildWritingDoctrine(FPZG_OVERLAY)

describe('2. dvotočka: jedan prag i navedeni izuzeci', () => {
  it('prag je naveden samo jednom (doktrina), sloj FPZG-a upućuje na doktrinu', () => {
    const mentions = doctrine.match(/na 100 rečenica/g) ?? []
    expect(mentions).toHaveLength(1)
    expect(FPZG_OVERLAY.houseStyle?.join(' ')).not.toMatch(/na 100 rečenica/)
    expect(FPZG_OVERLAY.houseStyle?.join(' ')).toContain('doktrini pisanja')
    expect(COLON_THRESHOLDS.per100Sentences).toBe(4)
  })
  it('izuzeci: citatni lokator, oznaka podatka i formula pitanja', () => {
    const line = WRITING_DOCTRINE_LINES.find((item) => item.startsWith('Dvotočka')) as string
    expect(line).toContain('lokator')
    expect(line).toContain('[PODATAK: opis]')
    expect(line).toContain('Istraživačko pitanje glasi:')
  })
})

describe('3. teza i pitanje ne ulaze u stilske kvote', () => {
  it('doktrina to kaže, a "jer" i "pa" u kratkom dijelu zajedno stoje jednom', () => {
    expect(doctrine).toContain('ne broje se u kvote veznika')
    expect(buildWritingDoctrine(null, { words: 300 })).toContain('"jer" i "pa" zajedno najviše 1×')
  })
  it('negativna kontrola: bez retka doktrina ne bi imala izuzeće', () => {
    expect(WRITING_DOCTRINE_LINES.filter((item) => item.startsWith('Teza i istraživačko pitanje'))).toHaveLength(1)
    expect(buildWritingDoctrine(null).replace(/Teza i istraživačko pitanje[^\n]*/, '')).not.toContain('ne broje se u kvote veznika')
  })
})

describe('5. ponavljani stilski signali imaju ograničenja i zamjene', () => {
  const line = WRITING_DOCTRINE_LINES.find((item) => item.startsWith('Isti početak')) as string
  it('granice su strože od provjere stila (3 i 4 po poglavlju, 1 za frazu)', () => {
    expect(REPEAT_THRESHOLDS.startPerChapter).toBe(AI_STYLE_THRESHOLDS.sameStartMaxPerChapter)
    expect(REPEAT_THRESHOLDS.verbPerChapter).toBe(AI_STYLE_THRESHOLDS.sameAttributionVerbMaxPerChapter)
    expect(REPEAT_THRESHOLDS.per1000).toBeLessThanOrEqual(REPEAT_THRESHOLDS.startPerChapter / 3)
  })
  it('naziva "Ako se", "navodi" i "Iz toga proizlazi" i nudi zamjene', () => {
    for (const needle of ['"Ako se ..."', '"navodi"', '"Iz toga proizlazi"', 'Bude li', 'uočava', 'stoga']) expect(line).toContain(needle)
  })
  it('zamjenski glagoli nisu među glagolima koje provjera broji', () => {
    for (const verb of ['uočava', 'izdvaja', 'bilježi', 'ocjenjuje', 'opisuje', 'naglašava', 'određuje']) expect(['navodi', 'navode', 'pokazuje', 'utvrđuje', 'upozorava', 'tvrdi', 'ističe', 'zaključuje', 'smatra', 'razlikuje', 'predlaže', 'prikazuje', 'objašnjava']).not.toContain(verb)
  })
  it('ne proturječi protokolima: uvjetne implikacije i dalje dopuštaju "ako"', () => {
    expect(CONDITIONAL_IMPLICATIONS).toContain('ako ishod bude X')
    expect(CONDITIONAL_IMPLICATIONS).toContain('bude li ishod X')
    expect(line).toContain('"ako" nije zabranjen')
  })
})
