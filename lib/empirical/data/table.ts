// Studentova tablica (CSV, XLSX ili zalijepljeni retci) u ćelije teksta. Radi samo u pregledniku: sadržaj datoteke se
// ne šalje i ne sprema. Prvi neprazni redak je zaglavlje; vrijednosti se ne ispravljaju ni ne dopunjuju.

export interface RawTable {
  header: string[]
  rows: string[][]
  /** Znak decimala koji datoteka dokazano rabi; null kad se iz nje ne vidi ("1.234" može biti i tisućica). */
  decimal: ',' | '.' | null
}

export const DATA_LIMITS = { bytes: 5 * 1024 * 1024, rows: 20_000, columns: 200, cellChars: 500, sheetChars: 60_000_000 } as const

export class DataFileError extends Error {}

/** Retci CSV zapisa s navodnicima (RFC 4180): razdjelnik i novi redak unutar navodnika ostaju dio ćelije. */
function splitDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i += 1 } else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"' && !cell.trim()) { quoted = true; cell = '' } else if (c === delimiter) { row.push(cell); cell = '' } else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = '' } else cell += c
  }
  if (quoted) throw new DataFileError('Datoteka ima nezatvoren navodnik, pa stupce nije moguće pouzdano pročitati.')
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows
}

/** Razdjelnik koji zaglavlje i prvih nekoliko redaka dijeli na isti, najveći broj stupaca. */
function delimiterOf(text: string): string {
  let best = { delimiter: ';', score: 0 }
  for (const delimiter of ['\t', ';', ',', '|']) {
    let rows: string[][]
    try { rows = splitDelimited(text.split('\n').slice(0, 30).join('\n'), delimiter).filter((row) => row.some((cell) => cell.trim())) } catch { continue }
    const width = rows[0]?.length ?? 0
    const score = width < 2 ? 0 : width * (rows.filter((row) => row.length === width).length / rows.length) ** 4
    if (score > best.score) best = { delimiter, score }
  }
  return best.delimiter
}

/** Dokaz znaka decimala: broj iza zareza ili točke koji ne može biti skupina od tri znamenke, ili oba znaka zajedno. */
function decimalOf(rows: readonly (readonly string[])[]): RawTable['decimal'] {
  let comma = 0
  let dot = 0
  for (const value of rows.flat()) {
    const text = value.replace(/[\s%]/g, '')
    if (!/^[-−]?[\d.,]+$/.test(text)) continue
    if (/^[-−]?\d{1,3}(?:\.\d{3})+,\d+$/.test(text) || /^[-−]?(?:0,\d+|\d+,(?:\d{1,2}|\d{4,})|\d{4,},\d+)$/.test(text)) comma += 1
    else if (/^[-−]?\d{1,3}(?:,\d{3})+\.\d+$/.test(text) || /^[-−]?(?:0\.\d+|\d+\.(?:\d{1,2}|\d{4,})|\d{4,}\.\d+)$/.test(text)) dot += 1
  }
  return comma > dot ? ',' : dot > comma ? '.' : null
}

function toTable(cells: readonly (readonly string[])[], decimal?: RawTable['decimal']): RawTable {
  const clean = cells.map((row) => row.map((cell) => cell.replace(/\s+/g, ' ').trim().slice(0, DATA_LIMITS.cellChars))).filter((row) => row.some(Boolean))
  if (clean.length < 2) throw new DataFileError('Tablica treba redak s nazivima stupaca i barem jedan redak podataka.')
  if (clean.length - 1 > DATA_LIMITS.rows) throw new DataFileError(`Tablica ima više od ${DATA_LIMITS.rows.toLocaleString('hr-HR')} redaka.`)
  let width = 0
  for (const row of clean) row.forEach((cell, index) => { if (cell && index >= width) width = index + 1 })
  if (width > DATA_LIMITS.columns) throw new DataFileError(`Tablica ima više od ${DATA_LIMITS.columns} stupaca.`)
  const seen = new Map<string, number>()
  const header = Array.from({ length: width }, (_, index) => {
    const name = clean[0][index] || `Stupac ${index + 1}`
    const times = (seen.get(name) ?? 0) + 1
    seen.set(name, times)
    return times > 1 ? `${name} (${times})` : name
  })
  const rows = clean.slice(1).map((row) => Array.from({ length: width }, (_, index) => row[index] ?? ''))
  return { header, rows, decimal: decimal !== undefined ? decimal : decimalOf(rows) }
}

