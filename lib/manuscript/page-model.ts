// Sadržaj stranica za prikaz "Cijeli rad": isti dijelovi, isti redoslijed i isti tekst koji daje Word izvoz
// (docx-document.ts), samo kao podaci za preglednik. Zajedničke odluke (numeracija, natpisi, položaj sadržaja,
// popis literature) dolaze iz istih funkcija; test page-model.test.ts uspoređuje tekst s tekstom izvezenog dokumenta.
// Prijedlozi iz studija koji još nisu u rukopisu prikazuju se na svom mjestu, ali su označeni: u Word ne ulaze.

import { DOCUMENT_STRINGS, localTitle } from '../academic/work-language'
import { partKeys, type DocumentFormat, type PageNumberScheme } from '../academic/document-format'
import { normalizeSectionTitle, sectionRole } from '../academic/section-roles'
import type { ChartData } from './charts'
import type { DiagramData } from './diagrams'
import { displayColors, tableView, type DisplayContext, type TableView } from './display-look'
import type { ColorsValue } from './palette'
import { titlePageProgram } from './academic-catalog'
import { captionKind, generatedPartOf, isNumberedSection, stripHeadingNumber, stripRunsNumber, tocIndex, type ListKind, type TitlePageInfo } from './docx-document'
import { manuscriptToExportModel, runsOfText, type ExportBlock, type ExportRun } from './docx-model'
import type { FigureData } from './figures'
import { appendPlainText } from './model'
import { withCitedReferences } from './reference-list'
import type { ManuscriptV1 } from './types'

export interface PageRun { text: string; bold?: boolean; italic?: boolean; link?: string; /** Redni broj fusnote (od 1). */ note?: number }

export type PageBlockKind =
  | 'naslovnica' | 'naslov' | 'naslov-sadrzaja' | 'stavka-sadrzaja' | 'odlomak' | 'popis' | 'navod' | 'literatura' | 'kratica'
  | 'natpis' | 'izvor' | 'tablica' | 'grafikon' | 'dijagram' | 'slika'

export interface PageBlock {
  id: string
  kind: PageBlockKind
  runs: PageRun[]
  /** Naslov: 1, 2 ili 3; stavka sadržaja: razina uvlake. */
  level?: number
  /** Broj naslova ("2.1.") ili oznaka stavke popisa. */
  label?: string
  /** Ćelije tablice kao odsječci, da fusnota u ćeliji dobije svoj broj. */
  rows?: PageRun[][][]
  /** Samo tablica: boje i crte kao u izvozu. */
  table?: TableView
  chart?: ChartData
  diagram?: DiagramData
  /** Boje grafikona i dijagrama (iznimka prikaza, izgled rada, pravilo fakulteta). */
  colors?: ColorsValue
  figure?: FigureData
  keepNext?: boolean
  breakBefore?: boolean
  /** Stavka sadržaja: blok na koji upućuje. */
  target?: string
  title?: TitleLine
}

export interface TitleLine { size: number; bold?: boolean; caps?: boolean; before: number; /** Redak koji student upisuje tek pri preuzimanju; nije dio dokumenta. */ hint?: boolean }

export interface PagePart {
  key: string
  title: string
  sectionId?: string
  /** Zadatak studija čiji prijedlog ovaj dio prikazuje; dok ga student ne prihvati, dijela nema u Wordu. */
  proposalTaskId?: string
  /** Dio koji slaže Katedra (naslovnica, sadržaj, popisi, literatura iz izvora): ne uređuje se ovdje. */
  generated: boolean
  blocks: PageBlock[]
}

export interface PageModel {
  parts: PagePart[]
  /** Tekst fusnota redom; `note` u odsječku je indeks + 1. */
  notes: string[]
  /** Shema koja se stvarno primjenjuje (bez dijela Uvod ostaje neprekinuta, kao u izvozu). */
  numbering: PageNumberScheme
  /** Ključ dijela od kojeg teku arapski brojevi. */
  introKey: string | null
}

