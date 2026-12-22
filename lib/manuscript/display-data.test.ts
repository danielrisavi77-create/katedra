import { JSDOM } from 'jsdom'
import { Packer } from 'docx'
import { describe, expect, it } from 'vitest'

import { resolveDocumentFormat } from '../academic/document-format'
import { packDisplayRule } from '../academic/profile-hint-client'
import { chartNode, chartSvg } from './charts'
import { diagramNode } from './diagrams'
import { attachDisplayData, displayDataProperties, parseDisplayProperties, readDisplayData } from './display-data'
import { docxHtmlToImport } from './docx-import'
import { buildManuscriptDocument } from './docx-document'
import { looksLikeCitation } from './footnotes'
import { createManuscript } from './model'
import { MONO_COLORS, READY_PALETTES, tableColors, type DisplayRule } from './palette'
import { tableNode } from './tables'
import { checkFootnotes } from '../quality/footnotes/check'
import type { TiptapNode } from './types'

// Word se slaže u Nodeu (jsdom ima vlastiti Uint8Array koji zip ne prepoznaje); uvoz iz preglednika treba samo DOMParser.
globalThis.DOMParser = new JSDOM().window.DOMParser

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
const COLORS = READY_PALETTES[0].colors
const CHART = { caption: 'Udio', source: 'DZS (2024)', kind: 'stupci' as const, rows: [['Godina', 'A', 'B'], ['2023', '12,5', '3'], ['2024', '13', '']] }
const DIAGRAM = { caption: 'Tijek', source: 'vlastita izrada', kind: 'tijek' as const, rows: [['Prikupljanje građe', 'u knjižnici i mrežnim bazama, s jasnim kriterijima uključivanja'], ['Analiza', ''], ['Pisanje', '']] }
const para = (text: string): TiptapNode => ({ type: 'paragraph', content: [{ type: 'text', text }] })

function work(style?: string) {
  const manuscript = createManuscript({ projectId: 'p', workType: 'd', title: 'Rad' })
  manuscript.sections[1].content = { type: 'doc', content: [para('Tekst.'), tableNode({ caption: 'Podaci', source: 'DZS', rows: [['Godina', 'Udio'], ['2023', '12,5'], ['2024', '13,1']] }), chartNode(CHART), diagramNode(DIAGRAM)] }
  if (style) manuscript.meta.displayStyle = { colors: style, tableLook: 'obojeno' }
  return manuscript
}
async function build(style?: string, displayRule?: DisplayRule) {
  const { document, summary } = buildManuscriptDocument(work(style), resolveDocumentFormat({ profileFound: true, displayRule }), { year: '2026' }, { chartImages: [PNG], diagramImages: [PNG] })
  const bytes = new Uint8Array(await Packer.toBuffer(document))
  const jszip = (await import('jszip')).default
  const zip = await jszip.loadAsync(bytes)
  const svgs = await Promise.all(Object.keys(zip.files).filter((name) => name.endsWith('.svg')).map((name) => zip.files[name].async('string')))
  return { bytes, summary, xml: await zip.files['word/document.xml'].async('string'), svgs }
}

describe('Word izvoz prikaza u bojama rada', () => {
  it('tablica nosi boje palete bez okomitih crta, a grafikon i dijagram sliku u istim bojama s opisom', async () => {
    const { xml, svgs, summary } = await build(COLORS)
    const table = tableColors(COLORS.split(','))
    expect(xml).toContain(`w:fill="${table.header.slice(1)}"`)
    expect(xml).toContain(`w:fill="${table.band.slice(1)}"`)
    expect(xml).toMatch(/<w:insideV w:val="none"/)
    expect(xml).toMatch(/<w:left w:val="none"/)
    expect(svgs).toHaveLength(2)
    for (const svg of svgs) expect(svg).toContain(COLORS.split(',')[0])
    expect(xml).toContain('Dijagram 1. Tijek')
    // Bez izričito automatskog proreda LibreOffice od slike ostavi traku visine retka (viđeno 2026-12-22).
    const pictures = xml.split('<w:p>').filter((item) => item.includes('<w:drawing>'))
    expect(pictures).toHaveLength(2)
    for (const picture of pictures) expect(picture).toContain('w:lineRule="auto"')
    expect(xml).toContain('Koraci redom: 1. Prikupljanje')
    expect(summary).toMatchObject({ diagrams: 1, diagramsAsTables: 0, hasFigureCaptions: true })
  })

  it('stari rad bez izgleda ostaje siv: bez ispune, grafikon isti kao prije', async () => {
    const { xml, svgs } = await build()
    expect(xml).not.toContain('w:shd')
    expect(svgs).toContain(chartSvg(CHART))
  })

  it('pravilo fakulteta ima prednost pred izborom studenta', async () => {
    const { xml, svgs } = await build(COLORS, { mono: true, tableLook: 'crte', text: '' })
    expect(xml).not.toContain('w:shd')
    for (const svg of svgs) for (const color of COLORS.split(',')) expect(svg).not.toContain(color)
    expect(svgs).toContain(chartSvg(CHART, { colors: MONO_COLORS }))
  })

  it('bez slike dijagram je tablica istih podataka, i sažetak to broji', () => {
    const { summary } = buildManuscriptDocument(work(COLORS), resolveDocumentFormat({ profileFound: false }), { year: '2026' })
    expect(summary).toMatchObject({ diagrams: 1, diagramsAsTables: 1, chartsAsTables: 1 })
  })
})

