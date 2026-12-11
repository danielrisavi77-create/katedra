// @vitest-environment node
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'

import { extractHints, hintsToSource, ingestDocx, ingestPdf, ingestText, pdfItemsToParagraphs, splitParagraphs } from './ingest'
import { buildPdf } from './test-pdf'

const PAGES = [
  { paragraphs: [['Socijalna Europa u Hrvatskoj', 'Ivo Ivic'], ['Prvi odlomak prve stranice govori o socijalnoj pravdi.', 'Nastavlja se u drugom retku istog odlomka.'], ['Drugi odlomak sadrzi broj 42 i DOI 10.1234/abc.567.']] },
  { paragraphs: [['Druga stranica ima jedan odlomak o nezaposlenosti.']] },
  { paragraphs: [['Treca stranica zavrsava rad.']] },
]

describe('ingestPdf', () => {
  it('koristi tiskane oznake stranica kad PDF ima PageLabels', async () => {
    const rec = await ingestPdf('src_a', 'a.pdf', buildPdf(PAGES, { labels: ['iv', '1', '2'] }))
    expect(rec.pageKind).toBe('printed')
    expect(rec.pageCount).toBe(3)
    expect(rec.passages.map((p) => p.pageLabel)).toEqual(['iv', 'iv', 'iv', '1', '2'])
    expect(rec.passages.every((p) => p.pageKind === 'printed')).toBe(true)
  })

  it('oznacava fizicke brojeve stranica kad PDF nema oznaka', async () => {
    const rec = await ingestPdf('src_a', 'a.pdf', buildPdf(PAGES))
    expect(rec.pageKind).toBe('physical')
    expect(rec.passages[0].pageLabel).toBe('1')
    expect(rec.passages.at(-1)?.pageLabel).toBe('3')
    expect(rec.passages.every((p) => p.pageKind === 'physical')).toBe(true)
  })

  it('dijeli stranicu na odlomke po razmaku i broji odlomke po stranici', async () => {
    const rec = await ingestPdf('src_a', 'a.pdf', buildPdf(PAGES))
    const first = rec.passages.filter((p) => p.pageLabel === '1')
    expect(first.length).toBe(3)
    expect(first.map((p) => p.passage)).toEqual([1, 2, 3])
    expect(first[1].text).toBe('Prvi odlomak prve stranice govori o socijalnoj pravdi. Nastavlja se u drugom retku istog odlomka.')
  })

  it('daje stabilne id-eve, ovisne o sourceId', async () => {
    const bytes = buildPdf(PAGES)
    const a = await ingestPdf('src_a', 'a.pdf', bytes)
    const b = await ingestPdf('src_a', 'a.pdf', bytes)
    const c = await ingestPdf('src_c', 'a.pdf', bytes)
    expect(a.passages.map((p) => p.id)).toEqual(b.passages.map((p) => p.id))
    expect(c.passages[0].id).not.toBe(a.passages[0].id)
    expect(new Set(a.passages.map((p) => p.id)).size).toBe(a.passages.length)
  })

  it('izvlaci naslov, autora, godinu i DOI', async () => {
    const rec = await ingestPdf('src_a', 'a.pdf', buildPdf([{ paragraphs: [['Socijalna Europa u Hrvatskoj'], ['Ivo Ivic'], ['Objavljeno 2021. doi 10.1234/abc.567.']] }]))
    expect(rec.hints).toMatchObject({ title: 'Socijalna Europa u Hrvatskoj', authors: 'Ivo Ivic', year: '2021', doi: '10.1234/abc.567' })
    expect(hintsToSource('src_a', rec.hints, 'a.pdf')).toMatchObject({ id: 'src_a', verified: false, urlOrDoi: 'https://doi.org/10.1234/abc.567' })
  })

  it('odbija PDF koji se ne moze otvoriti', async () => {
    await expect(ingestPdf('s', 'x.pdf', new TextEncoder().encode('nije pdf'))).rejects.toMatchObject({ code: 'unreadable' })
  })
})

describe('ingestText', () => {
  it('txt/md nemaju oznake stranica, a odlomci su numerirani kroz izvor', () => {
    const rec = ingestText('src_t', 't.txt', 'Prvi odlomak.\r\nJos prvi.\r\n\r\nDrugi odlomak.\n\n\nTreci odlomak.')
    expect(rec.pageKind).toBe('none')
    expect(rec.passages.map((p) => [p.pageLabel, p.passage, p.text])).toEqual([
      [null, 1, 'Prvi odlomak. Jos prvi.'],
      [null, 2, 'Drugi odlomak.'],
      [null, 3, 'Treci odlomak.'],
    ])
    expect(ingestText('src_t', 't.txt', 'Prvi odlomak.\n\nX.').passages[0].id).toBe(ingestText('src_t', 'drugo.txt', 'Prvi odlomak.\n\nX.').passages[0].id)
  })

  it('charStart/charEnd pokazuju na tekst odlomka u spojenom tekstu izvora', () => {
    const rec = ingestText('s', 't.txt', 'Alfa beta.\n\nGama delta.')
    const joined = rec.passages.map((p) => p.text).join('\n\n')
    for (const p of rec.passages) expect(joined.slice(p.charStart, p.charEnd)).toBe(p.text)
  })

  it('predugi odlomak rezemo po recenicama i odbijamo prazan izvor', () => {
    const long = Array.from({ length: 80 }, (_, i) => `Recenica broj ${i} je ovdje.`).join(' ')
    expect(splitParagraphs(long).length).toBeGreaterThan(1)
    expect(() => ingestText('s', 'e.txt', '  \n\n ')).toThrow(/ne sadrzi tekst/)
  })
})

describe('helperi', () => {
  it('pdfItemsToParagraphs ne razlama rijec na susjednim stavkama, ali razdvaja prave razmake', () => {
    const it = (str: string, x: number, width: number) => ({ str, width, transform: [10, 0, 0, 10, x, 700] })
    expect(pdfItemsToParagraphs([it('socijal', 0, 35), it('na', 35.2, 12), it('pravda', 52, 30)])).toEqual(['socijalna pravda'])
  })
  it('pdfItemsToParagraphs spaja crtice na kraju retka', () => {
    const items = [
      { str: 'socijal-', transform: [11, 0, 0, 11, 0, 700] },
      { str: 'na pravda', transform: [11, 0, 0, 11, 0, 686] },
    ]
    expect(pdfItemsToParagraphs(items)).toEqual(['socijalna pravda'])
  })
  it('extractHints preferira metapodatke', () => {
    expect(extractHints(['Neki tekst'], { title: 'Meta naslov', author: 'A. Autor' })).toMatchObject({ title: 'Meta naslov', authors: 'A. Autor' })
  })
})

describe('ingestDocx', () => {
  it('cita odlomke iz docx-a bez oznaka stranica', async () => {
    const zip = new JSZip()
    zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    zip.file('word/document.xml', '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Prvi odlomak docx.</w:t></w:r></w:p><w:p><w:r><w:t>Drugi odlomak docx.</w:t></w:r></w:p></w:body></w:document>')
    const bytes = await zip.generateAsync({ type: 'arraybuffer' })
    const rec = await ingestDocx('src_d', 'd.docx', bytes)
    expect(rec.passages.map((p) => [p.pageLabel, p.text])).toEqual([[null, 'Prvi odlomak docx.'], [null, 'Drugi odlomak docx.']])
  })
})
