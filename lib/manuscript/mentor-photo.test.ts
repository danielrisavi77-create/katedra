import { describe, expect, it } from 'vitest'

import { JPEG_WITH_GPS } from './__fixtures__/jpeg'
import { cleanJpeg } from './jpeg'
import { feedbackToTasks, mentorFixInstruction, readMentorTasks } from './mentor-feedback'
import { isPreselected, isUnread, manuscriptForPhoto, MentorPhotoError, parsePhotoRemarks, remarkToFeedback, UNREADABLE, WORDLESS } from './mentor-photo'
import { documentText, plainTextDocument } from './model'
import type { ManuscriptV1 } from './types'

const section = (id: string, title: string, text: string, order: number) => ({ id, title, kind: 'chapter' as const, order, status: 'draft' as const, updatedAt: '', content: plainTextDocument(text) })
const manuscript = { sections: [section('u', '1. Uvod', 'Rad polazi od teze o povjerenju.', 0), section('m', '2. Metoda', 'Uzorak čine dvije skupine ispitanika.', 1)] }
const answer = (primjedbe: unknown[], extra = {}) => JSON.stringify({ primjedbe, ima_jos: false, ...extra })
const one = (row: Record<string, unknown>) => parsePhotoRemarks(answer([row]), manuscript).remarks[0]

describe('cleanJpeg', () => {
  const raw = Buffer.from(JPEG_WITH_GPS, 'base64')
  it('miče EXIF s lokacijom i komentar, a sliku ostavlja čitljivom i jednakih dimenzija', () => {
    // Kontrola: polazna datoteka stvarno nosi podatke koje čistimo.
    expect(raw.includes('KAMERA-TEST') && raw.includes('Exif') && raw.includes('TAJNI-KOMENTAR')).toBe(true)
    const clean = cleanJpeg(raw)!
    const out = Buffer.from(clean.bytes)
    expect([clean.width, clean.height]).toEqual([64, 48])
    for (const secret of ['KAMERA-TEST', 'Exif', 'TAJNI-KOMENTAR']) expect(out.includes(secret)).toBe(false)
    expect(out.subarray(-2)).toEqual(Buffer.from([0xff, 0xd9]))
    expect(cleanJpeg(clean.bytes)!.bytes).toEqual(clean.bytes)
  })
  it('odbacuje sve iza kraja slike', () => {
    expect(Buffer.from(cleanJpeg(Buffer.concat([raw, Buffer.from('SKRIVENI-PRILOG')]))!.bytes).includes('SKRIVENI-PRILOG')).toBe(false)
  })
  it.each([['prekinut JPEG', raw.subarray(0, -2)], ['PNG', Buffer.from('89504e470d0a1a0a0000', 'hex')], ['prazno', Buffer.alloc(0)], ['samo početak i kraj', Buffer.from('ffd8ffd9', 'hex')]])('odbija: %s', (_label, bytes) => {
    expect(cleanJpeg(bytes)).toBeNull()
  })
})

