// Fusnotni stil u provjeri citata, rubrici i opsegu (test engina 2026-12-20, pravo: "Tekst ne citira nijedan izvor s popisa").
import { describe, expect, it } from 'vitest'

import { proseWords } from '../agents/length-budget'
import { runRubric } from '../quality/rubric'
import { citationUsage, citedSourceOrder, scanChapterCitations } from './citation-check'
import { footnotePieces, resolveFootnotePiece } from './footnote-citations'
import type { ManuscriptSourceV1 } from './types'

const SOURCES: ManuscriptSourceV1[] = [
  { id: 'gumzej', title: 'Video Surveillance in the Workplace Under the Croatian Act', authors: 'Gumzej, Nina; Dragičević, Dražen', year: '2019', type: 'article', verified: true },
  { id: 'pivcevic', title: 'Nadzor u radnome okruženju i povreda privatnosti radnika', authors: 'Pivčević, Daniela; Ćurić, Ivana Erceg', year: '2022', type: 'article', verified: true },
  { id: 'legal:OUZP', title: 'Uredba (EU) 2016/679 Europskog parlamenta i Vijeća od 27. travnja 2016. o zaštiti pojedinaca (Opća uredba o zaštiti podataka)', year: '2016', type: 'legal', venue: 'Službeni list Europske unije L 119', urlOrDoi: 'https://eur-lex.europa.eu/legal-content/HR/TXT/?uri=CELEX:32016R0679', verified: true },
  { id: 'legal:ZR', title: 'Zakon o radu', year: '2014', type: 'legal', venue: 'Narodne novine 93/14', verified: true },
  { id: 'azop', title: 'Smjernice radni odnosi', authors: 'Agencija za zaštitu osobnih podataka (AZOP)', year: '2023', type: 'report', verified: false },
  { id: 'pivcevic2', title: 'Otkaz ugovora o radu', authors: 'Pivčević, Daniela', year: '2022', type: 'article', verified: true },
  { id: 'barbulescu', title: 'Bărbulescu protiv Rumunjske, br. 61496/08', authors: 'Europski sud za ljudska prava', year: '2017', type: 'legal', verified: false },
]
const idOf = (note: string) => { const hit = resolveFootnotePiece(footnotePieces(note)[0], SOURCES); return hit ? `${SOURCES[hit.index].id}${hit.yearMismatch ? '!' : ''}` : null }

describe('bilješka se razrješava u izvor s popisa', () => {
  it.each([
    ['Gumzej, Dragičević, Video Surveillance in the Workplace, 2019, str. 346.', 'gumzej'],
    ['Nina Gumzej, Video Surveillance in the Workplace, 2019.', 'gumzej'],
    ['Vidi Gumzej i Dragičević, 2019.', 'gumzej'],
    ['Mishra i sur., 1998., prema Pivčević, Ćurić, Nadzor u radnome okruženju, 2022.', 'pivcevic'],
    ['Uredba (EU) 2016/679, SL L 119, 4. 5. 2016., čl. 5.', 'legal:OUZP'],
    ['Zakon o radu, NN 93/14, čl. 5.', 'legal:ZR'],
    ['Agencija za zaštitu osobnih podataka, Smjernice radni odnosi, 2023.', 'azop'],
    ['ESLJP, Bărbulescu protiv Rumunjske, br. 61496/08, 5. 9. 2017.', 'barbulescu'],
  ])('%s', (note, id) => expect(idOf(note)).toBe(id))

  it('dva rada istog autora i godine razlikuje naslov iz bilješke', () => {
    expect(idOf('Pivčević, Otkaz ugovora o radu, 2022, str. 3.')).toBe('pivcevic2')
    expect(idOf('Pivčević, Ćurić, Nadzor u radnome okruženju, 2022.')).toBe('pivcevic')
  })

  it('prezime krivo zapisano u registru: isto djelo tek uz isti naslov i godinu', () => {
    const work: ManuscriptSourceV1 = { id: 'bodiroga', title: 'Izazovi novih tehnologija na radnom mjestu', authors: 'Bodiroga-Vukobar, Nada; Martinović, Adrijana', year: '2009', type: 'article', verified: true }
    const hit = (note: string, sources = [...SOURCES, work]) => { const found = resolveFootnotePiece(footnotePieces(note)[0], sources); return found ? sources[found.index].id : null }
    expect(hit('Bodiroga-Vukobrat, Martinović, Izazovi novih tehnologija, 2009, str. 79')).toBe('bodiroga')
    // Negativne kontrole: druga godina, drugi naslov, drugo prezime i dva jednako moguća izvora.
    expect(hit('Bodiroga-Vukobrat, Izazovi novih tehnologija, 2011')).toBeNull()
    expect(hit('Bodiroga-Vukobrat, Europsko socijalno pravo, 2009')).toBeNull()
    expect(hit('Bodulić-Vukasović, Izazovi novih tehnologija, 2009')).toBeNull()
    expect(hit('Bodiroga-Vukobrat, Izazovi novih tehnologija, 2009', [work, { ...work, id: 'drugi' }])).toBeNull()
  })

  it('negativna kontrola: drugi autor, drugi zakon i druga presuda istog suda ostaju nerazriješeni, kriva godina je razlika', () => {
    expect(idOf('Horvat, Radno pravo, 2019, str. 5.')).toBeNull()
    expect(idOf('Zakon o zaštiti na radu, NN 71/14, čl. 43.')).toBeNull()
    expect(idOf('ESLJP, López Ribalda i drugi protiv Španjolske, br. 1874/13.')).toBeNull()
    expect(idOf('Gumzej, Dragičević, Video Surveillance, 2015.')).toBe('gumzej!')
  })
})

