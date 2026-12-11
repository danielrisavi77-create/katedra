// Word dokument rukopisa prema izgledu iz Lekta profila (lib/academic/document-format.ts).
// Samo generira: naslovnica, polje sadržaja, numeracija naslova, brojevi stranica (PAGE),
// popisi tablica i slika kao prava Word polja koja se ažuriraju pri otvaranju. Tekst studenta
// ostaje kakav jest; Katedra ne provjerava je li dokument formalno ispravan, to radi Lekta.
import {
  AlignmentType,
  Document,
  ExternalHyperlink,
  Footer,
  HeadingLevel,
  LevelFormat,
  PageNumber,
  Paragraph,
  StyleLevel,
  TableOfContents,
  TextRun,
} from 'docx'

import { sectionRole, normalizeSectionTitle } from '../academic/section-roles'
import type { DocumentFormat } from '../academic/document-format'
import { manuscriptToExportModel, type ExportBlock, type ExportRun, type ManuscriptExportModel } from './docx-model'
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
}

export const CAPTION_STYLES = { tablica: 'NatpisTablice', slika: 'NatpisSlike' } as const
export const HEADING_NUMBERING = 'katedra-naslovi'
const LIST_NUMBERING = 'default-numbering'
const TWIPS_PER_CM = 567
const A4 = { width: 11906, height: 16838 }

export const WORK_TYPE_LABEL: Record<LegacyWorkType, string> = {
  s: 'Seminarski rad',
  z: 'Završni rad',
  d: 'Diplomski rad',
}

const cm = (value: number): number => Math.round(value * TWIPS_PER_CM)
const halfPoints = (pt: number): number => Math.round(pt * 2)

/** Dijelovi bez broja u naslovu: sažetak, summary, literatura, prilozi i slični pomoćni dijelovi. */
export function isNumberedSection(section: { title: string; kind: ManuscriptV1['sections'][number]['kind'] }): boolean {
  if (section.kind === 'references') return false
  const role = sectionRole(section.title, section.kind)
  if (role === 'sazetak' || role === 'summary' || role === 'literatura' || role === 'prilozi') return false
  return !/^(kljucne rijeci|keywords|izjava|popis |zahval|posveta|zivotopis|predgovor|biografija)/.test(normalizeSectionTitle(section.title))
}

/** Ručni broj ispred naslova ("2.1. ") ide van jer broj daje numeracija Worda; godina ("2020.") ostaje. */
export function stripHeadingNumber(title: string): string {
  const stripped = title.replace(/^\s*\d{1,2}(?:\.\d{1,2})*\.?\s+(?=\S)/, '')
  return stripped || title
}

/** Natpis tablice ili slike prepoznat po početku odlomka ("Tablica 1.", "Slika 2:"). */
export function captionKind(text: string): keyof typeof CAPTION_STYLES | null {
  const value = text.trim()
  if (!value || value.length > 300) return null
  if (/^(Tablica|Tabela)\s+\d+(\.\d+)*\.?(?=[\s:]|$)/.test(value)) return 'tablica'
  if (/^(Slika|Grafikon|Grafički prikaz|Shema|Dijagram)\s+\d+(\.\d+)*\.?(?=[\s:]|$)/.test(value)) return 'slika'
  return null
}

const blockText = (block: ExportBlock): string => block.runs.map((run) => run.text).join('')

function runToChildren(run: ExportRun): Array<TextRun | ExternalHyperlink> {
  const text = new TextRun({ text: run.text, bold: run.bold, italics: run.italic })
  return run.link ? [new ExternalHyperlink({ link: run.link, children: [text] })] : [text]
}

interface BodyContext {
  format: DocumentFormat
  numbered: boolean
  bibliography: boolean
  line: number
}

function blockToParagraph(block: ExportBlock, ctx: BodyContext): Paragraph {
  const children = block.runs.flatMap(runToChildren)
  if (block.type === 'heading') {
    const sub = (block.level ?? 2) >= 3 ? 2 : 1
    return new Paragraph({
      heading: sub === 1 ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_3,
      children: ctx.numbered && ctx.format.headingNumbering.value
        ? [new TextRun({ text: stripHeadingNumber(blockText(block)), bold: true })]
        : children,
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
      spacing: { after: 120, line: ctx.line },
    })
  }
  return new Paragraph({
    children,
    bullet: block.type === 'bullet' ? { level: 0 } : undefined,
    numbering: block.type === 'numbered' ? { reference: LIST_NUMBERING, level: 0 } : undefined,
    indent: block.type === 'quote' ? { left: 720 } : undefined,
    alignment: ctx.format.justified.value && block.type === 'paragraph' ? AlignmentType.JUSTIFIED : undefined,
    spacing: { after: 120, line: ctx.line },
  })
}

