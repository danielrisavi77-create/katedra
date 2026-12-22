// @vitest-environment node
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { analyzeStudentTable } from './analyze'
import { isJmbg, isOib, personalDataIn, reviewColumns, withoutColumns } from './columns'
import { parseStudentData, studentResults } from './student-data'
import { isAmbiguousNumber, parseTextTable, parseValue, parseXlsx, readDataFile } from './table'

async function xlsx(sheet: string, shared = '', extra: { state?: string } = {}) {
  const zip = new JSZip()
  zip.file('xl/workbook.xml', `<workbook xmlns:r="x"><sheets><sheet name="Podaci" sheetId="1"${extra.state ? ` state="${extra.state}"` : ''} r:id="rId1"/></sheets></workbook>`)
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Type="t" Target="worksheets/sheet1.xml"/></Relationships>')
  if (shared) zip.file('xl/sharedStrings.xml', `<sst>${shared}</sst>`)
  zip.file('xl/worksheets/sheet1.xml', `<worksheet><sheetData>${sheet}</sheetData></worksheet>`)
  return zip.generateAsync({ type: 'uint8array' })
}

describe('čitanje tablice', () => {
  it('CSV s navodnicima, zarezom u ćeliji, BOM-om i praznim retkom', () => {
    const table = parseTextTable('\uFEFFgrad,"dob, godine",ocjena\r\n"Rijeka, centar",21,"3"\r\n\r\nSplit,,4\r\n')
    expect(table.header).toEqual(['grad', 'dob, godine', 'ocjena'])
    expect(table.rows).toEqual([['Rijeka, centar', '21', '3'], ['Split', '', '4']])
  })
  it('zalijepljeno iz Excela i decimalni zarez uz točku tisućica', () => {
    const table = parseTextTable('regija\tprihod\tudio\nA\t1.234\t12,5\nB\t2.345\t9,1')
    expect(table.decimal).toBe(',')
    expect(parseValue('1.234', table.decimal)).toBe(1234)
    expect(parseValue('12,5', table.decimal)).toBe(12.5)
  })
  it('engleski zapis: 0.125 nije 125', () => {
    const table = parseTextTable('a,b\n0.125,1\n0.250,2')
    expect(table.decimal).toBe('.')
    expect(parseValue('0.125', table.decimal)).toBe(0.125)
    expect(parseValue('1.234', table.decimal)).toBe(1.234)
  })
  it('dvojben zapis se označi umjesto da se pogodi', () => {
    const table = parseTextTable('a;b\n1.234;x\n2.345;y')
    expect(table.decimal).toBeNull()
    expect(isAmbiguousNumber('1.234')).toBe(true)
    expect(reviewColumns(table)[0].ambiguousNumbers).toBe(true)
  })
  it('tekst koji nije broj ne postaje broj', () => {
    for (const value of ['oko 5', '5-6', '12.12.2026.', '', 'da']) expect(parseValue(value, ',')).toBeNull()
  })
  it('XLSX: dijeljeni tekst, brojevi, preskočene ćelije, greška formule i skriveni list', async () => {
    const shared = '<si><t>Spol</t></si><si><r><t>Do</t></r><r><t xml:space="preserve">b &amp; g</t></r></si><si><t>ž</t></si>'
    const [sheet] = await parseXlsx(await xlsx('<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="C2"><v>0.30000000000000004</v></c></row><row r="3"><c r="A3" t="inlineStr"><is><t>m</t></is></c><c r="B3"><v>7</v></c><c r="C3" t="e"><f>1/0</f><v>#DIV/0!</v></c></row>', shared))
    expect(sheet.table.header).toEqual(['Spol', 'Stupac 2', 'Dob & g'])
    expect(sheet.table.rows).toEqual([['ž', '', '0.3'], ['m', '7', '']])
    await expect(parseXlsx(await xlsx('<row r="1"><c r="A1"><v>1</v></c></row>', '', { state: 'hidden' }))).rejects.toThrow(/nema lista/)
    await expect(parseXlsx(new Uint8Array([1, 2, 3]))).rejects.toThrow(/nije moguće pročitati/)
  })
  it('XLSX iz Google tablica: list sa state="visible" se čita, skriveni i vrlo skriveni ne', async () => {
    const rows = '<row r="1"><c r="A1" t="inlineStr"><is><t>dob</t></is></c></row><row r="2"><c r="A2"><v>21</v></c></row>'
    const [sheet] = await parseXlsx(await xlsx(rows, '', { state: 'visible' }))
    expect(sheet.table.rows).toEqual([['21']])
    for (const state of ['hidden', 'veryHidden']) await expect(parseXlsx(await xlsx(rows, '', { state }))).rejects.toThrow(/nema lista/)
  })

  it('CSV iz starijeg Excela (Windows-1250) i nepodržana vrsta', async () => {
    const bytes = new Uint8Array([...'spol;x\n'].map((c) => c.charCodeAt(0)).concat([0x9e, 0x3b, 0x31]))
    expect((await readDataFile(new File([bytes], 'a.csv')))[0].table.rows[0]).toEqual(['ž', '1'])
    await expect(readDataFile(new File(['x'], 'a.xls'))).rejects.toThrow(/\.xlsx/)
  })
})

