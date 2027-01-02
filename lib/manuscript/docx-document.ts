// Word dokument rukopisa prema izgledu iz Lekta profila (lib/academic/document-format.ts).
// Samo generira: naslovnica, polje sadržaja, numeracija naslova, brojevi stranica (PAGE),
// popisi tablica i slika kao prava Word polja koja se ažuriraju pri otvaranju. Tekst studenta
// ostaje kakav jest; Katedra ne provjerava je li dokument formalno ispravan, to radi Lekta.
import { DOCUMENT_STRINGS, localTitle } from '../academic/work-language'
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  FootnoteReferenceRun,
  ImageRun,
  HeadingLevel,
  LevelFormat,
  LineRuleType,
  NumberFormat,
  PageNumber,
  Paragraph,
  ShadingType,
  StyleLevel,
  TabStopType,
  Table,
  TableCell,
  TableOfContents,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx'

import { titlePageProgram } from './academic-catalog'
import { sectionRole, normalizeSectionTitle } from '../academic/section-roles'
import { partKeys, type CaptionPosition, type DocumentFormat, type PageNumberScheme, type PartKey, type TocPlacement } from '../academic/document-format'
import { withCitedReferences } from './reference-list'
import { withoutFootnotes } from './footnotes'
import { manuscriptToExportModel, runsOfText, type ExportBlock, type ExportRun, type ManuscriptExportModel } from './docx-model'
import type { TableData } from './tables'
import { CHART_SIZE, chartAlt, chartSvg, chartText, parseNumber, type ChartData } from './charts'
import { DIAGRAM_LABEL, diagramAlt, diagramSvg, diagramText, type DiagramData } from './diagrams'
import { displayDataProperties } from './display-data'
import { effectiveColors, effectiveTableLook, INK, seriesOf, tableColors, type ColorsValue, type DisplayStyleV1 } from './palette'
import type { FigureData } from './figures'
import type { StoredImage } from './figure-store'
import type { LegacyWorkType, ManuscriptV1 } from './types'

export interface TitlePageInfo {
  /** Sveučilište ili veleučilište ("Sveučilište u Zagrebu"). */
  institution?: string
  /** Sastavnica ("Fakultet političkih znanosti"). */
  unitName?: string
  program?: string
  author?: string
  mentor?: string
  city?: string
  year: string
}

export interface ManuscriptDocumentSummary {
  hasTableCaptions: boolean
  hasFigureCaptions: boolean
  numberedSections: number
  /** Studentovi dijelovi "Sadržaj" koje je zamijenilo polje sadržaja. */
  replacedSections: number
  /** Broj pravih Wordovih fusnota u dokumentu. */
  footnotes: number
  /** Grafikoni u dokumentu; `chartsAsTables` od njih nije dobio sliku pa je izvezen kao tablica podataka. */
  charts: number
  chartsAsTables: number
  /** Dijagrami u dokumentu; `diagramsAsTables` od njih nije dobio sliku pa je izvezen kao tablica podataka. */
  diagrams: number
  diagramsAsTables: number
  /** Slike u dokumentu; `figuresMissing` od njih nema bajtova na ovom uređaju pa stoji samo natpis i napomena. */
  figures: number
  figuresMissing: number
  /** Broj kratica u generiranom popisu kratica (0: popis nije dodan). */
  abbreviations: number
  /**
   * Shema brojeva stranica koja je stvarno u dokumentu. Kad profil traži brojeve od Uvoda, a rad
   * nema dio Uvod, izvoz ostaje neprekinut i to prijavljuje (`pageNumberingFallback`).
   */
  pageNumbering: PageNumberScheme
  pageNumberingFallback: boolean
}

export const CAPTION_STYLES = { tablica: 'NatpisTablice', slika: 'NatpisSlike' } as const
export const HEADING_NUMBERING = 'katedra-naslovi'
const LIST_NUMBERING = 'default-numbering'
const TWIPS_PER_CM = 567
const A4 = { width: 11906, height: 16838 }

export const WORK_TYPE_LABEL: Record<LegacyWorkType, string> = DOCUMENT_STRINGS.hr.workType
const stringsOf = (format: DocumentFormat) => DOCUMENT_STRINGS[format.language ?? 'hr']

const cm = (value: number): number => Math.round(value * TWIPS_PER_CM)
const halfPoints = (pt: number): number => Math.round(pt * 2)

/** Dijelovi bez broja u naslovu: sažetak, summary, literatura, prilozi i slični pomoćni dijelovi. */
import { isNumberedSection } from './section-numbering'
export { isNumberedSection }

/** Ručni broj ispred naslova ("2.1. ") ide van jer broj daje numeracija Worda; godina ("2020.") ostaje. */
export function stripHeadingNumber(title: string): string {
  const stripped = title.replace(/^\s*\d{1,2}(?:\.\d{1,2})*\.?\s+(?=\S)/, '')
  return stripped || title
}

