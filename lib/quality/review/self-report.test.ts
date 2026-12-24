// Što rad kaže o sebi prema citatima i tekstu izvora na uređaju. Svi radovi, autori i brojevi su izmišljeni.
import { describe, expect, it } from 'vitest'

import type { EvidenceSourceRecord } from '../../evidence/types'
import { createManuscript, plainTextDocument } from '../../manuscript/model'
import type { ManuscriptSourceV1, ManuscriptV1 } from '../../manuscript/types'
import { reviewPaper } from './index'
import { textReviewInputOf } from './manuscript'
import { croatianCount } from './self-report'

const source = (author: string, year: string, over: Partial<ManuscriptSourceV1> = {}): ManuscriptSourceV1 => ({ id: author.toLowerCase(), title: `Rad autora ${author}`, authors: `${author}, Ana`, year, type: 'article', abstract: 'Sažetak rada o navikama.', verified: true, ...over })
const SOURCES = [source('Kos', '2014'), source('Berg', '2018'), source('Lang', '2021', { type: 'thesis' }), source('Neman', '1999', { type: 'book' })]
const record = (sourceId: string): EvidenceSourceRecord => ({ sourceId, fileName: 'x.pdf', pageCount: 1, pageKind: 'none', hints: {}, textChars: 4, ingestedAt: '2026-01-01', passages: [{ id: 'p', sourceId, pageLabel: null, pageKind: 'none', passage: 1, text: 'Tekst.', charStart: 0, charEnd: 6 }] })
const CITING = 'Navike se mijenjaju (Kos, 2014). Drugi to potvrđuju (Berg, 2018; Lang, 2021).'
const paper = (intro: string, body = CITING, sources = SOURCES): ManuscriptV1 => ({
  ...createManuscript({ projectId: 'p', workType: 'z' }), sources,
  sections: [['Uvod', intro], ['Pregled nalaza', body]].map(([title, text], order) => ({ id: `s${order}`, title, order, status: 'draft' as const, updatedAt: '', kind: 'chapter' as const, content: plainTextDocument(text) })),
})
const lens = (manuscript: ManuscriptV1, records: EvidenceSourceRecord[] | null = SOURCES.map(({ id }) => record(id))) => reviewPaper(textReviewInputOf(manuscript, [], records)).lenses.find((item) => item.id === 'opis')!
const codes = (...args: Parameters<typeof lens>) => lens(...args).issues.map((issue) => issue.code)

describe('broj, vrste i razdoblje izvora', () => {
  it('broj cijele knjižnice umjesto citiranih izvora je nalaz s točnim podacima', () => {
    const { issues } = lens(paper('Građu čine četiri izvora objavljena od 1999. do 2021. godine, među kojima je jedna knjiga.'), [record('kos')])
    expect(issues[0]).toMatchObject({ code: 'opis:broj-izvora', priority: 'visok', places: [{ section: 'Uvod', paragraph: 1 }] })
    expect(issues[0].advice).toContain('Tekst citira 3 izvora (članci: 2, ocjenski radovi: 1), objavljenih od 2014. do 2021. Puni tekst na ovom uređaju ima 1.')
    for (const text of ['Rad se temelji na 12 izvora.', 'Građu čine tri izvora, od toga dvije knjige.', 'Građu čine radovi objavljeni od 1991. do 2021. godine.', 'Puni tekst pročitan je za dva izvora.']) expect(codes(paper(text)), text).toEqual(['opis:broj-izvora'])
  })

  it('negativna kontrola: točan opis, tuđi broj i broj koji nije o građi nisu nalaz', () => {
    for (const text of [
      'Građu čine tri izvora objavljena od 2014. do 2021. godine, među kojima su dva članka i jedan ocjenski rad. Puni tekst pročitan je za sva tri izvora.',
      'Građu čine izvori o navikama, objavljeni većinom nakon 2011. godine.',
      'Kad se razilaze dva izvora, razlika se bilježi kao proturječje u građi.',
      'Slaganje dvaju izvora podupire tu tvrdnju. U popisu literature izvori idu abecedno.',
      'Pregled je obuhvatio 17 članaka (Kos, 2014).',
    ]) expect(codes(paper(text)), text).toEqual([])
  })

  it('hrvatski brojevi riječima', () => {
    expect(['30', 'osam', 'dvadeset i dva', 'trideset', 'mnogo'].map(croatianCount)).toEqual([30, 8, 22, 30, null])
  })
})