describe('osobni podaci', () => {
  it('OIB i JMBG samo uz ispravnu kontrolnu znamenku', () => {
    expect(isOib('69435151530')).toBe(true)
    expect(isOib('69435151531')).toBe(false)
    expect(isJmbg('0101990330000')).toBe(true)
    expect(isJmbg('0101990330001')).toBe(false)
    expect(isJmbg('4101990330001')).toBe(false)
  })
  it.each([
    ['Ime i prezime', ['x'], 'ime'], ['ispitanik', ['Ana Horvat', 'Marko Babić', 'Iva Novak'], 'ime'], ['kontakt', ['a.b@skole.hr', ''], 'e-pošta'],
    ['broj', ['091 234 5678', '+385 98 765 432'], 'telefon'], ['oznaka', ['69435151530'], 'oib'], ['napomena', ['javi se na 0912345678'], 'telefon'], ['Dob', ['12.3.1999.'], 'datum rođenja'], ['Email adresa', ['-'], 'e-pošta'],
  ])('stupac "%s" je prepoznat', (header, values, kind) => expect(personalDataIn(header as string, values as string[])).toContain(kind))
  it.each([
    ['Dob', ['21', '34']], ['Grad', ['Grad Zagreb', 'Sveta Nedelja', 'Velika Gorica']], ['Prihod', ['12345678901', '20000']], ['Naziv poduzeća', ['Hotel Jadran', 'Tvornica Kruha']], ['Vrijeme odziva', ['0,123', '1,5']], ['Odgovor', ['Uopće se ne slažem', 'Slažem se']],
  ])('stupac "%s" nije osobni podatak (negativna kontrola)', (header, values) => expect(personalDataIn(header as string, values as string[])).toEqual([]))
  it('uklonjeni stupac nestaje iz tablice', () => {
    const table = parseTextTable('ime;dob\nAna;20\nIva;22')
    expect(withoutColumns(table, new Set([0]))).toMatchObject({ header: ['dob'], rows: [['20'], ['22']] })
  })
})

describe('pregled stupaca', () => {
  const rows = Array.from({ length: 20 }, (_, i) => [i + 1, i % 2 + 1, i % 5 + 1, 18 + i * 1.5, i === 3 ? 'oko 5' : i, `Mislim da je tema broj ${i} važna`, i === 2 ? '' : 'da'].join(';'))
  const review = reviewColumns(parseTextTable(['id;spol;tvrdnja;mjera;sati;komentar;prisutan', ...rows].join('\n')))
  it('predlaže vrstu, a praznine i neispravne vrijednosti broji', () => {
    expect(review.map((item) => item.suggested)).toEqual(['izostavi', 'kategorija', 'redoslijed', 'broj', 'broj', 'izostavi', 'kategorija'])
    expect(review[4].notNumeric).toBe(1)
    expect(review[6].missing).toBe(1)
    expect(review[2].missingCode).toBeNull()
  })
})

describe('zapis u rukopisu', () => {
  const table = parseTextTable('skupina;x\na;1\na;2\nb;3\nb;5')
  const make = async () => ({ schemaVersion: 1, status: 'imam', at: '', results: await analyzeStudentTable({ table, variables: [{ index: 0, label: 'skupina', kind: 'kategorija' }, { index: 1, label: 'x', kind: 'broj' }] }) })
  it('izmijenjena brojka, prikaz bez retka knjige ili osobni podatak ruše cijeli zapis', async () => {
    expect(studentResults({ studentData: parseStudentData(await make())! })?.n).toBe(4)
    const value = await make(); value.results.ledger.find((row) => row.id === 'V2.m')!.value = 9
    expect(parseStudentData(value)).toBeNull()
    const cell = await make(); cell.results.displays.find((item) => item.id === 'T-opis')!.rows[1][2] = '7,77'
    expect(parseStudentData(cell)).toBeNull()
    const personal = await make(); personal.results.origin = 'javite se na ana@primjer.hr'
    expect(parseStudentData(personal)).toBeNull()
    const n = await make(); n.results.n = 400
    expect(parseStudentData(n)).toBeNull()
  })
  it('odgovor bez podataka ne nosi rezultate', () => {
    expect(parseStudentData({ schemaVersion: 1, status: 'nemam', alternative: 'pregled', at: 'x', results: {} })).toEqual({ schemaVersion: 1, status: 'nemam', alternative: 'pregled', at: 'x' })
    expect(parseStudentData({ schemaVersion: 1, status: 'možda' })).toBeNull()
  })
})
