// "Cijeli rad" mora pokazati ono što Word izvoz stvarno sadrži: test čita tekst odlomaka iz izvezenog dokumenta.
import { inflateRawSync } from 'node:zlib'

import { Packer } from 'docx'
import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'

import { resolveDocumentFormat, type DocumentFacts } from '../academic/document-format'
import { buildManuscriptDocument } from './docx-document'
import { createManuscript, plainTextDocument } from './model'
import { effectiveColors, READY_PALETTES } from './palette'
import { buildPageModel, pageLabels, sliceRuns, type PageModel } from './page-model'
import type { ManuscriptV1 } from './types'

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'

function documentXml(buffer: Buffer): XMLDocument {
  let at = buffer.readUInt32LE(buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6])) + 16)
  for (;;) {
    const [name, extra, comment] = [28, 30, 32].map((offset) => buffer.readUInt16LE(at + offset))
    if (buffer.toString('utf8', at + 46, at + 46 + name) === 'word/document.xml') {
      const local = buffer.readUInt32LE(at + 42)
      const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28)
      const raw = buffer.subarray(start, start + buffer.readUInt32LE(at + 20))
      return new (new JSDOM('').window.DOMParser)().parseFromString((buffer.readUInt16LE(at + 10) === 8 ? inflateRawSync(raw) : raw).toString('utf8'), 'application/xml') as unknown as XMLDocument
    }
    at += 46 + name + extra + comment
  }
}
/** Neprazni odlomci dokumenta redom, bez teksta samih polja (sadržaj i popisi pune se tek u Wordu). */
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
async function exported(manuscript: ManuscriptV1, facts: DocumentFacts, info: Parameters<typeof buildManuscriptDocument>[2]): Promise<string[]> {
  const { document } = buildManuscriptDocument(manuscript, resolveDocumentFormat(facts), info, { chartImages: [PNG, PNG], diagramImages: [PNG, PNG] })
  const xml = documentXml(await Packer.toBuffer(document))
  return Array.from(xml.getElementsByTagNameNS(W, 'p')).map((p) => Array.from(p.getElementsByTagNameNS(W, 't')).map((t) => t.textContent).join('')).filter((text) => text.trim() && !text.startsWith('Ako se popis ne prikazuje'))
}
const shown = (model: PageModel): string[] => model.parts.flatMap((part) => part.blocks).filter((block) => block.kind !== 'stavka-sadrzaja' && !block.title?.hint)
  .flatMap((block) => block.rows ? block.rows.flat().map((cell) => cell.map((run) => run.text).join('')) : [block.runs.map((run) => run.text).join('')]).filter((text) => text.trim())

const TEXT = '1.1. Pojam rada\n\nPrvi odlomak s bilješkom.^[Tekst bilješke.] Kraj (Horvat, 2021).\n\nTablica: Udio po godinama\n| Godina | Udio |\n| 2020 | 12 |\nIzvor: DZS (2024)\n\nDrugi odlomak.'
function sample(): ManuscriptV1 {
  const base = createManuscript({ projectId: 'p', title: 'Rad na daljinu', workType: 'z', now: '2026-12-22T00:00:00.000Z' })
  return { ...base, sources: [{ id: 'h', title: 'Rad od kuće', authors: 'Horvat, Ivan', year: '2021', verified: true }], sections: base.sections.map((section, index) => ({ ...section, id: `s${index}`, content: index < 2 ? plainTextDocument(TEXT) : section.content })) }
}
const INFO = { institution: 'Sveučilište u Zagrebu', unitName: 'Ekonomski fakultet', mentor: 'Ana Anić', city: 'Zagreb', year: '2026' }

