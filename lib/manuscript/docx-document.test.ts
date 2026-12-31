// Struktura izvezenog Worda: raspakiraj ZIP, parsiraj XML (ne greppaj) i provjeri naslovnicu,
// polja (TOC, PAGE), odjeljke, numeraciju naslova i izgled iz profila. Test provjerava samo što je
// Katedra generirala; formalnu ispravnost dokumenta provjerava Lekta.
import { inflateRawSync } from 'node:zlib'

import { Document, Packer, Paragraph } from 'docx'
import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'

import { resolveDocumentFormat, type DocumentFacts } from '../academic/document-format'
import { buildManuscriptDocument, captionKind, docxFilename, stripHeadingNumber, type TitlePageInfo } from './docx-document'
import { createManuscript } from './model'
import type { ManuscriptV1, TiptapNode } from './types'

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'

/** Najmanji čitač ZIP-a: središnji direktorij, stored ili deflate. Dovoljno za izlaz paketa docx. */
function unzip(buffer: Buffer): Map<string, string> {
  let eocd = buffer.length - 22
  while (eocd >= 0 && buffer.readUInt32LE(eocd) !== 0x06054b50) eocd -= 1
  if (eocd < 0) throw new Error('nema EOCD zapisa')
  const count = buffer.readUInt16LE(eocd + 10)
  let offset = buffer.readUInt32LE(eocd + 16)
  const files = new Map<string, string>()
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error('oštećen središnji direktorij')
    const method = buffer.readUInt16LE(offset + 10)
    const compressed = buffer.readUInt32LE(offset + 20)
    const nameLength = buffer.readUInt16LE(offset + 28)
    const extraLength = buffer.readUInt16LE(offset + 30)
    const commentLength = buffer.readUInt16LE(offset + 32)
    const local = buffer.readUInt32LE(offset + 42)
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString('utf8')
    const dataStart = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28)
    const raw = buffer.subarray(dataStart, dataStart + compressed)
    files.set(name, (method === 8 ? inflateRawSync(raw) : raw).toString('utf8'))
    offset += 46 + nameLength + extraLength + commentLength
  }
  return files
}

const parser = new new JSDOM('').window.DOMParser()
function xml(files: Map<string, string>, name: string): XMLDocument {
  const text = files.get(name)
  if (!text) throw new Error(`nema ${name}`)
  const doc = parser.parseFromString(text, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) throw new Error(`neispravan XML u ${name}`)
  return doc
}
const all = (node: Element | XMLDocument | undefined, local: string): Element[] => node ? Array.from(node.getElementsByTagNameNS(W, local)) : []
const attr = (node: Element | undefined, local: string): string | null => node?.getAttributeNS(W, local) ?? null
const textOf = (node: Element): string => all(node, 't').map((t) => t.textContent || '').join('')
const pStyle = (p: Element): string | null => attr(all(p, 'pStyle')[0], 'val')

interface DocxFacts {
  updateFields: boolean
  sections: Array<{ footer: boolean; margins: Record<string, number>; pageNumbers: { start: string | null; format: string | null } | null }>
  footerFields: string[]
  bodyFieldInstructions: string[]
  bodyParagraphs: Element[]
  titlePageText: string[]
  defaults: { font: string | null; size: number | null; line: number | null }
}

/** Činjenice o paketu iz XML-a: polja, odjeljci, podnožja, zadani font. */
function inspect(buffer: Buffer): DocxFacts {
  const files = unzip(buffer)
  const document = xml(files, 'word/document.xml')
  const settings = xml(files, 'word/settings.xml')
  const styles = xml(files, 'word/styles.xml')
  const update = all(settings, 'updateFields')[0]
  const sectPrs = all(document, 'sectPr')
  const footerFields = Array.from(files.keys()).filter((name) => /^word\/footer\d+\.xml$/.test(name))
    .flatMap((name) => all(xml(files, name), 'instrText').map((node) => (node.textContent || '').trim()))
  const body = all(document, 'body')[0]
  const paragraphs = all(body, 'p')
  const firstBreak = paragraphs.findIndex((p) => all(p, 'sectPr').length > 0)
  const rPr = all(all(styles, 'rPrDefault')[0], 'rPr')[0]
  const pPrDefault = all(styles, 'pPrDefault')[0]
  return {
    updateFields: Boolean(update) && attr(update, 'val') !== 'false' && attr(update, 'val') !== '0',
    sections: sectPrs.map((sect) => {
      const margin = all(sect, 'pgMar')[0]
      return {
        footer: all(sect, 'footerReference').length > 0,
        margins: Object.fromEntries(['top', 'right', 'bottom', 'left'].map((side) => [side, Number(attr(margin, side))])),
        pageNumbers: (() => { const type = all(sect, 'pgNumType')[0]; const start = attr(type, 'start'); const format = attr(type, 'fmt'); return start || format ? { start, format } : null })(),
      }
    }),
    footerFields,
    bodyFieldInstructions: all(body, 'instrText').map((node) => (node.textContent || '').trim()),
    bodyParagraphs: paragraphs,
    titlePageText: paragraphs.slice(0, Math.max(firstBreak, 0)).map(textOf).filter(Boolean),
    defaults: {
      font: attr(all(rPr, 'rFonts')[0], 'ascii'),
      size: Number(attr(all(rPr, 'sz')[0], 'val')) || null,
      line: Number(attr(all(pPrDefault, 'spacing')[0], 'line')) || null,
    },
  }
}

const doc = (...content: TiptapNode[]): TiptapNode => ({ type: 'doc', content })
const para = (text: string): TiptapNode => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const heading = (text: string, level = 2): TiptapNode => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text }] })