const CHAPTER = [
  'Poslodavac nadzor mora opravdati.^[Uredba (EU) 2016/679, SL L 119, čl. 5.] [PROVJERI ČL.] Gumzej i Dragičević pravila kritički ocjenjuju.^[Gumzej, Dragičević, Video Surveillance in the Workplace Under the Croatian Act, 2019, str. 346.]',
  'Praksa štiti privatnost.^[ESLJP, López Ribalda i drugi protiv Španjolske, br. 1874/13.]',
].join('\n\n')

describe('provjera citata nad fusnotnim poglavljem', () => {
  it('citirani izvori se prepoznaju redom citiranja; presuda izvan popisa nije nalaz', () => {
    expect(citedSourceOrder(CHAPTER, SOURCES).map((index) => SOURCES[index].id)).toEqual(['legal:OUZP', 'gumzej'])
    const scan = scanChapterCitations(CHAPTER, SOURCES)
    expect(scan.citationsInText).toBe(3)
    expect(scan.findings.filter((finding) => finding.problem === 'izvor_nije_na_popisu')).toEqual([])
    expect(scan.uncitedSources).toHaveLength(SOURCES.length - 2)
  })

  it('negativna kontrola: autor kojeg nema na popisu i kriva godina su nalazi, a tekst bez fusnota ne citira ništa', () => {
    const scan = scanChapterCitations('Tvrdnja stoji.^[Horvat, Radno pravo, 2018, str. 5.] Druga tvrdnja.^[Gumzej, Dragičević, Video Surveillance, 2015.]', SOURCES)
    expect(scan.findings.map((finding) => finding.severity)).toEqual(['kriticno', 'vazno'])
    expect(scan.findings[1].note).toContain('2019')
    expect(citationUsage('Tvrdnja stoji.^[Horvat, Radno pravo, 2018, str. 5.]', SOURCES).unmatched).toEqual(['Horvat, Radno pravo, 2018, str. 5.'])
    expect(citedSourceOrder(CHAPTER.replace(/\^\[[^\]]*\]/g, ''), SOURCES)).toEqual([])
  })

  it('broj Narodnih novina u rečenici nije podatak koji mora biti u građi izvora; postotak jest', () => {
    const sources = SOURCES.map((source) => (source.id === 'gumzej' ? { ...source, abstract: 'Rad o videonadzoru.' } : source.id === 'legal:ZR' ? { ...source, abstract: 'Narodne novine 93/14. Udio 93 %.' } : source))
    const numbers = (claim: string) => scanChapterCitations(`${claim}^[Gumzej, Dragičević, Video Surveillance, 2019.]`, sources).findings.filter((finding) => finding.problem.startsWith('brojka'))
    expect(numbers('Autori razmatraju Zakon o radu (NN 93/14, 127/17) uz videonadzor.')).toEqual([])
    expect(numbers('Videonadzor rabi 93 % poslodavaca.')).toHaveLength(1)
  })

  it('fusnota iza točke pripada svojoj rečenici, a ne sljedećoj', () => {
    const scan = scanChapterCitations('Prva tvrdnja.^[Horvat, Radno pravo, 2018.] Druga tvrdnja bez izvora.', SOURCES)
    expect(scan.findings[0].quote).toContain('Prva tvrdnja.')
    expect(scan.findings[0].quote).not.toContain('Druga')
  })

  it('u autor-godina radu fusnota je objašnjenje: ne prijavljuje se kao citat, a zagrada u njoj ostaje citat', () => {
    const text = 'Prva tvrdnja (Gumzej, 2019: 3). Druga (Pivčević, 2022: 4).^[Hrvatska, kao i druge članice, 2019. mijenja zakon.] Treća.^[Tako i drugi (Nepoznat, 2001).]'
    const notes = scanChapterCitations(text, SOURCES).findings.filter((finding) => finding.problem === 'izvor_nije_na_popisu').map((finding) => finding.note)
    expect(notes).toHaveLength(1)
    expect(notes[0]).toContain('Nepoznat, 2001')
  })
})

