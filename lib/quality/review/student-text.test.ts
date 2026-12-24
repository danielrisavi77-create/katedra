import { afterEach, describe, expect, it, vi } from 'vitest'

import type { EvidenceSourceRecord } from '../../evidence/types'
import { createManuscript, plainTextDocument } from '../../manuscript/model'
import { tableNode } from '../../manuscript/tables'
import type { ManuscriptSourceV1, ManuscriptV1, TiptapNode } from '../../manuscript/types'
import { reviewPaper, type ReviewLensId } from './index'
import { textReviewInputOf } from './manuscript'

afterEach(() => { vi.unstubAllGlobals() })

type Part = [title: string, content: string | TiptapNode[]]
const source = (id: string, authors: string, year: string, title = `Naslov ${id}`): ManuscriptSourceV1 => ({ id, title, authors, year, verified: true })
const HORVAT = source('horvat', 'Horvat, Ana', '2020', 'Mladi i politika')
const record = (sourceId: string, texts: string[]): EvidenceSourceRecord => ({
  sourceId, fileName: `${sourceId}.pdf`, pageCount: texts.length, pageKind: 'printed', hints: {}, textChars: texts.join('').length, ingestedAt: '2026-01-01',
  passages: texts.map((text, index) => ({ id: `${sourceId}-${index}`, sourceId, pageLabel: String(index + 10), pageKind: 'printed' as const, passage: 1, text, charStart: 0, charEnd: text.length })),
})
const paper = (parts: Part[], sources: ManuscriptSourceV1[] = [HORVAT]): ManuscriptV1 => ({
  ...createManuscript({ projectId: 'p', workType: 'd' }), sources,
  sections: parts.map(([title, content], order) => ({
    id: `s${order}`, title, order, status: 'draft' as const, updatedAt: '', kind: title === 'Literatura' ? 'references' as const : 'chapter' as const,
    content: typeof content === 'string' ? plainTextDocument(content) : { type: 'doc', content },
  })),
})
const lens = (id: ReviewLensId, parts: Part[], options: { sources?: ManuscriptSourceV1[]; records?: EvidenceSourceRecord[] | null } = {}) =>
  reviewPaper(textReviewInputOf(paper(parts, options.sources), [], options.records === undefined ? [] : options.records)).lenses.find((item) => item.id === id)!
const codes = (id: ReviewLensId, parts: Part[], options?: Parameters<typeof lens>[2]) => lens(id, parts, options).issues.map((issue) => issue.code)