export interface PageProposal { taskId: string; sectionId: string; text: string }

const plain = (block: ExportBlock) => block.runs.map((run) => run.text).join('')

/** Rukopis kakav bi bio nakon prihvata prijedloga: isti put teksta u dokument kao pri prihvatu. */
export function withProposals(manuscript: ManuscriptV1, proposals: readonly PageProposal[]): ManuscriptV1 {
  if (!proposals.length) return manuscript
  const byId = new Map(proposals.filter((item) => item.text.trim()).map((item) => [item.sectionId, item]))
  return { ...manuscript, sections: manuscript.sections.map((section) => {
    const proposal = byId.get(section.id)
    return proposal ? { ...section, content: appendPlainText(section.content, proposal.text) } : section
  }) }
}

export function buildPageModel(
  manuscript: ManuscriptV1,
  format: DocumentFormat,
  titlePage: TitlePageInfo,
  options: { proposals?: readonly PageProposal[]; abbreviations?: ReadonlyArray<{ abbreviation: string; expansion: string }> } = {},
): PageModel {
  const proposals = (options.proposals ?? []).filter((item) => item.text.trim())
  const working = withProposals(manuscript, proposals)
  const cited = withCitedReferences(working, { style: format.citation.value.key, accessDate: format.accessDate.value, language: format.language })
  const ordered = [...cited.sections].sort((a, b) => a.order - b.order)
  const model = manuscriptToExportModel(cited)
  const strings = DOCUMENT_STRINGS[format.language ?? 'hr']
  const LIST_TITLE: Record<ListKind, string> = { tablica: strings.listTables, slika: strings.listFigures }
  const upper = format.chapterTitlesUppercase.value
  const look: DisplayContext = { style: manuscript.meta.displayStyle, rule: format.displayRule }
  const chapterTitle = (title: string) => (upper ? title.toLocaleUpperCase(strings.lang) : title)

  const sections = model.sections
    .map((section, index) => ({ ...section, title: localTitle(section.title, format.language ?? 'hr'), source: ordered[index], numbered: isNumberedSection(section), keys: section.kind === 'references' ? ['literatura' as const] : partKeys(section.title) }))
    .filter((section) => { const generated = generatedPartOf(section.title); return !(generated && 'toc' in generated) })
  const content = sections.filter((section) => !generatedPartOf(section.title)).flatMap((section) => section.blocks)
  const has: Record<ListKind, boolean> = {
    tablica: content.some((block) => block.type === 'table' || (block.type === 'paragraph' && captionKind(plain(block)) === 'tablica')),
    slika: content.some((block) => block.type === 'chart' || block.type === 'diagram' || block.type === 'figure' || (block.type === 'paragraph' && captionKind(plain(block)) === 'slika')),
  }

  const parts: PagePart[] = [titlePart(model.title, manuscript, format, titlePage)]
  const notes: string[] = []
  const captions: Record<ListKind, Array<{ id: string; text: string }>> = { tablica: [], slika: [] }
  const outline: Array<{ id: string; level: number; label?: string; text: string }> = []
  const counters = [0, 0, 0]
  let numberedItem = 0
  let tableNumber = 0
  let chartNumber = 0
  let diagramNumber = 0
  let figureNumber = 0
  let introKey: string | null = null
  const scheme = format.pageNumbers.value.scheme

  const headingLabel = (level: number): string => {
    counters[level] += 1
    for (let index = level + 1; index < counters.length; index += 1) counters[index] = 0
    return `${counters.slice(0, level + 1).join('.')}.`
  }
  const toRuns = (runs: ExportRun[]): PageRun[] => runs.map((run) => {
    if (run.footnote !== undefined) { notes.push(run.footnote); return { text: '', note: notes.length } }
    return { text: run.text, ...(run.bold ? { bold: true } : {}), ...(run.italic ? { italic: true } : {}), ...(run.link ? { link: run.link } : {}) }
  })
  const heading = (id: string, title: string, numbered: boolean): PageBlock => {
    const useNumber = numbered && format.headingNumbering.value
    const text = chapterTitle(useNumber ? stripHeadingNumber(title) : title)
    const label = useNumber ? headingLabel(0) : undefined
    outline.push({ id, level: 1, label, text })
    return { id, kind: 'naslov', level: 1, label, runs: [{ text }], breakBefore: true, keepNext: true }
  }

  const placedLists = new Set<ListKind>()
  const lists: Array<{ part: PagePart; kind: ListKind }> = []
  const pushList = (kind: ListKind, title = LIST_TITLE[kind]) => {
    if (!has[kind] || placedLists.has(kind)) return
    placedLists.add(kind)
    const part: PagePart = { key: `popis-${kind}`, title, generated: true, blocks: [heading(`popis-${kind}:0`, title, false)] }
    lists.push({ part, kind })
    parts.push(part)
  }

  const pushSection = (section: typeof sections[number]): boolean => {
    const generated = generatedPartOf(section.title)
    if (generated && 'lists' in generated && generated.lists.some((kind) => has[kind])) {
      generated.lists.forEach((kind, index) => pushList(kind, index === 0 && generated.lists.length === 1 ? section.title : undefined))
      return false
    }
    const key = section.source.id
    const bibliography = section.kind === 'references' || sectionRole(section.title, section.kind) === 'literatura'
    if (scheme !== 'neprekinuto' && introKey === null && section.keys.includes('uvod')) introKey = key
    const blocks: PageBlock[] = [heading(`${key}:naslov`, section.title, section.numbered)]
    const useNumbers = section.numbered && format.headingNumbering.value
    section.blocks.forEach((block, index) => {
      const id = `${key}:${index}`
      const display = (kind: ListKind, name: string, number: number, caption: string, source: string, body: PageBlock, below: boolean) => {
        const text = caption ? `${name} ${number}. ${caption}` : `${name} ${number}.`
        const captionBlock: PageBlock = { id: `${id}:natpis`, kind: 'natpis', runs: [{ text }], keepNext: true }
        captions[kind].push({ id: captionBlock.id, text })
        const sourceRuns = toRuns(runsOfText(source))
        blocks.push(...(below ? [{ ...body, keepNext: true }, captionBlock] : [captionBlock, { ...body, keepNext: true }]))
        blocks.push({ id: `${id}:izvor`, kind: 'izvor', runs: [{ text: `${strings.source}: ` }, ...sourceRuns] })
      }
      if (block.type === 'table' && block.table) {
        display('tablica', strings.table, ++tableNumber, block.table.caption, block.table.source, { id, kind: 'tablica', runs: [], rows: block.table.rows.map((row) => row.map((cell) => toRuns(runsOfText(cell)))), table: tableView(block.table, look) }, format.tableCaption.value === 'below')
        return
      }
      if (block.type === 'chart' && block.chart) {
        display('slika', strings.chart, ++chartNumber, block.chart.caption, block.chart.source, { id, kind: 'grafikon', runs: [], chart: block.chart, colors: displayColors(block.chart.colors, look) }, format.figureCaption.value === 'below')
        return
      }
      if (block.type === 'diagram' && block.diagram) {
        display('slika', strings.diagram, ++diagramNumber, block.diagram.caption, block.diagram.source, { id, kind: 'dijagram', runs: [], diagram: block.diagram, colors: displayColors(block.diagram.colors, look) }, format.figureCaption.value === 'below')
        return
      }
      if (block.type === 'figure' && block.figure) {
        const license = strings.license[block.figure.license]
        display('slika', strings.figure, ++figureNumber, block.figure.caption, [block.figure.source, license].filter(Boolean).join(', '), { id, kind: 'slika', runs: [], figure: block.figure }, format.figureCaption.value === 'below')
        return
      }
      if (block.type === 'heading') {
        const level = (block.level ?? 2) >= 3 ? 3 : 2
        const runs = toRuns(useNumbers ? stripRunsNumber(block.runs) : block.runs)
        const label = useNumbers ? headingLabel(level - 1) : undefined
        outline.push({ id, level, label, text: runs.map((run) => run.text).join('') })
        blocks.push({ id, kind: 'naslov', level, label, runs, keepNext: true })
        return
      }
      if (block.type === 'paragraph') {
        const caption = captionKind(plain(block))
        if (caption) {
          captions[caption].push({ id, text: plain(block) })
          blocks.push({ id, kind: 'natpis', runs: toRuns(block.runs), keepNext: caption === 'tablica' })
          return
        }
      }
      if (block.type === 'bullet' || block.type === 'numbered') {
        // Wordov brojčani popis u izvozu teče kroz cijeli dokument (jedna numeracija), pa ga i prikaz tako broji.
        blocks.push({ id, kind: 'popis', label: block.type === 'bullet' ? '•' : `${++numberedItem}.`, runs: toRuns(block.runs) })
        return
      }
      blocks.push({ id, kind: block.type === 'quote' ? 'navod' : bibliography ? 'literatura' : 'odlomak', runs: toRuns(block.runs) })
    })
    const original = manuscript.sections.find((item) => item.id === key)
    const filledByKatedra = bibliography && original !== undefined && cited.sections.find((item) => item.id === key)?.content !== working.sections.find((item) => item.id === key)?.content
    const proposal = proposals.find((item) => item.sectionId === key)
    parts.push({ key, title: section.title, sectionId: key, ...(proposal ? { proposalTaskId: proposal.taskId } : {}), generated: filledByKatedra, blocks })
    return bibliography
  }

  const tocPart: PagePart = { key: 'sadrzaj', title: strings.toc, generated: true, blocks: [] }
  const tocAt = tocIndex(sections, format.tocPosition.value)
  const studentLists = new Set(sections.flatMap((section) => { const generated = generatedPartOf(section.title); return generated && 'lists' in generated ? generated.lists : [] }))
  sections.forEach((section, index) => {
    if (index === tocAt) parts.push(tocPart)
    if (pushSection(section)) (['tablica', 'slika'] as const).filter((kind) => !studentLists.has(kind)).forEach((kind) => pushList(kind))
  })
  if (tocAt >= sections.length) parts.push(tocPart)
  pushList('tablica')
  pushList('slika')
  if (options.abbreviations?.length && !sections.some((section) => /^(popis kratica|list of abbreviations)/.test(normalizeSectionTitle(section.title)))) {
    parts.push({ key: 'kratice', title: strings.abbreviations, generated: true, blocks: [
      heading('kratice:0', strings.abbreviations, false),
      ...options.abbreviations.map((item, index): PageBlock => ({ id: `kratice:${index + 1}`, kind: 'kratica', label: item.abbreviation, runs: [{ text: item.expansion }] })),
    ] })
  }

  for (const { part, kind } of lists) part.blocks.push(...captions[kind].map((item, index): PageBlock => ({ id: `popis-${kind}:${index + 1}`, kind: 'stavka-sadrzaja', level: 1, target: item.id, runs: [{ text: item.text }] })))
  tocPart.blocks.push(
    { id: 'sadrzaj:0', kind: 'naslov-sadrzaja', runs: [{ text: chapterTitle(strings.toc) }], breakBefore: true, keepNext: true },
    ...outline.map((item, index): PageBlock => ({ id: `sadrzaj:${index + 1}`, kind: 'stavka-sadrzaja', level: item.level, label: item.label, target: item.id, runs: [{ text: item.text }] })),
  )
  return { parts, notes, numbering: introKey === null ? 'neprekinuto' : scheme, introKey }
}

