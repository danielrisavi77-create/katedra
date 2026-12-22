// @vitest-environment jsdom
import { DeletedTextRun, Document, InsertedTextRun, Packer, Paragraph } from 'docx'
import mammoth from 'mammoth'
import { describe, expect, it } from 'vitest'

import { resolveDocumentFormat } from '../academic/document-format'
import { citationKeyTag } from './citation-keys'
import { buildManuscriptDocument } from './docx-document'
import { docxHtmlToImport, docxMammothOptions } from './docx-import'
import { createManuscript, documentText } from './model'
import type { ManuscriptV1, TiptapNode } from './types'
import { applyReturnChanges, compareReturned, exportRecord, readExport, readRevisionMarks, rememberExport } from './word-return'

const p = (text: string): TiptapNode => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const source = { id: 's1', title: 'Lokalna demokracija', authors: 'Horvat, Ana', year: '2020', verified: true }
const format = resolveDocumentFormat({ profileFound: false })

function paper(): ManuscriptV1 {
  const manuscript = createManuscript({ projectId: 'p', title: 'Rad', workType: 'z', now: '2026-12-19T10:00:00.000Z' })
  const [intro, theory] = manuscript.sections
  const table = { type: 'dataTable', attrs: { caption: 'Udio po godinama', source: 'DZS (2024)', rows: [['Godina', 'Udio'], ['2023', '12,5']] } }
  return {
    ...manuscript,
    sources: [source],
    sections: [
      { ...intro, content: { type: 'doc', content: [p('Rad istražuje izlaznost na lokalnim izborima.'), { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Cilj rada' }] }, p('Izlaznost je 2021. pala na 47 % (Horvat, 2020, str. 5).')] } },
      { ...theory, content: { type: 'doc', content: [p('Povjerenje raste s javnom raspravom.'), table] } },
      ...manuscript.sections.slice(2),
    ],
  }
}

/** Izvoz kakav radi aplikacija, pa uvoz kakav radi vraćena datoteka. */
async function roundTrip(manuscript: ManuscriptV1) {
  const { document } = buildManuscriptDocument(manuscript, format, { year: '2026', institution: 'Sveučilište', author: 'Ime' })
  const buffer = await Packer.toBuffer(document)
  const { value } = await mammoth.convertToHtml({ buffer }, docxMammothOptions(mammoth))
  const result = docxHtmlToImport(value)
  if (result.ok === false) throw new Error(result.reason)
  return { sections: result.sections, bytes: new Uint8Array(buffer) }
}

const textOf = (manuscript: ManuscriptV1) => manuscript.sections.map((section) => documentText(section.content)).join('\n')

describe('usporedba vraćenog Worda', () => {
  it('negativna kontrola: nepromijenjen izvezeni dokument ne daje nijednu promjenu ni gubitak', async () => {
    const manuscript = paper()
    const { sections, bytes } = await roundTrip(manuscript)
    const result = compareReturned(exportRecord(manuscript), sections)
    expect(result).toMatchObject({ changes: [], lost: [], missingSections: [] })
    expect(await readRevisionMarks(bytes)).toEqual({ insertions: 0, deletions: 0, moves: 0, checked: true })
  })

  it('pokazuje izmjenu, dodatak i brisanje po odlomcima te nestali citat i brojku; unosi samo odabrano', async () => {
    const manuscript = paper()
    const returned = paper()
    returned.sections[0].content.content![2] = p('Izlaznost je 2021. znatno pala.')
    returned.sections[1].content.content!.splice(0, 1, p('Mentorova dopuna o sasvim drugoj temi.'))
    const result = compareReturned(exportRecord(manuscript), (await roundTrip(returned)).sections)
    expect(result.changes.map((change) => change.kind)).toEqual(['izmijenjeno', 'uklonjeno', 'dodano'])
    expect(result.lost.map((item) => `${item.kind}:${item.value}`)).toEqual(['citat:(Horvat, 2020, str. 5)', 'brojka:47%'])

    const [changed, , added] = result.changes
    const applied = applyReturnChanges(manuscript, [added])
    expect(applied.applied).toEqual([added.id])
    expect(textOf(applied.manuscript)).toContain('Mentorova dopuna')
    expect(textOf(applied.manuscript)).toContain('47 %')
    expect(textOf(applied.manuscript)).toContain('Povjerenje raste')
    expect(textOf(manuscript)).not.toContain('Mentorova dopuna')
    expect(textOf(applyReturnChanges(manuscript, [changed]).manuscript)).toContain('znatno pala')
  })

  it('ne prepisuje odlomak koji je u međuvremenu promijenjen u Katedri', async () => {
    const manuscript = paper()
    const returned = paper()
    returned.sections[0].content.content![0] = p('Rad istražuje izlaznost na lokalnim izborima u tri općine.')
    const [change] = compareReturned(exportRecord(manuscript), (await roundTrip(returned)).sections).changes
    manuscript.sections[0].content.content![0] = p('Novi tekst nakon izvoza.')
    const result = applyReturnChanges(manuscript, [change])
    expect(result.skipped).toEqual([change.id])
    expect(result.manuscript).toBe(manuscript)
  })

  it('ključ izvora ostaje ključ kad se vrati izmijenjen odlomak s brojčanim citatom', async () => {
    const manuscript = paper()
    manuscript.meta.citationStyle = 'ieee'
    manuscript.sections[1].content.content = [p(`Povjerenje raste s javnom raspravom ${citationKeyTag(source)} u gradovima.`)]
    const record = exportRecord(manuscript, { style: 'ieee' })
    const shown = documentText(record.rendered[1].content)
    expect(shown).toContain('[1]')
    const returned = structuredClone(record.rendered)
    returned[1].content.content = [p(shown.replace('gradovima', 'općinama'))]
    const [change] = compareReturned(record, returned).changes
    expect(documentText(applyReturnChanges(manuscript, [change]).manuscript.sections[1].content)).toContain(`${citationKeyTag(source)} u općinama`)
  })

  it('prepoznaje praćene izmjene i kaže da pregled nije uspio kad dokument nije čitljiv', async () => {
    const meta = { id: 1, author: 'Mentor', date: '2026-12-20T00:00:00Z' }
    const document = new Document({ sections: [{ children: [new Paragraph({ children: [new InsertedTextRun({ ...meta, text: 'novo' }), new DeletedTextRun({ ...meta, id: 2, text: 'staro' })] })] }] })
    const bytes = new Uint8Array(await Packer.toBuffer(document))
    expect(await readRevisionMarks(bytes)).toEqual({ insertions: 1, deletions: 1, moves: 0, checked: true })
    const { value } = await mammoth.convertToHtml({ buffer: Buffer.from(bytes) })
    expect(value).toBe('<p>novo</p>')
    expect((await readRevisionMarks(new Uint8Array(40))).checked).toBe(false)
  })

  it('pamti zadnji izvoz na uređaju', () => {
    const data = new Map<string, string>()
    const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value) } }
    expect(readExport(storage, 'p')).toBeNull()
    expect(rememberExport(storage, paper())).toBe(true)
    expect(readExport(storage, 'p')?.sections[0].title).toBe('Uvod')
    expect(rememberExport({ ...storage, setItem: () => { throw new Error('quota') } }, paper())).toBe(false)
  })
})
