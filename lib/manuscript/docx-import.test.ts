// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import path from 'node:path'
import mammoth from 'mammoth'
import { describe, expect, it } from 'vitest'

import {
  DOCX_IMPORT_MEDIA_NOTE,
  applyImportedSections,
  docxHtmlToImport,
  DOCX_IMPORT_NOTES_NOTE,
  docxMammothOptions,
  manuscriptHasContent,
  sectionKindForTitle,
  canAppendImportedSections,
  MANUSCRIPT_MAX_SECTIONS,
  validateDocxImportFile,
} from './docx-import'
import { countDocumentWords, createManuscript } from './model'
import { Packer } from 'docx'
import { resolveDocumentFormat } from '../academic/document-format'
import { buildManuscriptDocument } from './docx-document'
import { collectFootnotes } from './footnotes'

const fixture = (name: string) => readFileSync(path.join(process.cwd(), 'lib/manuscript/__fixtures__', name))
async function convert(name: string) {
  const { value } = await mammoth.convertToHtml({ buffer: fixture(name) }, docxMammothOptions(mammoth))
  return docxHtmlToImport(value, { now: '2026-12-11T10:00:00.000Z' })
}

describe('docx import', () => {
  it('maps a real thesis .docx into sections with structure and notes', async () => {
    const result = await convert('thesis.docx')
    if (result.ok === false) throw new Error(result.reason)
    expect(result.sections.map((s) => [s.title, s.kind])).toEqual([
      ['1. Uvod', 'frontmatter'],
      ['Teorijski okvir', 'chapter'],
      ['Zaključak', 'conclusion'],
      ['Popis literature', 'references'],
    ])
    expect(result.sections.map((s) => s.order)).toEqual([0, 1, 2, 3])
    const intro = result.sections[0].content.content!
    expect(intro[0].content).toEqual([
      { type: 'text', text: 'Ovo je ' },
      { type: 'text', text: 'važna', marks: [{ type: 'bold' }] },
      { type: 'text', text: ' i ' },
      { type: 'text', text: 'naglašena', marks: [{ type: 'italic' }] },
      { type: 'text', text: ' rečenica.' },
    ])
    const theory = result.sections[1].content.content!.map((n) => n.type)
    // Wordova tablica u fixturi je sad tablica rukopisa, ne odbačeni medij.
    expect(theory).toEqual(['heading', 'bulletList', 'orderedList', 'blockquote', 'dataTable'])
    expect(result.sections[1].content.content![0].attrs).toEqual({ level: 2 })
    expect(result.sections[1].content.content![1].content).toHaveLength(2)
    expect(result.sections[1].status).toBe('draft')
    expect(result.notes).toEqual([DOCX_IMPORT_MEDIA_NOTE])
    expect(result.text).not.toContain('Naslov rada koji nije poglavlje')
    expect(JSON.stringify(result.sections)).not.toContain('"img"')
    expect(result.wordCount).toBeGreaterThan(15)
  })

  it('keeps a text without headings as one chapter', async () => {
    const result = await convert('plain.docx')
    if (result.ok === false) throw new Error(result.reason)
    expect(result.sections).toHaveLength(1)
    expect(result.sections[0]).toMatchObject({ title: 'Uvezeni tekst', kind: 'chapter' })
    expect(result.notes).toEqual([])
  })

  it('puts text before the first Heading 1 into a front section and imports Word footnotes as footnotes', () => {
    const result = docxHtmlToImport('<p>Sažetak u zagradi</p><h1>Uvod</h1><p>A<sup><a href="#footnote-1" id="footnote-ref-1">[1]</a></sup> dalje.</p><ol><li id="footnote-1"><p>Bilješka, str. 12. <a href="#footnote-ref-1">↑</a></p></li></ol>')
    if (result.ok === false) throw new Error(result.reason)
    expect(result.sections.map((s) => s.title)).toEqual(['Početak dokumenta', 'Uvod'])
    expect(result.sections[0].kind).toBe('frontmatter')
    expect(result.notes).toEqual([])
    expect(result.sections[1].content.content?.[0].content).toEqual([
      { type: 'text', text: 'A' },
      { type: 'footnote', attrs: { text: 'Bilješka, str. 12.' } },
      { type: 'text', text: ' dalje.' },
    ])
    // Popis bilježaka na kraju ne postaje tekst rada.
    expect(result.text).not.toContain('Bilješka')
  })

  it('a footnote exported by Katedra comes back as a footnote when the Word file is imported again', async () => {
    const manuscript = createManuscript({ projectId: 'p', title: 'Rad', workType: 'z', now: '2026-12-19T10:00:00.000Z' })
    manuscript.sections = [{ ...manuscript.sections[0], title: 'Uvod', content: { type: 'doc', content: [{ type: 'paragraph', content: [
      { type: 'text', text: 'Tvrdnja.' }, { type: 'footnote', attrs: { text: 'Zakon o radu, NN 93/14, čl. 7.' } }, { type: 'text', text: ' Dalje.' },
    ] }] } }]
    const { document } = buildManuscriptDocument(manuscript, resolveDocumentFormat({ profileFound: false }), { year: '2026' })
    const { value } = await mammoth.convertToHtml({ buffer: await Packer.toBuffer(document) }, docxMammothOptions(mammoth))
    const result = docxHtmlToImport(value)
    if (result.ok === false) throw new Error(result.reason)
    expect(result.notes).toEqual([])
    expect(result.sections.flatMap((section) => collectFootnotes(section.content))).toEqual(['Zakon o radu, NN 93/14, čl. 7.'])
  })

  it('a table exported by Katedra comes back as the same table when the Word file is imported again', async () => {
    const manuscript = createManuscript({ projectId: 'p', title: 'Rad', workType: 'z', now: '2026-12-19T10:00:00.000Z' })
    const table = { type: 'dataTable', attrs: { caption: 'Udio po godinama', source: 'DZS (2024)', rows: [['Godina', 'Udio'], ['2023', '12,5']] } }
    manuscript.sections = [{ ...manuscript.sections[0], title: 'Analiza', content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Tekst.' }] }, table] } }]
    const { document } = buildManuscriptDocument(manuscript, resolveDocumentFormat({ profileFound: false }), { year: '2026' })
    const { value } = await mammoth.convertToHtml({ buffer: await Packer.toBuffer(document) }, docxMammothOptions(mammoth))
    const result = docxHtmlToImport(value)
    if (result.ok === false) throw new Error(result.reason)
    const blocks = result.sections.flatMap((section) => section.content.content ?? [])
    expect(blocks.filter((block) => block.type === 'dataTable')).toEqual([table])
  })

  it('flags a Word footnote whose text is missing instead of dropping it silently', () => {
    const result = docxHtmlToImport('<h1>Uvod</h1><p>A<sup><a href="#footnote-7">[7]</a></sup></p>')
    if (result.ok === false) throw new Error(result.reason)
    expect(result.notes).toEqual([DOCX_IMPORT_NOTES_NOTE])
    expect(JSON.stringify(result.sections[0].content)).not.toContain('footnote')
  })

  it('classifies section titles consistently with the defaults', () => {
    expect(sectionKindForTitle('3. ZAKLJUČAK')).toBe('conclusion')
    expect(sectionKindForTitle('Bibliografija')).toBe('references')
    expect(sectionKindForTitle('Popis literature')).toBe('references')
    expect(sectionKindForTitle('Sažetak')).toBe('frontmatter')
    expect(sectionKindForTitle('Uvod')).toBe('frontmatter')
    expect(sectionKindForTitle('Metodologija')).toBe('chapter')
  })

  it('imports a Word table with the caption above and the source below as one manuscript table', () => {
    const result = docxHtmlToImport('<h1>Analiza</h1><p>Uvodna rečenica.</p><p>Tablica 2. Udio po godinama</p><table><tr><th>Godina</th><th>Udio</th></tr><tr><td>2023</td><td>12,5</td></tr></table><p>Izvor: DZS (2024)</p><p>Dalje.</p>')
    if (result.ok === false) throw new Error(result.reason)
    expect(result.sections[0].content.content).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: 'Uvodna rečenica.' }] },
      { type: 'dataTable', attrs: { caption: 'Udio po godinama', source: 'DZS (2024)', rows: [['Godina', 'Udio'], ['2023', '12,5']] } },
      { type: 'paragraph', content: [{ type: 'text', text: 'Dalje.' }] },
    ])
    expect(result.notes).toEqual([])
  })

  it('rejects empty, oversized and over-sectioned input', () => {
    expect(docxHtmlToImport('<p>  </p><table><tr><td>x</td></tr></table>')).toEqual({ ok: false, reason: 'empty' })
    expect(docxHtmlToImport(`<h1>A</h1><p>${'x'.repeat(250_001)}</p>`)).toEqual({ ok: false, reason: 'too_long' })
    expect(docxHtmlToImport(Array.from({ length: 81 }, (_, i) => `<h1>P${i}</h1><p>t</p>`).join(''))).toEqual({ ok: false, reason: 'too_many_sections' })
    expect(validateDocxImportFile({ name: 'a.pdf', size: 10 })).toEqual({ ok: false, reason: 'extension' })
    expect(validateDocxImportFile({ name: 'A.DOCX', size: 21 * 1024 * 1024 })).toEqual({ ok: false, reason: 'too_large' })
    expect(validateDocxImportFile({ name: 'A.DOCX', size: 1000 })).toEqual({ ok: true })
  })

  it('replaces or appends sections without touching sources and meta', async () => {
    const result = await convert('thesis.docx')
    if (result.ok === false) throw new Error(result.reason)
    const base = createManuscript({ projectId: 'p1', workType: 'z', now: '2026-12-01T00:00:00.000Z' })
    base.meta = { mentor: 'Ana' }
    expect(manuscriptHasContent(base)).toBe(false)
    base.sections[0].content = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Postojeći tekst' }] }] }
    expect(manuscriptHasContent(base)).toBe(true)

    const replaced = applyImportedSections(base, result.sections, 'replace', '2026-12-11T10:00:00.000Z')
    expect(replaced.sections).toHaveLength(4)
    expect(replaced.activeSectionId).toBe(replaced.sections[0].id)
    expect(replaced.meta).toEqual({ mentor: 'Ana' })

    const appended = applyImportedSections(base, result.sections, 'append', '2026-12-11T10:00:00.000Z')
    expect(appended.sections).toHaveLength(base.sections.length + 4)
    expect(appended.sections.map((s) => s.order)).toEqual(appended.sections.map((_, i) => i))
    expect(countDocumentWords(appended.sections[0].content)).toBe(2)
    // base already has conclusion + references, so the imported ones become chapters
    const tail = appended.sections.slice(-2)
    expect(tail.map((s) => s.kind)).toEqual(['chapter', 'chapter'])
    expect(base.sections).toHaveLength(5)
  })
})