function sampleManuscript(): ManuscriptV1 {
  const manuscript = createManuscript({ projectId: 'project-word', title: 'Stavovi građana o socijalnoj Europi', workType: 'z', now: '2026-12-11T10:00:00.000Z' })
  manuscript.meta = { institution: 'FPZG', mentor: 'Ana Horvat', profileId: 'fpzg-politologija-zavrsni', unitId: 'fpzg' }
  manuscript.sections = [
    { ...manuscript.sections[0], id: 's0', title: 'Sažetak', kind: 'frontmatter', order: 0, content: doc(para('Rad istražuje stavove.')) },
    { ...manuscript.sections[0], id: 's1', title: '1. Uvod', kind: 'frontmatter', order: 1, content: doc(para('Uvodni odlomak.')) },
    { ...manuscript.sections[0], id: 's2', title: 'Teorijski okvir', kind: 'chapter', order: 2, content: doc(heading('2.1. Socijalna Europa'), para('Tablica 1. Potpora po godinama'), para('Slika 1: Kretanje potpore'), heading('2020. godina kao prekretnica', 3)) },
    { ...manuscript.sections[0], id: 's3', title: 'Zaključak', kind: 'conclusion', order: 3, content: doc(para('Zaključni odlomak.')) },
    { ...manuscript.sections[0], id: 's4', title: 'Literatura', kind: 'references', order: 4, content: doc(para('Horvat, A. (2020). Naslov. Zagreb: Izdavač.')) },
  ]
  return manuscript
}

const TITLE: TitlePageInfo = { institution: 'Sveučilište u Zagrebu', unitName: 'Fakultet političkih znanosti', author: 'Ivo Ivić', mentor: 'Ana Horvat', city: 'Zagreb', year: '2026' }

async function render(manuscript: ManuscriptV1, facts: DocumentFacts, meta: { citationStyle?: string } = {}, title: TitlePageInfo = TITLE) {
  const { document, summary } = buildManuscriptDocument(manuscript, resolveDocumentFormat(facts, meta), title)
  return { facts: inspect(await Packer.toBuffer(document)), summary }
}

const FPZG: DocumentFacts = { profileFound: true, status: 'verified', font: 'Times New Roman', size: 12, spacing: 1.5, citation: 'fpzg', sections: ['sažetak / abstract', 'ključne riječi / keywords', 'sadržaj', 'uvod', 'zaključak', 'literatura'] }
const MEDICINA: DocumentFacts = { profileFound: true, status: 'partial', font: 'Arial', size: 11, spacing: 1.15, citation: 'vancouver', sections: ['sadržaj', 'uvod', 'zaključak'] }

const headingParagraphs = (paragraphs: Element[]) => paragraphs.filter((p) => /^Heading\d$/.test(pStyle(p) || ''))
const numbered = (p: Element) => all(p, 'numPr').length > 0