/** Natpis tablice ili slike prepoznat po početku odlomka ("Tablica 1.", "Slika 2:"). */
export function captionKind(text: string): keyof typeof CAPTION_STYLES | null {
  const value = text.trim()
  if (!value || value.length > 300) return null
  if (/^(Tablica|Tabela|Table)\s+\d+(\.\d+)*\.?(?=[\s:]|$)/.test(value)) return 'tablica'
  if (/^(Slika|Grafikon|Grafički prikaz|Shema|Dijagram|Figure|Chart|Diagram)\s+\d+(\.\d+)*\.?(?=[\s:]|$)/.test(value)) return 'slika'
  return null
}

const blockText = (block: ExportBlock): string => block.runs.map((run) => run.text).join('')

/** Skida ručni broj s početka naslova iz postojećih odsječaka; oznake (kurziv, poveznica) ostaju. */
export function stripRunsNumber(runs: ExportRun[]): ExportRun[] {
  const full = runs.map((run) => run.text).join('')
  let cut = full.length - stripHeadingNumber(full).length
  if (!cut) return runs
  const out: ExportRun[] = []
  for (const run of runs) {
    if (cut >= run.text.length) { cut -= run.text.length; continue }
    out.push(cut ? { ...run, text: run.text.slice(cut) } : run)
    cut = 0
  }
  return out
}

export type ListKind = keyof typeof CAPTION_STYLES

/** Studentov dio koji je i sam popis (npr. iz ponovno uvezenog izvoza): zamjenjuje ga generirano polje. */
export function generatedPartOf(title: string): { toc: true } | { lists: ListKind[] } | null {
  const t = normalizeSectionTitle(title)
  if (/^(sadrzaj|kazalo|contents|table of contents)$/.test(t)) return { toc: true }
  const lists: ListKind[] = []
  if (/^popis\b.*\b(tablica|tabela)\b/.test(t)) lists.push('tablica')
  if (/^popis\b.*\b(slika|ilustracija|grafikona|grafickih prikaza|slikovnih priloga)\b/.test(t)) lists.push('slika')
  if (/^list of\b.*\btables\b/.test(t)) lists.push('tablica')
  if (/^list of\b.*\b(figures|illustrations|charts)\b/.test(t)) lists.push('slika')
  return lists.length ? { lists } : null
}

/** Fusnote dokumenta: redni broj (od 1) i tekst, u redoslijedu pojavljivanja. */
type FootnoteSink = { add: (text: string) => number }

function runToChildren(run: ExportRun, notes?: FootnoteSink): Array<TextRun | ExternalHyperlink | FootnoteReferenceRun> {
  if (run.footnote !== undefined) return notes ? [new FootnoteReferenceRun(notes.add(run.footnote))] : []
  // Bez oznake ne pišemo izričito `false`: ono poništava stil, pa naslov 2. i 3. razine u Wordu ne bi bio podebljan.
  const text = new TextRun({ text: run.text, bold: run.bold || undefined, italics: run.italic || undefined })
  return run.link ? [new ExternalHyperlink({ link: run.link, children: [text] })] : [text]
}

interface BodyContext {
  notes: FootnoteSink
  format: DocumentFormat
  numbered: boolean
  bibliography: boolean
  line: number
  /** Boje i izgled prikaza rada; pravilo profila je u format.displayRule. */
  style?: DisplayStyleV1
}

const colorsFor = (own: ColorsValue | undefined, ctx: BodyContext): ColorsValue => effectiveColors({ own, style: ctx.style, rule: ctx.format.displayRule })
/** Tablica do ovoliko redaka drži se cijela na jednoj stranici (rad-docx/references/prikazi.md); dulja se smije prelomiti. */
const KEEP_TOGETHER_ROWS = 15

/**
 * Tablica rukopisa: natpis iznad ili ispod, kako traži profil (stil natpisa, pa ulazi u popis tablica), prava Wordova tablica sa
 * zaglavljem koje se ponavlja na novoj stranici, i izvor ispod. Ćelije su studentov tekst, nepromijenjen.
 */