export function parseTextTable(raw: string): RawTable {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  // Excel ponekad u prvi redak upiše razdjelnik ("sep=;").
  const sep = /^sep=(.)\n/i.exec(text)
  const body = sep ? text.slice(sep[0].length) : text
  return toTable(splitDelimited(body, sep ? sep[1] : delimiterOf(body)))
}

const attr = (tag: string, name: string): string | null => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag)?.[1] ?? null
const unescapeXml = (text: string) => text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(lt|gt|quot|apos|amp));/gi, (_, hex, dec, name) => hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' } as Record<string, string>)[String(name).toLowerCase()])
/** Tekst svih <t> u nizu, bez fonetskih oznaka (rPh). */
const richText = (xml: string) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unescapeXml(m[1])).join('')

function columnIndex(ref: string): number {
  let index = 0
  for (const letter of ref.replace(/\d+$/, '')) index = index * 26 + letter.charCodeAt(0) - 64
  return index - 1
}

export interface SheetTable { name: string; table: RawTable }

/** Listovi radne knjige koji imaju podatke. Formule daju zadnju spremljenu vrijednost; greške (#N/A) ostaju prazne. */
export async function parseXlsx(bytes: ArrayBuffer | Uint8Array): Promise<SheetTable[]> {
  const { default: JSZip } = await import('jszip')
  const broken = () => new DataFileError('Datoteku nije moguće pročitati. Spremi je kao .xlsx ili .csv pa pokušaj ponovno.')
  let zip: Awaited<ReturnType<typeof JSZip.loadAsync>>
  try { zip = await JSZip.loadAsync(bytes) } catch { throw broken() }
  const read = async (path: string) => {
    const entry = zip.file(path)
    if (!entry) return null
    const text = (await entry.async('string')).replace(/<(\/?)[a-z]\w*:(?=(?:workbook|sheets?|Relationships?|sst|si|r|t|rPh|worksheet|sheetData|row|c|v|is)\b)/g, '<$1')
    if (text.length > DATA_LIMITS.sheetChars) throw new DataFileError('Tablica je prevelika za obradu u pregledniku.')
    return text
  }
  const workbook = await read('xl/workbook.xml')
  const relations = await read('xl/_rels/workbook.xml.rels')
  if (!workbook || !relations) throw broken()
  const targets = new Map([...relations.matchAll(/<Relationship\b([^>]*)>/g)].map((m) => [attr(m[1], 'Id'), attr(m[1], 'Target') ?? '']))
  const shared = [...((await read('xl/sharedStrings.xml')) ?? '').matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)].map((m) => richText(m[1]))
  const out: SheetTable[] = []
  for (const sheet of workbook.matchAll(/<sheet\b([^>]*)>/g)) {
    const target = targets.get(/\w+:id="([^"]*)"/.exec(sheet[1])?.[1] ?? '')
    // Google tablice i mnogi alati uz vidljiv list pišu state="visible": preskaču se samo stvarno skriveni.
    if (!target || (attr(sheet[1], 'state') ?? 'visible') !== 'visible') continue
    const xml = await read(target.startsWith('/') ? target.slice(1) : `xl/${target}`)
    if (!xml) continue
    const cells: string[][] = []
    for (const row of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      if (cells.length > DATA_LIMITS.rows + 1) break
      const values: string[] = []
      for (const cell of (row[1] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const index = columnIndex(attr(cell[1], 'r') ?? '')
        if (index < 0 || index > 16_383) continue
        const type = attr(cell[1], 't')
        const value = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(cell[2] ?? '')?.[1] ?? ''
        while (values.length < index) values.push('')
        values[index] = type === 's' ? shared[Number(value)] ?? '' : type === 'inlineStr' ? richText(cell[2] ?? '') : type === 'e' ? '' : type === 'b' ? (value === '1' ? 'da' : 'ne') : type === 'str' ? unescapeXml(value) : plainNumber(value)
      }
      cells.push(values)
    }
    // Brojevi iz radne knjige uvijek imaju točku; tekstualni brojevi se i dalje dokazuju iz zapisa.
    try { out.push({ name: unescapeXml(attr(sheet[1], 'name') ?? 'List'), table: toTable(cells, '.') }) } catch (error) { if (!(error instanceof DataFileError) || cells.length > 1) throw error }
  }
  if (!out.length) throw new DataFileError('U radnoj knjizi nema lista s podacima.')
  return out
}

