import { describe, expect, it } from 'vitest'

import { chartData, chartNode, chartSeries, chartSvg, chartText, formatAxisNumber, isValidChartNode, niceScale, parseChartText, parseNumber } from './charts'
import { countDocumentWords, documentText, plainTextDocument } from './model'

const DATA = { caption: 'Udio po godinama', source: 'DZS (2024)', kind: 'stupci' as const, rows: [['Godina', 'Muškarci', 'Žene'], ['2022', '11,2', '12,8'], ['2023', '12,5', ''], ['2024', '13,1', '14,0']] }

describe('grafikoni u rukopisu', () => {
  it('brojke u hrvatskom i engleskom zapisu; tekst nije broj', () => {
    expect([parseNumber('12,5'), parseNumber('1.234,5'), parseNumber('12.5'), parseNumber('1.234'), parseNumber('−3'), parseNumber('45 %')]).toEqual([12.5, 1234.5, 12.5, 1234, -3, 45])
    expect([parseNumber(''), parseNumber('n/a'), parseNumber('12a')]).toEqual([null, null, null])
  })

  it('nizovi iz podataka: prazna ćelija je rupa, ne nula', () => {
    expect(chartSeries(DATA.rows)).toEqual({ labels: ['2022', '2023', '2024'], series: [{ name: 'Muškarci', values: [11.2, 12.5, 13.1] }, { name: 'Žene', values: [12.8, null, 14] }] })
  })

  it('negativna kontrola: podaci bez ijednog broja nisu grafikon', () => {
    expect(chartData(chartNode({ ...DATA, rows: [['A', 'B'], ['x', 'y']] }))).toBeNull()
  })

  it('SVG je deterministički, nosi sve kategorije i oznake osi u hrvatskom zapisu', () => {
    const svg = chartSvg(DATA)
    expect(svg).toBe(chartSvg(DATA))
    for (const label of ['2022', '2023', '2024', 'Muškarci', 'Žene']) expect(svg).toContain(`>${label}<`)
    // 5 stupaca (jedna rupa), legenda s dva kvadrata, os u koracima od 5 do 15.
    expect((svg.match(/<rect x=/g) ?? []).length).toBe(5 + 2)
    expect(svg).toContain('>15<')
    expect(chartSvg({ ...DATA, kind: 'linija' })).toContain('<path d="M')
    expect(formatAxisNumber(2.5)).toBe('2,5')
    expect(niceScale(11.2, 14)).toEqual({ min: 0, max: 15, step: 5 })
    expect(niceScale(-3, 8)).toEqual({ min: -5, max: 10, step: 5 })
  })

  it('tekst > rukopis > tekst čuva grafikon, a opseg ga ne broji', () => {
    const doc = { type: 'doc', content: [chartNode(DATA)] }
    expect(documentText(doc)).toBe(chartText(DATA))
    expect(plainTextDocument(documentText(doc))).toEqual(doc)
    expect(parseChartText('Grafikon (stupci): x\n| A | B |\n| a | b |\nIzvor: y')).toBeNull()
    expect(countDocumentWords(doc)).toBe(0)
  })

  it('provjera spremljenog čvora', () => {
    expect(isValidChartNode(chartNode(DATA) as Record<string, unknown>)).toBe(true)
    expect(isValidChartNode({ type: 'dataChart', attrs: { ...DATA, kind: 'pita' } })).toBe(false)
    expect(isValidChartNode({ type: 'dataChart', attrs: { ...DATA, rows: [['A', 'B']] } })).toBe(false)
  })
})
