// Testovi prikaza (WP-P1): hrvatski zapis, natpisi i izvor, svaka prikazana brojka prati ledgerId, zbrojevi prolaze checkTables,
// SVG kao podatak (snapshot). Negativne kontrole: izmišljen ledgerId i ručno promijenjena brojka obaraju provjeru.

import { describe, expect, it } from 'vitest'
import { checkTables } from '../quality/numbers/tables'
import {
  buildChart,
  buildDisplays,
  buildTable,
  formatDateHr,
  formatHr,
  formatP,
  niceScale,
  roundHalfAway,
  sourceLine,
  tableToMarkdown,
  type ChartSpec,
  type SourceSpec,
  type TableSpec,
} from './displays'
import type { StatsLedgerEntry } from './ledger'

/** Redak knjige izračuna (L1); prikaz čita samo id i vrijednost, ostala polja su ugovor retka. */
const row = (id: string, value: number): StatsLedgerEntry => ({
  id,
  method: 'descriptives',
  inputs: { datasetHash: 'a'.repeat(64), variables: ['x'], filter: null, weights: null },
  decisions: [],
  value,
  display: String(value),
  unit: null,
  n: 1,
})

const ledger: StatsLedgerEntry[] = [
  row('T1.a', 1234.5678),
  row('T1.b', 765.4322),
  row('T1.tot', 2000),
  row('S.a', 61.7284),
  row('S.b', 38.2716),
  row('S.tot', 100),
  row('G.2019', 3.2),
  row('G.2020', -8.1),
  row('G.2021', 13.04),
  row('X.1', 10),
  row('X.2', 20),
  row('Y.1', 1.5),
  row('Y.2', 2.75),
]
const own: SourceSpec = { kind: 'own_calculation', basedOn: [{ name: 'Eurostat', dataset: 'nama_10_gdp', retrievedAt: '2026-12-12' }] }

describe('hrvatski zapis brojeva', () => {
  it('decimalni zarez, točka tisućica, bez -0', () => {
    expect(formatHr(1234.5678, 2)).toBe('1.234,57')
    expect(formatHr(1234567, 0)).toBe('1.234.567')
    expect(formatHr(999.5, 0)).toBe('1.000')
    expect(formatHr(-0.004, 2)).toBe('0,00')
    expect(formatHr(-8.1, 1)).toBe('-8,1')
    expect(formatHr(12, 1)).toBe('12,0')
  })
  it('zaokruživanje pola od nule bez binarnih artefakata', () => {
    expect(roundHalfAway(1.005, 2)).toBe(1.01)
    expect(roundHalfAway(-2.5, 0)).toBe(-3)
    expect(formatHr(0.125, 2)).toBe('0,13')
  })
  it('p-vrijednost i datum', () => {
    expect(formatP(0.0004)).toBe('< 0,001')
    expect(formatP(0.0321)).toBe('0,032')
    expect(formatDateHr('2026-12-12')).toBe('12. 12. 2026.')
    expect(() => formatDateHr('2026-02-30')).toThrow()
    expect(() => formatDateHr('12.12.2026')).toThrow()
  })
})

describe('redak izvora', () => {
  it('vlastiti izračun i vanjski izvor', () => {
    expect(sourceLine(own)).toBe('Izvor: autorov izračun prema Eurostat, nama_10_gdp, preuzeto 12. 12. 2026.')
    expect(sourceLine({ kind: 'external', sources: [{ name: 'DZS' }, { name: 'Svjetska banka', dataset: 'NY.GDP.MKTP.KD.ZG' }] })).toBe('Izvor: DZS; Svjetska banka, NY.GDP.MKTP.KD.ZG.')
  })
  it('izvor je obavezan', () => {
    expect(() => sourceLine({ kind: 'own_calculation', basedOn: [] })).toThrow(/obavezan/)
    expect(() => sourceLine({ kind: 'external', sources: [{ name: ' ' }] })).toThrow()
  })
})

