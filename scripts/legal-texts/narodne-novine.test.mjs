// Izmišljeni zakon i izmišljene novele (nisu propisi): provjerava se samo čitanje oblika Narodnih novina.
import { describe, expect, it } from 'vitest'

import { ACTS, buildAct, chainGaps, listArticles, missingNovels, novelOperations, pageBlocks, pendingArticles, robotsRules, searchTitles } from './narodne-novine.mjs'

const page = (nn, date, lines) => pageBlocks(`<body><h3>NN ${nn} (${date}), IZMIŠLJENO</h3>${lines.map((l) => `<p class="t-9-8">${l}</p>`).join('\n')}<p>Klasa: 000</p></body>`)
const BASE = page('1/2020', '2.1.2020.', ['Članak 1.', '(1) Prvi stavak prvog članka.', '(2) Drugi stavak prvog članka.', 'Naslov drugog', 'Članak 2.', 'Tekst drugog članka o jabukama.', 'Članak 3.', 'Tekst trećeg članka.', 'Članak 4.', 'Tekst četvrtog članka.'])
const ACT = { key: 'X', name: 'Zakona o izmišljenom', base: '2020_01_1_1', count: 4, changes: [{ id: '2021_01_2_2' }] }
const OPEN = 'U Zakonu o izmišljenom (»Narodne novine«, br. 1/20.) '
const END = ['Članak 9.', 'Ovaj Zakon stupa na snagu osmoga dana od dana objave u »Narodnim novinama«.']
/** Novela s vlastitim člancima redom; zadnji je stupanje na snagu. */
const novel = (articles, end = END[1]) => page('2/2021', '4.1.2021.', [...articles, [end]].flatMap((lines, i) => [`Članak ${i + 1}.`, ...lines]))
const build = (articles, { end, today = '2026-01-01', act = ACT } = {}) => buildAct(act, { '2020_01_1_1': BASE, '2021_01_2_2': novel(articles, end) }, today)
const find = (built, number, letter) => built.articles.find((a) => a.number === number && a.letter === letter)

describe('čitanje novele', () => {
  it('zamjena, dodavanje, brisanje i djelomična izmjena', () => {
    const built = build([
      [`${OPEN}članak 2. mijenja se i glasi:`, '»Novi tekst drugog članka.«.'],
      ['U članku 1. stavku 2. riječ: »Drugi« zamjenjuje se riječju: »Zadnji«.'],
      ['Iza članka 2. dodaje se članak 2.a koji glasi:', '»Članak 2.a', '(1) Dodani članak.«.'],
      ['Članak 3. briše se.'],
    ])
    expect(built.errors).toEqual([])
    expect(find(built, 2)).toMatchObject({ nn: '2/21', paragraphs: [{ text: 'Novi tekst drugog članka.' }] })
    expect(find(built, 2, 'a')).toMatchObject({ nn: '2/21', paragraphs: [{ n: 1, text: '(1) Dodani članak.' }] })
    expect(find(built, 3)).toMatchObject({ repealed: '2/21', paragraphs: [] })
    // Djelomična izmjena se ne unosi u tekst: ostaje stari tekst i doslovna uputa.
    expect(find(built, 1)).toMatchObject({ nn: '1/20', changes: [{ nn: '2/21', article: 2 }] })
    expect(find(built, 1).paragraphs[1].text).toBe('(2) Drugi stavak prvog članka.')
    // Negativna kontrola: netaknut članak nema izmjena.
    expect(find(built, 4)).toEqual({ number: 4, nn: '1/20', paragraphs: [{ n: null, text: 'Tekst četvrtog članka.' }] })
  })

  it('djelomična izmjena pa zamjena daje čist tekst; zamjena pa izmjena ostaje mijenjana', () => {
    const replace = [`Članak 4. mijenja se i glasi:`, '»Cijeli novi tekst.«.']
    const amend = ['U članku 4. riječ: »novi« briše se.']
    expect(find(build([amend, replace]), 4).changes).toBeUndefined()
    expect(find(build([replace, amend]), 4).changes).toHaveLength(1)
  })

  it('izmjena u cijelom tekstu zakona obilježava samo članke s tim izrazom, u bilo kojem padežu', () => {
    const built = build([['U cijelom tekstu Zakona riječ: »jabuka« zamjenjuje se riječju: »kruška« u odgovarajućem padežu.']])
    expect(built.articles.filter((a) => a.changes).map((a) => a.number)).toEqual([2])
  })

  it('izmjena koja još nije na snazi se ne primjenjuje', () => {
    const articles = [['Članak 2. mijenja se i glasi:', '»Budući tekst.«.'], ['Članak 3. mijenja se i glasi:', '»Sadašnji tekst.«.']]
    const end = 'Ovaj Zakon stupa na snagu osmoga dana od dana objave u »Narodnim novinama«, osim članka 1. ovoga Zakona koji stupa na snagu 1. srpnja 2027.'
    const built = build(articles, { end })
    expect(find(built, 2)).toMatchObject({ nn: '1/20', changes: [{ from: '2027-07-01' }] })
    expect(find(built, 3)).toMatchObject({ nn: '2/21' })
    // Isti dan nakon stupanja na snagu: primjenjuje se.
    expect(find(build(articles, { end, today: '2027-07-01' }), 2)).toMatchObject({ nn: '2/21' })
    expect(pendingArticles([{ text: 'stupa na snagu osmoga dana od dana objave' }], '2026-12-20', '2026-12-22').all).toBe('2026-12-28')
  })

  it('nezatvoren navodnik ne proguta sljedeći članak novele', () => {
    const built = build([['U članku 1. riječi: »Prvi stavak zamjenjuju se riječima: »Početni stavak«.'], ['Članak 3. briše se.']])
    expect(find(built, 1).changes).toHaveLength(1)
    expect(find(built, 3).repealed).toBe('2/21')
  })

  it('nejasna uputa, drugi zakon i nepostojeći članak su greška, ne šutnja', () => {
    expect(build([['Riječ: »prvi« zamjenjuje se riječju: »drugi«.']]).errors[0]).toContain('nejasna uputa')
    expect(build([['U Zakonu o drugom (»Narodne novine«, br. 5/19.) u članku 2. riječ: »a« briše se.']]).errors.join()).toContain('drugom zakonu')
    expect(build([['U članku 77. riječ: »a« briše se.']]).errors[0]).toContain('članak 77 nije u tekstu')
    expect(() => buildAct({ ...ACT, count: 5 }, { '2020_01_1_1': BASE, '2021_01_2_2': novel([['Članak 3. briše se.']]) }, '2026-01-01')).toThrow('4 članaka umjesto 5')
  })

  it('prijelazna odredba bez glagola izmjene ne dira članke', () => {
    expect(novelOperations(novel([['Pravilnik iz članka 2. ovoga Zakona ministar će donijeti u roku od 30 dana.']])).operations).toEqual([])
  })
})

