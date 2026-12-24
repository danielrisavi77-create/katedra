import { describe, expect, it } from 'vitest'

import { paginate, type FlowBlock } from './paginate'

const box = { height: 100, noteHeight: () => 10, noteRule: 5 }
const text = (id: string, lines: number, extra: Partial<FlowBlock> = {}): FlowBlock => ({ id, before: 0, after: 0, minLines: 2, lines: Array.from({ length: lines }, () => ({ height: 10 })), ...extra })
const shape = (blocks: FlowBlock[], b = box) => paginate(blocks, b).map((page) => page.slices.map((slice) => `${slice.id}:${slice.from}-${slice.to}`))

describe('raspored po stranicama', () => {
  it('dijeli odlomak po recima i nijedan redak ne gubi ni ne udvaja', () => {
    expect(shape([text('a', 25)])).toEqual([['a:0-10'], ['a:10-20'], ['a:20-25']])
  })

  it('ne ostavlja jedan redak odlomka sam na dnu ni na vrhu stranice', () => {
    expect(shape([text('a', 9), text('b', 4)])).toEqual([['a:0-9'], ['b:0-4']])
    expect(shape([text('a', 7), text('b', 4)])).toEqual([['a:0-7', 'b:0-2'], ['b:2-4']])
    // Negativna kontrola: kad ima mjesta za oba dijela, odlomak se dijeli gdje stranica završi.
    expect(shape([text('a', 7), text('b', 6)])).toEqual([['a:0-7', 'b:0-3'], ['b:3-6']])
  })

  it('naslov ne ostaje na dnu stranice bez svojeg odlomka', () => {
    const heading = text('h', 1, { keepNext: true, minLines: 0 })
    expect(shape([text('a', 9), heading, text('b', 4)])).toEqual([['a:0-9'], ['h:0-1', 'b:0-4']])
    // Bez veze sa sljedećim naslov bi ostao dolje.
    expect(shape([text('a', 9), { ...heading, keepNext: false }, text('b', 4)])).toEqual([['a:0-9', 'h:0-1'], ['b:0-4']])
  })

  it('fusnota zauzima mjesto na stranici na kojoj stoji njezina oznaka', () => {
    const lines = Array.from({ length: 12 }, (_, index) => ({ height: 10, notes: index === 3 ? [1] : [] }))
    const pages = paginate([text('a', 0, { lines })], box)
    expect(pages.map((page) => page.notes)).toEqual([[1], []])
    expect(pages[0].slices[0]).toEqual({ id: 'a', from: 0, to: 8 })
  })

  it('poglavlje počinje na novoj stranici, a blok viši od stranice ne zaustavlja raspored', () => {
    expect(shape([text('a', 2), text('b', 2, { breakBefore: true })])).toEqual([['a:0-2'], ['b:0-2']])
    expect(shape([text('a', 2), text('slika', 1, { minLines: 0, lines: [{ height: 400 }] }), text('b', 2)])).toEqual([['a:0-2'], ['slika:0-1'], ['b:0-2']])
  })
})
