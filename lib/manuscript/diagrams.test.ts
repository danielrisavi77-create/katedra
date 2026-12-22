// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'

import { DIAGRAM_KINDS, diagramAlt, diagramData, diagramNode, diagramRows, diagramSvg, diagramText, isValidDiagramNode, type DiagramData, type DiagramKind } from './diagrams'
import { isGrounded, parseDiagramSuggestion } from './diagram-suggestion'
import { countDocumentWords, documentText, plainTextDocument } from './model'
import { READY_PALETTES } from './palette'

const ROWS: Record<DiagramKind, string[][]> = {
  tijek: [['Pregled literature', ''], ['Anketa', '120 ispitanika'], ['Obrada podataka', 'opisna statistika'], ['Rasprava', '']],
  hijerarhija: [['1', 'Ministarstvo'], ['2', 'Uprava'], ['3', 'Odjel'], ['2', 'Zavod']],
  uzrok: [['Rast cijena', 'Pad potražnje'], ['Pad potražnje', 'Manja proizvodnja'], ['Porezi', 'Rast cijena']],
  crta: [['1990.', 'Prvi izbori'], ['2013.', 'Pristupanje EU'], ['2023.', 'Uvođenje eura']],
  matrica: [['Snage', 'iskustvo; ljudi'], ['Slabosti', 'mali proračun'], ['Prilike', 'fondovi'], ['Prijetnje', 'konkurencija']],
}
const make = (kind: DiagramKind): DiagramData => ({ caption: 'Natpis', source: 'vlastita izrada', kind, rows: ROWS[kind] })

describe('dijagrami u rukopisu', () => {
  it.each(DIAGRAM_KINDS)('%s: ispravan SVG sa svim podacima, deterministički i s opisom', (kind) => {
    const data = make(kind)
    const { svg, height } = diagramSvg(data, { colors: READY_PALETTES[0].colors })
    expect(diagramSvg(data, { colors: READY_PALETTES[0].colors }).svg).toBe(svg)
    const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml')
    expect(parsed.querySelector('parsererror')).toBeNull()
    const drawn = (parsed.documentElement.textContent ?? '').replace(/\s/g, '')
    const labels = ROWS[kind].flatMap((row) => (kind === 'hijerarhija' ? [row[1]] : row)).flatMap((cell) => cell.split(';'))
    for (const label of labels) expect(drawn, label).toContain(label.replace(/\s/g, ''))
    for (const label of labels) expect(diagramAlt(data)).toContain(label.trim())
    expect(height).toBeGreaterThan(40)
    expect(svg).toContain(READY_PALETTES[0].colors.split(',')[0])
    // Ništa ne izlazi iz slike.
    for (const rect of Array.from(parsed.querySelectorAll('rect'))) {
      expect(Number(rect.getAttribute('x') ?? 0) + Number(rect.getAttribute('width'))).toBeLessThanOrEqual(640)
      expect(Number(rect.getAttribute('y') ?? 0) + Number(rect.getAttribute('height'))).toBeLessThanOrEqual(height)
    }
  })

  it('tekst > rukopis > tekst čuva dijagram, opis i boje; opseg ga ne broji', () => {
    const doc = { type: 'doc', content: [diagramNode({ ...make('tijek'), alt: 'Četiri koraka', colors: READY_PALETTES[2].colors })] }
    expect(plainTextDocument(documentText(doc))).toEqual(doc)
    expect(countDocumentWords(doc)).toBe(0)
    expect(diagramText(make('crta'))).toBe('Dijagram (crta): Natpis\n| 1990. | Prvi izbori |\n| 2013. | Pristupanje EU |\n| 2023. | Uvođenje eura |\nIzvor: vlastita izrada')
  })

  it('nepotpuni podaci nisu dijagram; preskočena razina se spušta na moguću', () => {
    expect(diagramData(diagramNode({ ...make('tijek'), rows: [['Samo jedan', '']] }))).toBeNull()
    expect(diagramRows('crta', [['1990.', ''], ['2013.', 'EU']])).toEqual([])
    expect(diagramRows('hijerarhija', [['3', 'A'], ['5', 'B']])).toEqual([['1', 'A'], ['2', 'B']])
    expect(isValidDiagramNode({ type: 'dataDiagram', attrs: { ...make('tijek'), kind: 'pita' } })).toBe(false)
    expect(isValidDiagramNode({ type: 'dataDiagram', attrs: { ...make('tijek'), colors: 'red' } })).toBe(false)
    expect(isValidDiagramNode(diagramNode(make('tijek')) as Record<string, unknown>)).toBe(true)
  })

  it('kružna veza uzroka se crta, bez beskonačne petlje', () => {
    const { svg } = diagramSvg({ ...make('uzrok'), rows: [['Siromaštvo', 'Bolest'], ['Bolest', 'Siromaštvo']] })
    expect(svg.match(/>Siromaštvo</g)).toHaveLength(2)
  })
})

describe('prijedlog dijagrama samo iz teksta rada', () => {
  const TEXT = 'Istraživanje je počelo pregledom literature. Zatim je provedena anketa na 120 ispitanika, a podaci su obrađeni opisnom statistikom.'
  const answer = (rows: unknown, kind = 'tijek') => `Evo:\n${JSON.stringify({ kind, caption: 'Tijek', rows })}`

  it('padež ne smeta, izmišljen pojam i brojka ispadaju i vidljivo su navedeni', () => {
    const result = parseDiagramSuggestion(answer([['Pregled literature', ''], ['Anketa', '120 ispitanika'], ['Fokus grupe', 'moderirani razgovori'], ['Anketa', '350 ispitanika'], ['Obrada podataka', 'opisna statistika']]), TEXT)
    expect(result?.rows).toEqual([['Pregled literature', ''], ['Anketa', '120 ispitanika'], ['Obrada podataka', 'opisna statistika']])
    expect(result?.dropped).toEqual(['Fokus grupe: moderirani razgovori', 'Anketa: 350 ispitanika'])
  })

  it('negativna kontrola: sve izmišljeno, krivi oblik ili nepoznata vrsta ne daju prijedlog', () => {
    expect(parseDiagramSuggestion(answer([['Intervjui', 'stručnjaci'], ['Kodiranje', 'tematsko']]), TEXT)).toBeNull()
    expect(parseDiagramSuggestion('nije JSON', TEXT)).toBeNull()
    expect(parseDiagramSuggestion(answer([['Anketa', '']], 'pita'), TEXT)).toBeNull()
    expect(isGrounded(['Anketa', '12 ispitanika'], TEXT)).toBe(false)
  })
})
