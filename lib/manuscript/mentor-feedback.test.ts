// @vitest-environment jsdom
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'

import { anchorStatus, feedbackToTasks, mentorFixInstruction, locateFeedback, parseDocxComments, parseFeedbackText, readMentorTasks, FeedbackImportError } from './mentor-feedback'
import type { ManuscriptV1, TiptapNode } from './types'

const para = (text: string): TiptapNode => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const section = (id: string, title: string, order: number, text: string, kind: 'frontmatter' | 'chapter' | 'conclusion' | 'references' = 'chapter') =>
  ({ id, title, kind, order, status: 'draft' as const, updatedAt: '', content: { type: 'doc', content: [para(text)] } })
const work: Pick<ManuscriptV1, 'sections'> = {
  sections: [
    section('u', 'Uvod', 0, 'Rad istražuje obvezno glasanje u Europi.', 'frontmatter'),
    section('t', 'Teorijski okvir', 1, 'Racionalni izbor objašnjava odaziv birača.'),
    section('a', 'Analiza podataka', 2, 'Odaziv je u Belgiji stabilno visok.'),
    section('z', 'Zaključak', 3, 'Obvezno glasanje povećava odaziv.', 'conclusion'),
  ],
}

describe('mentorov e-mail u primjedbe', () => {
  it('numerirane primjedbe, nastavak retka, bez pozdrava, potpisa i citata', () => {
    const items = parseFeedbackText(`Poštovani Daniele,\n\nevo mojih komentara:\n1. Uvod treba jasniju tezu i istraživačko pitanje.\n2. U poglavlju 2 nedostaje Downs,\n   svakako ga dodajte.\n- Zaključak ponavlja uvod.\n\nLijep pozdrav,\nprof. Horvat\n> stara poruka`)
    expect(items).toEqual(['Uvod treba jasniju tezu i istraživačko pitanje.', 'U poglavlju 2 nedostaje Downs, svakako ga dodajte.', 'Zaključak ponavlja uvod.'])
  })

  it('bez oznaka: jedan odlomak je jedna primjedba; prekratko ispada', () => {
    expect(parseFeedbackText('Bok,\nMetodologija je preopćenita.\n\nok\n\nLiteratura nije po APA stilu.\r\n')).toEqual(['Metodologija je preopćenita.', 'Literatura nije po APA stilu.'])
  })
})

describe('poglavlje primjedbe', () => {
  it('po broju poglavlja, po naslovu, a bez traga ostaje bez poglavlja', () => {
    expect(locateFeedback(work, { text: 'U poglavlju 2 nedostaje Downs.' })).toBe('t')
    expect(locateFeedback(work, { text: 'Zaključak ponavlja uvod.' })).toBe('z')
    expect(locateFeedback(work, { text: 'Analiza podataka je kratka.' })).toBe('a')
    expect(locateFeedback(work, { text: 'Pazite na interpunkciju.' })).toBeUndefined()
  })

  it('tekst iz Worda ima prednost pred naslovom u primjedbi', () => {
    expect(locateFeedback(work, { text: 'Kao u uvodu, ovo treba izvor.', anchor: 'stabilno visok' })).toBe('a')
  })
})

describe('zadaci iz primjedbi', () => {
  it('preskače već postojeću primjedbu i pamti tekst iz Worda', () => {
    const tasks = feedbackToTasks(work, [{ text: 'Zaključak ponavlja uvod.', origin: 'tekst' }, { text: 'Treba izvor.', anchor: 'stabilno visok', author: 'Horvat', origin: 'word' }], [{ id: 'x', text: 'zaključak ponavlja uvod.', done: false }], 1)
    expect(tasks).toEqual([{ id: 'mentor-1-1', text: 'Treba izvor.', done: false, origin: 'word', sectionId: 'a', anchor: 'stabilno visok', author: 'Horvat' }])
  })

  it('stanje teksta ispod komentara: izmijenjeno kad ga više nema', () => {
    expect(anchorStatus(work, { anchor: 'stabilno visok' })).toBe('nepromijenjeno')
    expect(anchorStatus(work, { anchor: 'nekad je bilo ovako' })).toBe('izmijenjeno')
    expect(anchorStatus(work, {})).toBeNull()
  })

  it('čitanje iz pohrane zadržava stare zadatke i odbacuje neispravne', () => {
    expect(readMentorTasks([{ id: 'a', text: 'Stari zadatak', done: true, sectionId: 'u' }, { id: 1, text: 'x' }, null, { id: 'b', text: 'Novi', done: false, origin: 'nepoznato', anchor: '' }]))
      .toEqual([{ id: 'a', text: 'Stari zadatak', done: true, sectionId: 'u' }, { id: 'b', text: 'Novi', done: false }])
    expect(readMentorTasks('x')).toEqual([])
  })
})

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
async function docx(files: Record<string, string>): Promise<Uint8Array> {
  const zip = new JSZip()
  for (const [name, content] of Object.entries(files)) zip.file(name, content)
  return zip.generateAsync({ type: 'uint8array' })
}

describe('komentari iz Worda', () => {
  it('čita autora, tekst komentara i tekst rada na koji se odnosi', async () => {
    const data = await docx({
      'word/document.xml': `<w:document ${W}><w:body><w:p><w:r><w:t>Odaziv je u Belgiji </w:t></w:r><w:commentRangeStart w:id="0"/><w:r><w:t>stabilno</w:t></w:r></w:p><w:p><w:r><w:t>visok</w:t></w:r><w:commentRangeEnd w:id="0"/></w:p></w:body></w:document>`,
      'word/comments.xml': `<w:comments ${W}><w:comment w:id="0" w:author="Ana Horvat"><w:p><w:r><w:t>Navedite izvor</w:t></w:r><w:r><w:tab/><w:t>za ovu tvrdnju.</w:t></w:r></w:p></w:comment><w:comment w:id="1" w:author="Ana Horvat"><w:p/></w:comment></w:comments>`,
    })
    expect(await parseDocxComments(data)).toEqual([{ text: 'Navedite izvor za ovu tvrdnju.', origin: 'word', anchor: 'stabilno visok', author: 'Ana Horvat' }])
  })

  it('dokument bez komentara daje prazno, a datoteka koja nije .docx grešku', async () => {
    expect(await parseDocxComments(await docx({ 'word/document.xml': `<w:document ${W}><w:body/></w:document>` }))).toEqual([])
    await expect(parseDocxComments(new TextEncoder().encode('nije zip'))).rejects.toBeInstanceOf(FeedbackImportError)
  })
})

describe('uputa za izmjenu po primjedbi', () => {
  it('navodi primjedbu, dio rada i ograničava izmjenu na primjedbu', () => {
    expect(mentorFixInstruction({ text: 'Navedite izvor.', anchor: 'stabilno visok' })).toBe('Mentorova primjedba: "Navedite izvor.". Odnosi se na dio: "stabilno visok". Promijeni samo ono što primjedba traži, ostatak teksta ostavi kako jest.')
    expect(mentorFixInstruction({ text: 'Uvod treba tezu.' })).toBe('Mentorova primjedba: "Uvod treba tezu.". Promijeni samo ono što primjedba traži, ostatak teksta ostavi kako jest.')
  })
})