const tableSpec: TableSpec = {
  title: 'Raspodjela po skupinama',
  labelHeader: 'Skupina',
  columns: [
    { header: 'Broj', decimals: 0 },
    { header: 'Udio (%)', decimals: 1, unit: '%', sumsTo100: true },
  ],
  rows: [
    { label: 'A', cells: [{ ledgerId: 'T1.a' }, { ledgerId: 'S.a' }] },
    { label: 'B', cells: [{ ledgerId: 'T1.b' }, { ledgerId: 'S.b' }] },
    { label: 'Ukupno', total: true, cells: [{ ledgerId: 'T1.tot' }, { ledgerId: 'S.tot' }] },
  ],
  source: own,
  note: 'n = 2.000',
}

describe('tablica', () => {
  const t = buildTable(tableSpec, ledger, 1)
  it('natpis iznad, izvor ispod, snapshot markdowna', () => {
    expect(t.caption).toBe('Tablica 1. Raspodjela po skupinama')
    expect(tableToMarkdown(t)).toMatchInlineSnapshot(`
      "Tablica 1. Raspodjela po skupinama

      | Skupina | Broj | Udio (%) |
      | --- | --- | --- |
      | A | 1.235 | 61,7 % |
      | B | 765 | 38,3 % |
      | Ukupno | 2.000 | 100,0 % |

      Izvor: autorov izračun prema Eurostat, nama_10_gdp, preuzeto 12. 12. 2026.
      n = 2.000"
    `)
  })
  it('svaka brojčana ćelija prati ledgerId i njezin tekst je izveden iz vrijednosti knjige', () => {
    const byId = new Map(ledger.map((e) => [e.id, e]))
    let numeric = 0
    for (const r of t.rows)
      for (const [j, c] of r.cells.entries()) {
        if (c.kind === 'label') {
          expect(c.ledgerId).toBeNull()
          continue
        }
        numeric++
        const col = tableSpec.columns[j - 1]
        const e = byId.get(c.ledgerId as string)
        expect(e, `ledgerId ${c.ledgerId}`).toBeDefined()
        expect(c.text).toBe(`${formatHr((e as StatsLedgerEntry).value, col.decimals ?? 0)}${col.unit ? ` ${col.unit}` : ''}`)
        expect(c.value).toBe((e as StatsLedgerEntry).value)
      }
    expect(numeric).toBe(6)
    expect([...t.ledgerIds].sort()).toEqual(['S.a', 'S.b', 'S.tot', 'T1.a', 'T1.b', 'T1.tot'])
  })
  it('zbrojevi prolaze checkTables, a nalaz je error samo kad stvarno ne zbraja', () => {
    expect(t.findings.filter((f) => f.severity === 'error')).toEqual([])
    expect(checkTables(tableToMarkdown(t)).nalazi).toEqual([])
    const bad = buildTable({ ...tableSpec, rows: [tableSpec.rows[0], tableSpec.rows[1], { label: 'Ukupno', total: true, cells: [{ ledgerId: 'T1.a' }, { ledgerId: 'S.tot' }] }] }, ledger, 1)
    expect(bad.findings.some((f) => f.severity === 'error' && f.code === 'ukupno_ne_zbraja')).toBe(true)
  })
  it('udjeli koji ne daju 100 su error; zaokruživanje je warning s odlukom', () => {
    const l2 = [...ledger, row('U.a', 33.33), row('U.b', 33.33), row('U.c', 33.34), row('U.d', 40)]
    const spec = (ids: string[]): TableSpec => ({ ...tableSpec, columns: [{ header: 'Udio', decimals: 1, unit: '%', sumsTo100: true }], rows: ids.map((id, i) => ({ label: `r${i}`, cells: [{ ledgerId: id }] })) })
    expect(buildTable(spec(['U.a', 'U.b', 'U.c']), l2, 1).findings.filter((f) => f.severity === 'error')).toEqual([])
    const warn = buildTable(spec(['U.a', 'U.b', 'U.c']), l2, 1)
    expect(warn.findings.some((f) => f.severity === 'warning')).toBe(true)
    expect(warn.decisions.some((d) => d.includes('zaokruživanje'))).toBe(true)
    expect(buildTable(spec(['U.a', 'U.d']), l2, 1).findings.some((f) => f.severity === 'error' && f.code === 'udjeli_ne_daju_100')).toBe(true)
  })
  it('n/d ima razlog i ne nosi broj; svaki rezultat ima decisions', () => {
    const u = buildTable({ ...tableSpec, rows: [{ label: 'A', cells: [{ ledgerId: 'T1.a' }, { unavailable: 'nema podataka za 2020.' }] }] }, ledger, 2)
    expect(u.rows[0].cells[2]).toMatchObject({ kind: 'unavailable', text: 'n/d', ledgerId: null, value: null, reason: 'nema podataka za 2020.' })
    expect(u.decisions.length).toBeGreaterThan(0)
    expect(t.decisions.length).toBeGreaterThan(0)
    expect(() => buildTable({ ...tableSpec, rows: [{ label: 'A', cells: [{ ledgerId: 'T1.a' }, { unavailable: ' ' }] }] }, ledger, 1)).toThrow(/razlog/)
  })
  it('negativne kontrole: nepostojeći ledgerId, krivi broj ćelija, dvostruki id', () => {
    expect(() => buildTable({ ...tableSpec, rows: [{ label: 'A', cells: [{ ledgerId: 'NEMA' }, { ledgerId: 'S.a' }] }] }, ledger, 1)).toThrow(/NEMA/)
    expect(() => buildTable({ ...tableSpec, rows: [{ label: 'A', cells: [{ ledgerId: 'T1.a' }] }] }, ledger, 1)).toThrow(/ćelija/)
    expect(() => buildTable(tableSpec, [...ledger, ledger[0]], 1)).toThrow(/dvostruki/)
    expect(() => buildTable(tableSpec, [...ledger, row('Z', NaN), ], 1)).not.toThrow()
    expect(() => buildTable({ ...tableSpec, rows: [{ label: 'A', cells: [{ ledgerId: 'Z' }, { ledgerId: 'S.a' }] }] }, [...ledger, row('Z', NaN)], 1)).toThrow(/konačan/)
  })
  it('ručno promijenjena brojka ne odgovara knjizi (kontrola praćenja)', () => {
    const tampered = tableToMarkdown(t).replace('1.235', '1.236')
    const orig = t.rows[0].cells[1]
    expect(tampered.includes(orig.text)).toBe(false)
  })
  it('idempotentno: isti ulaz isti izlaz', () => {
    expect(JSON.stringify(buildTable(tableSpec, ledger, 1))).toBe(JSON.stringify(t))
  })
})

