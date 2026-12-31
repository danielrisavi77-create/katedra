import type { ManuscriptSectionKind, ManuscriptV1, TiptapNode } from './types'
import { footnoteText, inlineNodesWithFootnotes, isFootnote } from './footnotes'
import { tableData, withMarkdownTables, type TableData } from './tables'
import { chartData, type ChartData } from './charts'
import { diagramData, type DiagramData } from './diagrams'
import { figureData, type FigureData } from './figures'
import { isSafeManuscriptHref } from './links'

/** Odsječak teksta; s `footnote` je to oznaka fusnote (tekst prazan), a `footnote` je tekst bilješke. */
export type ExportRun = { text: string; bold: boolean; italic: boolean; link?: string; footnote?: string }
export type ExportBlock = {
  type: 'paragraph' | 'heading' | 'bullet' | 'numbered' | 'quote' | 'table' | 'chart' | 'diagram' | 'figure'
  level?: number
  runs: ExportRun[]
  /** Samo za `table`: natpis, izvor i ćelije (prvi redak je zaglavlje). */
  table?: TableData
  /** Samo za `chart`: natpis, izvor, vrsta i podaci grafikona. */
  chart?: ChartData
  /** Samo za `diagram`: natpis, izvor, vrsta i podaci dijagrama. */
  diagram?: DiagramData
  /** Samo za `figure`: referenca slike, natpis, izvor i licencija. */
  figure?: FigureData
}
export type ManuscriptExportModel = {
  title: string
  meta: string[]
  sections: Array<{ title: string; kind: ManuscriptSectionKind; blocks: ExportBlock[] }>
}

export function manuscriptToExportModel(manuscript: ManuscriptV1): ManuscriptExportModel {
  return {
    title: manuscript.title || 'Rad bez naslova',
    meta: [
      manuscript.meta.institution,
      manuscript.meta.mentor ? `Mentor: ${manuscript.meta.mentor}` : undefined,
      manuscript.meta.deadline ? `Rok: ${manuscript.meta.deadline}` : undefined,
    ].filter((value): value is string => Boolean(value)),
    sections: [...manuscript.sections]
      .sort((a, b) => a.order - b.order)
      .map((section) => ({ title: section.title, kind: section.kind, blocks: nodesToBlocks(section.content.content || []) })),
  }
}

function nodesToBlocks(nodes: TiptapNode[], listType?: 'bullet' | 'numbered'): ExportBlock[] {
  const result: ExportBlock[] = []
  // Rukopisi spremljeni prije prepoznavanja markdown tablica i dalje ih drže kao odlomke.
  for (const node of withMarkdownTables(nodes)) {
    if (node.type === 'bulletList' || node.type === 'orderedList') {
      result.push(...nodesToBlocks(node.content || [], node.type === 'bulletList' ? 'bullet' : 'numbered'))
      continue
    }
    if (node.type === 'listItem') {
      const paragraphs = node.content || []
      for (const paragraph of paragraphs) {
        result.push({ type: listType || 'bullet', runs: inlineRuns(paragraph.content || []) })
      }
      continue
    }
    if (node.type === 'heading') {
      result.push({ type: 'heading', level: Number(node.attrs?.level || 2), runs: inlineRuns(node.content || []) })
      continue
    }
    if (node.type === 'blockquote') {
      for (const paragraph of node.content || []) result.push({ type: 'quote', runs: inlineRuns(paragraph.content || []) })
      continue
    }
    if (node.type === 'paragraph') result.push({ type: 'paragraph', runs: inlineRuns(node.content || []) })
    const table = tableData(node)
    if (table) result.push({ type: 'table', runs: [], table })
    const chart = chartData(node)
    if (chart) result.push({ type: 'chart', runs: [], chart })
    const diagram = diagramData(node)
    if (diagram) result.push({ type: 'diagram', runs: [], diagram })
    const figure = figureData(node)
    if (figure) result.push({ type: 'figure', runs: [], figure })
  }
  return result
}

/** Ćelija ili izvor prikaza u odsječke izvoza: zapis ^[...] postaje prava fusnota. */
export const runsOfText = (text: string): ExportRun[] => inlineRuns(inlineNodesWithFootnotes(text))

function inlineRuns(nodes: TiptapNode[]): ExportRun[] {
  return nodes.flatMap((node): ExportRun[] => {
    if (isFootnote(node)) {
      const note = footnoteText(node)
      return note ? [{ text: '', bold: false, italic: false, footnote: note }] : []
    }
    if (typeof node.text !== 'string') return inlineRuns(node.content || [])
    const link = node.marks?.find((mark) => mark.type === 'link')?.attrs?.href
    return [{
      text: node.text,
      bold: Boolean(node.marks?.some((mark) => mark.type === 'bold')),
      italic: Boolean(node.marks?.some((mark) => mark.type === 'italic')),
    ...(isSafeManuscriptHref(link) ? { link } : {}),
    }]
  })
}