describe('što je doista pročitano', () => {
  const unopened = SOURCES.map((item) => (item.id === 'berg' ? { ...item, abstract: undefined } : item))
  it('rad kaže da izostavlja izvore koje nije mogao otvoriti, a citira takav', () => {
    const text = 'Građu čine radovi o navikama. Izostavljeni su izvori koji se nisu mogli otvoriti i provjeriti. Dio je pročitan samo kao sažetak.'
    expect(lens(paper(text, CITING, unopened), [record('kos')]).issues).toMatchObject([{ code: 'opis:odabir', advice: expect.stringContaining('Berg, 2018') }])
    // Negativna kontrola: svaki citirani izvor ima barem sažetak.
    expect(codes(paper(text), [record('kos')])).toEqual([])
  })

  it('"svi izvori u cijelosti" i prešućen sažetak traže provjeru; priznata granica ne', () => {
    expect(codes(paper('Građu čine radovi o navikama. Svi izvori pročitani su u punom tekstu.'), [record('kos')])).toEqual(['opis:puni-tekst'])
    expect(codes(paper('Građu čine radovi o navikama.'), [record('kos')])).toEqual(['opis:sazeci'])
    expect(codes(paper('Građu čine radovi o navikama, dijelom pročitani samo preko sažetaka.'), [record('kos')])).toEqual([])
    expect(codes(paper('Građu čine radovi o navikama.'))).toEqual([])
  })

  it('rečenica o drugoj građi ili drugom temelju ne opisuje izvore ovoga rada', () => {
    for (const text of ['Određenje navike temelji se na promatranju ponašanja.', 'Na pročelju je vidljiva i građa zida od kamena.', 'Moj terenski rad se ne oslanja samo na izvore.', 'Učenje se oslanja na ranija istraživanja (Kos, 2014).']) expect(codes(paper(text), [record('kos')]), text).toEqual([])
    // Negativna kontrola: isti glagol o ovom radu.
    for (const text of ['Rad se temelji na relevantnoj literaturi.', 'Ovaj se rad oslanja na domaće izvore.', 'Na člancima i knjigama temelji se ovaj rad.']) expect(codes(paper(text), [record('kos')]), text).toEqual(['opis:sazeci'])
  })

  it('uređaj bez teksta izvora ne tvrdi da izvori nisu pročitani', () => {
    for (const records of [null, []]) {
      const result = lens(paper('Građu čine radovi o navikama. Nijedno istraživanje nije ispitalo san.'), records)
      expect(result.issues).toEqual([])
      expect(result.note).toContain('nije provjereno što je pročitano u cijelosti')
    }
  })
})

describe('"nijedno istraživanje" uz izvore poznate iz sažetka', () => {
  const run = (text: string, records = [record('kos'), record('neman')]) => codes(paper('Dio radova pročitan je samo kao sažetak.', `${CITING}\n\n${text}`), records)
  it('pita za puni tekst baš tih izvora', () => {
    for (const text of [
      'Ni u jednom od tih istraživanja nije ispitano mijenja li san tu vezu (Berg, 2018; Kos, 2014).',
      'Za učenike odgovora nema, jer ga nijedno istraživanje iz građe nije mjerilo.',
      'O snu govore dva istraživanja (Berg, 2018; Lang, 2021). Ni u jednom nije uspoređena jačina te veze.',
      'Nijedan od pregleda tu vezu nije ispitivao (Berg, 2018).',
    ]) expect(run(text), text).toEqual(['opis:nijedno'])
    const { issues } = lens(paper('Dio radova pročitan je samo kao sažetak.', 'Nijedno od dvaju istraživanja nije mjerilo san (Berg, 2018; Kos, 2014).'), [record('kos')])
    expect(issues[0].advice).toContain('samo kao sažetak ili zapis: Berg, 2018.')
  })

  it('negativna kontrola: puni tekst, već ograničena tvrdnja i "nijedan" koji nije o istraživanjima', () => {
    expect(run('Nijedno istraživanje nije mjerilo san.', SOURCES.map(({ id }) => record(id)))).toEqual([])
    for (const text of [
      'Nijedan od tih radova, prema dostupnim sažecima, nije ispitao san (Berg, 2018).',
      'Nijedno od dvaju istraživanja nije mjerilo san (Kos, 2014).',
      'Nijedno od dvaju istraživanja nije mijenjalo san (Kos, 2014; Neman, 1999), što vrijedi i drugdje (Berg, 2018).',
      'Tako radi rad Kos (2014). Nijedno od njih nije mjerilo san u tim ispitivanjima.',
      'Nijedan čimbenik sam ne objašnjava navike (Berg, 2018).',
      'Nijedno istraživanje nije savršeno, pa tako ni ovo.',
      'Nijedna od tih odredaba ne pokazuje iznos (Berg, 2018).',
      'Usklađivanje nije provedeno ni u jednom trenutku (Berg, 2018).',
    ]) expect(run(text), text).toEqual([])
  })
})

describe('prikaz kojeg nema', () => {
  it('najavljena shema bez sheme je nalaz s mjestom; bez najave nema nalaza', () => {
    expect(lens(paper('Shema 1 prikazuje korake.')).issues).toMatchObject([{ code: 'opis:prikaz', question: 'Gdje je Shema 1?', places: [{ section: 'Uvod', paragraph: 1 }] }])
    expect(codes(paper('Koraci su opisani redom.'))).toEqual([])
  })

  it('natpis bez slike je granica uvoza, a ne propust: blaže pitanje s rasponom', () => {
    const { issues } = lens(paper('Slika 2 prikazuje trg.\n\nSlika 1. Luka\n\nSlika 2. Trg\n\nSlika 3: Most'))
    expect(issues).toMatchObject([{ code: 'opis:natpis', priority: 'srednji', places: [{ section: 'Uvod' }, { section: 'Uvod' }, { section: 'Uvod' }] }])
    expect(issues[0].advice).toContain('Slika 1 do 3.')
    expect(issues[0].advice).toContain('Slike iz Worda se ne uvoze')
    // Uz slike koje su ostale u Wordu ni slika bez natpisa nije siguran propust; najavljena tablica bez ijednog natpisa tablice jest.
    expect(codes(paper('Slika 1. Luka\n\nVidi sliku 4.'))).toEqual(['opis:natpis'])
    expect(lens(paper('Slika 1. Luka\n\nU tablici 2 je rast.')).issues.map((issue) => [issue.code, issue.priority])).toEqual([['opis:prikaz', 'visok'], ['opis:natpis', 'srednji']])
  })
})