describe('doslovni navodi prema tekstu izvora', () => {
  const SOURCE = 'Autorica polazi od ankete. Mladi u Hrvatskoj nisu nezainteresirani za politiku, nego ne vjeruju političkim strankama i njihovim obećanjima. Zato rjeđe izlaze na izbore.'
  const records = [record('horvat', [SOURCE, 'Druga stranica govori o koji su uzroci i kako se oni mijenjaju od izbora do izbora.'])]
  const quote = (text: string, tail = '(Horvat, 2020, str. 10)') => [['Teorijski okvir', `Prvi odlomak uvodi temu.\n\nAutorica piše: „${text}” ${tail}.`]] as Part[]

  it('točan navod nema nalaza, ni s izostavljanjem, drugim velikim slovom ili prijelomom retka', () => {
    for (const text of [
      'Mladi u Hrvatskoj nisu nezainteresirani za politiku, nego ne vjeruju političkim strankama',
      'mladi u Hrvatskoj nisu nezainteresirani za politiku (...) ne vjeruju političkim strankama i njihovim obećanjima',
    ]) expect(lens('navodi', quote(text), { records })).toMatchObject({ status: 'bez_nalaza', issues: [] })
    const broken = [record('horvat', ['Mladi u Hrvatskoj nisu nezainte-\nresirani za politiku, nego ne vjeruju', '11', 'političkim strankama i njihovim obećanjima. Koji su uzroci, kako i od kada.'])]
    expect(lens('navodi', quote('Mladi u Hrvatskoj nisu nezainteresirani za politiku, nego ne vjeruju političkim strankama'), { records: broken }).status).toBe('bez_nalaza')
  })

  it('ispušten "nisu" je nalaz s odlomkom izvora i mjestom u radu', () => {
    const { issues } = lens('navodi', quote('Mladi u Hrvatskoj nezainteresirani su za politiku, nego ne vjeruju političkim strankama'), { records })
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({ code: 'navod:razlika', advice: expect.stringContaining('nisu nezainteresirani'), places: [{ section: 'Teorijski okvir', paragraph: 2, jump: { sectionId: 's0', block: 1, find: expect.stringMatching(/^Mladi u Hrvatskoj/) } }] })
  })

  it('navod kojeg u izvoru nema traži provjeru, i kad je citat u fusnoti ili ispred navoda', () => {
    const wrong = 'Demokracija počiva na slobodnom tisku i neovisnom sudstvu svake zemlje'
    expect(codes('navodi', quote(wrong), { records })).toEqual(['navod:nije-naden'])
    expect(codes('navodi', quote(wrong, '^[Horvat, Ana, Mladi i politika, 2020, str. 10.]'), { records })).toEqual(['navod:nije-naden'])
    expect(codes('navodi', [['Teorija', `Horvat (2020) piše: „${wrong}”.`]], { records })).toEqual(['navod:nije-naden'])
  })

  it('izdvojeni citat bez navodnika također se uspoređuje', () => {
    const block = (text: string): Part[] => [['Teorija', [{ type: 'blockquote', content: [{ type: 'paragraph', content: [{ type: 'text', text: `${text} (Horvat, 2020, str. 10)` }] }] }]]]
    expect(codes('navodi', block('Zato rjeđe izlaze na izbore.'), { records })).toEqual([])
    expect(codes('navodi', block('Zato uopće nikad ne izlaze na ulice glavnoga grada.'), { records })).toEqual(['navod:nije-naden'])
  })

  it('bez teksta izvora i na drugom jeziku kaže da se ne može provjeriti, bez nalaza', () => {
    const text = 'Mladi nemaju nikakva povjerenja u stranke i političare'
    expect(lens('navodi', quote(text))).toMatchObject({ status: 'nije_provjereno', issues: [], note: expect.stringContaining('nema na ovom uređaju: „Mladi i politika”') })
    const english = [record('horvat', ['Young people do not trust political parties and politicians, which is why they rarely vote in the elections of the country.'])]
    expect(lens('navodi', quote(text), { records: english })).toMatchObject({ status: 'nije_provjereno', issues: [], note: expect.stringContaining('na drugom jeziku') })
    expect(lens('navodi', quote(text), { records: null })).toMatchObject({ status: 'nije_provjereno', issues: [] })
  })

  it('pojam, naslov djela i navod bez citata nisu predmet provjere', () => {
    for (const text of [
      'Riječ je o „političkoj apatiji mladih” (Horvat, 2020).',
      'U članku „Kako mladi biraju svoje predstavnike danas” (Horvat, 2020) opisana je anketa.',
      'Ispitanici su odgovorili na pitanje „Koliko često pratiš vijesti o politici?”. Rezultati su u tablici.',
    ]) expect(codes('navodi', [['Teorija', text]], { records })).toEqual([])
  })
})