const FILLER = Array.from({ length: 30 }, (_, i) => `Rečenica broj ${i} opisuje pravni odnos poslodavca i radnika.`).join(' ')
const rubric = (text: string, sources = SOURCES.slice(0, 3)) => runRubric({ researchQuestion: 'Gdje su granice?', sections: [{ title: '1. Uvod', text: FILLER }, { title: '2. Razrada', text: `${FILLER} ${text}` }], sources })

describe('rubrika sourceConsistency i opseg uz fusnote', () => {
  const cited = 'A.^[Uredba (EU) 2016/679, čl. 5.] B.^[Gumzej, Dragičević, Video Surveillance, 2019.] C.^[Pivčević, Ćurić, Nadzor, 2022.]'
  const consistency = (text: string) => rubric(text).findings.filter((finding) => finding.dimension === 'sourceConsistency')

  it('svi izvori citirani fusnotama: bez nalaza', () => {
    expect(consistency(cited)).toEqual([])
    expect(rubric(cited).scores.sourceConsistency).toBe(1)
  })

  it('negativna kontrola: necitiran izvor i fusnota bez izvora na popisu su nalazi', () => {
    const findings = consistency(cited.replace('Pivčević, Ćurić, Nadzor, 2022.', 'Horvat, Radno pravo, 2018.'))
    expect(findings.map((finding) => finding.severity).sort()).toEqual(['fail', 'warn'])
    expect(findings.find((finding) => finding.severity === 'fail')?.evidence).toContain('Horvat')
  })

  it('tekst fusnota ne ulazi u opseg; ista proza bez zapisa fusnote ulazi', () => {
    expect(proseWords('Poslodavac nadzire radnike.^[Zakon o radu, NN 93/14, čl. 5.] Drugo.')).toBe(4)
    expect(proseWords('Poslodavac nadzire radnike. Zakon o radu, NN 93/14, čl. 5. Drugo.')).toBe(11)
    const spec = { sections: [{ title: 'Razrada', role: 'razrada', required: true, wordTarget: 250, wordMin: 200, wordMax: 300 }] }
    const long = `${cited} ${'D.^[Gumzej, Dragičević, Video Surveillance in the Workplace, 2019, str. 346.] '.repeat(20)}`
    const words = (text: string) => runRubric({ researchQuestion: 'Gdje?', sections: [{ title: 'Razrada', text: `${FILLER} ${text}` }], sources: SOURCES }, { spec: spec as never }).findings.filter((finding) => finding.dimension === 'sectionWords')
    expect(words(long)).toEqual([])
    expect(words(long.replace(/\^\[([^\]]*)\]/g, ' $1'))).toHaveLength(1)
  })
})

it('podaci izvora računaju se jednom, a izmijenjen izvor (novi objekt) čita se iznova', () => {
  const note = footnotePieces('Marić, Izbori i mladi, 2020.')
  let reads = 0
  const source = { title: 'Izbori i mladi', year: '2020', get authors() { reads += 1; return 'Marić, Ana' } }
  resolveFootnotePiece(note[0], [source])
  const once = reads
  for (let i = 0; i < 50; i += 1) resolveFootnotePiece(note[0], [source])
  expect(reads).toBe(once)
  expect(resolveFootnotePiece(note[0], [{ title: 'Drugo djelo', year: '2020', authors: 'Perić, Ivo' }])).toBeNull()
})
