import { describe, expect, it } from 'vitest'

import { collectFigures, figureData, figureNode, figureText, isValidFigureNode, parseFigureText, type FigureData } from './figures'
import { countDocumentWords, documentText, plainTextDocument } from './model'

const FIGURE: FigureData = { imageId: 'img-abc123', caption: 'Zgrada Sabora', source: 'fotografija autora (2026)', license: 'vlastito', alt: 'Pročelje zgrade', mime: 'image/jpeg', width: 1200, height: 800 }

describe('slike u rukopisu', () => {
  it('slika bez licencije, s neispravnim id-om ili dimenzijama nije slika', () => {
    expect(figureData(figureNode(FIGURE))).toEqual(FIGURE)
    expect(figureData({ type: 'figureImage', attrs: { ...FIGURE, license: 'preuzeto s weba' } })).toBeNull()
    expect(figureData({ type: 'figureImage', attrs: { ...FIGURE, imageId: '../x' } })).toBeNull()
    expect(figureData({ type: 'figureImage', attrs: { ...FIGURE, width: 0 } })).toBeNull()
    expect(isValidFigureNode({ ...figureNode(FIGURE), content: [] })).toBe(false)
  })

  it('tekst > rukopis > tekst čuva poznatu sliku; nepoznata ostaje odlomak', () => {
    const doc = { type: 'doc', content: [figureNode(FIGURE)] }
    const text = documentText(doc)
    expect(text).toBe(figureText(FIGURE))
    expect(plainTextDocument(text, collectFigures(doc))).toEqual(doc)
    // Bez poznate slike nema bajtova: tekst ostaje tekst, ne izmišlja se slika.
    expect(plainTextDocument(text).content?.[0].type).toBe('paragraph')
    expect(countDocumentWords(doc)).toBe(0)
  })

  it('izmjena natpisa i licencije u tekstu prelazi u blok', () => {
    const edited = parseFigureText('Slika [img-abc123]: Novi natpis\nIzvor: Wikimedia Commons\nLicencija: cc-by', new Map([[FIGURE.imageId, FIGURE]]))
    expect(edited?.attrs).toMatchObject({ caption: 'Novi natpis', source: 'Wikimedia Commons', license: 'cc-by', width: 1200 })
  })
})
