import { Packer } from 'docx'

import type { DocumentFormat } from '../academic/document-format'
import { CHART_SIZE, chartData, chartSvg } from './charts'
import { collectFigures } from './figures'
import { figureStore, type StoredImage } from './figure-store'
import { buildManuscriptDocument, docxFilename, type ManuscriptDocumentSummary, type TitlePageInfo } from './docx-document'
import type { ManuscriptV1, TiptapNode } from './types'

/** Grafikoni rukopisa redom kojim ih izvoz numerira (sekcije po redu, blokovi po redu). */
export function manuscriptCharts(manuscript: ManuscriptV1): TiptapNode[] {
  const out: TiptapNode[] = []
  const visit = (node: TiptapNode) => { if (chartData(node)) out.push(node); else (node.content || []).forEach(visit) }
  ;[...manuscript.sections].sort((a, b) => a.order - b.order).forEach((section) => visit(section.content))
  return out
}

/** PNG grafikona iscrtan u pregledniku iz istog SVG-a (dvostruka rezolucija za ispis); null kad ne uspije. */
export async function rasterizeSvg(svg: string, width: number, height: number): Promise<Uint8Array | null> {
  try {
    const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
    const image = new Image()
    await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error('svg')); image.src = url })
    const canvas = window.document.createElement('canvas')
    canvas.width = width * 2
    canvas.height = height * 2
    const context = canvas.getContext('2d')
    if (!context) return null
    context.scale(2, 2)
    context.drawImage(image, 0, 0, width, height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null
  } catch {
    return null
  }
}

/**
 * Preuzimanje Word dokumenta u pregledniku. Izgled dolazi iz Lekta profila (ili zadanih
 * vrijednosti); datoteka ostaje na uređaju studenta. Katedra je ne provjerava: to radi Lekta.
 */
export async function exportManuscriptDocx(
  manuscript: ManuscriptV1,
  format: DocumentFormat,
  titlePage: TitlePageInfo,
  extra: { abbreviations?: ReadonlyArray<{ abbreviation: string; expansion: string }> } = {},
): Promise<ManuscriptDocumentSummary & { filename: string }> {
  const chartImages = await Promise.all(manuscriptCharts(manuscript).map((node) => {
    const data = chartData(node)
    return data ? rasterizeSvg(chartSvg(data, { font: format.font.value }), CHART_SIZE.width, CHART_SIZE.height) : null
  }))
  // Slike rukopisa iz spremišta na uređaju; slika koje ovdje nema izvozi se kao natpis s napomenom.
  const figureImages = new Map<string, StoredImage>()
  const store = figureStore()
  for (const section of manuscript.sections) {
    for (const imageId of collectFigures(section.content).keys()) {
      const image = await store.get(imageId).catch(() => null)
      if (image) figureImages.set(imageId, image)
    }
  }
  const { document, summary } = buildManuscriptDocument(manuscript, format, titlePage, { chartImages, figureImages, abbreviations: extra.abbreviations })
  const blob = await Packer.toBlob(document)
  const filename = docxFilename(manuscript.title || 'Rad bez naslova')
  const anchor = window.document.createElement('a')
  anchor.href = URL.createObjectURL(blob)
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(anchor.href)
  return { ...summary, filename }
}
