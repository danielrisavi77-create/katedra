import { footnoteText, inlineFootnote, inlineNodesWithFootnotes, isFootnote } from './footnotes'
import { isTable, parseTableText, tableData, tableText, withMarkdownTables } from './tables'
import { chartData, chartText, isChart, parseChartText } from './charts'
import { DIAGRAM_NODE, diagramData, diagramText, parseDiagramText } from './diagrams'
import { FIGURE_NODE, figureData, figureText, parseFigureText, type FigureData } from './figures'
import type {
  LegacyWorkType,
  ManuscriptSectionKind,
  ManuscriptSectionV1,
  ManuscriptV1,
  TiptapNode,
} from './types'

const OUTLINES: Record<LegacyWorkType, Array<[string, ManuscriptSectionKind]>> = {
  s: [
    ['Uvod', 'frontmatter'],
    ['Razrada', 'chapter'],
    ['Zaključak', 'conclusion'],
    ['Literatura', 'references'],
  ],
  z: [
    ['Uvod', 'frontmatter'],
    ['Teorijski okvir', 'chapter'],
    ['Analiza i rasprava', 'chapter'],
    ['Zaključak', 'conclusion'],
    ['Literatura', 'references'],
  ],
  d: [
    ['Uvod', 'frontmatter'],
    ['Teorijski okvir', 'chapter'],
    ['Metodologija', 'chapter'],
    ['Analiza i rasprava', 'chapter'],
    ['Zaključak', 'conclusion'],
    ['Literatura', 'references'],
  ],
  // Specijalistički rad prati diplomsku strukturu; doktorski dodaje pregled istraživanja i raspravu s izvornim doprinosom.
  p: [
    ['Uvod', 'frontmatter'],
    ['Teorijski okvir', 'chapter'],
    ['Metodologija', 'chapter'],
    ['Analiza i rasprava', 'chapter'],
    ['Zaključak', 'conclusion'],
    ['Literatura', 'references'],
  ],
  r: [
    ['Uvod', 'frontmatter'],
    ['Teorijski okvir', 'chapter'],
    ['Pregled dosadašnjih istraživanja', 'chapter'],
    ['Metodologija', 'chapter'],
    ['Analiza', 'chapter'],
    ['Rasprava i znanstveni doprinos', 'chapter'],
    ['Zaključak', 'conclusion'],
    ['Literatura', 'references'],
  ],
}

