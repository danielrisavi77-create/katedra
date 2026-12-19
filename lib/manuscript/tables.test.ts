import { describe, expect, it } from 'vitest'

import { documentText, plainTextDocument, countDocumentWords } from './model'
import { isValidTableNode, parsePastedTable, parseTableText, TABLE_LIMITS, tableData, tableNode, tableText } from './tables'

const DATA = { caption: 'Udio po godinama', source: 'DZS (2024)', rows: [['Godina', 'Udio (%)'], ['2023', '12,5'], ['2024', '13,1']] }

describe('tablice u rukopisu', () => {
  it('lijepljenje iz Excela (tabulatori), markdowna (|) i CSV-a sa ;', () => {
    expect(parsePastedTable('Godina\tUdio\n2023\t12,5\n\n')).toEqual([['Godina', 'Udio'], ['2023', '12,5']])
    expect(parsePastedTable('| Godina | Udio |\n|---|---|\n| 2023 | 12,5 |')).toEqual([['Godina', 'Udio'], ['2023', '12,5']])
    expect(parsePastedTable('Godina;Udio\n2023;12,5')).toEqual([['Godina', 'Udio'], ['2023', '12,5']])
    // Kraći redak se dopunjava praznim ćelijama, a brojke ostaju točno kako su zalijepljene.
    expect(parsePastedTable('A\tB\tC\n1\t2')).toEqual([['A', 'B', 'C'], ['1', '2', '']])
  })

  it('tekst > rukopis > tekst čuva tablicu, a opseg je ne broji', () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Uvod.' }] }, tableNode(DATA), { type: 'paragraph', content: [{ type: 'text', text: 'Kraj.' }] }] }
    const text = documentText(doc)
    expect(text).toBe(`Uvod.\n\n${tableText(DATA)}\n\nKraj.`)
    expect(plainTextDocument(text)).toEqual(doc)
    expect(countDocumentWords(doc)).toBe(2)
  })

  it('negativna kontrola: odlomak koji samo počinje s "Tablica:" bez redaka i izvora ostaje odlomak', () => {
    expect(parseTableText('Tablica: prikazuje rast.')).toBeNull()
    expect(parseTableText('Tablica: x\nobičan redak\nIzvor: y')).toBeNull()
  })

  it('provjera spremljenog čvora: tekst unutar granica, bez djece', () => {
    expect(isValidTableNode(tableNode(DATA) as Record<string, unknown>)).toBe(true)
    expect(isValidTableNode({ type: 'dataTable', attrs: { ...DATA, rows: [[1, 2]] } })).toBe(false)
    expect(isValidTableNode({ type: 'dataTable', attrs: { ...DATA, rows: [] } })).toBe(false)
    expect(isValidTableNode({ type: 'dataTable', attrs: DATA, content: [] })).toBe(false)
    expect(isValidTableNode({ type: 'dataTable', attrs: { ...DATA, rows: [['x'.repeat(TABLE_LIMITS.cellChars + 1)]] } })).toBe(false)
  })

  it('tableData poravnava stupce i odbacuje prazne retke', () => {
    expect(tableData({ type: 'dataTable', attrs: { caption: ' a ', source: 'b', rows: [['x', 'y'], ['', ''], ['z']] } })).toEqual({ caption: 'a', source: 'b', rows: [['x', 'y'], ['z', '']] })
    expect(tableData({ type: 'paragraph' })).toBeNull()
  })
})