describe('podaci prikaza prežive put kroz Word', () => {
  it('uvoz izvezenog dokumenta vraća grafikon i dijagram, s natpisom kakav je student ostavio u Wordu', async () => {
    const displays = await readDisplayData((await build(COLORS)).bytes)
    expect([...displays.keys()]).toEqual(['Grafikon 1', 'Dijagram 1'])
    const html = '<h1>Analiza</h1><p>Tekst rada.</p><p>Grafikon 1. Udio, dorađeno</p><p><img src=""/></p><p>Izvor: DZS (2024)</p><p>Dijagram 1. Tijek</p><p><img src=""/></p><p>Izvor: vlastita izrada</p>'
    const result = docxHtmlToImport(html, { displays })
    if (!result.ok) throw new Error('uvoz')
    expect(result.sections[0].content.content).toEqual([para('Tekst rada.'), chartNode({ ...CHART, caption: 'Udio, dorađeno' }), diagramNode(DIAGRAM)])
    expect(result.notes).toEqual([])
    // Negativna kontrola: bez podataka ostaju odlomci i napomena da slike nisu uvezene.
    const plain = docxHtmlToImport(html)
    expect(plain.ok && plain.notes).toHaveLength(1)
  })

  it('svojstva su unutar Wordove granice od 255 znakova; tuđi i oštećeni zapisi se preskaču', async () => {
    const parts = displayDataProperties([{ key: 'Dijagram 1', text: `Dijagram (tijek): ${'š'.repeat(400)}\n| a | b |\n| c | d |\nIzvor: x` }])
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.every((part) => part.value.length <= 255)).toBe(true)
    expect(parseDisplayProperties('<Properties><property name="Drugo"><a>1</a></property><property name="Katedra prikaz: Grafikon 1: 001"><a>smeće</a></property></Properties>').size).toBe(0)
    expect((await readDisplayData(new Uint8Array([1, 2, 3]))).size).toBe(0)
    expect(attachDisplayData([para('Grafikon 9. Nepoznat'), para('Izvor: x')], new Map([['Grafikon 1', chartNode(CHART)]])).restored).toBe(0)
  })
})

describe('pravilo profila o prikazima', () => {
  it('prepoznaje samo izričite rečenice', () => {
    expect(packDisplayRule(['Navoenje literature i oblikovanje tablica/grafickih prikaza treba biti usklaeno s APA stilom.'])).toMatchObject({ mono: false, tableLook: 'crte' })
    expect(packDisplayRule([], ['Grafikoni i slike moraju biti crno-bijeli.'])).toMatchObject({ mono: true, tableLook: null })
    for (const line of ['Svaka slika, grafikon i tablica trebaju imati naslov i izvor.', 'Citiranje je po APA stilu.', 'Grafikoni mogu biti crno-bijeli ili u boji.', 'Korice su crno-bijele.']) expect(packDisplayRule([line]), line).toBeUndefined()
  })
})

describe('fusnota kao objašnjenje', () => {
  it('objašnjenje nije navod izvora ni siroče, a pravi navod jest', () => {
    expect(looksLikeCitation('Primjerice, u ruralnim sredinama taj je udio manji.')).toBe(false)
    expect(looksLikeCitation('Hrvatska je članica od 2013. godine.')).toBe(false)
    expect(looksLikeCitation('Ivić, Ana, Politički sustav, Zagreb, 2020, str. 12.')).toBe(true)
    expect(looksLikeCitation('Ibid., str. 4.')).toBe(true)
    const orphans = (note: string) => checkFootnotes([note], { prior: [], sourceSurnames: ['Horvat'] }).findings.filter((item) => item.id === 'fusnota-siroce').length
    expect(orphans('Primjerice, u ruralnim sredinama taj je udio manji.')).toBe(0)
    expect(orphans('Ivić, Ana, Politički sustav, Zagreb, 2020.')).toBe(1)
  })
})
