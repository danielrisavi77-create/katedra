import { describe, expect, it } from 'vitest'

import type { EvidenceSourceRecord } from '../evidence/types'
import { checkForSentence, findingVerdict, rememberedCheck } from './citation-check-memory'
import type { CitationFinding } from './citation-check'
import { ATOM, citationSpots, sentenceOf, usesAuthorYear, type LensBlock } from './citation-lens'
import { nearestPassages, pageText } from './citation-lens-passages'
import type { ManuscriptSourceV1 } from './types'

const source = (id: string, authors: string, year: string, title = `Rad ${id}`): ManuscriptSourceV1 => ({ id, authors, year, title, verified: true })
const sources = [source('h', 'Horvat, Ana', '2020'), source('k', 'Kovač, Ivo', '2018'), source('m', 'Marić, Petra', '2015')]
const block = (text: string, notes: Record<number, string> = {}): LensBlock => ({ text, notes: new Map(Object.entries(notes).map(([at, note]) => [Number(at), note])) })
const spots = (text: string, list = sources) => citationSpots(block(text), list)
const ids = (text: string, list = sources) => spots(text, list).map((spot) => spot.refs.map((ref) => ref.sourceId))

describe('citationSpots', () => {
  it('nalazi citat u zagradi na točnom mjestu, sa stranicama', () => {
    const text = 'Stres raste s opterećenjem (Horvat, 2020, str. 12–13).'
    const [spot] = spots(text)
    expect(text.slice(spot.start, spot.end)).toBe('(Horvat, 2020, str. 12–13)')
    expect(spot.refs).toEqual([{ raw: 'Horvat, 2020, str. 12–13', sourceId: 'h', alsoMatches: [], pages: ['12', '13'] }])
  })

  it('razdvaja više izvora u istoj zagradi i više godina istog autora', () => {
    expect(ids('Nalazi su slični (Horvat, 2020; Kovač, 2018: 4; Marić, 2015).')).toEqual([['h', 'k', 'm']])
    const two = [...sources, source('h2', 'Horvat, Ana', '2016')]
    expect(ids('Isto ponavlja (Horvat, 2016, 2020).', two)).toEqual([['h2', 'h']])
  })

  it('narativni citat obuhvaća ime, a uvodna riječ nije dio citata', () => {
    const text = 'Prema Horvat i sur. (2020: 45) stres raste.'
    const [spot] = spots(text)
    expect(spot).toMatchObject({ kind: 'narativni', refs: [{ sourceId: 'h', pages: ['45'] }] })
    expect(text.slice(spot.start, spot.end)).toBe('Horvat i sur. (2020: 45)')
    for (const lead of ['Budući da ', 'Premda ', 'Kako i ']) {
      const other = `${lead}Horvat (2020) mjeri stres.`
      const [found] = spots(other)
      expect(other.slice(found.start, found.end)).toBe('Horvat (2020)')
    }
  })

  it('negativna kontrola: obična zagrada, godina i brojka nisu citat', () => {
    expect(spots('Uzorak je bio velik (n = 2020), a pad traje (u razdoblju od 2015) i dalje (vidi tablicu).')).toEqual([])
    expect(spots('U Zagrebu (2020) je održan skup.')).toMatchObject([{ uncertain: true, refs: [{ sourceId: null }] }])
  })

  it('citat bez izvora na popisu ostaje citat bez izvora, i uz oznaku [TREBA IZVOR]', () => {
    expect(ids('Tvrdnja stoji (Perić, 2011).')).toEqual([[null]])
    expect(ids('Tvrdnja stoji (Perić, 2011, [TREBA IZVOR]).')).toEqual([[null]])
  })

  it('sekundarni navod vodi na izvor koji je student čitao', () => {
    expect(ids('Teorija je stara (Perić, 1990, prema Horvat, 2020).')).toEqual([['h']])
  })

  it('javlja razliku u godini i dva rada istog autora i godine', () => {
    expect(spots('Tvrdnja (Horvat, 2019).')[0].refs[0]).toMatchObject({ sourceId: 'h', listYear: '2020' })
    const twins = [...sources, source('hb', 'Horvat, Ana', '2020')]
    expect(spots('Tvrdnja (Horvat, 2020b).', twins)[0].refs[0].alsoMatches).toEqual(['hb'])
    expect(spots('Tvrdnja (Kovač, 2018).', twins)[0].refs[0].alsoMatches).toEqual([])
  })

  it('brojčani citati: raspon, broj izvan popisa i okrugla zagrada samo bez autor-godina stila', () => {
    expect(ids('Tvrdnja [1–2] i druga [9].')).toEqual([['h', 'k'], [null]])
    expect(citationSpots(block('Tvrdnja (3).'), sources, { parenNumbers: true })[0].refs[0].sourceId).toBe('m')
    expect(ids('Tvrdnja (3).')).toEqual([])
    expect(usesAuthorYear(['Točka (3).', 'Tvrdnja (Perić, 2011).'])).toBe(true)
    expect(usesAuthorYear(['Točka (3) u 2020. (n = 12).'])).toBe(false)
  })

  it('fusnota: izvori iz bilješke, a obična bilješka nema izvor', () => {
    const text = `Tvrdnja jedan.${ATOM} Tvrdnja dva.${ATOM}`
    const found = citationSpots(block(text, { 14: 'Horvat, Rad h, 2020, str. 7; Kovač, Rad k, 2018', 27: 'Ovo je pojašnjenje pojma.' }), sources)
    expect(found.map((spot) => spot.refs.map((ref) => ref.sourceId))).toEqual([['h', 'k'], []])
    expect(found[0].refs[0].pages).toEqual(['7'])
  })
})

