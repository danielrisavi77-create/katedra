// @vitest-environment jsdom
import { Document, Packer, Paragraph } from 'docx'
import JSZip from 'jszip'
import mammoth from 'mammoth'
import { describe, expect, it, vi } from 'vitest'

import { ingestDocx } from '../evidence/ingest'
import { importDocxFile } from '../manuscript/docx-import-client'
import { parseDocxComments } from '../manuscript/mentor-feedback'
import { runInTerminableWorker } from '../materials/isolated-worker'
import { acceptTrackedMoves, trackedChangesNote } from './tracked-changes.mjs'

// Preglednik mammothu daje `arrayBuffer`; Node inačica u testu prima samo `buffer`.
vi.mock('mammoth', async (load) => {
  const real = (await load<{ default: typeof import('mammoth') }>()).default
  const input = (value: { arrayBuffer?: ArrayBuffer; buffer?: Buffer }) => (value.arrayBuffer ? { buffer: Buffer.from(value.arrayBuffer) } : (value as { buffer: Buffer }))
  return { default: { ...real, convertToHtml: (value: never, options: never) => real.convertToHtml(input(value), options), extractRawText: (value: never) => real.extractRawText(input(value)) } }
})

const MOVED = 'Premješteni odlomak o izlaznosti birača.'
const run = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`
const by = (id: number) => `w:id="${id}" w:author="Mentor" w:date="2026-12-20T00:00:00Z"`
const p = (content: string, mark = '') => `<w:p>${mark ? `<w:pPr><w:rPr>${mark}</w:rPr></w:pPr>` : ''}${content}</w:p>`
/** Zapis kakav radi Word: odlomak premješten s početka na kraj, uz jedno umetanje i jedno brisanje. */
const TRACKED = [
  p(`<w:moveFromRangeStart ${by(1)} w:name="move1"/><w:moveFrom ${by(2)}>${run(MOVED)}</w:moveFrom>`, `<w:moveFrom ${by(3)}/>`),
  '<w:moveFromRangeEnd w:id="1"/>',
  p(`${run('Prvi ostaje')}<w:ins ${by(4)}>${run(' i ovo je umetnuto')}</w:ins><w:del ${by(5)}><w:r><w:delText> a ovo obrisano</w:delText></w:r></w:del>${run('.')}`),
  p(`<w:commentRangeStart w:id="0"/><w:moveToRangeStart ${by(6)} w:name="move1"/><w:moveTo ${by(7)}>${run(MOVED)}</w:moveTo><w:moveToRangeEnd w:id="6"/><w:commentRangeEnd w:id="0"/>`, `<w:moveTo ${by(8)}/>`),
].join('')

async function docxWith(body: string): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph('x')] }] })))
  const xml = await zip.file('word/document.xml')!.async('string')
  zip.file('word/document.xml', xml.replace(/<w:body>[\s\S]*?(<w:sectPr)/, (_all, end: string) => `<w:body>${body}${end}`))
  zip.file('word/comments.xml', `<?xml version="1.0"?><w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:comment ${by(0)}>${p(run('Ovo je bolje na kraju.'))}</w:comment></w:comments>`)
  return zip.generateAsync({ type: 'uint8array' })
}
const rawText = async (data: Uint8Array) => (await mammoth.extractRawText({ buffer: Buffer.from(data) })).value.split('\n').filter(Boolean)
const EXPECTED = ['Prvi ostaje i ovo je umetnuto.', MOVED]
const fileOf = (data: Uint8Array) => ({ name: 'rad.docx', size: data.length, arrayBuffer: async () => data.slice().buffer }) as unknown as File

describe('premješteni tekst uz praćene izmjene', () => {
  it('negativna kontrola: sam mammoth premješteni tekst gubi', async () => {
    expect((await rawText(await docxWith(TRACKED))).join(' ')).not.toContain(MOVED)
  })

  it('ostaje na novom mjestu i samo jednom, a pogled se navodi', async () => {
    const original = await docxWith(TRACKED)
    const copy = original.slice()
    const { data, marks } = await acceptTrackedMoves(original)
    expect(await rawText(data as Uint8Array)).toEqual(EXPECTED)
    expect(marks).toEqual({ insertions: 1, deletions: 1, moves: 1, checked: true })
    expect(trackedChangesNote(marks)).toContain('premještanja: 1')
    expect(original).toEqual(copy)
  })

  it('isto vrijedi za uvoz rada, građu izvora i mentorove komentare', async () => {
    const data = await docxWith(TRACKED)
    const imported = await importDocxFile(fileOf(data))
    if (imported.ok === false) throw new Error(imported.reason)
    expect(imported.text.split(MOVED)).toHaveLength(2)
    expect(imported.text).not.toContain('obrisano')
    expect(imported.notes.join(' ')).toContain('praćene izmjene')
    const evidence = await ingestDocx('s', 'izvor.docx', data.slice().buffer as ArrayBuffer)
    expect(evidence.passages.map((passage) => passage.text).join(' ').split(MOVED)).toHaveLength(2)
    expect((await parseDocxComments(data))[0].anchor).toBe(MOVED)
  })

  it('građa za razgovor (worker) nosi premješteni tekst i upozorenje', async () => {
    const buffer = Buffer.from(await docxWith(TRACKED))
    const result = await runInTerminableWorker<{ text: string; messages: string[] }>({ kind: 'docx', buffer }, { timeoutMs: 20_000 })
    expect(result.text.split(MOVED)).toHaveLength(2)
    expect(result.messages[0]).toContain('praćene izmjene')
  }, 30_000)

  it('mnogo nezatvorenih oznaka premještanja ne zauzima nit', async () => {
    const hostile = await docxWith('<w:moveTo '.repeat(200_000))
    const started = performance.now()
    const { marks } = await acceptTrackedMoves(hostile)
    expect(marks.moves).toBe(0)
    expect(performance.now() - started).toBeLessThan(5_000)
  }, 60_000)

  it('negativna kontrola: dokument bez izmjena vraća iste bajtove i nema napomene', async () => {
    const clean = await docxWith(p(run('Običan tekst.')))
    const { data, marks } = await acceptTrackedMoves(clean)
    expect(data).toBe(clean)
    expect(trackedChangesNote(marks)).toBeNull()
    const imported = await importDocxFile(fileOf(clean))
    expect(imported.ok && imported.notes).toEqual([])
    expect((await acceptTrackedMoves(new Uint8Array(40))).marks.checked).toBe(false)
  })
})