describe('docx import: regresije iz pregleda', () => {
  it('naslovi koji počinju slovima rimskih brojeva ostaju netaknuti', () => {
    expect(sectionKindForTitle('Literatura')).toBe('references')
    expect(sectionKindForTitle('Izvori')).toBe('references')
    expect(sectionKindForTitle('Introduction')).toBe('frontmatter')
    expect(sectionKindForTitle('Conclusion')).toBe('conclusion')
    expect(sectionKindForTitle('II. Zaključak')).toBe('conclusion')
    expect(sectionKindForTitle('1. Uvod')).toBe('frontmatter')
  })

  it('dodavanje ne prelazi granicu rukopisa koju validacija može ponovno učitati', () => {
    const manuscript = createManuscript({ projectId: 'p1', workType: 's', now: '2026-01-01T00:00:00.000Z' })
    const make = (count: number) => Array.from({ length: count }, (_, index) => ({ ...manuscript.sections[0], id: `imp-${index}`, title: `Poglavlje ${index}` }))
    const room = MANUSCRIPT_MAX_SECTIONS - manuscript.sections.length
    expect(canAppendImportedSections(manuscript, make(room))).toBe(true)
    expect(canAppendImportedSections(manuscript, make(room + 1))).toBe(false)
    const unchanged = applyImportedSections(manuscript, make(room + 1), 'append')
    expect(unchanged).toBe(manuscript)
  })
})