describe('sentenceOf', () => {
  it('uzima rečenicu citata, a citat iza točke pripada rečenici ispred', () => {
    const inside = block('Prva rečenica stoji. Stres raste s opterećenjem (Horvat, 2020). Treća stoji.')
    const list = citationSpots(inside, sources)
    expect(sentenceOf(inside, list[0], list)).toMatchObject({ text: 'Stres raste s opterećenjem (Horvat, 2020).', claim: 'Stres raste s opterećenjem .' })
    const after = block('Prva stoji ovdje. Stres raste s opterećenjem. (Horvat, 2020)')
    const late = citationSpots(after, sources)
    expect(sentenceOf(after, late[0], late).parts).toEqual(['Stres raste s opterećenjem.', '(Horvat, 2020)'])
  })

  it('kratica "i sur." ispred godine ne prekida rečenicu', () => {
    const text = block('Uvod stoji. Prema Horvat i sur. (2020) stres raste s godinama.')
    const list = citationSpots(text, sources)
    expect(sentenceOf(text, list[0], list).text).toBe('Prema Horvat i sur. (2020) stres raste s godinama.')
  })

  it('fusnota iza točke zatvara rečenicu; prijelom retka se ne broji kao bilješka', () => {
    const text = `Prvi${ATOM}redak ide dalje.${ATOM} Druga rečenica stoji.`
    const at = text.lastIndexOf(ATOM)
    const noted = block(text, { [at]: 'Horvat, 2020' })
    const list = citationSpots(noted, sources)
    expect(sentenceOf(noted, list[0], list).parts).toEqual(['Prvi redak ide dalje.^[Horvat, 2020]'])
  })
})

const record = (texts: Array<[string | null, string]>, pageKind: 'printed' | 'physical' | 'none' = 'printed'): EvidenceSourceRecord => ({
  sourceId: 'h', fileName: 'h.pdf', pageCount: 3, pageKind, hints: {}, textChars: 1, ingestedAt: '2026-12-22',
  passages: texts.map(([pageLabel, text], index) => ({ id: `p${index}`, sourceId: 'h', pageLabel, pageKind, passage: 1, text, charStart: index * 1000, charEnd: index * 1000 + text.length })),
})
const STRESS = 'Istraživanje pokazuje da stres zaposlenika raste s radnim opterećenjem i nejasnim ulogama u organizaciji, osobito u javnoj upravi.'
const OTHER = 'Vinogradarstvo u kontinentalnom dijelu zemlje bilježi pad površina, a uzgajivači traže nove sorte otporne na sušu i bolesti.'