describe('Word po fakultetu: struktura paketa', () => {
  it('FPZG profil: naslovnica, polja koja se ažuriraju, odjeljci i izgled iz profila', async () => {
    const { facts } = await render(sampleManuscript(), FPZG)

    expect(facts.updateFields).toBe(true)
    expect(facts.titlePageText).toEqual(['Sveučilište u Zagrebu', 'Fakultet političkih znanosti', 'Ivo Ivić', 'Stavovi građana o socijalnoj Europi', 'Završni rad', 'Mentor: Ana Horvat', 'Zagreb, 2026.'])

    // Dva odjeljka: naslovnica bez podnožja (bez broja), ostatak s poljem PAGE u podnožju.
    expect(facts.sections.map((section) => section.footer)).toEqual([false, true])
    expect(facts.footerFields).toEqual(['PAGE'])
    expect(facts.sections[1].margins).toEqual({ top: 1418, right: 1418, bottom: 1418, left: 1418 })

    expect(facts.defaults).toEqual({ font: 'Times New Roman', size: 24, line: 360 })
    expect(facts.bodyFieldInstructions).toContain('TOC \\h \\o "1-3" \\u \\z')

    // Profil stavlja sadržaj iza sažetka: Sažetak je prije polja sadržaja.
    const texts = facts.bodyParagraphs.map(textOf)
    expect(texts.indexOf('Sažetak')).toBeLessThan(texts.indexOf('Sadržaj'))
    expect(texts.indexOf('Sadržaj')).toBeLessThan(texts.indexOf('Uvod'))
  })

  it('numerira poglavlja i potpoglavlja Wordovom numeracijom, a sažetak i literaturu ne', async () => {
    const { facts, summary } = await render(sampleManuscript(), FPZG)
    const headings = headingParagraphs(facts.bodyParagraphs)
    const byText = new Map(headings.map((p) => [textOf(p), p]))

    for (const title of ['Uvod', 'Teorijski okvir', 'Socijalna Europa', 'Zaključak']) expect(numbered(byText.get(title) as Element), title).toBe(true)
    for (const title of ['Sažetak', 'Literatura', 'Popis tablica', 'Popis slika']) expect(numbered(byText.get(title) as Element), title).toBe(false)
    // Ručni broj "1." i "2.1." zamijenjen je numeracijom; godina u naslovu ostaje.
    expect(byText.has('1. Uvod')).toBe(false)
    expect(byText.has('2020. godina kao prekretnica')).toBe(true)
    expect(attr(all(byText.get('Socijalna Europa') as Element, 'ilvl')[0], 'val')).toBe('1')
    expect(summary.numberedSections).toBe(3)
  })

  it('popis tablica i slika su polja nad stilovima natpisa, iza literature', async () => {
    const { facts, summary } = await render(sampleManuscript(), FPZG)
    expect(summary).toMatchObject({ hasTableCaptions: true, hasFigureCaptions: true })
    expect(facts.bodyFieldInstructions).toEqual(expect.arrayContaining(['TOC \\h \\t "NatpisTablice,1" \\z', 'TOC \\h \\t "NatpisSlike,1" \\z']))
    const caption = facts.bodyParagraphs.find((p) => textOf(p) === 'Tablica 1. Potpora po godinama') as Element
    expect(pStyle(caption)).toBe('NatpisTablice')
    const texts = facts.bodyParagraphs.map(textOf)
    expect(texts.indexOf('Literatura')).toBeLessThan(texts.indexOf('Popis tablica'))
  })

  it('autor-godina daje viseću uvlaku literature, brojčani stil ne', async () => {
    const bib = (paragraphs: Element[]) => paragraphs.find((p) => textOf(p).startsWith('Horvat, A.')) as Element
    const fpzg = await render(sampleManuscript(), FPZG)
    expect(attr(all(bib(fpzg.facts.bodyParagraphs), 'ind')[0], 'hanging')).toBe('709')
    const medicina = await render(sampleManuscript(), MEDICINA)
    expect(all(bib(medicina.facts.bodyParagraphs), 'ind')).toHaveLength(0)
  })

  it('drugi profil (Arial 11, prored 1,15): sadržaj odmah iza naslovnice', async () => {
    const { facts } = await render(sampleManuscript(), MEDICINA)
    expect(facts.defaults).toEqual({ font: 'Arial', size: 22, line: 276 })
    const texts = facts.bodyParagraphs.map(textOf)
    const afterTitle = texts.slice(texts.indexOf('Zagreb, 2026.') + 1).filter(Boolean)
    expect(afterTitle[0]).toBe('Sadržaj')
  })

  it('bez profila: zadane vrijednosti i bez popisa kad rad nema natpisa', async () => {
    const manuscript = sampleManuscript()
    manuscript.sections[2].content = doc(para('Bez tablica i slika.'))
    const { facts, summary } = await render(manuscript, { profileFound: false }, {}, { year: '2026' })
    expect(facts.defaults).toEqual({ font: 'Times New Roman', size: 24, line: 360 })
    expect(summary).toMatchObject({ hasTableCaptions: false, hasFigureCaptions: false })
    expect(facts.bodyFieldInstructions).toEqual(['TOC \\h \\o "1-3" \\u \\z'])
    // Nepoznati autor i mjesto ne postaju izmišljeni tekst na naslovnici.
    expect(facts.titlePageText).toEqual(['Stavovi građana o socijalnoj Europi', 'Završni rad', '2026.'])
  })

  it('tekst studenta ulazi nepromijenjen', async () => {
    const manuscript = sampleManuscript()
    const { facts } = await render(manuscript, FPZG)
    const texts = new Set(facts.bodyParagraphs.map(textOf))
    for (const line of ['Rad istražuje stavove.', 'Uvodni odlomak.', 'Slika 1: Kretanje potpore', 'Zaključni odlomak.', 'Horvat, A. (2020). Naslov. Zagreb: Izdavač.']) expect(texts.has(line), line).toBe(true)
  })

  it('sadržaj stoji točno gdje ga profil navodi: iza izjave, prije sažetaka (pravo-socijalni-rad-zavrsni)', async () => {
    const manuscript = sampleManuscript()
    manuscript.sections = [
      { ...manuscript.sections[0], id: 'i', title: 'Izjava o izvornosti', kind: 'frontmatter', order: 0, content: doc(para('Izjavljujem.')) },
      { ...manuscript.sections[0], id: 'a', title: 'Sažetak', kind: 'frontmatter', order: 1, content: doc(para('Sažetak rada.')) },
      { ...manuscript.sections[0], id: 'b', title: 'Abstract', kind: 'frontmatter', order: 2, content: doc(para('Abstract text.')) },
      ...manuscript.sections.slice(1).map((section, index) => ({ ...section, order: index + 3 })),
    ]
    const sections = ['izjava o izvornosti', 'sadržaj', 'sažetak na hrvatskom', 'abstract na engleskom', 'ključne riječi', 'keywords', 'uvod', 'zaključak', 'literatura']
    const { facts } = await render(manuscript, { ...FPZG, sections })
    const texts = facts.bodyParagraphs.map(textOf)
    expect(texts.indexOf('Izjava o izvornosti')).toBeLessThan(texts.indexOf('Sadržaj'))
    expect(texts.indexOf('Sadržaj')).toBeLessThan(texts.indexOf('Sažetak'))
    expect(texts.indexOf('Sadržaj')).toBeLessThan(texts.indexOf('Abstract'))
  })

  it('sadržaj iza literature kad ga profil stavlja na kraj (math-uniri-zavrsni)', async () => {
    const sections = ['Sažetak i ključne riječi', 'Uvod', 'Razrada teme', 'Zaključak', 'Popis literature', 'Sadržaj']
    const manuscript = sampleManuscript()
    manuscript.sections[2].content = doc(para('Bez natpisa.'))
    const { facts } = await render(manuscript, { ...FPZG, sections })
    const texts = facts.bodyParagraphs.map(textOf)
    expect(texts.indexOf('Literatura')).toBeLessThan(texts.indexOf('Sadržaj'))
    expect(texts.indexOf('Zaključak')).toBeLessThan(texts.indexOf('Sadržaj'))
  })

  it('numerirani podnaslov zadržava kurziv i poveznicu, skida se samo ručni broj', async () => {
    const manuscript = sampleManuscript()
    manuscript.sections[2].content = doc({ type: 'heading', attrs: { level: 2 }, content: [
      { type: 'text', text: '2.1. Pojam ' },
      { type: 'text', text: 'demokracije', marks: [{ type: 'italic' }] },
      { type: 'text', text: ' prema izvoru', marks: [{ type: 'link', attrs: { href: 'https://example.org/izvor' } }] },
    ] })
    const { facts } = await render(manuscript, FPZG)
    const sub = headingParagraphs(facts.bodyParagraphs).find((p) => textOf(p).startsWith('Pojam')) as Element
    expect(textOf(sub)).toBe('Pojam demokracije prema izvoru')
    expect(numbered(sub)).toBe(true)
    const italic = all(sub, 'r').find((run) => all(run, 'i').some((node) => attr(node, 'val') !== 'false' && attr(node, 'val') !== '0'))
    expect(italic && textOf(italic)).toBe('demokracije')
    expect(all(sub, 'hyperlink')).toHaveLength(1)
  })

  it('postojeći popis tablica i sadržaj (npr. ponovno uvezen izvoz) zamjenjuju se poljem, bez dupliciranja', async () => {
    const manuscript = sampleManuscript()
    const base = manuscript.sections[0]
    manuscript.sections = [
      { ...base, id: 'toc', title: 'Sadržaj', kind: 'frontmatter', order: 0, content: doc(para('1. Uvod 3'), para('2. Teorijski okvir 4')) },
      ...manuscript.sections.map((section, index) => ({ ...section, order: index + 1 })),
      { ...base, id: 'lt', title: 'Popis tablica', kind: 'chapter', order: 9, content: doc(para('Tablica 1. Potpora po godinama 5')) },
    ]
    const { facts } = await render(manuscript, FPZG)
    const texts = facts.bodyParagraphs.map(textOf)
    expect(texts.filter((text) => text === 'Popis tablica')).toHaveLength(1)
    expect(texts.filter((text) => text === 'Sadržaj')).toHaveLength(1)
    expect(texts).not.toContain('Tablica 1. Potpora po godinama 5')
    expect(texts).not.toContain('1. Uvod 3')
    expect(facts.bodyFieldInstructions.filter((instr) => instr.includes('NatpisTablice'))).toHaveLength(1)
    // Polje stoji na mjestu studentovog popisa, a ne još jednom iza literature.
    expect(texts.indexOf('Literatura')).toBeLessThan(texts.indexOf('Popis tablica'))
  })

  it('negativna kontrola: obični docx bez polja i odjeljaka čitač prepoznaje kao takav', async () => {
    const plain = new Document({ sections: [{ children: [new Paragraph('Samo tekst.')] }] })
    const facts = inspect(await Packer.toBuffer(plain))
    expect(facts.updateFields).toBe(false)
    expect(facts.bodyFieldInstructions).toEqual([])
    expect(facts.footerFields).toEqual([])
    expect(facts.sections).toHaveLength(1)
    expect(facts.sections[0].footer).toBe(false)
  })
})