describe('model stranica i Word izvoz', () => {
  it.each<[string, DocumentFacts]>([
    ['bez profila', { profileFound: false }],
    ['tiskana slova, natpis ispod, brojevi od Uvoda', { profileFound: true, chapterTitlesUppercase: true, captions: { table: 'below' }, pageNumbering: 'od-uvoda' }],
  ])('pokazuje isti tekst istim redom kao izvezeni dokument (%s)', async (_, facts) => {
    const manuscript = sample()
    const texts = await exported(manuscript, facts, INFO)
    const model = buildPageModel(manuscript, resolveDocumentFormat(facts), INFO)
    expect(shown(model)).toEqual(texts)
    expect(texts.some((text) => text.includes('Horvat') && text.includes('Rad od kuće'))).toBe(true)
    // Negativna kontrola: drugi rukopis ne prolazi istu usporedbu.
    const other = { ...manuscript, sections: manuscript.sections.map((section) => section.id === 's1' ? { ...section, content: plainTextDocument('Nešto drugo.') } : section) }
    expect(shown(buildPageModel(other, resolveDocumentFormat(facts), INFO))).not.toEqual(texts)
  })

  it('fusnota u ćeliji tablice i uz izvor ima svoj broj, a u tekstu nema zapisa ^[...]', async () => {
    const base = sample()
    const text = 'Uvod.^[Prva.]\n\nTablica 1. Mjerila\n\n| Mjerilo | Pitanje |\n|---|---|\n| Svrha | Zašto?^[Druga.] |\n\nIzvor: izrada autora.^[Treća.]\n\nKraj.^[Četvrta.]'
    const manuscript = { ...base, sections: base.sections.map((section, index) => ({ ...section, content: plainTextDocument(index === 1 ? text : 'Tekst.') })) }
    const model = buildPageModel(manuscript, resolveDocumentFormat({ profileFound: false }), INFO)
    const texts = await exported(manuscript, { profileFound: false }, INFO)
    expect(model.notes).toEqual(['Prva.', 'Druga.', 'Treća.', 'Četvrta.'])
    expect(shown(model)).toEqual(texts)
    expect(texts.filter((item) => item.startsWith('Izvor:'))).toEqual(['Izvor: izrada autora.'])
    expect(texts.join('')).not.toContain('^[')
  })

  it('dijagram i grafikon stoje na istom mjestu, s istim natpisom i bojama kao u izvozu', async () => {
    const base = sample()
    const drawn = 'Uvodna rečenica.\n\nDijagram (tijek): Tijek istraživanja\n| Prikupljanje | anketa |\n| Obrada | izračun |\n| Zaključak | tumačenje |\nIzvor: izrada autora\n\nGrafikon (stupci): Udio\n| Godina | Udio |\n| 2020 | 12 |\n| 2021 | 15 |\nIzvor: DZS (2024)'
    const manuscript = { ...base, meta: { ...base.meta, displayStyle: { colors: READY_PALETTES[1].colors, tableLook: 'crte' as const } }, sections: base.sections.map((section) => (section.id === 's1' ? { ...section, content: plainTextDocument(drawn) } : section)) }
    const model = buildPageModel(manuscript, resolveDocumentFormat({ profileFound: false }), INFO)
    const texts = await exported(manuscript, { profileFound: false }, INFO)
    expect(shown(model).filter((text) => /^(Dijagram|Grafikon) 1\./.test(text))).toEqual(['Dijagram 1. Tijek istraživanja', 'Grafikon 1. Udio'])
    expect(shown(model).filter((text) => text.trim())).toEqual(texts)
    const blocks = model.parts.flatMap((part) => part.blocks)
    const colors = effectiveColors({ style: manuscript.meta.displayStyle })
    expect(blocks.filter((block) => block.kind === 'dijagram' || block.kind === 'grafikon').map((block) => block.colors)).toEqual([colors, colors])
    expect(blocks.find((block) => block.kind === 'tablica')?.table?.look).toBe('crte')
    // Pravilo fakulteta (crno-bijelo) ima prednost pred izborom rada.
    const mono = buildPageModel(manuscript, resolveDocumentFormat({ profileFound: true, displayRule: { mono: true, tableLook: 'mreza', text: 'crno-bijelo' } }), INFO).parts.flatMap((part) => part.blocks)
    expect(mono.find((block) => block.kind === 'dijagram')?.colors).toBe(effectiveColors({ style: manuscript.meta.displayStyle, rule: { mono: true, tableLook: null, text: '' } }))
    expect(mono.find((block) => block.kind === 'tablica')?.table?.look).toBe('mreza')
  })

  it('prijedlog prikazuje na mjestu poglavlja i označava ga, a rukopis ne mijenja', () => {
    const manuscript = sample()
    const before = JSON.stringify(manuscript)
    const model = buildPageModel(manuscript, resolveDocumentFormat({ profileFound: false }), INFO, { proposals: [{ taskId: 'c3', sectionId: 's3', text: 'Zaključak iz studija.' }] })
    const part = model.parts.find((item) => item.sectionId === 's3')
    expect(part?.proposalTaskId).toBe('c3')
    expect(part?.blocks.at(-1)?.runs[0].text).toBe('Zaključak iz studija.')
    expect(model.parts.filter((item) => item.proposalTaskId)).toHaveLength(1)
    expect(JSON.stringify(manuscript)).toBe(before)
  })

  it('naslovi nose brojeve kakve daje Word, a popis literature iz izvora nije za uređivanje', () => {
    const model = buildPageModel(sample(), resolveDocumentFormat({ profileFound: false }), INFO)
    expect(model.parts.flatMap((part) => part.blocks).filter((block) => block.kind === 'naslov').map((block) => block.label)).toEqual(['1.', '1.1.', '2.', '2.1.', '3.', '4.', undefined, undefined])
    expect(model.parts.find((part) => part.title === 'Literatura')?.generated).toBe(true)
    expect(model.parts.find((part) => part.sectionId === 's0')?.generated).toBe(false)
    expect(model.notes).toEqual(['Tekst bilješke.', 'Tekst bilješke.'])
  })

  it('brojevi stranica prate shemu profila', () => {
    const model = (numbering: PageModel['numbering']) => ({ parts: ['naslovnica', 'sadrzaj', 's0', 's1'].map((key) => ({ key, title: key, generated: false, blocks: [] })), numbering, introKey: 's0' })
    const pages = ['naslovnica', 'sadrzaj', 's0', 's0', 's1']
    expect(pageLabels(pages, model('neprekinuto'))).toEqual(['', '2', '3', '4', '5'])
    expect(pageLabels(pages, model('od-uvoda'))).toEqual(['', '', '1', '2', '3'])
    expect(pageLabels(pages, model('rimski-pa-arapski'))).toEqual(['', 'i', '1', '2', '3'])
  })

  it('dijeljenje odlomka čuva svaki znak, oblikovanje i fusnotu', () => {
    const runs = [{ text: 'abc', bold: true }, { text: '', note: 1 }, { text: 'def' }]
    expect(sliceRuns(runs, 0, 2)).toEqual([{ text: 'ab', bold: true }])
    expect(sliceRuns(runs, 2, 99)).toEqual([{ text: 'c', bold: true }, { text: '', note: 1 }, { text: 'def' }])
  })
})