function tableBlock(data: TableData, number: number, ctx: BodyContext, position: CaptionPosition = ctx.format.tableCaption.value): Array<Paragraph | Table> {
  const text = stringsOf(ctx.format)
  const caption = data.caption ? `${text.table} ${number}. ${data.caption}` : `${text.table} ${number}.`
  const width = Math.max(1, ...data.rows.map((row) => row.length))
  const below = position === 'below'
  const colors = colorsFor(data.colors, ctx)
  const look = effectiveTableLook(colors, ctx.style, ctx.format.displayRule)
  const palette = look === 'obojeno' ? tableColors(seriesOf(colors) ?? [INK]) : null
  const last = data.rows.length - 1
  // Prvi stupac su oznake redaka (npr. godine) i ostaje lijevo. Brojčani stupac poravnat je desno, da se znamenke mogu uspoređivati; dosadašnji izgled (mreža) ostaje kakav je bio.
  const numeric = Array.from({ length: width }, (_, column) => look !== 'mreza' && column > 0 && last > 0
    && data.rows.slice(1).every((row) => !row[column] || parseNumber(withoutFootnotes(row[column])) !== null) && data.rows.slice(1).some((row) => row[column]))
  const keep = (index: number) => (data.rows.length <= KEEP_TOGETHER_ROWS || index >= last - 1) && (index < last || !below || undefined)
  const rule = { style: BorderStyle.SINGLE, size: 8, color: (palette?.rule ?? INK).slice(1) }
  const none = { style: BorderStyle.NONE, size: 0, color: 'auto' }
  const rows = data.rows.map((row, index) => new TableRow({
    tableHeader: index === 0,
    cantSplit: true,
    children: Array.from({ length: width }, (_, column) => new TableCell({
      ...(palette && index === 0 ? { shading: { type: ShadingType.CLEAR, color: 'auto', fill: palette.header.slice(1) } } : {}),
      ...(palette && index > 0 && index % 2 === 0 ? { shading: { type: ShadingType.CLEAR, color: 'auto', fill: palette.band.slice(1) } } : {}),
      ...(look === 'mreza' ? {} : { verticalAlign: VerticalAlign.CENTER, margins: { left: 100, right: 100 } }),
      ...(look === 'crte' && index === 0 ? { borders: { bottom: { ...rule, size: 4 } } } : {}),
      children: [new Paragraph({
        keepNext: keep(index) || undefined,
        spacing: { line: 240, before: 40, after: 40 },
        alignment: numeric[column] ? AlignmentType.RIGHT : undefined,
        children: runsOfText(row[column] ?? '').flatMap((run) => run.footnote !== undefined ? runToChildren(run, ctx.notes) : [new TextRun({ text: run.text, bold: index === 0 || undefined, color: palette && index === 0 ? palette.headerText.slice(1) : undefined })]),
      })],
    })),
  }))
  const head = new Paragraph({ style: CAPTION_STYLES.tablica, keepNext: true, children: [new TextRun(caption)] })
  // Bez okomitih crta i bez crta uz rub: vodoravna crta zatvara tablicu gore i dolje.
  const borders = look === 'mreza' ? undefined : { top: rule, bottom: rule, left: none, right: none, insideHorizontal: none, insideVertical: none }
  const table = new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE }, borders })
  return [
    ...(below ? [table, new Paragraph({ style: CAPTION_STYLES.tablica, keepNext: true, children: [new TextRun(caption)] })] : [head, table]),
    sourceParagraph(text.source, data.source, ctx),
  ]
}

export const SOURCE_STYLE = 'IzvorPrikaza'

/** Redak izvora ispod prikaza; zapis ^[...] u njemu je prava Wordova fusnota. */
function sourceParagraph(label: string, source: string, ctx: BodyContext): Paragraph {
  return new Paragraph({ style: SOURCE_STYLE, spacing: { line: ctx.line }, children: [new TextRun(`${label}: `), ...runsOfText(source).flatMap((run) => runToChildren(run, ctx.notes))] })
}

/**
 * Odlomak sa slikom. Prored je izričito automatski: naslijeđen prored teksta LibreOffice čita kao fiksan, pa bi od slike
 * ostala traka visine jednog retka (katedra-lite/references/predaja.md, "slika kolabirana u traku").
 */
const PICTURE = { keepNext: true, keepLines: true, alignment: AlignmentType.CENTER, spacing: { line: 240, lineRule: LineRuleType.AUTO } } as const

/**
 * Slika: natpis "Slika N." (popis slika), slika u širini do 15 cm i izvor s licencijom ispod. Bez bajtova
 * (slika je dodana na drugom uređaju) izvoz ne izmišlja sadržaj: ostaje natpis i vidljiva napomena.
 */
function figureBlock(data: FigureData, number: number, image: StoredImage | null, ctx: BodyContext): Paragraph[] {
  const strings = stringsOf(ctx.format)
  const caption = data.caption ? `${strings.figure} ${number}. ${data.caption}` : `${strings.figure} ${number}.`
  const head = new Paragraph({ style: CAPTION_STYLES.slika, keepNext: true, children: [new TextRun(caption)] })
  const license = strings.license[data.license]
  const sourceText = [data.source, license].filter(Boolean).join(', ')
  const source = sourceParagraph(strings.source, sourceText, ctx)
  const below = ctx.format.figureCaption.value === 'below'
  if (!image) {
    const note = new Paragraph({ keepNext: true, children: [new TextRun({ text: strings.figureMissing, italics: true })] })
    return below ? [note, head, source] : [head, note, source]
  }
  const width = Math.min(FIGURE_DOCX_WIDTH, data.width)
  const height = Math.round(width * data.height / data.width)
  const run = new ImageRun({
    type: image.mime === 'image/jpeg' ? 'jpg' : 'png',
    data: image.bytes,
    transformation: { width, height },
    altText: { name: caption, title: caption, description: data.alt || caption },
  })
  const picture = new Paragraph({ ...PICTURE, children: [run] })
  return below ? [picture, head, source] : [head, picture, source]
}

const FIGURE_DOCX_WIDTH = 576

/** Veličina grafikona u Wordu (piksela pri 96 dpi): oko 15 cm širine, omjer kao CHART_SIZE. */
const CHART_DOCX = { width: 576, height: Math.round(576 * CHART_SIZE.height / CHART_SIZE.width) }

/** Najveća visina slike dijagrama: cijeli blok s natpisom i izvorom mora stati na jednu stranicu A4. */
const DIAGRAM_MAX_HEIGHT = 740

interface Drawn { label: 'Grafikon' | 'Dijagram'; caption: string; source: string; svg: string; width: number; height: number; alt: string; rows: string[][]; colors?: ColorsValue }