describe('Word po fakultetu: margine i brojevi stranica iz Lektinih pravila', () => {
  /** Paragrafi po odjeljcima: odjeljak završava paragrafom koji nosi sectPr, zadnji je tijelo. */
  const bySection = (paragraphs: Element[]): Element[][] => {
    const out: Element[][] = [[]]
    for (const p of paragraphs) {
      out[out.length - 1].push(p)
      if (all(p, 'sectPr').length) out.push([])
    }
    return out
  }
  const firstText = (paragraphs: Element[]) => paragraphs.map(textOf).find(Boolean)

  it('margine iz profila (lijevo 3,5 cm) idu u sve odjeljke', async () => {
    const { facts } = await render(sampleManuscript(), { ...FPZG, margins: { top: 2.5, right: 2.5, bottom: 2.5, left: 3.5 } })
    for (const section of facts.sections) expect(section.margins).toEqual({ top: 1418, right: 1418, bottom: 1418, left: 1985 })
  })

  it('rimski pa arapski: prednje stranice i, ii, Uvod počinje novim odjeljkom s brojem 1', async () => {
    const { facts, summary } = await render(sampleManuscript(), { ...FPZG, pageNumbering: 'rimski-pa-arapski' })
    expect(summary).toMatchObject({ pageNumbering: 'rimski-pa-arapski', pageNumberingFallback: false })
    expect(facts.sections.map((section) => section.footer)).toEqual([false, true, true])
    expect(facts.sections[1].pageNumbers).toEqual({ start: '1', format: 'lowerRoman' })
    expect(facts.sections[2].pageNumbers).toEqual({ start: '1', format: 'decimal' })
    const parts = bySection(facts.bodyParagraphs)
    expect(parts[1].map(textOf)).toEqual(expect.arrayContaining(['Sažetak', 'Sadržaj']))
    expect(firstText(parts[2])).toBe('Uvod')
    // Prijelom odjeljka već otvara novu stranicu: Uvod nema i prijelom stranice ispred sebe.
    const uvod = parts[2].find((p) => textOf(p) === 'Uvod') as Element
    expect(all(uvod, 'pageBreakBefore')).toHaveLength(0)
  })

  it('od Uvoda: prednje stranice bez broja, Uvod s brojem 1', async () => {
    const { facts, summary } = await render(sampleManuscript(), { ...FPZG, pageNumbering: 'od-uvoda' })
    expect(summary.pageNumbering).toBe('od-uvoda')
    expect(facts.sections.map((section) => section.footer)).toEqual([false, false, true])
    expect(facts.sections[1].pageNumbers).toBeNull()
    expect(facts.sections[2].pageNumbers).toEqual({ start: '1', format: 'decimal' })
    expect(facts.footerFields).toEqual(['PAGE'])
  })

  it('rad bez Uvoda: neprekinuta numeracija i prijava zamjene', async () => {
    const manuscript = sampleManuscript()
    manuscript.sections = manuscript.sections.filter((section) => section.id !== 's1')
    const { facts, summary } = await render(manuscript, { ...FPZG, pageNumbering: 'rimski-pa-arapski' })
    expect(summary).toMatchObject({ pageNumbering: 'neprekinuto', pageNumberingFallback: true })
    expect(facts.sections.map((section) => section.footer)).toEqual([false, true])
  })

  it('bez sheme u profilu ostaje dosadašnji izvoz: dva odjeljka, bez početnog broja', async () => {
    const { facts, summary } = await render(sampleManuscript(), FPZG)
    expect(summary).toMatchObject({ pageNumbering: 'neprekinuto', pageNumberingFallback: false })
    expect(facts.sections.map((section) => section.pageNumbers)).toEqual([null, null])
  })
})

