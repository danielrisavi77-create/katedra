// @vitest-environment node
// Podaci o izvoru koje je sudac našao netočnima u četiri probna rada (2026-12-24). Djela, imena i DOI-ji u testu su izmišljeni.
import { describe, expect, it } from 'vitest'

import { resolvePaperSpec } from '../writing-engine/paper-spec'
import { crossrefByDois, EDITORS_NOTE, normalizeCrossrefItem } from './connectors/crossref'
import { applyCrossrefRecord, settleSwappedNames } from './crossref-record'
import { discoverSources, mergeCandidates } from './discover'
import { baseCandidate, normalizeAuthor, registryPages, suspectAuthor, withoutChapterNumber } from './normalize'
import { testClient } from './testing'
import { candidateToManuscriptSource, type SourceAuthor, type SourceCandidate } from './types'

const NOW = new Date('2026-12-24T10:00:00Z')
type Item = Parameters<typeof normalizeCrossrefItem>[0]
const record = (item: Partial<Item>): SourceCandidate => normalizeCrossrefItem({ DOI: '10.5555/a', title: ['Naslov rada'], type: 'journal-article', issued: { 'date-parts': [[2020]] }, ...item }, NOW)!
const own = (over: Partial<SourceCandidate>): SourceCandidate => baseCandidate('openalex', 'W1', NOW, { title: 'Naslov rada', doi: '10.5555/a', type: 'article', year: 2020, ...over })
const names = (c: Pick<SourceCandidate, 'authors'>) => c.authors.map((a) => (a.given ? `${a.family}, ${a.given}` : a.family))
const applied = (c: SourceCandidate, r: SourceCandidate) => { applyCrossrefRecord(c, r); return c }
const person = (family: string, given = ''): SourceAuthor => ({ family, given })

describe('godina članka', () => {
  it('vrijedi godina tiskanog sveska, a ne ranije mrežne objave', () => {
    const print = { issued: { 'date-parts': [[2015, 7]] }, 'published-print': { 'date-parts': [[2016, 8]] }, volume: '20' }
    expect(record(print).year).toBe(2016)
    expect(applied(own({ year: 2015 }), record(print)).year).toBe(2016)
    // Negativna kontrola: bez tiskanog datuma ostaje mrežni, a knjiga zadržava godinu objave.
    expect(record({ issued: { 'date-parts': [[2015]] } })).toMatchObject({ year: 2015, onlineYear: true })
    expect(record({ ...print, type: 'book' }).year).toBe(2015)
  })

  it('stari broj naknadno postavljen na mrežu: ostaje ranija godina, a student dobiva napomenu', () => {
    const c = applied(own({ year: 1998, volume: '37' }), record({ issued: { 'date-parts': [[2018]] }, volume: '37' }))
    expect(c.year).toBe(1998)
    expect(c.registryNote).toBe('Registri navode različitu godinu objave (1998. i 2018.): provjeri je na samom članku.')
    // Negativne kontrole: svezak koji je i sam godina potvrđuje mrežni datum; razlika od godinu dana ne stvara napomenu.
    expect(applied(own({ year: 2014 }), record({ issued: { 'date-parts': [[2019]] }, volume: '2019' }))).toMatchObject({ year: 2019 })
    const near = applied(own({ year: 2020 }), record({ issued: { 'date-parts': [[2021]] } }))
    expect(near.year).toBe(2020)
    expect(near.registryNote).toBeUndefined()
  })

  it('popis upita Crossrefu traži tiskani datum', async () => {
    const log: Array<{ url: string; headers: Record<string, string> }> = []
    await crossrefByDois(testClient([{ match: 'crossref', body: { message: { items: [] } } }], {}, log), ['10.5555/a'], {}, NOW)
    expect(decodeURIComponent(log[0].url)).toContain('published-print')
  })
})