/** Zaglavlja pričuvne tablice dijagrama u radu na engleskom (DIAGRAM_LABEL.columns je hrvatski jer ga čita i sučelje). */
const DIAGRAM_COLUMNS_EN: Record<DiagramData['kind'], readonly string[]> = { tijek: ['Step', 'Note'], hijerarhija: ['Level', 'Term'], uzrok: ['Cause', 'Effect'], crta: ['Period', 'Event'], matrica: ['Field', 'Content'] }

/**
 * Grafikon ili dijagram: natpis u stilu natpisa slike (popis slika), slika i izvor ispod. Slika je SVG
 * koji crta kod uz PNG zamjenu za starije Wordove; bez PNG-a (npr. preglednik ga nije uspio iscrtati)
 * izvoz ne pogađa sliku nego daje tablicu istih podataka, a sažetak to broji.
 */
function drawnBlock(data: Drawn, number: number, png: Uint8Array | null, ctx: BodyContext): Array<Paragraph | Table> {
  const strings = stringsOf(ctx.format)
  const label = data.label === 'Grafikon' ? strings.chart : strings.diagram
  const caption = data.caption ? `${label} ${number}. ${data.caption}` : `${label} ${number}.`
  const head = new Paragraph({ style: CAPTION_STYLES.slika, keepNext: true, children: [new TextRun(caption)] })
  const source = sourceParagraph(strings.source, data.source, ctx)
  const below = ctx.format.figureCaption.value === 'below'
  if (!png) {
    const [first, second] = tableBlock({ caption: data.caption, source: '', rows: data.rows, colors: data.colors }, number, ctx, ctx.format.figureCaption.value)
    return below ? [first, head, source] : [head, second, source]
  }
  const image = new ImageRun({
    type: 'svg',
    data: new TextEncoder().encode(data.svg),
    transformation: { width: data.width, height: data.height },
    fallback: { type: 'png', data: png },
    altText: { name: caption, title: caption, description: data.alt },
  })
  const picture = new Paragraph({ ...PICTURE, children: [image] })
  return below ? [picture, head, source] : [head, picture, source]
}

function chartBlock(data: ChartData, number: number, png: Uint8Array | null, ctx: BodyContext): Array<Paragraph | Table> {
  const svg = chartSvg(data, { font: ctx.format.font.value, colors: colorsFor(data.colors, ctx), language: ctx.format.language })
  return drawnBlock({ label: 'Grafikon', ...data, ...CHART_DOCX, svg, alt: `${data.caption ? `${data.caption}. ` : ''}${chartAlt(data, ctx.format.language)}` }, number, png, ctx)
}

function diagramBlock(data: DiagramData, number: number, png: Uint8Array | null, ctx: BodyContext): Array<Paragraph | Table> {
  const drawn = diagramSvg(data, { font: ctx.format.font.value, colors: colorsFor(data.colors, ctx) })
  const scale = Math.min(FIGURE_DOCX_WIDTH / drawn.width, DIAGRAM_MAX_HEIGHT / drawn.height)
  // Bez slike ostaje tablica istih podataka sa zaglavljem značenja stupaca.
  const columns = ctx.format.language === 'en' ? DIAGRAM_COLUMNS_EN[data.kind] : DIAGRAM_LABEL[data.kind].columns
  const rows = [columns.map((name) => name.replace(/\s*\(.*\)$/, '')), ...data.rows]
  return drawnBlock({ label: 'Dijagram', ...data, rows, svg: drawn.svg, width: Math.round(drawn.width * scale), height: Math.round(drawn.height * scale), alt: diagramAlt(data, ctx.format.language) }, number, png, ctx)
}

function blockToParagraph(block: ExportBlock, ctx: BodyContext): Paragraph {
  const children = block.runs.flatMap((run) => runToChildren(run, ctx.notes))
  if (block.type === 'heading') {
    const sub = (block.level ?? 2) >= 3 ? 2 : 1
    return new Paragraph({
      heading: sub === 1 ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_3,
      children: ctx.numbered && ctx.format.headingNumbering.value ? stripRunsNumber(block.runs).flatMap((run) => runToChildren(run, ctx.notes)) : children,
      numbering: ctx.numbered && ctx.format.headingNumbering.value ? { reference: HEADING_NUMBERING, level: sub } : undefined,
      outlineLevel: sub,
    })
  }
  if (block.type === 'paragraph') {
    const caption = captionKind(blockText(block))
    if (caption) return new Paragraph({ style: CAPTION_STYLES[caption], children })
  }
  if (ctx.bibliography && block.type === 'paragraph') {
    const hanging = cm(ctx.format.bibliographyHangingCm.value)
    return new Paragraph({
      children,
      alignment: AlignmentType.LEFT,
      indent: hanging ? { left: hanging, hanging } : undefined,
      spacing: { after: halfPoints(ctx.format.paragraphAfterPt.value) * 10, line: ctx.line },
    })
  }
  return new Paragraph({
    children,
    bullet: block.type === 'bullet' ? { level: 0 } : undefined,
    numbering: block.type === 'numbered' ? { reference: LIST_NUMBERING, level: 0 } : undefined,
    indent: block.type === 'quote' ? { left: 720 } : undefined,
    alignment: ctx.format.justified.value && block.type === 'paragraph' ? AlignmentType.JUSTIFIED : undefined,
    spacing: { after: halfPoints(ctx.format.paragraphAfterPt.value) * 10, line: ctx.line },
  })
}