const barSpec: ChartSpec = {
  type: 'bar',
  title: 'Rast BDP-a',
  xLabel: 'Godina',
  yLabel: 'Stopa rasta (%)',
  yDecimals: 1,
  yUnit: '%',
  series: [{ name: 'Hrvatska', points: [{ label: '2019.', yLedgerId: 'G.2019' }, { label: '2020.', yLedgerId: 'G.2020' }, { label: '2021.', yLedgerId: 'G.2021' }] }],
  source: own,
}

/** Svaki <text> osim osi (tick, naslovi, kategorije, legenda) mora imati data-ledger-id i tekst izveden iz knjige. */
function traceSvg(svg: string, led: StatsLedgerEntry[], dec: number, unit?: string): number {
  const byId = new Map(led.map((e) => [e.id, e]))
  let traced = 0
  for (const m of svg.matchAll(/<text ([^>]*)>([^<]*)<\/text>/g)) {
    const attrs = m[1]
    if (/data-role="(tick|category|axis-title|legend)"/.test(attrs)) continue
    const id = /data-ledger-id="([^"]+)"/.exec(attrs)?.[1]
    expect(id, `tekst "${m[2]}" bez ledgerId`).toBeDefined()
    const e = byId.get(id as string)
    expect(e).toBeDefined()
    expect(m[2]).toBe(`${formatHr((e as StatsLedgerEntry).value, dec)}${unit ? ` ${unit}` : ''}`)
    traced++
  }
  return traced
}