describe('autori prema izdavaču', () => {
  it('urednici zbornika zamjenjuju pisce poglavlja koje je registar naveo kao autore knjige', () => {
    const c = applied(own({ type: 'book', authors: [person('Lunde', 'Kari'), person('Moen', 'Ola')] }), record({ type: 'edited-book', editor: [{ family: 'Perić', given: 'Iva' }, { family: 'Lang', given: 'Otto' }] }))
    expect(names(c)).toEqual(['Perić, Iva', 'Lang, Otto'])
    expect(c.registryNote).toBe(EDITORS_NOTE)
    // Negativna kontrola: knjiga s autorom nije zbornik.
    const book = applied(own({ type: 'book', authors: [person('Lunde', 'Kari')] }), record({ type: 'book', author: [{ family: 'Lunde', given: 'Kari' }], editor: [{ family: 'Perić', given: 'Iva' }] }))
    expect(names(book)).toEqual(['Lunde, Kari'])
    expect(book.registryNote).toBeUndefined()
  })

  it('poglavlje kojem izdavač navodi samo urednike: autori ostaju, a student zna da ih treba provjeriti', () => {
    const chapter = record({ type: 'book-chapter', editor: [{ family: 'Ruiz Soler', given: 'Elena' }, { family: 'Lang', given: 'Otto' }] })
    const c = applied(own({ type: 'chapter', authors: [person('Lang', 'Otto'), person('Soler', 'Elena Ruiz')] }), chapter)
    expect(c.registryNote).toContain('navodi samo urednike knjige (Elena Ruiz Soler, Otto Lang), a ne autora: provjeri')
    expect(names(c)).toHaveLength(2)
    // Negativna kontrola: autor koji nije među urednicima jest autor poglavlja.
    expect(applied(own({ type: 'chapter', authors: [person('Moen', 'Ola')] }), chapter).registryNote).toBeUndefined()
  })

  it('poglavlje zadržava urednike, nakladnika i mjesto knjige, a urednik smije biti i autor poglavlja', () => {
    const chapter = record({ type: 'book-chapter', title: ['7. Gradovi i otoci'], author: [{ family: 'Lang', given: 'Otto' }], editor: [{ family: 'Lang', given: 'Otto' }, { family: 'Perić', given: 'Iva' }], publisher: 'Izmišljena naklada', 'publisher-location': 'Split' })
    expect(chapter.title).toBe('Gradovi i otoci')
    expect(chapter.editorsOnly).toBeUndefined()
    expect(applied(own({ type: 'chapter', authors: [person('Lang', 'Otto')] }), chapter).registryNote).toBeUndefined()
    expect(candidateToManuscriptSource(chapter)).toMatchObject({ bookEditors: 'Lang, Otto; Perić, Iva', publisher: 'Izmišljena naklada', place: 'Split' })
    // Spajanje s drugim registrom ne gubi podatke, bez obzira na redoslijed.
    const other = own({ type: 'chapter', authors: [person('Lang', 'Otto')] })
    for (const merged of [mergeCandidates(other, chapter), mergeCandidates(chapter, other)]) expect(merged).toMatchObject({ publisher: 'Izmišljena naklada', place: 'Split', bookEditors: [{ family: 'Lang' }, { family: 'Perić' }] })
  })

  it('samo se redni broj poglavlja skida s naslova, a datum i stoljeće ostaju', () => {
    expect(withoutChapterNumber('10. Otoci')).toBe('Otoci')
    for (const title of ['10. travnja 1941.', '20. stoljeće na otoku', '1984. Roman i politika', '3D modeli']) expect(withoutChapterNumber(title)).toBe(title)
    expect(own({ type: 'article', title: '10. Otoci' }).title).toBe('10. Otoci')
  })

  it('prezime i popis autora vrijede kako ih navodi izdavač, a bogatije ime ostaje', () => {
    expect(names(applied(own({ authors: [person('Meilin', 'Zhu'), person('Petrov', 'Ana')] }), record({ author: [{ family: 'Zhu', given: 'Meilin' }, { family: 'Petrov', given: 'A' }] })))).toEqual(['Zhu, Meilin', 'Petrov, Ana'])
    expect(names(applied(own({ authors: [person('Berg', 'Nils'), person('Dahl', 'Ida')] }), record({ author: [{ family: 'Berg', given: 'Nils' }, { family: 'Holm', given: 'Lars' }] })))).toEqual(['Berg, Nils', 'Holm, Lars'])
    // Negativne kontrole: kraći popis izdavača nije ispravak, a stranica samog časopisa ima prednost.
    expect(names(applied(own({ authors: [person('Berg', 'Nils'), person('Dahl', 'Ida')] }), record({ author: [{ family: 'Berg', given: 'Nils' }] })))).toEqual(['Berg, Nils', 'Dahl, Ida'])
    expect(names(applied({ ...own({ authors: [person('Čop', 'Iva')] }), provider: ['hrcak'] }, record({ author: [{ family: 'Kos', given: 'Iva' }] })))).toEqual(['Čop, Iva'])
    expect(names(applied(own({ authors: [person('Čop', 'Iva')] }), record({ author: [{ family: 'Cop', given: 'Iva' }] })))).toEqual(['Čop, Iva'])
  })

  it('zamijenjeno ime ispravlja se samo kad ga ostali izvori barem dvaput navode obrnuto', () => {
    const list = (...votes: string[][]) => { const all = [own({ authors: [person('Torsten', 'Keller')] }), ...votes.map(([family, given]) => own({ authors: [person(family, given)] }))]; settleSwappedNames(all); return names(all[0]) }
    expect(list(['Keller', 'Torsten'], ['Keller', 'Torsten M.'])).toEqual(['Keller, Torsten'])
    expect(list(['Keller', 'Torsten'])).toEqual(['Torsten, Keller'])
    expect(list(['Keller', 'Torsten'], ['Keller', 'Torsten'], ['Torsten', 'Keller'])).toEqual(['Torsten, Keller'])
  })
})