describe('fusnote', () => {
  const literature: Part = ['Literatura', 'Horvat, Ana (2020). Mladi i politika. Zagreb: Naklada.\n\nBabić-Novak, Iva (2018). Pravo. Split: Naklada.']

  it('uredne fusnote nemaju nalaza: lanac ibid., ponovljen puni oblik, propis i objašnjenje', () => {
    expect(lens('fusnote', [['Razrada', [
      'Prva.^[Horvat, Ana, Mladi i politika, Zagreb, 2020, str. 5.] Druga.^[Ibid., str. 6.] Treća.^[Ibid., str. 7.]',
      'Četvrta.^[Babić-Novak, Iva, Pravo, Split, 2018, str. 3.] Peta.^[Usp. Horvat, nav. dj., str. 9.] Šesta.^[Horvat, Ana, Mladi i politika, Zagreb, 2020, str. 5.]',
      'Sedma.^[Zakon, Narodne novine, br. 33/2019.] Osma.^[Primjerice, Zagreb je 2019. imao više birača.] Deveta.^[Vidi poglavlje 3.]',
    ].join('\n\n')], literature], { sources: [] })).toMatchObject({ status: 'bez_nalaza', issues: [] })
  })

  it('puno ime u ranijoj fusnoti dovoljno je za skraćeni oblik', () => {
    expect(codes('fusnote', [['Razrada', 'A.^[Ana Horvat, Mladi i politika, Zagreb, 2020.] B.^[Pravilnik o radu.] C.^[Horvat, op. cit., str. 4.]'], literature])).toEqual([])
  })

  it('ibid. bez prethodne fusnote, skraćeni oblik nepoznatog djela i autor kojeg nema na popisu', () => {
    expect(codes('fusnote', [['Razrada', 'Prva rečenica.^[Ibid., str. 6.]'], literature])).toEqual(['fusnota-ibid-prva'])
    expect(codes('fusnote', [['Razrada', 'Prva.^[Pravilnik o radu.] Druga.^[Horvat, nav. dj., str. 9.]'], literature])).toEqual(['fusnota-skraceno-prvo'])
    const { issues } = lens('fusnote', [['Uvod', 'Bez fusnota.'], ['Razrada', 'Prvi.\n\nDruga tvrdnja.^[Kovačić, Marko, Izbori, Zagreb, 2015, str. 2.] Treća.^[Kovačić, Marko, Izbori, Zagreb, 2015, str. 8.]'], literature])
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({ code: 'fusnota-siroce', question: 'Je li Kovačić na popisu literature?', places: [{ section: 'Razrada', paragraph: 2, jump: { find: 'Druga tvrdnja.' } }, { section: 'Razrada', paragraph: 2 }] })
  })

  it('izvor naveden preko drugog izvora ne mora biti na popisu', () => {
    const part = (note: string): Part[] => [['Razrada', `Tvrdnja.^[${note}]`], literature]
    expect(codes('fusnote', part('Kovačić, P. Povijest tiska. 1991., str. 25. Navedeno prema: Horvat, A. Mladi i politika. 2020., str. 13.'))).toEqual([])
    expect(codes('fusnote', part('Kovačić, P. Povijest tiska. 1991., str. 25.'))).toEqual(['fusnota-siroce'])
    // Bez riječi "navedeno prema" drugi autor mora biti na popisu.
    for (const via of ['iz Horvat, A. Mladi i politika. 2020.', 'u: Horvat, A. Mladi i politika. 2020.']) expect(codes('fusnote', part(`Kovačić, P. Povijest tiska. 1991., str. 25., ${via}`)), via).toEqual([])
    expect(codes('fusnote', part('Kovačić, P. Povijest tiska. 1991., str. 25., iz Perić, A. Tisak. 2020.'))).toEqual(['fusnota-siroce'])
  })

  it('bez popisa i izvora imena se ne uspoređuju, a rad bez fusnota nije "bez nalaza"', () => {
    expect(lens('fusnote', [['Razrada', 'Tvrdnja.^[Kovačić, Marko, Izbori, Zagreb, 2015.]']], { sources: [] })).toMatchObject({ issues: [], note: expect.stringContaining('nisu uspoređena') })
    expect(lens('fusnote', [['Razrada', 'Tvrdnja (Horvat, 2020).']]).status).toBe('nije_provjereno')
  })
})