describe('Word po fakultetu: fusnote', () => {
  const noted = () => {
    const manuscript = sampleManuscript()
    manuscript.sections[1].content = doc({ type: 'paragraph', content: [
      { type: 'text', text: 'Uvodni odlomak.' },
      { type: 'footnote', attrs: { text: 'Zakon o radu, NN 93/14, čl. 7.' } },
      { type: 'text', text: ' Druga rečenica.' },
      { type: 'footnote', attrs: { text: 'Ibid., čl. 8.' } },
    ] })
    return manuscript
  }

  it('fusnota rukopisa postaje prava Wordova fusnota s oznakom u tekstu, redom kojim se pojavljuje', async () => {
    const { document, summary } = buildManuscriptDocument(noted(), resolveDocumentFormat(FPZG), TITLE)
    const files = unzip(await Packer.toBuffer(document))
    expect(summary.footnotes).toBe(2)
    const notes = all(xml(files, 'word/footnotes.xml'), 'footnote').filter((note) => Number(attr(note, 'id')) > 0)
    expect(notes.map((note) => [attr(note, 'id'), textOf(note).trimStart()])).toEqual([['1', 'Zakon o radu, NN 93/14, čl. 7.'], ['2', 'Ibid., čl. 8.']])
    const body = xml(files, 'word/document.xml')
    expect(all(body, 'footnoteReference').map((ref) => attr(ref, 'id'))).toEqual(['1', '2'])
    // Tekst bilješke nije u glavnom tekstu, a tekst oko oznake ostaje nepromijenjen.
    const paragraph = all(body, 'p').find((p) => textOf(p).startsWith('Uvodni odlomak.')) as Element
    expect(textOf(paragraph)).toBe('Uvodni odlomak. Druga rečenica.')
  })

  it('veličina fusnote iz profila ide u stil teksta fusnote', async () => {
    const { document } = buildManuscriptDocument(noted(), resolveDocumentFormat({ ...FPZG, footnoteSize: 9 }), TITLE)
    const styles = xml(unzip(await Packer.toBuffer(document)), 'word/styles.xml')
    const footnoteStyle = all(styles, 'style').find((style) => attr(style, 'styleId') === 'FootnoteText') as Element
    expect(attr(all(footnoteStyle, 'sz')[0], 'val')).toBe('18')
  })

  it('rad bez fusnota nema nijednu oznaku fusnote', async () => {
    const { document, summary } = buildManuscriptDocument(sampleManuscript(), resolveDocumentFormat(FPZG), TITLE)
    expect(summary.footnotes).toBe(0)
    expect(all(xml(unzip(await Packer.toBuffer(document)), 'word/document.xml'), 'footnoteReference')).toHaveLength(0)
  })
})

describe('Word po fakultetu: tablice', () => {
  it('tablica rukopisa postaje Wordova tablica s natpisom iznad, ponovljenim zaglavljem i izvorom ispod', async () => {
    const manuscript = sampleManuscript()
    manuscript.sections[2].content = doc(para('Tekst prije.'), { type: 'dataTable', attrs: { caption: 'Udio po godinama', source: 'DZS (2024)', rows: [['Godina', 'Udio'], ['2023', '12,5']] } }, para('Tekst poslije.'))
    const { document, summary } = buildManuscriptDocument(manuscript, resolveDocumentFormat(FPZG), TITLE)
    const files = unzip(await Packer.toBuffer(document))
    const body = xml(files, 'word/document.xml')
    const tables = all(body, 'tbl')
    expect(tables).toHaveLength(1)
    const rows = all(tables[0], 'tr')
    expect(rows.map((row) => all(row, 'tc').map(textOf))).toEqual([['Godina', 'Udio'], ['2023', '12,5']])
    expect(all(rows[0], 'tblHeader')).toHaveLength(1)
    const paragraphs = all(body, 'p').filter((p) => !p.parentNode || (p.parentNode as Element).localName !== 'tc')
    const caption = paragraphs.find((p) => textOf(p) === 'Tablica 1. Udio po godinama') as Element
    expect(pStyle(caption)).toBe('NatpisTablice')
    expect(paragraphs.some((p) => textOf(p) === 'Izvor: DZS (2024)')).toBe(true)
    // Tablica s natpisom ulazi u popis tablica.
    expect(summary.hasTableCaptions).toBe(true)
  })

  it('fusnote u ćeliji i uz izvor prave su Wordove fusnote redom pojavljivanja', async () => {
    const manuscript = sampleManuscript()
    manuscript.sections[2].content = doc({ type: 'dataTable', attrs: { caption: 'Mjerila', source: 'izrada autora.^[Druga.]', rows: [['Mjerilo', 'Broj'], ['Svrha', '12^[Prva.]']] } })
    const { document, summary } = buildManuscriptDocument(manuscript, resolveDocumentFormat(FPZG), TITLE)
    const files = unzip(await Packer.toBuffer(document))
    const body = xml(files, 'word/document.xml')
    expect(summary.footnotes).toBe(2)
    expect(all(all(body, 'tbl')[0], 'footnoteReference')).toHaveLength(1)
    expect(all(xml(files, 'word/footnotes.xml'), 'footnote').filter((note) => Number(attr(note, 'id')) > 0).map((note) => textOf(note).trim())).toEqual(['Prva.', 'Druga.'])
    expect(textOf(body as unknown as Element)).not.toContain('^[')
  })
})