describe('sitna polja registra', () => {
  it('ime bez slova otpada, ime od dva slova nije inicijal, a slova izvan latinice traže provjeru', () => {
    expect(normalizeAuthor(person('Sutrisno', '.'))).toEqual(person('Sutrisno'))
    expect(normalizeAuthor(person('Sutrisno', 'B.'))).toEqual(person('Sutrisno', 'B.'))
    expect(normalizeAuthor(person('WANG', 'LI'))).toEqual(person('Wang', 'Li'))
    expect(suspectAuthor(person('Παππά', 'Ελένη'))).toBe('ime nije zapisano latinicom')
    expect(suspectAuthor(person('Šnajdər', 'Łucja'))).toBeNull()
  })

  it('stranice s oznakom dijela ostaju, a opisni tekst nije stranica', () => {
    expect(registryPages('9WL', '12WL')).toBe('9WL-12WL')
    expect(registryPages('12', '34')).toBe('12-34')
    expect(registryPages('Article 12', null)).toBeNull()
  })
})

describe('cijela pretraga', () => {
  const topic = 'Odnos akademske prokrastinacije i samoregulacije učenja studenata.'
  const rq = 'Kakav je odnos između samoregulacije učenja i akademske prokrastinacije?'
  const work = { id: 'https://openalex.org/W1', doi: 'https://doi.org/10.5555/apr', title: 'Academic procrastination and self-regulated learning in students', type: 'article', publication_year: 2015, cited_by_count: 40, language: 'en', primary_location: { source: { display_name: 'Izmišljeni časopis', type: 'journal' } }, biblio: { volume: '20', issue: '3', first_page: '269', last_page: '288' }, authorships: [{ author: { display_name: 'Zhu Meilin' } }] }
  const item = { DOI: '10.5555/apr', title: [work.title], type: 'journal-article', author: [{ family: 'Zhu', given: 'Meilin' }], issued: { 'date-parts': [[2015]] }, 'published-print': { 'date-parts': [[2016]] }, volume: '20', issue: '3', page: '269-288' }
  const run = async (items: object[]) => {
    const http = testClient([
      { match: /crossref\.org\/works\?filter=doi/, body: { message: { items } } },
      { match: /openalex\.org\/works\?search=/, body: { results: [work] } },
      { match: '', body: { results: [], message: { items: [] }, esearchresult: { idlist: [] } } },
    ])
    const res = await discoverSources({ spec: resolvePaperSpec({ discipline: 'drustvene', workType: 'd', topic, researchQuestion: rq }), topic, researchQuestion: rq, proposedConcepts: [{ hr: 'akademska prokrastinacija', en: 'academic procrastination', strong: true }, { hr: 'samoregulacija učenja', en: 'self-regulated learning', strong: true }], http, env: {}, now: NOW, classics: false })
    return { source: [...res.candidates, ...res.maybe, ...res.reserve].find((c) => c.doi === '10.5555/apr')!, warnings: res.warnings }
  }

  it('i potpun zapis provjerava se kod izdavača: godina sveska i prezime ulaze u izvor rada', async () => {
    const { source } = await run([item])
    expect(candidateToManuscriptSource(source)).toMatchObject({ year: '2016', authors: 'Zhu, Meilin', volume: '20', pages: '269-288' })
    expect(source).not.toHaveProperty('onlineYear')
    // Negativna kontrola: bez zapisa izdavača sve ostaje kako jest i nema upozorenja, jer podaci za popis postoje.
    const without = await run([])
    expect(without.source.year).toBe(2015)
    expect(without.warnings.join(' ')).not.toContain('nisu provjereni u Crossrefu')
  })
})