function titlePageChildren(model: ManuscriptExportModel, info: TitlePageInfo, workType: LegacyWorkType, format: DocumentFormat): Paragraph[] {
  const page = format.titlePage.value
  const base = format.size.value
  // Studijski centar socijalnog rada: svi standardni retci Times New Roman 14 bold, naslov 16 bold.
  const social = page.template === 'socijalni-rad'
  const font = social ? 'Times New Roman' : undefined
  const standard = (size: number) => (social ? { size: 14, bold: true } : { size })
  const line = (text: string, options: { size?: number; bold?: boolean; before?: number; caps?: boolean } = {}) => new Paragraph({
    alignment: AlignmentType.CENTER,
    // Izričit prored s pravilom: naslov u dva retka inače se u LibreOfficeu slaže u fiksnih 18 pt pa se retci dodiruju.
    spacing: { before: options.before ?? 0, after: 120, line: 276, lineRule: LineRuleType.AUTO },
    children: [new TextRun({ text, font, bold: options.bold, allCaps: options.caps, size: halfPoints(options.size ?? base) })],
  })
  const out: Paragraph[] = []
  if (info.institution) out.push(line(info.institution, { ...standard(base + 2), caps: true }))
  // Odjeli bez vlastite sastavnice (npr. Zadar) u paketu nose naziv sveučilišta i kao ustanovu i kao sastavnicu.
  const sameUnit = Boolean(info.unitName && info.institution) && normalizeSectionTitle(info.unitName ?? '') === normalizeSectionTitle(info.institution ?? '')
  if (info.unitName && !sameUnit) out.push(line(info.unitName, { ...standard(base + 2), caps: true }))
  // Retci koje profil traži, a nisu sveučilište ni sastavnica (npr. Studijski centar socijalnog rada).
  for (const extra of page.extraLines) out.push(line(extra, { ...standard(base + 2), caps: true }))
  const program = titlePageProgram(info.program)
  if (program) out.push(line(program, social ? standard(base) : {}))
  out.push(line(info.author || '', { ...standard(base + 2), before: 2400 }))
  out.push(line(model.title, { size: social ? 16 : Math.max(base + 6, 16), bold: true, caps: social, before: 1200 }))
  out.push(line(stringsOf(format).workType[workType], { ...standard(base + 2), caps: true, before: 480 }))
  if (info.mentor) out.push(line(`${stringsOf(format).mentor}: ${info.mentor}`, { ...(social ? standard(base) : {}), before: 1800 }))
  const place = [info.city, info.year].filter(Boolean).join(', ')
  out.push(line(place ? `${place}.` : '', { ...(social ? standard(base) : {}), before: info.mentor ? 2400 : 4200 }))
  return out
}

function tocBlock(title: string, field: TableOfContents, pageBreakBefore: boolean): Array<Paragraph | TableOfContents> {
  return [new Paragraph({ style: 'NaslovSadrzaja', pageBreakBefore, children: [new TextRun(title)] }), field]
}

function sectionKeys(section: { title: string; kind: ManuscriptV1['sections'][number]['kind'] }): PartKey[] {
  if (section.kind === 'references') return ['literatura']
  return partKeys(section.title)
}

/**
 * Indeks poglavlja ispred kojeg ide sadržaj. Bez dijelova ispred sadržaja u profilu: odmah iza
 * naslovnice. Inače ispred prvog dijela koji profil navodi iza sadržaja, a kad takvog nema, iza
 * zadnjeg dijela koji navodi ispred njega.
 */
export function tocIndex(sections: ReadonlyArray<{ keys: PartKey[] }>, placement: TocPlacement): number {
  // Profil koji sadržaj navodi prvi (ili ga ne navodi) stavlja ga odmah iza naslovnice.
  if (!placement.before.length) return 0
  const before = new Set(placement.before)
  const after = new Set(placement.after.filter((key) => !before.has(key)))
  const firstAfter = sections.findIndex((section) => section.keys.some((key) => after.has(key)))
  if (firstAfter >= 0) return firstAfter
  let lastBefore = -1
  sections.forEach((section, index) => { if (section.keys.some((key) => before.has(key))) lastBefore = index })
  return lastBefore + 1
}

/**
 * Dokument za preuzimanje. Bez preglednika i bez mreže: isti ulaz daje isti dokument,
 * pa ga testovi raspakiraju i čitaju XML.
 */
