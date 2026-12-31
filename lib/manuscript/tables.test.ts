import { describe, expect, it } from 'vitest'

import { manuscriptToExportModel } from './docx-model'
import { collectFootnotes } from './footnotes'
import { createManuscript, documentText, plainTextDocument, countDocumentWords } from './model'
import { isValidTableNode, parsePastedTable, parseTableText, TABLE_LIMITS, tableData, tableNode, tableText, withMarkdownTables } from './tables'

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

describe('markdown tablica iz teksta modela (izvoz test rukopisa 2026-12-22)', () => {
  const PIPES = '| Pojam | Mjera |\n|---|:--:|\n| Alat | broj, udio |'
  const ROWS = [['Pojam', 'Mjera'], ['Alat', 'broj, udio']]
  const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })

  it('natpis ispred i izvor iza ulaze u isti blok, a susjedni tekst ostaje', () => {
    const doc = plainTextDocument(`Tablica 1 prikazuje pojmove.\n\nTablica 1. Operacionalizacija\n\n${PIPES}\n\nIzvor: vlastita izrada.\n\nDalje.`)
    expect(doc.content).toEqual([
      paragraph('Tablica 1 prikazuje pojmove.'),
      tableNode({ caption: 'Operacionalizacija', source: 'vlastita izrada.', rows: ROWS }),
      paragraph('Dalje.'),
    ])
    expect(plainTextDocument(documentText(doc))).toEqual(doc)
  })

  it('bez natpisa i izvora polja ostaju prazna, a ništa se ne izmišlja', () => {
    expect(plainTextDocument(`Uvod.\n\n${PIPES}`).content).toEqual([paragraph('Uvod.'), tableNode({ caption: '', source: '', rows: ROWS })])
  })

  it('već spremljen rukopis s okomitim crtama u odlomku izvozi se kao tablica', () => {
    const manuscript = createManuscript({ projectId: 'p', workType: 'z' })
    manuscript.sections = [{ ...manuscript.sections[0], content: { type: 'doc', content: [paragraph('Tablica 2: Plan'), paragraph(PIPES)] } }]
    expect(manuscriptToExportModel(manuscript).sections[0].blocks).toEqual([{ type: 'table', runs: [], table: { caption: 'Plan', source: '', rows: ROWS } }])
  })

  it('fusnota u ćeliji, uz izvor i u natpisu ostaje u tablici, a "Izvor:" se ne ispisuje dvaput', () => {
    const text = 'Tablica 1. Mjerila^[Anić, Nadzor, 2020]\n\n| Mjerilo | Pitanje |\n|---|---|\n| Svrha | Zašto?^[Babić, Radno pravo, 2021, str. 5] |\n\nIzvor: izrada autora.^[Cvitić, Privatnost, 2022]'
    const doc = plainTextDocument(text)
    expect(doc.content).toEqual([tableNode({ caption: 'Mjerila', source: 'izrada autora.^[Cvitić, Privatnost, 2022]^[Anić, Nadzor, 2020]', rows: [['Mjerilo', 'Pitanje'], ['Svrha', 'Zašto?^[Babić, Radno pravo, 2021, str. 5]']] })])
    expect(collectFootnotes(doc)).toEqual(['Babić, Radno pravo, 2021, str. 5', 'Cvitić, Privatnost, 2022', 'Anić, Nadzor, 2020'])
    expect(plainTextDocument(documentText(doc))).toEqual(doc)
  })

  it('negativna kontrola: bez retka crtica ili s predugom ćelijom tekst ostaje odlomak', () => {
    for (const text of ['| a | b |\n| c | d |\n| e | f |', `| a | b |\n|---|---|\n| ${'x'.repeat(TABLE_LIMITS.cellChars + 1)} | d |`]) {
      const nodes = plainTextDocument(text).content ?? []
      expect(nodes.map((node) => node.type), text.slice(0, 40)).toEqual(['paragraph'])
      expect(withMarkdownTables(nodes)).toEqual(nodes)
    }
  })
})

describe('tablica koju je model napisao u jednom odlomku', () => {
  const block = 'Tablica 1. Pregled navika\n| Skupina | Udio |\n| --- | --- |\n| Mladi | 40 |\nIzvor: izradio autor'
  it('postaje blok s natpisom i izvorom, a tekst oko nje ostaje', () => {
    const content = plainTextDocument(`Uvodna rečenica.\n\n${block}\n\nZaključna rečenica.`).content ?? []
    expect(content.map((node) => node.type)).toEqual(['paragraph', 'dataTable', 'paragraph'])
    expect(tableData(content[1])).toMatchObject({ caption: 'Pregled navika', source: 'izradio autor', rows: [['Skupina', 'Udio'], ['Mladi', '40']] })
    // Bez retka izvora, s odlomkom odmah iza tablice.
    expect((plainTextDocument(`${block.replace('\nIzvor: izradio autor', '')}\n\nDalje.`).content ?? []).map((node) => node.type)).toEqual(['dataTable', 'paragraph'])
  })
  it('negativna kontrola: natpis bez redaka i rečenica o tablici ostaju odlomci', () => {
    for (const text of ['Tablica 1. Pregled navika\nIzvor: izradio autor', 'Tablica 1 pokazuje | znak | u rečenici.']) expect((plainTextDocument(text).content ?? []).map((node) => node.type)).toEqual(['paragraph'])
  })
})