/** Naslovnica istim redom i razmacima kao titlePageChildren u izvozu. */
function titlePart(title: string, manuscript: ManuscriptV1, format: DocumentFormat, info: TitlePageInfo): PagePart {
  const page = format.titlePage.value
  const base = format.size.value
  const social = page.template === 'socijalni-rad'
  const strings = DOCUMENT_STRINGS[format.language ?? 'hr']
  const blocks: PageBlock[] = []
  const line = (text: string, options: Partial<TitleLine>) => blocks.push({ id: `naslovnica:${blocks.length}`, kind: 'naslovnica', runs: [{ text }], title: { size: base, before: 0, ...options } })
  const standard = (size: number) => (social ? { size: 14, bold: true } : { size })
  if (info.institution) line(info.institution, { ...standard(base + 2), caps: true })
  const sameUnit = Boolean(info.unitName && info.institution) && normalizeSectionTitle(info.unitName ?? '') === normalizeSectionTitle(info.institution ?? '')
  if (info.unitName && !sameUnit) line(info.unitName, { ...standard(base + 2), caps: true })
  for (const extra of page.extraLines) line(extra, { ...standard(base + 2), caps: true })
  const program = titlePageProgram(info.program)
  if (program) line(program, social ? standard(base) : {})
  line(info.author || 'Ime i prezime upisuješ pri preuzimanju', { ...standard(base + 2), before: 120, hint: !info.author })
  line(title, { size: social ? 16 : Math.max(base + 6, 16), bold: true, caps: social, before: 60 })
  line(strings.workType[manuscript.workType], { ...standard(base + 2), caps: true, before: 24 })
  if (info.mentor) line(`${strings.mentor}: ${info.mentor}`, { ...(social ? standard(base) : {}), before: 90 })
  const place = [info.city, info.year].filter(Boolean).join(', ')
  line(place ? `${place}.` : '', { ...(social ? standard(base) : {}), before: info.mentor ? 120 : 210 })
  return { key: 'naslovnica', title: 'Naslovnica', generated: true, blocks }
}