export function buildManuscriptDocument(
  manuscript: ManuscriptV1,
  format: DocumentFormat,
  titlePage: TitlePageInfo,
  /** PNG svakog grafikona redom pojavljivanja (iscrtava ga preglednik iz chartSvg); null ili izostavljeno: tablica. */
  options: {
    chartImages?: ReadonlyArray<Uint8Array | null>
    /** PNG svakog dijagrama redom pojavljivanja; isto pravilo kao za grafikone. */
    diagramImages?: ReadonlyArray<Uint8Array | null>
    figureImages?: ReadonlyMap<string, StoredImage>
    /** Popis kratica (lib/manuscript/consistency.ts) kao zaseban dio iza popisa tablica i slika; prazno: bez popisa. */
    abbreviations?: ReadonlyArray<{ abbreviation: string; expansion: string }>
  } = {},
): { document: Document; summary: ManuscriptDocumentSummary } {
  const strings = stringsOf(format)
  const model = manuscriptToExportModel(withCitedReferences(manuscript, { style: format.citation.value.key, accessDate: format.accessDate.value, language: format.language }))
  const line = Math.round(240 * format.lineSpacing.value)
  const size = halfPoints(format.size.value)
  const font = format.font.value
  const margins = format.marginsCm.value
  const page = {
    size: A4,
    margin: { top: cm(margins.top), right: cm(margins.right), bottom: cm(margins.bottom), left: cm(margins.left) },
  }

  // Studentov "Sadržaj" (zastarjeli ispis polja) ispada: sadržaj daje polje. Studentov popis tablica
  // ili slika postaje polje na istom mjestu kad rad ima natpise te vrste, inače ostaje kakav jest.
  const sections = model.sections
    .filter((section) => { const generated = generatedPartOf(section.title); return !(generated && 'toc' in generated) })
    .map((section) => ({ ...section, title: localTitle(section.title, format.language ?? 'hr'), numbered: isNumberedSection(section), keys: sectionKeys(section) }))
  const removedSections = model.sections.length - sections.length
  const captionBlocks = sections
    .filter((section) => !generatedPartOf(section.title))
    .flatMap((section) => section.blocks)
    .filter((block) => block.type === 'paragraph')
  const hasTableCaptions = captionBlocks.some((block) => captionKind(blockText(block)) === 'tablica')
    || sections.some((section) => !generatedPartOf(section.title) && section.blocks.some((block) => block.type === 'table'))
  const hasFigureCaptions = captionBlocks.some((block) => captionKind(blockText(block)) === 'slika')
    || sections.some((section) => !generatedPartOf(section.title) && section.blocks.some((block) => block.type === 'chart' || block.type === 'diagram' || block.type === 'figure'))
  const hasCaptions: Record<ListKind, boolean> = { tablica: hasTableCaptions, slika: hasFigureCaptions }

  const footnoteTexts: string[] = []
  const notes: FootnoteSink = { add: (text) => { footnoteTexts.push(text); return footnoteTexts.length } }
  const body: Array<Paragraph | TableOfContents | Table> = []
  // Tablice rukopisa se numeriraju redom (Tablica 1., 2., ...), kao natpisi koje student piše sam.
  let tableNumber = 0
  let chartNumber = 0
  let chartsAsTables = 0
  let diagramNumber = 0
  let diagramsAsTables = 0
  // Podaci crteža idu i u svojstva dokumenta, da ih ponovni uvoz u Katedru vrati u oblik za uređivanje.
  const drawn: Array<{ key: string; text: string }> = []
  let figureNumber = 0
  let figuresMissing = 0
  let first = true
  const scheme = format.pageNumbers.value.scheme
  // Indeks u `body` gdje počinje Uvod: tu počinje novi odjeljak Worda s brojem 1.
  let introAt: number | null = null
  const upper = format.chapterTitlesUppercase.value
  /** Naslov 1. razine; tiskana slova upisuju se u tekst, da ih i sadržaj i provjera vide jednako. */
  const chapterTitle = (title: string): string => (upper ? title.toLocaleUpperCase(strings.lang) : title)
  const sectionHeading = (title: string, numbered: boolean, breakBefore = !first): Paragraph => {
    const useNumber = numbered && format.headingNumbering.value
    const paragraph = new Paragraph({
      heading: HeadingLevel.HEADING_1,
      children: [new TextRun({ text: chapterTitle(useNumber ? stripHeadingNumber(title) : title), bold: true })],
      numbering: useNumber ? { reference: HEADING_NUMBERING, level: 0 } : undefined,
      outlineLevel: 0,
      pageBreakBefore: breakBefore,
    })
    first = false
    return paragraph
  }
  const pushToc = () => {
    body.push(...tocBlock(chapterTitle(strings.toc), new TableOfContents(strings.toc, {
      hyperlink: true,
      headingStyleRange: '1-3',
      useAppliedParagraphOutlineLevel: true,
      hideTabAndPageNumbersInWebView: true,
      contentChildren: [new Paragraph(strings.tocHint)],
    }), !first))
    first = false
  }
  const LIST_TITLE: Record<ListKind, string> = { tablica: strings.listTables, slika: strings.listFigures }
  const placedLists = new Set<ListKind>()
  const pushList = (kind: ListKind, title = LIST_TITLE[kind]) => {
    if (!hasCaptions[kind] || placedLists.has(kind)) return
    body.push(new Paragraph({ heading: HeadingLevel.HEADING_1, outlineLevel: 0, pageBreakBefore: !first, children: [new TextRun({ text: chapterTitle(title), bold: true })] }))
    body.push(new TableOfContents(title, { hyperlink: true, hideTabAndPageNumbersInWebView: true, stylesWithLevels: [new StyleLevel(CAPTION_STYLES[kind], 1)], contentChildren: [new Paragraph(strings.tocHint)] }))
    placedLists.add(kind)
    first = false
  }
  const pushLists = () => { pushList('tablica'); pushList('slika') }
  const pushSection = (section: typeof sections[number]) => {
    const generated = generatedPartOf(section.title)
    if (generated && 'lists' in generated && generated.lists.some((kind) => hasCaptions[kind])) {
      generated.lists.forEach((kind, index) => pushList(kind, index === 0 && generated.lists.length === 1 ? section.title : undefined))
      return false
    }
    const bibliography = section.kind === 'references' || sectionRole(section.title, section.kind) === 'literatura'
    if (scheme !== 'neprekinuto' && introAt === null && section.keys.includes('uvod')) {
      // Prijelom odjeljka već počinje novu stranicu; prijelom ispred naslova dao bi praznu.
      introAt = body.length
      body.push(sectionHeading(section.title, section.numbered, false))
    } else {
      const keywords = /^(kljucne rijeci|keywords)\b/.test(normalizeSectionTitle(section.title))
      body.push(sectionHeading(section.title, section.numbered, keywords ? false : undefined))
    }
    const ctx: BodyContext = { notes, format, numbered: section.numbered, bibliography, line, style: manuscript.meta.displayStyle }
    for (const block of section.blocks) {
      if (block.type === 'table' && block.table) body.push(...tableBlock(block.table, ++tableNumber, ctx))
      else if (block.type === 'figure' && block.figure) {
        const image = options.figureImages?.get(block.figure.imageId) ?? null
        if (!image) figuresMissing += 1
        body.push(...figureBlock(block.figure, ++figureNumber, image, ctx))
      } else if (block.type === 'chart' && block.chart) {
        const png = options.chartImages?.[chartNumber] ?? null
        if (!png) chartsAsTables += 1
        body.push(...chartBlock(block.chart, ++chartNumber, png, ctx))
        drawn.push({ key: `Grafikon ${chartNumber}`, text: chartText(block.chart) })
      } else if (block.type === 'diagram' && block.diagram) {
        const png = options.diagramImages?.[diagramNumber] ?? null
        if (!png) diagramsAsTables += 1
        body.push(...diagramBlock(block.diagram, ++diagramNumber, png, ctx))
        drawn.push({ key: `Dijagram ${diagramNumber}`, text: diagramText(block.diagram) })
      }
      else body.push(blockToParagraph(block, ctx))
    }
    return bibliography
  }

  const tocAt = tocIndex(sections, format.tocPosition.value)
  // Popisi idu iza literature, osim kad ih student već ima na svom mjestu.
  const studentLists = new Set(sections.flatMap((section) => {
    const generated = generatedPartOf(section.title)
    return generated && 'lists' in generated ? generated.lists : []
  }))
  sections.forEach((section, index) => {
    if (index === tocAt) pushToc()
    const wasBibliography = pushSection(section)
    if (wasBibliography) (['tablica', 'slika'] as ListKind[]).filter((kind) => !studentLists.has(kind)).forEach((kind) => pushList(kind))
  })
  if (tocAt >= sections.length) pushToc()
  pushLists()
  // Popis kratica: kratica, tabulator, puni naziv; studentov vlastiti "Popis kratica" ima prednost.
  const studentAbbreviations = sections.some((section) => /^(popis kratica|list of abbreviations)/.test(normalizeSectionTitle(section.title)))
  if (options.abbreviations?.length && !studentAbbreviations) {
    body.push(new Paragraph({ heading: HeadingLevel.HEADING_1, outlineLevel: 0, pageBreakBefore: !first, children: [new TextRun({ text: chapterTitle(strings.abbreviations), bold: true })] }))
    for (const item of options.abbreviations) {
      body.push(new Paragraph({ tabStops: [{ type: TabStopType.LEFT, position: cm(3) }], indent: { left: cm(3), hanging: cm(3) }, spacing: { after: 60, line }, children: [new TextRun({ text: item.abbreviation, bold: true }), new TextRun({ text: `\t${item.expansion}` })] }))
    }
    first = false
  }

  const heading = (pt: number) => ({
    run: { font, size: halfPoints(pt), bold: true, color: '000000' },
    paragraph: { spacing: { before: 240, after: 120, line }, keepNext: true, keepLines: true },
  })

  const document = new Document({
    creator: 'Katedra',
    title: model.title,
    description: 'Word izvezen iz Katedre prema podacima Lekta profila. Formalnu ispravnost provjerava Lekta.',
    features: { updateFields: true },
    ...(drawn.length ? { customProperties: displayDataProperties(drawn) } : {}),
    footnotes: Object.fromEntries(footnoteTexts.map((text, index) => [String(index + 1), {
      // Stil FootnoteText nosi veličinu i prored fusnote; bez njega bilješka preuzima 12 pt i prored teksta.
      children: [new Paragraph({
        style: 'FootnoteText',
        alignment: format.justified.value ? AlignmentType.JUSTIFIED : undefined,
        children: [new TextRun(` ${text}`)],
      })],
    }])),
    styles: {
      default: {
        document: {
          run: { font, size, language: { value: strings.lang } },
          paragraph: { spacing: { line } },
        },
        // Uz tiskana slova poglavlje je u veličini teksta (pravne upute: "font 12, TISKANA SLOVA"), inače 2 pt veće.
        heading1: heading(format.size.value + (upper ? 0 : 2)),
        heading2: heading(format.size.value),
        heading3: { ...heading(format.size.value), run: { font, size, bold: true, italics: true, color: '000000' } },
        // Fusnote: isti font, veličina iz Lekta profila (zadano 10 pt) i jednostruki prored; pravilo provjerava Lekta.
        footnoteText: { run: { font, size: halfPoints(format.footnoteSize.value) }, paragraph: { spacing: { line: 240, after: 0 } } },
      },
      paragraphStyles: [
        { id: 'NaslovSadrzaja', name: 'NaslovSadrzaja', basedOn: 'Normal', next: 'Normal', run: { font, size: halfPoints(format.size.value + 2), bold: true }, paragraph: { spacing: { after: 240 } } },
        { id: CAPTION_STYLES.tablica, name: CAPTION_STYLES.tablica, basedOn: 'Normal', next: 'Normal', run: { font, size: halfPoints(Math.max(format.size.value - 1, 9)) }, paragraph: { spacing: { before: 120, after: 120, line: 240 }, keepNext: true } },
        { id: SOURCE_STYLE, name: SOURCE_STYLE, basedOn: 'Normal', next: 'Normal', run: { font, size: halfPoints(Math.max(format.size.value - 2, 9)) }, paragraph: { spacing: { before: 60, after: 240 } } },
        { id: CAPTION_STYLES.slika, name: CAPTION_STYLES.slika, basedOn: 'Normal', next: 'Normal', run: { font, size: halfPoints(Math.max(format.size.value - 1, 9)) }, paragraph: { spacing: { before: 120, after: 120, line: 240 } } },
      ],
    },
    numbering: {
      config: [
        {
          reference: LIST_NUMBERING,
          levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }],
        },
        {
          reference: HEADING_NUMBERING,
          levels: [
            { level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 567, hanging: 567 } } } },
            { level: 1, format: LevelFormat.DECIMAL, text: '%1.%2.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 851, hanging: 851 } } } },
            { level: 2, format: LevelFormat.DECIMAL, text: '%1.%2.%3.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 1134, hanging: 1134 } } } },
          ],
        },
      ],
    },
    sections: [
      ...(format.titlePage.value.outerCover ? [{
        properties: { page },
        children: titlePageChildren(model, { ...titlePage, mentor: '' }, manuscript.workType, format),
      }] : []),
      // Naslovnica: vlastiti odjeljak bez podnožja, pa nema broja stranice.
      { properties: { page }, children: titlePageChildren(model, titlePage, manuscript.workType, format) },
      ...bodySections(body, introAt, scheme, page),
    ],
  })

  const applied: PageNumberScheme = introAt === null ? 'neprekinuto' : scheme
  return {
    document,
    summary: {
      hasTableCaptions,
      hasFigureCaptions,
      numberedSections: sections.filter((section) => section.numbered).length,
      replacedSections: removedSections,
      footnotes: footnoteTexts.length,
      charts: chartNumber,
      chartsAsTables,
      diagrams: diagramNumber,
      diagramsAsTables,
      figures: figureNumber,
      figuresMissing,
      abbreviations: options.abbreviations?.length && !studentAbbreviations ? options.abbreviations.length : 0,
      pageNumbering: applied,
      pageNumberingFallback: applied !== scheme,
    },
  }
}