function titlePageChildren(model: ManuscriptExportModel, info: TitlePageInfo, workType: LegacyWorkType, format: DocumentFormat): Paragraph[] {
  const base = format.size.value
  const line = (text: string, options: { size?: number; bold?: boolean; before?: number; caps?: boolean } = {}) => new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: options.before ?? 0, after: 120 },
    children: [new TextRun({ text, bold: options.bold, allCaps: options.caps, size: halfPoints(options.size ?? base) })],
  })
  const out: Paragraph[] = []
  if (info.institution) out.push(line(info.institution, { size: base + 2, caps: true }))
  if (info.unitName) out.push(line(info.unitName, { size: base + 2, caps: true }))
  if (info.program) out.push(line(info.program))
  out.push(line(info.author || '', { size: base + 2, before: 2400 }))
  out.push(line(model.title, { size: Math.max(base + 6, 16), bold: true, before: 1200 }))
  out.push(line(WORK_TYPE_LABEL[workType], { size: base + 2, caps: true, before: 480 }))
  if (info.mentor) out.push(line(`Mentor: ${info.mentor}`, { before: 1800 }))
  const place = [info.city, info.year].filter(Boolean).join(', ')
  out.push(line(place ? `${place}.` : '', { before: info.mentor ? 2400 : 4200 }))
  return out
}

function tocBlock(title: string, field: TableOfContents, pageBreakBefore: boolean): Array<Paragraph | TableOfContents> {
  return [new Paragraph({ style: 'NaslovSadrzaja', pageBreakBefore, children: [new TextRun(title)] }), field]
}

const TOC_HINT = 'Ako se popis ne prikazuje, desnom tipkom klikni ovdje i odaberi Ažuriraj polje.'

/**
 * Dokument za preuzimanje. Bez preglednika i bez mreže: isti ulaz daje isti dokument,
 * pa ga testovi raspakiraju i čitaju XML.
 */