describe('grafikon', () => {
  it('stupčasti: natpis, izvor, podaci s ledgerId, snapshot SVG-a', () => {
    const c = buildChart(barSpec, ledger, 1)
    expect(c.caption).toBe('Grafikon 1. Rast BDP-a')
    expect(c.source).toBe('Izvor: autorov izračun prema Eurostat, nama_10_gdp, preuzeto 12. 12. 2026.')
    expect(c.data.map((d) => d.yLedgerId)).toEqual(['G.2019', 'G.2020', 'G.2021'])
    expect(traceSvg(c.svg, ledger, 1, '%')).toBe(3)
    expect(c.svg).toMatchSnapshot()
    expect(c.decisions.length).toBeGreaterThan(0)
  })
  it('linijski s dvije serije i scatter: sve oznake prate knjigu', () => {
    const line = buildChart({ ...barSpec, type: 'line', series: [barSpec.series[0], { name: 'EU', points: [{ label: '2019.', yLedgerId: 'G.2021' }, { label: '2020.', yLedgerId: 'G.2019' }] }] }, ledger, 2)
    expect(traceSvg(line.svg, ledger, 1, '%')).toBe(5)
    expect(line.svg).toContain('stroke-dasharray')
    const sc = buildChart({ type: 'scatter', title: 'Odnos', xLabel: 'X', yLabel: 'Y', yDecimals: 2, series: [{ name: 's', points: [{ xLedgerId: 'X.1', yLedgerId: 'Y.1' }, { xLedgerId: 'X.2', yLedgerId: 'Y.2' }] }], source: own }, ledger, 1)
    expect(sc.data).toMatchObject([{ x: 10, y: 1.5, xLedgerId: 'X.1' }, { x: 20, y: 2.75 }])
    expect(sc.svg.match(/data-ledger-id/g)?.length).toBe(2)
    expect([...sc.ledgerIds].sort()).toEqual(['X.1', 'X.2', 'Y.1', 'Y.2'])
  })
  it('nepostojeći ledgerId, scatter bez x, kategorija bez oznake, ista imena serija', () => {
    expect(() => buildChart({ ...barSpec, series: [{ name: 'a', points: [{ label: 'x', yLedgerId: 'NEMA' }] }] }, ledger, 1)).toThrow(/NEMA/)
    expect(() => buildChart({ ...barSpec, type: 'scatter', series: [{ name: 'a', points: [{ yLedgerId: 'Y.1' }] }] }, ledger, 1)).toThrow(/xLedgerId/)
    expect(() => buildChart({ ...barSpec, series: [{ name: 'a', points: [{ yLedgerId: 'Y.1' }] }] }, ledger, 1)).toThrow(/oznaku/)
    expect(() => buildChart({ ...barSpec, series: [barSpec.series[0], barSpec.series[0]] }, ledger, 1)).toThrow(/jedinstvena/)
  })
  it('XML se escapea i izlaz je deterministički', () => {
    const c = buildChart({ ...barSpec, title: 'A & <B>', xLabel: 'x "y"' }, ledger, 1)
    expect(c.svg).not.toContain('<B>')
    expect(c.svg).toContain('A &amp; &lt;B&gt;')
    expect(buildChart(barSpec, ledger, 1).svg).toBe(buildChart(barSpec, ledger, 1).svg)
  })
  it('niceScale', () => {
    expect(niceScale(0, 97)).toMatchObject({ min: 0, max: 100, step: 20 })
    expect(niceScale(-8.1, 13.04)).toMatchObject({ min: -10, max: 15, step: 5 })
    expect(niceScale(5, 5).max).toBeGreaterThan(5)
  })
})

describe('skup prikaza', () => {
  it('numerira tablice i grafikone zasebno redom pojavljivanja', () => {
    const out = buildDisplays([{ display: 'table', ...tableSpec }, { display: 'chart', ...barSpec }, { display: 'table', ...tableSpec, title: 'Druga' }, { display: 'chart', ...barSpec, title: 'Drugi' }], ledger)
    expect(out.map((d) => d.caption)).toEqual(['Tablica 1. Raspodjela po skupinama', 'Grafikon 1. Rast BDP-a', 'Tablica 2. Druga', 'Grafikon 2. Drugi'])
  })
})