const pageFooter = () => ({
  default: new Footer({
    children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ children: [PageNumber.CURRENT] })] })],
  }),
})

type PageProps = { size: typeof A4; margin: { top: number; right: number; bottom: number; left: number } }

/**
 * Odjeljci iza naslovnice. Neprekinuto: jedan odjeljak s brojem. Od Uvoda: prednje stranice
 * (sadržaj, sažetak, izjava) u svom odjeljku bez broja ili s rimskim brojem od i, a Uvod
 * počinje novi odjeljak s arapskim brojem 1. Odjeljak bez podnožja nasljeđuje prethodni, a
 * naslovnica podnožje nema, pa prednje stranice bez broja ostaju bez broja.
 */
function bodySections(body: Array<Paragraph | TableOfContents | Table>, introAt: number | null, scheme: PageNumberScheme, page: PageProps) {
  if (introAt === null || scheme === 'neprekinuto') return [{ properties: { page }, footers: pageFooter(), children: body }]
  const front = body.slice(0, introAt)
  const main = { properties: { page: { ...page, pageNumbers: { start: 1, formatType: NumberFormat.DECIMAL } } }, footers: pageFooter(), children: body.slice(introAt) }
  if (!front.length) return [main]
  const frontSection = scheme === 'rimski-pa-arapski'
    ? { properties: { page: { ...page, pageNumbers: { start: 1, formatType: NumberFormat.LOWER_ROMAN } } }, footers: pageFooter(), children: front }
    : { properties: { page }, children: front }
  return [frontSection, main]
}

export function docxFilename(title: string, date = new Date()): string {
  // NFKD rastavlja č, š, ž na slovo i znak: bez brisanja znakova "tržište" bi postalo "trz-is-te".
  const safe = title.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 80) || 'katedra-rad'
  return `${safe}-${date.toISOString().slice(0, 10)}.docx`
}