describe('popisi i popis novela', () => {
  it('nabrajanja, rasponi i slova', () => {
    expect(listArticles('članci 17.a, 17.b i 19.')).toEqual(['17a', '17b', '19'])
    expect(listArticles('članaka 24. i 25.')).toEqual(['24', '25'])
    expect(listArticles('Članci od 5. do 7. brišu se').filter((id) => !id.endsWith('*'))).toEqual(['5', '6', '7'])
    expect(listArticles('članku 5. stavku 2.')).toEqual(['5'])
  })

  it('nova novela na službenoj stranici se javlja, a poznata i tuđa ne', () => {
    const labour = ACTS.find((a) => a.key === 'ZR')
    const link = (id, title) => `<a href="/clanci/sluzbeni/${id}.html">${title}</a>`
    const titles = searchTitles([link('2022_12_151_2343', 'Zakon o izmjenama i dopunama Zakona o radu'), link('2009_12_149_3635', 'Zakon o radu'), link('2027_02_9_99', 'Zakon o izmjeni Zakona o radu'), link('2027_02_9_98', 'Odluka o nedavanju tumačenja Zakona o radu')].join(''))
    expect(missingNovels(labour, titles)).toEqual([{ id: '2027_02_9_99', title: 'Zakon o izmjeni Zakona o radu' }])
  })

  it('broj koji navodi zadnja novela, a nije u popisu, je praznina', () => {
    const last = page('9/2022', '1.2.2022.', ['Članak 1.', 'U Zakonu o izmišljenom (»Narodne novine«, br. 1/20., 2/21. i 7/21.) članak 1. briše se.'])
    expect(chainGaps(ACT, last)).toEqual(['7/21'])
    expect(chainGaps({ ...ACT, changes: [...ACT.changes, { id: '2021_05_7_1' }] }, last)).toEqual([])
  })

  it('robots.txt: zabranjena stranica se prepoznaje, ostale ne', () => {
    const rules = robotsRules('User-agent: *\nDisallow: /clanci/oglasi/\nDisallow: /search.aspx?*kategorija=3\nDisallow: /clanci/sluzbeni/2017_06_57_1277.html')
    const blocked = (path) => rules.some((rule) => rule.test(path))
    expect([blocked('/clanci/sluzbeni/2017_06_57_1277.html'), blocked('/search.aspx?upit=a&kategorija=3'), blocked('/clanci/sluzbeni/2014_07_93_1872.html')]).toEqual([true, true, false])
  })
})
