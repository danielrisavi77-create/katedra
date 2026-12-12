import { describe, expect, it } from 'vitest'

import { hexId } from './test-fixtures'
import { paragraphUnits, proposedUnits, speakerTurnUnits, unitProblems } from './units'

const ITEM = { itemId: hexId(1), text: 'Prvi odlomak.\r\n\r\n  Drugi odlomak, s više riječi.  \n\n\nTreći.' }

describe('units of analysis (E3)', () => {
  it('splits paragraphs deterministically with offsets into the archived text', async () => {
    const units = await paragraphUnits(ITEM)
    expect(units.map((unit) => unit.text)).toEqual(['Prvi odlomak.', 'Drugi odlomak, s više riječi.', 'Treći.'])
    for (const unit of units) expect(ITEM.text.slice(unit.offset, unit.offset + unit.length)).toBe(unit.text)
    expect(units.every((unit) => unit.attribution.source === 'none' && unit.origin === 'paragraph')).toBe(true)
    const again = await paragraphUnits({ ...ITEM })
    expect(again.map((unit) => unit.unitId)).toEqual(units.map((unit) => unit.unitId))
    expect(await unitProblems(units, new Map([[ITEM.itemId, ITEM.text]]))).toEqual([])
  })

  it('accepts only verbatim model proposals and computes the offset itself', async () => {
    const result = await proposedUnits(ITEM, [
      { quote: 'Drugi   odlomak, s više', offset: 999 },
      { quote: 'Drugi odlomak, s manje' },
      { quote: 'Drugi odlomak, s više' },
      { quote: 'odlomak, s više riječi.' },
    ])
    expect(result.units).toHaveLength(1)
    expect(result.units[0].text).toBe('Drugi odlomak, s više')
    expect(result.units[0].origin).toBe('model_proposal')
    expect(result.rejected).toEqual([
      { itemId: ITEM.itemId, index: 1, reason: 'quote_not_verbatim' },
      { itemId: ITEM.itemId, index: 2, reason: 'duplicate' },
      { itemId: ITEM.itemId, index: 3, reason: 'overlap' },
    ])
  })

  it('takes speaker attribution only from the parser turns', async () => {
    const text = 'PREDSJEDNIK: Otvaram sjednicu. ZASTUPNIK X: Elita nas je izdala.'
    const item = { itemId: hexId(2), text }
    const turns = [{ speaker: 'PREDSJEDNIK', offset: 13, length: 18 }, { speaker: 'Zastupnik X', party: 'Stranka', offset: 44, length: 20 }]
    const byTurn = await speakerTurnUnits(item, turns)
    expect(byTurn.units.map((unit) => [unit.attribution.speaker, unit.text])).toEqual([['PREDSJEDNIK', 'Otvaram sjednicu.'], ['Zastupnik X', 'Elita nas je izdala.']])
    const proposed = await proposedUnits(item, [{ quote: 'Elita nas je izdala' }], turns)
    expect(proposed.units[0].attribution).toEqual({ speaker: 'Zastupnik X', party: 'Stranka', source: 'parser' })
    const bad = await speakerTurnUnits(item, [{ speaker: 'A', offset: 60, length: 50 }, { speaker: 'B', offset: 13, length: 18 }, { speaker: 'C', offset: 20, length: 5 }])
    expect(bad.rejected.map((item) => item.reason)).toEqual(['out_of_range', 'overlap'])
  })

  it('negative control: a unit whose text or id does not match the archive is reported', async () => {
    const [unit] = await paragraphUnits(ITEM)
    const archive = new Map([[ITEM.itemId, ITEM.text]])
    expect(await unitProblems([{ ...unit, text: 'Prvi odlomak!' }], archive)).not.toEqual([])
    expect(await unitProblems([{ ...unit, offset: unit.offset + 1, text: ITEM.text.slice(unit.offset + 1, unit.offset + 1 + unit.length) }], archive)).not.toEqual([])
    expect(await unitProblems([unit], new Map())).not.toEqual([])
  })
})

describe('paragraph split is independent of the newline encoding (review thread, PR #132)', () => {
  it('a single CRLF inside a paragraph does not split it; a blank CRLF line does', async () => {
    const crlf = await paragraphUnits({ itemId: hexId(7), text: 'Prvi redak.\r\nDrugi redak.\r\n\r\nNovi odlomak.' })
    const lf = await paragraphUnits({ itemId: hexId(7), text: 'Prvi redak.\nDrugi redak.\n\nNovi odlomak.' })
    expect(crlf.map((unit) => unit.text)).toEqual(['Prvi redak.\r\nDrugi redak.', 'Novi odlomak.'])
    expect(lf.map((unit) => unit.text.replace(/\r/g, ''))).toEqual(crlf.map((unit) => unit.text.replace(/\r/g, '')))
    // Samostalni CR i dalje je prijelom (stari Mac zapis).
    expect((await paragraphUnits({ itemId: hexId(7), text: 'A je.\r\rB je.' })).map((unit) => unit.text)).toEqual(['A je.', 'B je.'])
  })
})