describe('nearestPassages', () => {
  const ask = (rec: EvidenceSourceRecord, sentence: string, pages: string[] = []) => nearestPassages({ sentence, claim: sentence, record: rec, pages })

  it('vraća bliski odlomak sa stranicom, a nevezani ne', () => {
    const found = ask(record([['11', OTHER], ['12', STRESS]]), 'Stres zaposlenika raste s opterećenjem.', ['12'])
    expect(found).toEqual([{ id: 'p1', text: STRESS, page: 'Str. 12', citedPage: true, literal: false }])
  })

  it('negativna kontrola: bez zajedničkih riječi nema odlomka', () => {
    expect(ask(record([['11', OTHER]]), 'Stres zaposlenika raste s opterećenjem.')).toEqual([])
  })

  it('doslovni navod prepoznaje samo kad cijeli stoji u odlomku', () => {
    expect(ask(record([['12', STRESS]]), 'Autorica piše „stres zaposlenika raste s radnim opterećenjem“ u javnoj upravi.')[0].literal).toBe(true)
    expect(ask(record([['12', STRESS]]), 'Autorica piše „stres zaposlenika pada s radnim opterećenjem“ u javnoj upravi.')[0].literal).toBe(false)
  })

  it('stranica koje nema ili nije tiskana to izričito kaže', () => {
    expect(pageText({ pageLabel: null, pageKind: 'none' })).toBe('Bez oznake stranice')
    expect(pageText({ pageLabel: '4', pageKind: 'physical' })).toContain('tiskani broj nije poznat')
    expect(ask(record([['12', STRESS]], 'physical'), 'Stres zaposlenika raste s opterećenjem.', ['12'])[0].citedPage).toBe(false)
  })
})

describe('zapamćena provjera citata', () => {
  const text = 'Stres raste s opterećenjem (Horvat, 2020). Plaće padaju (Kovač, 2018).\nTreća tvrdnja stoji.^[Marić, 2015]'
  const finding = (over: Partial<CitationFinding>): CitationFinding => ({ id: 'x', quote: 'Plaće padaju (Kovač, 2018).', problem: 'izvor_ne_podupire', note: 'Bilješka.', severity: 'vazno', origin: 'ai', located: true, ...over })
  const check = (findings: CitationFinding[]) => rememberedCheck({ text, findings, sources, at: '2026-12-22T10:00:00Z' })

  it('nalaz pripada svojoj rečenici i izvoru, a rečenica bez nalaza je samo bez prijave', () => {
    const memory = check([finding({ sourceKey: 'I2', relation: 'contradicts' })])
    expect(checkForSentence(memory, ['Plaće padaju (Kovač, 2018).'])).toMatchObject({ state: 'provjereno', findings: [{ sourceId: 'k', relation: 'contradicts' }] })
    expect(checkForSentence(memory, ['Stres raste s opterećenjem (Horvat, 2020).'])).toMatchObject({ state: 'provjereno', findings: [] })
  })

  it('negativna kontrola: izmijenjena rečenica ili zamijenjena bilješka nije provjerena', () => {
    const memory = check([])
    expect(checkForSentence(memory, ['Stres pada s opterećenjem (Horvat, 2020).']).state).toBe('nije_provjereno')
    expect(checkForSentence(memory, ['Treća tvrdnja stoji.^[Marić, 2015]']).state).toBe('provjereno')
    expect(checkForSentence(memory, ['Treća tvrdnja stoji.^[Horvat, 2020]']).state).toBe('nije_provjereno')
    expect(checkForSentence(null, ['Stres raste s opterećenjem (Horvat, 2020).']).state).toBe('nije_provjereno')
  })

  it('ključ izvora koji rečenica ne citira ne pripisuje nalaz tom izvoru', () => {
    expect(check([finding({ sourceKey: 'I1' })]).findings[0].sourceId).toBeUndefined()
  })

  it('"ne podupire" ne stoji kad provjera nije imala građu', () => {
    expect(findingVerdict({ problem: 'izvor_ne_podupire', relation: 'unknown' })).toMatch(/nije procijenjena/)
    expect(findingVerdict({ problem: 'izvor_ne_podupire' })).toBe('Izvor ne podupire tvrdnju')
    expect(findingVerdict({ problem: 'provjeri_stranicu', relation: 'supports' })).toMatch(/podupire tvrdnju, stranica nije potvrđena/)
  })
})