export function buildManuscriptDocument(
  manuscript: ManuscriptV1,
  format: DocumentFormat,
  titlePage: TitlePageInfo,
): { document: Document; summary: ManuscriptDocumentSummary } {
  const model = manuscriptToExportModel(manuscript)
  const line = Math.round(240 * format.lineSpacing.value)
  const size = halfPoints(format.size.value)
  const font = format.font.value
  const margins = format.marginsCm.value
  const page = {
    size: A4,
    margin: { top: cm(margins.top), right: cm(margins.right), bottom: cm(margins.bottom), left: cm(margins.left) },
  }

  const sections = model.sections.map((section) => ({ ...section, numbered: isNumberedSection(section) }))
  const allBlocks = sections.flatMap((section) => section.blocks).filter((block) => block.type === 'paragraph')
  const hasTableCaptions = allBlocks.some((block) => captionKind(blockText(block)) === 'tablica')
  const hasFigureCaptions = allBlocks.some((block) => captionKind(blockText(block)) === 'slika')

  const body: Array<Paragraph | TableOfContents> = []
  let first = true
  const sectionHeading = (title: string, numbered: boolean): Paragraph => {
    const useNumber = numbered && format.headingNumbering.value
    const paragraph = new Paragraph({
      heading: HeadingLevel.HEADING_1,
      children: [new TextRun({ text: useNumber ? stripHeadingNumber(title) : title, bold: true })],
      numbering: useNumber ? { reference: HEADING_NUMBERING, level: 0 } : undefined,
      outlineLevel: 0,
      pageBreakBefore: !first,
    })
    first = false
    return paragraph
  }
  const pushToc = () => {
    body.push(...tocBlock('Sadržaj', new TableOfContents('Sadržaj', {
      hyperlink: true,
      headingStyleRange: '1-3',
      useAppliedParagraphOutlineLevel: true,
      hideTabAndPageNumbersInWebView: true,
      contentChildren: [new Paragraph(TOC_HINT)],
    }), !first))
    first = false
  }
  const pushLists = () => {
    if (hasTableCaptions) {
      body.push(new Paragraph({ heading: HeadingLevel.HEADING_1, outlineLevel: 0, pageBreakBefore: !first, children: [new TextRun({ text: 'Popis tablica', bold: true })] }))
      body.push(new TableOfContents('Popis tablica', { hyperlink: true, hideTabAndPageNumbersInWebView: true, stylesWithLevels: [new StyleLevel(CAPTION_STYLES.tablica, 1)], contentChildren: [new Paragraph(TOC_HINT)] }))
      first = false
    }
    if (hasFigureCaptions) {
      body.push(new Paragraph({ heading: HeadingLevel.HEADING_1, outlineLevel: 0, pageBreakBefore: !first, children: [new TextRun({ text: 'Popis slika', bold: true })] }))
      body.push(new TableOfContents('Popis slika', { hyperlink: true, hideTabAndPageNumbersInWebView: true, stylesWithLevels: [new StyleLevel(CAPTION_STYLES.slika, 1)], contentChildren: [new Paragraph(TOC_HINT)] }))
      first = false
    }
  }
  const pushSection = (section: typeof sections[number]) => {
    const bibliography = section.kind === 'references' || sectionRole(section.title, section.kind) === 'literatura'
    body.push(sectionHeading(section.title, section.numbered))
    const ctx: BodyContext = { format, numbered: section.numbered, bibliography, line }
    body.push(...section.blocks.map((block) => blockToParagraph(block, ctx)))
    return bibliography
  }

  const firstNumbered = sections.findIndex((section) => section.numbered)
  const leading = format.tocPosition.value === 'nakon-uvodnih-dijelova' && firstNumbered > 0 ? sections.slice(0, firstNumbered) : []
  leading.forEach(pushSection)
  pushToc()
  let listsPlaced = false
  for (const section of sections.slice(leading.length)) {
    const wasBibliography = pushSection(section)
    if (wasBibliography && !listsPlaced) { pushLists(); listsPlaced = true }
  }
  if (!listsPlaced) pushLists()

  const heading = (pt: number) => ({
    run: { font, size: halfPoints(pt), bold: true, color: '000000' },
    paragraph: { spacing: { before: 240, after: 120, line }, keepNext: true, keepLines: true },
  })

  const document = new Document({
    creator: 'Katedra',
    title: model.title,
    description: 'Word izvezen iz Katedre prema podacima Lekta profila. Formalnu ispravnost provjerava Lekta.',
    features: { updateFields: true },
    styles: {
      default: {
        document: {
          run: { font, size, language: { value: 'hr-HR' } },
          paragraph: { spacing: { line } },
        },
        heading1: heading(format.size.value + 2),
        heading2: heading(format.size.value),
        heading3: { ...heading(format.size.value), run: { font, size, bold: true, italics: true, color: '000000' } },
      },
      paragraphStyles: [
        { id: 'NaslovSadrzaja', name: 'NaslovSadrzaja', basedOn: 'Normal', next: 'Normal', run: { font, size: halfPoints(format.size.value + 2), bold: true }, paragraph: { spacing: { after: 240 } } },
        { id: CAPTION_STYLES.tablica, name: CAPTION_STYLES.tablica, basedOn: 'Normal', next: 'Normal', run: { font, size: halfPoints(Math.max(format.size.value - 1, 9)) }, paragraph: { spacing: { before: 120, after: 120, line: 240 }, keepNext: true } },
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
      // Naslovnica: vlastiti odjeljak bez podnožja, pa nema broja stranice.
      { properties: { page }, children: titlePageChildren(model, titlePage, manuscript.workType, format) },
      {
        properties: { page },
        footers: {
          default: new Footer({
            children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ children: [PageNumber.CURRENT] })] })],
          }),
        },
        children: body,
      },
    ],
  })

  return {
    document,
    summary: { hasTableCaptions, hasFigureCaptions, numberedSections: sections.filter((section) => section.numbered).length },
  }
}

export function docxFilename(title: string, date = new Date()): string {
  const safe = title.normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 80) || 'katedra-rad'
  return `${safe}-${date.toISOString().slice(0, 10)}.docx`
}