describe('Word po fakultetu: grafikoni', () => {
  const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 255, 255, 63, 0, 5, 254, 2, 254, 167, 53, 129, 132, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130])
  const withChart = () => {
    const manuscript = sampleManuscript()
    manuscript.sections[2].content = doc(para('Tekst.'), { type: 'dataChart', attrs: { caption: 'Udio po godinama', source: 'DZS (2024)', kind: 'linija', rows: [['Godina', 'Udio'], ['2023', '12,5'], ['2024', '13,1']] } })
    return manuscript
  }

  it('grafikon s PNG zamjenom postaje SVG slika s natpisom slike i izvorom; ulazi u popis slika', async () => {
    const { document, summary } = buildManuscriptDocument(withChart(), resolveDocumentFormat(FPZG), TITLE, { chartImages: [PNG] })
    const files = unzip(await Packer.toBuffer(document))
    expect(summary).toMatchObject({ charts: 1, chartsAsTables: 0, hasFigureCaptions: true })
    const media = Array.from(files.keys()).filter((name) => name.startsWith('word/media/'))
    expect(media.some((name) => name.endsWith('.svg'))).toBe(true)
    expect(media.some((name) => name.endsWith('.png'))).toBe(true)
    const body = xml(files, 'word/document.xml')
    const caption = all(body, 'p').find((p) => textOf(p) === 'Grafikon 1. Udio po godinama') as Element
    expect(pStyle(caption)).toBe('NatpisSlike')
    expect(all(body, 'p').some((p) => textOf(p) === 'Izvor: DZS (2024)')).toBe(true)
  })

  it('bez PNG-a izvoz ne pogađa sliku: tablica istih podataka, i sažetak to broji', async () => {
    const { document, summary } = buildManuscriptDocument(withChart(), resolveDocumentFormat(FPZG), TITLE)
    const files = unzip(await Packer.toBuffer(document))
    expect(summary).toMatchObject({ charts: 1, chartsAsTables: 1 })
    expect(Array.from(files.keys()).some((name) => name.startsWith('word/media/'))).toBe(false)
    const rows = all(all(xml(files, 'word/document.xml'), 'tbl')[0], 'tr').map((row) => all(row, 'tc').map(textOf))
    expect(rows).toEqual([['Godina', 'Udio'], ['2023', '12,5'], ['2024', '13,1']])
  })
})

describe('Word po fakultetu: slike', () => {
  const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 255, 255, 63, 0, 5, 254, 2, 254, 167, 53, 129, 132, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130])
  const withFigure = () => {
    const manuscript = sampleManuscript()
    manuscript.sections[2].content = doc(para('Tekst.'), { type: 'figureImage', attrs: { imageId: 'img-abc123', caption: 'Shema', source: 'Wikimedia Commons', license: 'cc-by', alt: 'Shema procesa', mime: 'image/png', width: 1, height: 1 } })
    return manuscript
  }

  it('slika iz spremišta postaje Wordova slika s natpisom slike i izvorom s licencijom', async () => {
    const { document, summary } = buildManuscriptDocument(withFigure(), resolveDocumentFormat(FPZG), TITLE, { figureImages: new Map([['img-abc123', { bytes: PNG, mime: 'image/png' as const }]]) })
    const files = unzip(await Packer.toBuffer(document))
    expect(summary).toMatchObject({ figures: 1, figuresMissing: 0, hasFigureCaptions: true })
    expect(Array.from(files.keys()).some((name) => name.startsWith('word/media/') && name.endsWith('.png'))).toBe(true)
    const texts = all(xml(files, 'word/document.xml'), 'p').map(textOf)
    expect(texts).toContain('Slika 1. Shema')
    expect(texts).toContain('Izvor: Wikimedia Commons, CC BY')
  })

  it('slike koje nema na uređaju izvoz ne izmišlja: natpis, vidljiva napomena i brojač', async () => {
    const { document, summary } = buildManuscriptDocument(withFigure(), resolveDocumentFormat(FPZG), TITLE)
    const files = unzip(await Packer.toBuffer(document))
    expect(summary).toMatchObject({ figures: 1, figuresMissing: 1 })
    expect(Array.from(files.keys()).some((name) => name.startsWith('word/media/'))).toBe(false)
    expect(all(xml(files, 'word/document.xml'), 'p').map(textOf).some((text) => text.startsWith('[Slika nije na ovom uređaju'))).toBe(true)
  })
})

describe('Word po fakultetu: popis kratica', () => {
  const ABBR = [{ abbreviation: 'BDP', expansion: 'bruto domaći proizvod' }, { abbreviation: 'HNB', expansion: 'Hrvatska narodna banka' }]
  it('dodaje popis kratica iza popisa tablica i slika, kratica i puni naziv u retku', async () => {
    const { document, summary } = buildManuscriptDocument(sampleManuscript(), resolveDocumentFormat(FPZG), TITLE, { abbreviations: ABBR })
    const texts = all(xml(unzip(await Packer.toBuffer(document)), 'word/document.xml'), 'p').map(textOf)
    expect(summary.abbreviations).toBe(2)
    const at = texts.indexOf('Popis kratica')
    expect(at).toBeGreaterThan(texts.indexOf('Popis slika'))
    expect(texts.slice(at + 1, at + 3)).toEqual(['BDP\tbruto domaći proizvod', 'HNB\tHrvatska narodna banka'])
  })

  it('negativna kontrola: studentov vlastiti popis kratica ima prednost, bez dupliciranja', async () => {
    const manuscript = sampleManuscript()
    manuscript.sections.push({ ...manuscript.sections[0], id: 's9', title: 'Popis kratica', kind: 'frontmatter', order: 9, content: doc(para('BDP bruto domaći proizvod')) })
    const { summary } = buildManuscriptDocument(manuscript, resolveDocumentFormat(FPZG), TITLE, { abbreviations: ABBR })
    expect(summary.abbreviations).toBe(0)
  })
})