/** Zapis broja iz XLSX-a bez eksponenta ("1E-3" u 0.001) i binarnog repa (0.30000000000000004). */
function plainNumber(raw: string): string {
  const value = Number(raw)
  return raw.trim() && Number.isFinite(value) ? String(Number(value.toPrecision(15))) : raw
}

export async function readDataFile(file: File): Promise<SheetTable[]> {
  if (file.size > DATA_LIMITS.bytes) throw new DataFileError('Datoteka je veća od 5 MB.')
  const name = file.name.toLowerCase()
  if (name.endsWith('.xlsx')) return parseXlsx(await file.arrayBuffer())
  if (/\.(?:csv|tsv|txt)$/.test(name)) {
    const bytes = await file.arrayBuffer()
    let text: string
    // Stariji Excel sprema CSV u Windows-1250; bez toga bi "č" postao zamjenski znak.
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { text = new TextDecoder('windows-1250').decode(bytes) }
    return [{ name: file.name, table: parseTextTable(text) }]
  }
  throw new DataFileError('Podržane su datoteke .csv i .xlsx. Stariji .xls spremi kao .xlsx.')
}

const NO_VALUE = new Set(['', '-', '.', '/', '#n/a', 'n/a', 'na', 'nan', 'null', 'nema', 'nema odgovora', 'bez odgovora', 'nepoznato'])
export const isBlank = (value: string): boolean => NO_VALUE.has(value.trim().toLocaleLowerCase('hr'))

/** Broj po znaku decimala datoteke. Bez dokaza znaka točka i zarez su decimale, a student to potvrđuje uz raspon. */
export function parseValue(raw: string, decimal: RawTable['decimal']): number | null {
  let text = raw.replace(/[\s\u00a0%]/g, '').replace(/−/g, '-')
  if (/^[-+]?\d+(?:\.\d+)?e[-+]?\d+$/i.test(text)) return Number(text)
  if (!/^[-+]?(?:\d[\d.,]*|[.,]\d+)$/.test(text)) return null
  const thousands = decimal === ',' ? /^[-+]?\d{1,3}(?:\.\d{3})+(?:,\d+)?$/ : decimal === '.' ? /^[-+]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/ : null
  if (thousands?.test(text)) text = text.replaceAll(decimal === ',' ? '.' : ',', '')
  else if (/^[-+]?\d{1,3}(?:([.,])\d{3})(?:\1\d{3})+$/.test(text)) text = text.replace(/[.,]/g, '')
  text = text.replace(',', '.')
  if (/[.,].*[.,]/.test(text)) return null
  const value = Number(text)
  return Number.isFinite(value) ? value : null
}

/** Zapis koji je i decimalni broj i tisućica ("1.234"), kad datoteka ne dokazuje znak decimala. */
export const isAmbiguousNumber = (raw: string): boolean => /^[-+−]?[1-9]\d{0,2}[.,]\d{3}$/.test(raw.replace(/\s/g, ''))
