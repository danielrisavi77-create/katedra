import { describe, expect, it } from 'vitest'
import { applyModelScreening, downgradeAgeOnlyNo, parseConceptAnswer, parseScreenAnswer, SCREEN_REASON_MIN } from './source-screening'

const c = (id: string) => ({ id, relevanceReason: `Pogađa jezgru teme (${id}).` })
const answer = (rows: Array<[string, string, string?]>) => parseScreenAnswer(JSON.stringify({ ocjene: rows.map(([id, ocjena, razlog]) => ({ id, ocjena, razlog: razlog ?? 'teorijski okvir: intergovernmentalizam' })) }))

describe('strogo parsiranje odgovora modela', () => {
  it('probir: JSON i u ogradi, samo poznate ocjene (da, mozda, možda, ne)', () => {
    const rows = parseScreenAnswer('```json\n{"ocjene":[{"id":"a","ocjena":"da","razlog":"r"},{"id":"b","ocjena":"Možda"},{"id":"c","ocjena":"svakako"},{"ocjena":"da"}]}\n```')
    expect(rows).toEqual([{ id: 'a', verdict: 'yes', reason: 'r' }, { id: 'b', verdict: 'maybe', reason: '' }])
  })
  it('negativna kontrola: tekst bez JSON-a, krivi JSON i krivi oblik daju prazno', () => {
    expect(parseScreenAnswer('Svi su relevantni.')).toEqual([])
    expect(parseScreenAnswer('{"ocjene": [')).toEqual([])
    expect(parseScreenAnswer('{"rezultat":[{"id":"a","ocjena":"da"}]}')).toEqual([])
  })
  it('odrezan odgovor (granica izlaza): placeni probir zadrzava cijele retke, presjeceni redak ostaje bez ocjene', () => {
    const full = JSON.stringify({ ocjene: [{ id: 'a', ocjena: 'da', razlog: 'teorijski okvir: tema' }, { id: 'b', ocjena: 'ne', razlog: 'druga tema' }, { id: 'c', ocjena: 'da', razlog: 'pravni okvir: ugovor' }] })
    const cut = full.slice(0, full.indexOf('"id":"c"') + 20)
    expect(parseScreenAnswer(cut)).toEqual([{ id: 'a', verdict: 'yes', reason: 'teorijski okvir: tema' }, { id: 'b', verdict: 'no', reason: 'druga tema' }])
    // Negativna kontrola: presjeceni "da" nikad ne ulazi, a retci prije kljuca "ocjene" se ne spasavaju.
    const out = applyModelScreening({ candidates: [c('a'), c('b'), c('c')], answer: parseScreenAnswer(cut), limit: 10 })
    expect(out.accepted.map((r) => r.id)).toEqual(['a'])
    expect(out.maybe.map((r) => r.id)).toEqual(['c'])
    expect(parseScreenAnswer('primjer {"id":"a","ocjena":"da","razlog":"teorijski okvir: tema"} {"ocjene":[{"id":"b"')).toEqual([])
  })
  it('pojmovi: hr i en obvezni, jak samo kad je true, najvise 8, predugi oblik ispada', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ hr: `pojam ${i}`, en: `concept ${i}`, jak: i === 0 }))
    const rows = parseConceptAnswer(JSON.stringify({ pojmovi: [{ hr: '', en: 'x' }, { hr: 'a'.repeat(81), en: 'b' }, ...many] }))
    expect(rows).toHaveLength(8)
    expect(rows[0]).toEqual({ hr: 'pojam 0', en: 'concept 0', strong: true })
    expect(rows[1].strong).toBe(false)
    expect(parseConceptAnswer('nema')).toEqual([])
  })
})

describe('u rad samo pojmovna relevantnost I "da" modela s razlogom', () => {
  it('"da" s razlogom ulazi; "mozda", "da" bez razloga i neocijenjeni su "mozda"; "ne" ispada', () => {
    const out = applyModelScreening({ candidates: [c('a'), c('b'), c('d'), c('e')], answer: answer([['a', 'da'], ['b', 'mozda'], ['d', 'da', 'ok'], ['x', 'da']]), limit: 10 })
    expect(out.accepted.map((r) => r.id)).toEqual(['a'])
    expect(out.accepted[0].relevanceReason).toContain('Probir: teorijski okvir')
    expect(out.maybe.map((r) => r.id)).toEqual(['b', 'd', 'e'])
    expect(out.maybe.find((r) => r.id === 'e')?.relevanceReason).toContain('Nije ocijenjeno.')
    expect('ok'.length).toBeLessThan(SCREEN_REASON_MIN)
  })
  it('"ne" ispada; id koji nije dan (model dodaje izvor) ne postaje izvor', () => {
    const out = applyModelScreening({ candidates: [c('a')], answer: answer([['a', 'ne', 'druga tema: energetska sigurnost'], ['novi', 'da']]), limit: 10 })
    expect(out.accepted).toEqual([])
    expect(out.rejected.map((r) => r.id)).toEqual(['a'])
    expect([...out.accepted, ...out.maybe, ...out.rejected].map((r) => r.id)).not.toContain('novi')
  })
  it('proturjecna dvostruka ocjena istog id-a vrijedi kao bez ocjene (nikad "da")', () => {
    const out = applyModelScreening({ candidates: [c('a')], answer: answer([['a', 'ne'], ['a', 'da']]), limit: 10 })
    expect(out.accepted).toEqual([])
    expect(out.maybe.map((r) => r.id)).toEqual(['a'])
  })
  it('pricuva popunjava mjesta koja je model odbio, odabir registra ima prednost, nikad iznad granice ni dopune', () => {
    const out = applyModelScreening({ candidates: [c('a'), c('b')], reserve: [c('r1'), c('r2'), c('r3')], answer: answer([['a', 'da'], ['b', 'ne'], ['r1', 'mozda'], ['r2', 'da'], ['r3', 'da']]), limit: 2 })
    expect(out.accepted.map((r) => r.id)).toEqual(['a', 'r2'])
    expect(out.maybe.map((r) => r.id)).toEqual(['r1', 'r3'])
    // Negativna kontrola: bez ijednog "da" nista ne ulazi, i kad je minimum izvora veci od nule.
    expect(applyModelScreening({ candidates: [c('a'), c('b')], reserve: [c('r1')], answer: answer([['a', 'mozda']]), limit: 2 }).accepted).toEqual([])
  })
})

describe('starost sama nije razlog za "ne" (Moravcsik 1993)', () => {
  const rows = (reason: string) => parseScreenAnswer(JSON.stringify({ ocjene: [{ id: 'a', ocjena: 'ne', razlog: reason }] }))
  it('"ne" zbog vremenskog prozora ili starosti postaje "mozda", razlog ostaje vidljiv', () => {
    for (const reason of ['izvan vremenskog prozora', 'Prestar rad (1993), izvan zadanog razdoblja', 'zastarjelo: objavljeno prije 2010']) {
      expect(rows(reason)).toEqual([{ id: 'a', verdict: 'maybe', reason }])
    }
  })
  it('negativna kontrola: "ne" zbog nerelevantnosti ostaje "ne", i kad razlog spominje godinu', () => {
    for (const reason of ['druga tema: erozija tla', 'rad iz 1994 o drugoj temi, izvan vremenskog prozora i nerelevantan', 'bez autora', 'enciklopedijski sažetak, starije izdanje']) {
      expect(rows(reason)[0].verdict).toBe('no')
    }
    expect(downgradeAgeOnlyNo('yes', 'izvan vremenskog prozora')).toBe('yes')
    expect(downgradeAgeOnlyNo('no', '')).toBe('no')
  })
})