describe('Word po fakultetu: stil se ne poništava izravnim oblikovanjem (Lekta nad izvozom 2026-12-22)', () => {
  const withBody = (...content: TiptapNode[]) => {
    const manuscript = sampleManuscript()
    manuscript.sections[2].content = doc(...content)
    return manuscript
  }

  it('podnaslov nema izričito isključeno podebljanje ni kurziv, pa vrijedi stil naslova', async () => {
    const { facts } = await render(withBody(heading('2.1. Socijalna Europa'), heading('2.1.1. Pojam', 3), para('Tekst.')), FPZG)
    for (const title of ['Socijalna Europa', 'Pojam', 'Tekst.']) {
      const paragraph = facts.bodyParagraphs.find((p) => textOf(p) === title) as Element
      expect([...all(paragraph, 'b'), ...all(paragraph, 'i')], title).toHaveLength(0)
    }
    // Negativna kontrola: oznaka koju je student stavio ostaje.
    const marked = await render(withBody({ type: 'paragraph', content: [{ type: 'text', text: 'važno', marks: [{ type: 'bold' }, { type: 'italic' }] }] }), FPZG)
    const paragraph = marked.facts.bodyParagraphs.find((p) => textOf(p) === 'važno') as Element
    expect([all(paragraph, 'b').length, all(paragraph, 'i').length]).toEqual([1, 1])
  })

  it('bilješka nosi stil FootnoteText (veličina i prored fusnote), poravnanje teksta i razmak iza broja', async () => {
    const { document } = buildManuscriptDocument(
      withBody({ type: 'paragraph', content: [{ type: 'text', text: 'Tvrdnja.' }, { type: 'footnote', attrs: { text: 'Zakon o radu, čl. 7.' } }] }),
      resolveDocumentFormat({ ...FPZG, footnoteSize: 10 }), TITLE)
    const note = all(xml(unzip(await Packer.toBuffer(document)), 'word/footnotes.xml'), 'footnote').find((item) => attr(item, 'id') === '1') as Element
    const paragraph = all(note, 'p')[0]
    expect(pStyle(paragraph)).toBe('FootnoteText')
    expect(attr(all(paragraph, 'jc')[0], 'val')).toBe('both')
    expect(textOf(paragraph)).toBe(' Zakon o radu, čl. 7.')
  })
})