/** Broj na stranici: naslovnica bez broja; ostalo po shemi profila. Prazan niz znači stranicu bez broja. */
export function pageLabels(pagePartKeys: readonly string[], model: Pick<PageModel, 'numbering' | 'introKey' | 'parts'>): string[] {
  const order = new Map(model.parts.map((part, index) => [part.key, index]))
  const intro = model.introKey === null ? -1 : order.get(model.introKey) ?? -1
  const introPage = intro < 0 ? -1 : pagePartKeys.findIndex((key) => (order.get(key) ?? -1) >= intro)
  return pagePartKeys.map((key, index) => {
    if (key === 'naslovnica') return ''
    // Izvoz ne pokreće numeraciju ispočetka: naslovnica se broji, ali broj ne nosi, pa prva iduća stranica ima broj 2.
    if (model.numbering === 'neprekinuto' || introPage < 0) return String(index + 1)
    if (index >= introPage) return String(index - introPage + 1)
    return model.numbering === 'rimski-pa-arapski' ? roman(index) : ''
  })
}

function roman(value: number): string {
  const table: Array<[number, string]> = [[50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]
  let rest = value
  let out = ''
  for (const [amount, sign] of table) while (rest >= amount) { out += sign; rest -= amount }
  return out
}

/** Odsječci od znaka `from` do `to` (fusnota se broji kao jedan znak); služi dijeljenju odlomka između stranica. */
export function sliceRuns(runs: readonly PageRun[], from: number, to: number): PageRun[] {
  const out: PageRun[] = []
  let at = 0
  for (const run of runs) {
    const length = run.note !== undefined ? 1 : run.text.length
    const start = Math.max(from, at)
    const end = Math.min(to, at + length)
    if (end > start) out.push(run.note !== undefined ? run : { ...run, text: run.text.slice(start - at, end - at) })
    at += length
  }
  return out
}
