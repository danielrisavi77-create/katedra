// Izgled prikaza na zaslonu radnog stola: iste odluke o bojama i crtama kao u Word izvozu (docx-document.ts), kao podaci.
import { parseNumber } from './charts'
import { withoutFootnotes } from './footnotes'
import { effectiveColors, effectiveTableLook, INK, seriesOf, tableColors, type ColorsValue, type DisplayRule, type DisplayStyleV1, type TableLook } from './palette'

export interface DisplayContext { style?: DisplayStyleV1; rule?: DisplayRule }

export interface TableView {
  look: TableLook
  /** Samo obojeni izgled: ploha i tekst zaglavlja, ton svakog drugog retka. */
  header?: string
  headerText?: string
  band?: string
  /** Boja vodoravnih crta. */
  rule: string
  /** Brojčani stupci (poravnati desno, kao u izvozu). */
  numeric: boolean[]
}

export const displayColors = (own: ColorsValue | undefined, { style, rule }: DisplayContext): ColorsValue => effectiveColors({ own, style, rule })

export function tableView(data: { rows: readonly string[][]; colors?: ColorsValue }, context: DisplayContext): TableView {
  const colors = displayColors(data.colors, context)
  const look = effectiveTableLook(colors, context.style, context.rule)
  const palette = look === 'obojeno' ? tableColors(seriesOf(colors) ?? [INK]) : null
  const width = Math.max(1, ...data.rows.map((row) => row.length))
  const body = data.rows.slice(1)
  return {
    look, rule: palette?.rule ?? INK, ...(palette ? { header: palette.header, headerText: palette.headerText, band: palette.band } : {}),
    numeric: Array.from({ length: width }, (_, column) => look !== 'mreza' && column > 0 && body.length > 0
      && body.every((row) => !row[column] || parseNumber(withoutFootnotes(row[column])) !== null) && body.some((row) => Boolean(row[column]))),
  }
}

type Css = { background?: string; color?: string; textAlign?: 'right'; borderTop?: string; borderBottom?: string; borderLeft?: string; borderRight?: string }

/** Stil ćelije: `index` je redak s prvim retkom kao zaglavljem (0), `last` zadnji redak tablice. */
export function cellStyle(view: TableView, index: number, column: number, last: number): Css {
  const align: Css = view.numeric[column] ? { textAlign: 'right' } : {}
  if (view.look === 'mreza') return align
  const line = `1.3px solid ${view.rule}`
  return {
    ...align, borderLeft: '0', borderRight: '0',
    borderTop: index === 0 ? line : '0',
    borderBottom: index === last ? line : view.look === 'crte' && index === 0 ? `0.7px solid ${view.rule}` : '0',
    ...(view.header && index === 0 ? { background: view.header, color: view.headerText } : {}),
    ...(view.band && index > 0 && index % 2 === 0 ? { background: view.band } : {}),
  }
}