describe('Word po fakultetu: naslovi, razmak i položaj natpisa iz profila', () => {
  const table: TiptapNode = { type: 'dataTable', attrs: { caption: 'Udio', source: 'DZS', rows: [['Godina', 'Udio'], ['2023', '12,5']] } }
  const figure: TiptapNode = { type: 'figureImage', attrs: { imageId: 'img-abc123', caption: 'Shema', source: 'autor', license: 'vlastito', alt: 'Shema', mime: 'image/png', width: 1, height: 1 } }
  const chart: TiptapNode = { type: 'dataChart', attrs: { caption: 'Kretanje', source: 'DZS', kind: 'bar', rows: [['Godina', 'Udio'], ['2023', '12,5']] } }
  const withDisplays = () => {
    const manuscript = sampleManuscript()
    manuscript.sections[2].content = doc(heading('2.1. Socijalna Europa'), para('Tekst odlomka.'), table, figure, chart)
    return manuscript
  }
  const after = (paragraphs: Element[], text: string) => attr(all(paragraphs.find((p) => textOf(p) === text), 'spacing')[0], 'after')

  it('pravni profil: poglavlja tiskanim slovima, podnaslov nepromijenjen, razmak odlomka 0', async () => {
    const { facts } = await render(withDisplays(), { ...FPZG, citation: 'pravo-fusnote', chapterTitlesUppercase: true })
    const headings = headingParagraphs(facts.bodyParagraphs).map(textOf)
    expect(headings).toEqual(expect.arrayContaining(['SAŽETAK', 'TEORIJSKI OKVIR', 'ZAKLJUČAK', 'LITERATURA', 'Socijalna Europa']))
    expect(after(facts.bodyParagraphs, 'Tekst odlomka.')).toBe('0')
    const chapterSize = async (uppercase: boolean) => {
      const { document } = buildManuscriptDocument(withDisplays(), resolveDocumentFormat({ ...FPZG, chapterTitlesUppercase: uppercase }), TITLE)
      const style = all(xml(unzip(await Packer.toBuffer(document)), 'word/styles.xml'), 'style').find((item) => attr(item, 'styleId') === 'Heading1')
      return attr(all(style, 'sz')[0], 'val')
    }
    expect([await chapterSize(true), await chapterSize(false)]).toEqual(['24', '28'])
    // Negativna kontrola: drugi profil zadržava zapis naslova i razmak 6 pt.
    const other = await render(withDisplays(), FPZG)
    expect(headingParagraphs(other.facts.bodyParagraphs).map(textOf)).toContain('Teorijski okvir')
    expect(after(other.facts.bodyParagraphs, 'Tekst odlomka.')).toBe('120')
  })

  it('natpis stoji iznad ili ispod prikaza kako traži profil', async () => {
    const order = async (captions?: DocumentFacts['captions']) => {
      const { document } = buildManuscriptDocument(withDisplays(), resolveDocumentFormat({ ...FPZG, captions }), TITLE)
      const body = all(xml(unzip(await Packer.toBuffer(document)), 'word/document.xml'), 'body')[0]
      return Array.from(body.children).map((node) => node.localName === 'tbl' ? '#tablica' : textOf(node).startsWith('[Slika') ? '#slika' : textOf(node))
        .filter((text) => /^(#|Tablica|Slika|Grafikon|Izvor)/.test(text))
    }
    expect(await order({ table: 'below', figure: 'below' })).toEqual(['#tablica', 'Tablica 1. Udio', 'Izvor: DZS', '#slika', 'Slika 1. Shema', 'Izvor: autor', '#tablica', 'Grafikon 1. Kretanje', 'Izvor: DZS'])
    expect(await order({ table: 'above', figure: 'below' })).toEqual(['Tablica 1. Udio', '#tablica', 'Izvor: DZS', '#slika', 'Slika 1. Shema', 'Izvor: autor', '#tablica', 'Grafikon 1. Kretanje', 'Izvor: DZS'])
    expect(await order()).toEqual(['Tablica 1. Udio', '#tablica', 'Izvor: DZS', 'Slika 1. Shema', '#slika', 'Izvor: autor', 'Grafikon 1. Kretanje', '#tablica', 'Izvor: DZS'])
  })
})

describe('Word po fakultetu: naslovnica iz profila', () => {
  const SCSR: DocumentFacts = {
    ...FPZG, institution: 'Sveučilište u Zagrebu', unitName: 'Pravni fakultet',
    titlePage: { lines: ['Sveučilište u Zagrebu', 'Pravni fakultet', 'Studijski centar socijalnog rada'], typography: 'social-work', mentorRequired: true },
  }
  const SCSR_TITLE: TitlePageInfo = { ...TITLE, unitName: 'Pravni fakultet' }

  it('dodaje redak koji profil traži, a predložak socijalnog rada daje Times New Roman 14 bold i naslov 16 bold', async () => {
    const { document } = buildManuscriptDocument(sampleManuscript(), resolveDocumentFormat(SCSR), SCSR_TITLE)
    const facts = inspect(await Packer.toBuffer(document))
    expect(facts.titlePageText.slice(0, 3)).toEqual(['Sveučilište u Zagrebu', 'Pravni fakultet', 'Studijski centar socijalnog rada'])
    const firstSection = facts.bodyParagraphs.slice(0, facts.bodyParagraphs.findIndex((p) => all(p, 'sectPr').length > 0) + 1)
    const run = (text: string) => all(firstSection.find((p) => textOf(p) === text) as Element, 'r')[0]
    for (const text of ['Studijski centar socijalnog rada', 'Ivo Ivić', 'Završni rad']) {
      expect(attr(all(run(text), 'rFonts')[0], 'ascii'), text).toBe('Times New Roman')
      expect(attr(all(run(text), 'sz')[0], 'val'), text).toBe('28')
      expect(all(run(text), 'b'), text).toHaveLength(1)
    }
    expect(attr(all(run('Stavovi građana o socijalnoj Europi'), 'sz')[0], 'val')).toBe('32')
  })

  it('sastavnica jednaka ustanovi ispisuje se jednom, a različita ostaje', async () => {
    const zadar = await render(sampleManuscript(), FPZG, {}, { ...TITLE, institution: 'Sveučilište u Zadru', unitName: 'Sveučilište u Zadru' })
    expect(zadar.facts.titlePageText.slice(0, 2)).toEqual(['Sveučilište u Zadru', 'Ivo Ivić'])
    const zagreb = await render(sampleManuscript(), FPZG)
    expect(zagreb.facts.titlePageText.slice(0, 2)).toEqual(['Sveučilište u Zagrebu', 'Fakultet političkih znanosti'])
  })

  it('negativna kontrola: bez podataka o naslovnici ostaje opći predložak bez dodatnih redaka', async () => {
    const { facts } = await render(sampleManuscript(), FPZG)
    expect(facts.titlePageText).toEqual(['Sveučilište u Zagrebu', 'Fakultet političkih znanosti', 'Ivo Ivić', 'Stavovi građana o socijalnoj Europi', 'Završni rad', 'Mentor: Ana Horvat', 'Zagreb, 2026.'])
  })
})

describe('pomoćna pravila izvoza', () => {
  it('skida ručni broj naslova, ali ne godinu ni prazan naslov', () => {
    expect(stripHeadingNumber('2.1. Pojam')).toBe('Pojam')
    expect(stripHeadingNumber('3 Metode')).toBe('Metode')
    expect(stripHeadingNumber('2020. godina')).toBe('2020. godina')
    expect(stripHeadingNumber('1.')).toBe('1.')
  })

  it('prepoznaje natpise tablica i slika samo na početku kratkog odlomka', () => {
    expect(captionKind('Tablica 2. Rezultati')).toBe('tablica')
    expect(captionKind('Grafikon 3: Trend')).toBe('slika')
    expect(captionKind('U tablici 2 vidi se trend.')).toBeNull()
    expect(captionKind('Tablica pokazuje trend.')).toBeNull()
    expect(captionKind(`Tablica 1. ${'x'.repeat(400)}`)).toBeNull()
  })
})

describe('docxFilename', () => {
  it('hrvatska slova ne razbijaju riječi u nazivu datoteke', () => {
    expect(docxFilename('Tržište rada: čimbenici i šanse', new Date('2026-09-01T10:00:00Z'))).toBe('Trziste-rada-cimbenici-i-sanse-2026-09-01.docx')
  })
})