function makeId(prefix: string): string {
  const id = globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`
  return `${prefix}-${id}`
}

export function emptyDocument(): TiptapNode {
  return { type: 'doc', content: [{ type: 'paragraph' }] }
}

export function createSection({
  title,
  order,
  kind = 'chapter',
  now = new Date().toISOString(),
}: {
  title: string
  order: number
  kind?: ManuscriptSectionKind
  now?: string
}): ManuscriptSectionV1 {
  return {
    id: makeId('section'),
    title: title.trim() || 'Novo poglavlje',
    kind,
    order,
    status: 'empty',
    content: emptyDocument(),
    updatedAt: now,
  }
}

export function createManuscript({
  projectId,
  title = '',
  workType,
  now = new Date().toISOString(),
}: {
  projectId: string
  title?: string
  workType: LegacyWorkType
  now?: string
}): ManuscriptV1 {
  const sections = OUTLINES[workType].map(([sectionTitle, kind], order) =>
    createSection({ title: sectionTitle, kind, order, now }),
  )

  return {
    schemaVersion: 1,
    projectId,
    title,
    workType,
    activeSectionId: sections[0].id,
    sections,
    sources: [],
    meta: {},
    createdAt: now,
    updatedAt: now,
  }
}

/** Ima li rad ijedan zapis u poglavljima: tekst, tablicu, prikaz ili sliku. */
export function hasWrittenContent(manuscript: ManuscriptV1): boolean {
  return manuscript.sections.some((section) => section.content.content?.some((block) => !['paragraph', 'heading'].includes(block.type ?? '') || Boolean(block.content?.length)))
}

/** Plan: poglavlja drukčija od početnog sadržaja ili s ciljanim opsegom. */
export function hasOutlinePlan(manuscript: ManuscriptV1): boolean {
  const outline = OUTLINES[manuscript.workType]
  return manuscript.sections.length !== outline.length || manuscript.sections.some((section) => Boolean(section.targetWords) || !outline.some(([title]) => title === section.title))
}

/** Ima li rad nešto što bi student izgubio. Naslov i podaci o studiju dolaze i s računa, pa nisu dokaz. */
export const hasOwnWork = (manuscript: ManuscriptV1): boolean => hasWrittenContent(manuscript) || manuscript.sources.length > 0 || hasOutlinePlan(manuscript)

/** Riječi glavnog teksta; fusnote se ne broje (opseg rada broji tekst, bilješke su ispod crte). */
export function countDocumentWords(node: TiptapNode | null | undefined): number {
  const text = collectText(node, false).trim()
  return text ? text.split(/\s+/u).filter(Boolean).length : 0
}

/** Tekst sekcije; fusnote kao ^[tekst bilješke], pa ih plainTextDocument vraća u čvorove. */
export function documentText(node: TiptapNode | null | undefined): string {
  return collectText(node, true).replace(/[ \t]+\n/g, '\n').trim()
}

/**
 * Tekst u rukopis: prazan redak dijeli blokove, ^[...] je fusnota, tekstualni oblik tablice, grafikona,
 * dijagrama ili slike vraća se u blok. Slika se vraća samo kad je poznata (`figures`, npr. iz trenutnog sadržaja),
 * jer tekst ne nosi njezine bajtove.
 */
/**
 * Numerirani podnaslov u tekstu modela ili uvoza ("4.1. Deskriptivni profil ispitanika"): kratak redak bez zavrsne
 * tocke, broj s barem jednom razinom pa veliko slovo. Postaje naslov (razina 2 za X.Y, 3 za dublje), da ga izvoz da
 * stilom naslova i uvrsti u sadrzaj; inace je bio obican odlomak (test engina 2026-12-20, Lekta: "bez Heading stila").
 */
const SUBHEADING = /^(\d{1,2}(?:\.\d{1,2}){1,3})\.?\s+(\p{Lu}[^\n]{0,118})$/u

/** Podnaslov smije završiti rednim brojem godine ("3.1. Zakonski model nakon izmjena 2015."); druga završna točka znači rečenicu. */
const ENDS_AS_SENTENCE = /(?:(?<!(?<!\d)(?:1[5-9]|20)\d{2})\.|[!?:;])$/

function subheadingNode(paragraph: string): TiptapNode | null {
  const match = SUBHEADING.exec(paragraph)
  if (!match || ENDS_AS_SENTENCE.test(match[2].trim())) return null
  const depth = match[1].split('.').length
  return { type: 'heading', attrs: { level: depth >= 3 ? 3 : 2 }, content: [{ type: 'text', text: paragraph }] }
}

/** Prikaz koji je model razdvojio praznim redcima (natpis, retci, izvor) opet je jedan blok, inače ostaje samo natpis. */
const joinedDrawings = (text: string): string => text.replace(/^((?:Dijagram|Grafikon)(?: \d+\.?)? \((?:tijek|hijerarhija|uzrok|crta|matrica|stupci|linija)\):[^\n]*)\s*\n+((?:[ \t]*\|[^\n]*\n)+)\s*(Izvor:)/gmu, (_whole, head: string, rows: string, source: string) => `${head.trimEnd()}\n${rows}${source}`)

/**
 * Tablica koju je model napisao u jednom odlomku (natpis, retci i izvor bez praznog retka): razdvojena je oblik koji withMarkdownTables
 * čita. Bez toga su obje tablice probnog rada iz strojarstva u Word išle kao okomite crte (provjera prikaza, 2026-12-24).
 */
const separatedTables = (text: string): string => text.replace(/^((?:Tablica|Tabela)[ \t]+\d+[^\n|]*)\n((?:[ \t]*\|[^\n]*\|[ \t]*(?:\n|$))+)(Izvor:[^\n]*)?/gmu, (_whole, caption: string, rows: string, source?: string) => [caption, rows.trimEnd(), source].filter(Boolean).join('\n\n') + (source ? '' : '\n'))

export function plainTextDocument(text: string, figures: ReadonlyMap<string, FigureData> = new Map()): TiptapNode {
  const content = withMarkdownTables(separatedTables(joinedDrawings(text))
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => parseTableText(paragraph) ?? parseChartText(paragraph) ?? parseDiagramText(paragraph) ?? parseFigureText(paragraph, figures) ?? subheadingNode(paragraph) ?? { type: 'paragraph', content: inlineNodesWithFootnotes(paragraph) }))
  return { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] }
}

export function appendPlainText(document: TiptapNode, text: string): TiptapNode {
  const imported = plainTextDocument(text).content || []
  const existing = document.content || []
  const onlyEmptyParagraph = existing.length === 1
    && existing[0].type === 'paragraph'
    && !(existing[0].content?.length)
  return { ...document, type: 'doc', content: [...(onlyEmptyParagraph ? [] : existing), ...imported] }
}

function collectText(node: TiptapNode | null | undefined, notes: boolean): string {
  if (!node) return ''
  if (isFootnote(node)) return notes ? inlineFootnote(footnoteText(node)) : ''
  // Tablica: u tekstu rada kao tekstualni oblik (vraća se u blok), u opsegu se ne broji.
  if (isTable(node)) { const data = tableData(node); return notes && data ? tableText(data) : '' }
  if (isChart(node)) { const data = chartData(node); return notes && data ? chartText(data) : '' }
  if (node.type === DIAGRAM_NODE) { const data = diagramData(node); return notes && data ? diagramText(data) : '' }
  if (node.type === FIGURE_NODE) { const data = figureData(node); return notes && data ? figureText(data) : '' }
  const own = typeof node.text === 'string' ? node.text : ''
  // Odlomak i naslov: odsječci teksta nose vlastite razmake, pa se spajaju bez razdjelnika
  // (inače bi podebljana riječ ili fusnota razbila redak); prijelom retka ostaje prijelom.
  if (node.type === 'paragraph' || node.type === 'heading') {
    return own + (node.content || []).map((child) => child.type === 'hardBreak' ? '\n' : collectText(child, notes)).join('')
  }
  // Dokument: blokovi odvojeni praznim retkom, kako ih plainTextDocument dijeli natrag.
  return own + (node.content || []).map((child) => collectText(child, notes)).join(node.type === 'doc' ? '\n\n' : ' ')
}

export function moveSection(
  sections: ManuscriptSectionV1[],
  sectionId: string,
  targetIndex: number,
): ManuscriptSectionV1[] {
  const sourceIndex = sections.findIndex((section) => section.id === sectionId)
  if (sourceIndex < 0) return sections
  const next = [...sections]
  const [section] = next.splice(sourceIndex, 1)
  next.splice(Math.max(0, Math.min(targetIndex, next.length)), 0, section)
  return next.map((item, order) => ({ ...item, order }))
}

export function removeSection(sections: ManuscriptSectionV1[], sectionId: string): ManuscriptSectionV1[] {
  if (sections.length <= 1) return sections
  return sections.filter((section) => section.id !== sectionId).map((section, order) => ({ ...section, order }))
}