describe('parsePhotoRemarks', () => {
  it('čuva doslovan tekst i nalazi dio rada po tiskanom tekstu ispred oznake modela', () => {
    expect(one({ tekst: 'Kolko njih??', uz_tekst: 'dvije skupine ispitanika', dio: 'P1', zadatak: 'Navedi veličinu uzorka.', sigurnost: 'visoka' }))
      .toEqual({ text: 'Kolko njih??', printed: 'dvije skupine ispitanika', sectionId: 'm', suggestion: 'Navedi veličinu uzorka.', confidence: 'visoka' })
  })
  it('oznaka dijela vrijedi samo kad postoji; nejasno ostaje bez dijela', () => {
    expect(one({ tekst: 'Izvor!', dio: 'P2' }).sectionId).toBe('m')
    expect(one({ tekst: 'Izvor!', dio: 'P9' }).sectionId).toBe('')
    expect(one({ tekst: 'Izvor!', dio: 'm' }).sectionId).toBe('')
  })
  it('nečitko: briše predloženi zadatak i sigurnost ma što model tvrdio', () => {
    const remark = one({ tekst: 'Dodaj (nečitko) iz 2019.', zadatak: 'Dodaj izvor Horvat iz 2019.', sigurnost: 'visoka' })
    expect(remark).toMatchObject({ text: `Dodaj ${UNREADABLE} iz 2019.`, suggestion: '', confidence: 'niska' })
    expect(isPreselected(remark)).toBe(false)
    expect(isUnread(remark.text)).toBe(false)
    expect(isUnread(one({ tekst: 'necitko' }).text)).toBe(true)
    // Kontrola: ista primjedba bez nečitkog dijela zadržava oboje.
    expect(one({ tekst: 'Dodaj izvor.', zadatak: 'Dodaj izvor.', sigurnost: 'visoka' })).toMatchObject({ suggestion: 'Dodaj izvor.', confidence: 'visoka' })
  })
  it('nepoznata sigurnost je niska, a oznaka bez riječi nema zadatka', () => {
    expect(one({ tekst: 'Izvor!', sigurnost: '100 %' }).confidence).toBe('niska')
    expect(one({ tekst: WORDLESS, zadatak: 'Preformuliraj.', sigurnost: 'visoka' }).suggestion).toBe('')
    expect(isUnread('?')).toBe(false)
  })
  it('prekinut ili tuđi odgovor je greška, a prazan popis nije', () => {
    expect(() => parsePhotoRemarks('{"primjedbe":[{"tekst":"Izv', manuscript)).toThrow(MentorPhotoError)
    expect(() => parsePhotoRemarks('Ne mogu pročitati sliku.', manuscript)).toThrow(MentorPhotoError)
    expect(parsePhotoRemarks('```json\n{"primjedbe":[]}\n```', manuscript)).toEqual({ remarks: [], more: false })
  })
  it('višak iznad granice se javlja, ne nestaje tiho', () => {
    const result = parsePhotoRemarks(answer(Array.from({ length: 31 }, (_, index) => ({ tekst: `Primjedba ${index}` }))), manuscript)
    expect([result.remarks.length, result.more]).toEqual([30, true])
  })
})

describe('primjedba sa slike u postojećem popisu', () => {
  const remark = one({ tekst: 'Izvor!', uz_tekst: 'teze o povjerenju', zadatak: 'Dodaj izvor uz tezu.', sigurnost: 'visoka' })
  it('nosi mjesto i zadatak, preživljava pohranu i ulazi u pripremu izmjene', () => {
    const [task] = readMentorTasks(JSON.parse(JSON.stringify(feedbackToTasks(manuscript, [remarkToFeedback(remark, manuscript)], []))))
    expect(task).toMatchObject({ text: 'Izvor!', origin: 'slika', sectionId: 'u', anchor: 'teze o povjerenju', suggestion: 'Dodaj izvor uz tezu.' })
    expect(mentorFixInstruction(task)).toContain('Mentorova primjedba: "Izvor!". Zadatak: "Dodaj izvor uz tezu.".')
  })
  it('sidro kojeg nema u rukopisu se ne sprema, a poglavlje koje je student maknuo se ne vraća', () => {
    const item = remarkToFeedback({ ...remark, text: 'Uvod je kratak', printed: 'krivo pročitan tekst', sectionId: '' }, manuscript)
    expect(item.anchor).toBeUndefined()
    expect(feedbackToTasks(manuscript, [item], [])[0].sectionId).toBeUndefined()
    // Kontrola: bez studentove odluke isti tekst nalazi poglavlje.
    expect(feedbackToTasks(manuscript, [{ text: 'Uvod je kratak', origin: 'tekst' }], [])[0].sectionId).toBe('u')
  })
  it('ista kratka primjedba na dva mjesta su dva zadatka, na istom mjestu jedan', () => {
    const first = remarkToFeedback(remark, manuscript)
    const tasks = feedbackToTasks(manuscript, [first, { ...first, sectionId: 'm', anchor: 'dvije skupine' }, first], [])
    expect(tasks).toHaveLength(2)
    expect(feedbackToTasks(manuscript, [first], tasks)).toHaveLength(0)
  })
})

it('uz sliku ne idu tekst rada, izvori ni podaci o osobama', () => {
  const full = { projectId: 'p', title: 'Naslov', ...manuscript, sources: [{ id: 's' }], meta: { mentor: 'Ana Horvat' } } as unknown as ManuscriptV1
  const sent = manuscriptForPhoto(full)
  expect([sent.sources, sent.meta, sent.sections.map((item) => documentText(item.content))]).toEqual([[], {}, ['', '']])
  expect(sent.sections.map((item) => item.title)).toEqual(['1. Uvod', '2. Metoda'])
})