describe('tablice i postoci', () => {
  const table = (rows: string[][], caption = 'Ispitanici'): Part[] => [['Rezultati', [{ type: 'paragraph', content: [{ type: 'text', text: 'Uvod u tablicu.' }] }, tableNode({ caption, source: 'Izrada autora', rows })]]]

  it('uredna tablica nema nalaza: zaokruživanje, prosjek, niz po godinama, više odgovora', () => {
    for (const parts of [
      table([['Spol', 'Broj', 'Udio (%)'], ['Žene', '70', '58,3'], ['Muškarci', '45', '37,5'], ['Drugo', '5', '4,2'], ['Ukupno', '120', '100']]),
      table([['Dob', 'Udio (%)'], ['18 do 20', '33'], ['21 do 23', '33'], ['24 i više', '33']]),
      table([['Skupina', 'Prosječna ocjena'], ['A', '3,1'], ['B', '3,4'], ['C', '4,0'], ['Ukupno', '4,1']]),
      table([['Godina', 'Udio nezaposlenih (%)'], ['2019', '32'], ['2020', '33'], ['2021', '31']]),
      table([['Mreža', 'Udio (%)'], ['A', '40'], ['B', '34'], ['C', '30']], 'Korištene mreže (više odgovora)'),
      table([['Skupina', 'Broj'], ['Studenti', '80'], ['od toga redoviti', '60'], ['Zaposleni', '40'], ['Ukupno', '120']]),
    ]) expect(lens('tablice', parts)).toMatchObject({ status: 'bez_nalaza', issues: [] })
  })

  it('zbroj, postoci i n iz natpisa koji se ne slažu', () => {
    const { issues } = lens('tablice', table([['Spol', 'Broj'], ['Žene', '70'], ['Muškarci', '45'], ['Drugo', '5'], ['Ukupno', '130']]))
    expect(issues).toMatchObject([{ code: 'tablica:ukupno_ne_zbraja', advice: expect.stringContaining('stoji 130'), places: [{ section: 'Rezultati', paragraph: 2, jump: { block: 1, find: '' } }] }])
    expect(codes('tablice', table([['Spol', 'Udio (%)'], ['Žene', '58,3'], ['Muškarci', '35,5'], ['Drugo', '4,2']]))).toEqual(['tablica:postoci_ne_daju_sto'])
    expect(codes('tablice', table([['Spol', 'Broj'], ['Žene', '70'], ['Muškarci', '25'], ['Drugo', '5']], 'Ispitanici prema spolu (n = 120)'))).toEqual(['tablica:n_ne_odgovara'])
  })

  it('razlika dvaju udjela nazvana postotkom; točna relativna promjena i postotni bodovi nisu nalaz', () => {
    expect(codes('tablice', [['Analiza', 'Udio je porastao s 20 % na 25 %, odnosno za 5 %.']])).toEqual(['brojke:postotni-bod'])
    expect(codes('tablice', [['Analiza', 'Udio je porastao s 20 % na 25 %, odnosno za 25 %.\n\nUdio je porastao s 20 % na 25 %, odnosno za 5 postotnih bodova.\n\nPrihod je porastao za 5 %, a 40 % ispitanika to podupire.']])).toEqual([])
  })
})

describe('statistika', () => {
  const method: Part = ['Metodologija', 'Razlike su ispitane t-testom uz razinu značajnosti od 0,05.']

  it('uredan opis nema nalaza, ni s dvije presude u istoj rečenici', () => {
    expect(lens('statistika', [method, ['Rezultati', 'Razlika je statistički značajna (p = 0,012). Razlika po dobi nije značajna (p = 0,31). Razlika je značajna za spol (p = 0,01) i nije značajna za dob (p = 0,30).']])).toMatchObject({ status: 'bez_nalaza', issues: [] })
  })

  it('opis suprotan p-vrijednosti i p = 0,000', () => {
    const { issues } = lens('statistika', [method, ['Rezultati', 'Opis uzorka.\n\nRazlika je statistički značajna (p = 0,322). Povezanost je značajna (p = 0,000).']])
    expect(issues.map((issue) => issue.code)).toEqual(['statistika-proturjecje', 'statistika-p-nula'])
    expect(issues[0].places[0]).toMatchObject({ section: 'Rezultati', paragraph: 2, jump: { find: expect.stringContaining('p = 0,322') } })
  })

  it('prag i test traže se samo za vlastite rezultate', () => {
    expect(codes('statistika', [['Rezultati', 'Razlika je izražena (p = 0,012).']])).toEqual(['statistika:prag', 'statistika:test'])
    expect(codes('statistika', [['Pregled literature', 'Razlika je izražena (p = 0,012).']])).toEqual([])
    expect(codes('statistika', [['Rasprava', 'I ranije je razlika izražena, p = 0,012 (Horvat, 2020).']])).toEqual([])
  })

  it('hipoteza bez zaključka prijavljuje se tek uz napisan zaključak', () => {
    const goal: Part = ['Cilj rada', 'H1: hipoteza kaže da mladi rjeđe glasaju.\n\nH2: hipoteza kaže da žene češće glasaju.']
    const filler = 'Rad pokazuje kako se izlaznost mijenja s dobi i obrazovanjem te zašto je važno pratiti je dulje vrijeme. '.repeat(4)
    expect(codes('statistika', [goal, ['Zaključak', `Hipoteza H1 je potvrđena. ${filler}`]])).toEqual(['hipoteza-bez-presude'])
    // Presuda o svim hipotezama zajedno vrijedi za obje, presuda o jednoj ili dijelu ne.
    expect(codes('statistika', [goal, ['Zaključak', `Hipoteze koje su postavljene na početku potvrđene su. ${filler}`]])).toEqual([])
    expect(codes('statistika', [goal, ['Zaključak', `Samo neke hipoteze su potvrđene. ${filler}`]])).toEqual(['hipoteza-bez-presude'])
    expect(codes('statistika', [goal, ['Zaključak', `Hipoteza H1 je potvrđena, a H2 je odbačena. ${filler}`]])).toEqual([])
    expect(lens('statistika', [goal, ['Zaključak', 'Slijedi.']]).status).toBe('nije_provjereno')
  })

  it('veliko P bez riječi iz statistike je tehnička oznaka, a uz nju ili kao prag je p-vrijednost', () => {
    expect(lens('statistika', [['Rezultati', 'Odabran je vijak s korakom navoja P = 0,25 mm.']]).status).toBe('nije_provjereno')
    expect(codes('statistika', [['Rezultati', 'Razlika među skupinama je izražena (P = 0,012).']])).toEqual(['statistika:prag', 'statistika:test'])
    expect(codes('statistika', [['Rezultati', 'Skupine se ne poklapaju (P < 0,05).']])).toEqual(['statistika:prag', 'statistika:test'])
  })

  it('"#H5" u web-adresi nije oznaka hipoteze', () => {
    const goal: Part = ['Cilj rada', 'H1: hipoteza kaže da mladi rjeđe glasaju.']
    const end: Part = ['Zaključak', `Hipoteza H1 je potvrđena. ${'Rad pokazuje kako se izlaznost mijenja s dobi i obrazovanjem te zašto je važno pratiti je dulje vrijeme. '.repeat(4)}`]
    expect(codes('statistika', [goal, ['Teorija', 'Podaci su na https://primjer.hr/izbori.html#H5 i na www.primjer.hr/H6.'], end])).toEqual([])
    expect(codes('statistika', [goal, ['Teorija', 'Hipoteza H5 govori o dobi.'], end])).toEqual(['hipoteza-bez-presude'])
  })
})

describe('argument nad studentovim tekstom', () => {
  const body = 'Izlaznost mladih birača opisuje se kroz više izbornih ciklusa. Zato je usporedba važna, jer pokazuje razliku među skupinama. '.repeat(5)
  const cited = `${body} (Horvat, 2020).`
  const parts = (theory: string): Part[] => [
    ['Uvod', `Istraživačko pitanje glasi: zašto mladi birači rjeđe glasaju? Teza je da mladi birači rjeđe glasaju jer ne vjeruju strankama. ${cited}`],
    ['Teorijski okvir', theory], ['Analiza', cited], ['Zaključak', `Mladi birači rjeđe glasaju jer ne vjeruju strankama. ${body}`],
  ]
  it('poglavlje bez citata dobiva mjesto; isto poglavlje s citatom nema nalaza', () => {
    const issue = lens('argument', parts(body)).issues.find((item) => item.code === 'argument:citatna gustoća')
    expect(issue?.places).toMatchObject([{ section: 'Teorijski okvir', paragraph: 1, jump: { sectionId: 's1', block: 0 } }])
    expect(codes('argument', parts(cited))).toEqual([])
  })
})

describe('cijeli pregled', () => {
  it('ne poziva mrežu i ne vraća ocjenu', () => {
    const blocked = vi.fn(() => { throw new Error('mreža') })
    vi.stubGlobal('fetch', blocked); vi.stubGlobal('XMLHttpRequest', blocked); vi.stubGlobal('WebSocket', blocked)
    const review = reviewPaper(textReviewInputOf(paper([['Rezultati', 'Razlika je značajna (p = 0,322).^[Ibid.]']]), [], []))
    expect(review.questions.length).toBeGreaterThan(0)
    expect(blocked).not.toHaveBeenCalled()
    expect(JSON.stringify(review)).not.toMatch(/score|ocjena/)
  })

  it('bez teksta za provjeru (priprema obrane) nema leća nad tekstom', () => {
    const { text: _text, ...input } = textReviewInputOf(paper([['Razrada', 'A.^[Ibid.]']]), [], [])
    expect(reviewPaper(input).lenses.map((item) => item.id)).not.toContain('fusnote')
  })
})
