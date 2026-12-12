// Port `rad-audit/scripts/check_tablice.py` (faza C4): aritmetika unutar tablice. Redak "Ukupno" koji ne odgovara zbroju,
// stupac postotaka koji ne daje 100, `n` iz natpisa koji se ne slaze sa zbrojem stupca. Tolerancija 0,6 jer se udjeli
// racunaju iz zaokruzenih vrijednosti. Svi nalazi su SIGNAL.

import { py, pyRound } from '../style/text'
import { cut, pySum, type QualityFinding } from './common'

const BROJ = /^\(?-?\d{1,3}(?:[ .]\d{3})*(?:[,.]\d+)?\)?\s*%?$/u
const UKUPNO = py(String.raw`^\s*(ukupno|sveukupno|svega|total|zbroj|Σ)\b`, 'i')
const POSTOTAK_ZAGLAVLJE = /(%|postotak|udio|udjel)/iu
const N_IZ_NATPISA = /\bn\s*=\s*(\d{1,6})/iu
const PROSJEK_ZAGLAVLJE = py(String.raw`(prosje[čc]|\bM\b|\bSD\b|medijan|aritmeti[čc]k|sr\.\s*vrij|raspon|min\b|max\b|standardn)`, 'i')

/** Redoslijed elemenata dokumenta: odlomak ili tablica (matrica teksta celija). */
export type DocElement = { kind: 'p'; text: string } | { kind: 'table'; rows: string[][] }

function toNumber(raw: string): number | null {
  let t = raw.trim().replace(/^[()]+|[()]+$/gu, '').replace('%', '').trim()
  t = t.replaceAll(' ', '').replaceAll(' ', '')
  if (t.includes('.') && t.includes(',')) t = t.replaceAll('.', '')
  t = t.replaceAll(',', '.')
  return /^[+-]?(?:\d+\.?\d*|\.\d+)$/u.test(t) ? Number(t) : null
}

type Row = string[]
const sameRow = (a: Row, b: Row): boolean => a.length === b.length && a.every((x, i) => x === b[i])

export interface TableFinding {
  tablica: number
  stupac: string
  vrsta: 'ukupno_ne_zbraja' | 'postoci_ne_daju_sto' | 'n_ne_odgovara'
  prijavljeno?: number
  zbroj: number
  razlika?: number
  n_natpis?: number
  natpis: string
}

export interface TablesResult {
  tablica_ukupno: number
  brojcanih: number
  pregled: string[]
  nalazi: TableFinding[]
  /** Izlazni kod izvornika: 3 = nema brojcanih tablica, 1 = nesklad, 0 = uredno. */
  status: 0 | 1 | 3
  findings: QualityFinding[]
}

/** Markdown u slijed odlomaka i tablica (tablica = uzastopni retci koji pocinju s `|`; redak razdjelnika se izostavlja). */
export function elementsFromMarkdown(text: string): DocElement[] {
  const out: DocElement[] = []
  let rows: string[][] | null = null
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const t = raw.trim()
    if (t.startsWith('|')) {
      if (!rows) {
        rows = []
        out.push({ kind: 'table', rows })
      }
      if (!/^\|[\s:|-]+\|$/u.test(t)) rows.push(t.replace(/^\|/u, '').replace(/\|$/u, '').split('|').map((c) => c.trim()))
      continue
    }
    rows = null
    if (t) out.push({ kind: 'p', text: t.replace(/^#+\s*/u, '') })
  }
  return out
}

export function checkTables(input: string | DocElement[], tol = 0.6): TablesResult {
  const elementi = typeof input === 'string' ? elementsFromMarkdown(input) : input
  const nalazi: TableFinding[] = []
  const pregled: string[] = []
  let brojcanih = 0
  let redni = 0
  elementi.forEach((el, i) => {
    if (el.kind !== 'table') return
    redni += 1
    let natpis = ''
    for (let j = i - 1; j > Math.max(-1, i - 4); j--) {
      const e = elementi[j]
      if (e.kind === 'p' && e.text.trim()) {
        natpis = e.text.trim()
        break
      }
    }
    const m = el.rows
    if (m.length < 3) return
    const zaglavlje = m[0]
    const tijelo = m.slice(1)
    const nStup = Math.max(...m.map((r) => r.length))
    const stupci = new Map<number, Array<[Row, number]>>()
    for (let c = 0; c < nStup; c++) {
      const vrijednosti: Array<[Row, number]> = []
      for (const r of tijelo) {
        if (c < r.length && BROJ.test(r[c])) {
          const v = toNumber(r[c])
          if (v !== null) vrijednosti.push([r, v])
        }
      }
      if (vrijednosti.length >= 3) stupci.set(c, vrijednosti)
    }
    if (!stupci.size) return
    brojcanih += 1
    pregled.push(`Tablica ${redni}: ${m.length}×${nStup}, brojčanih stupaca ${stupci.size}`)
    for (const [c, vrijednosti] of stupci) {
      const ime = c < zaglavlje.length ? zaglavlje[c] : `stupac ${c + 1}`
      const zadnjiIndeks = tijelo.length - 1
      const jeUkupno = (r: Row) => r.length > 0 && UKUPNO.test(r[0] ?? '')
      const ukupni = vrijednosti.filter(([r]) => jeUkupno(r) && tijelo.findIndex((t) => sameRow(t, r)) >= zadnjiIndeks)
      const ostali = vrijednosti.filter(([r]) => !jeUkupno(r)).map(([, v]) => v)
      const jePostotakRano = POSTOTAK_ZAGLAVLJE.test(ime || '')
      if (ukupni.length && ostali.length) {
        const zbroj = pySum(ostali)
        for (const [, uk] of ukupni) {
          if (ostali.length && uk < Math.max(...ostali)) continue
          if (Math.abs(uk - zbroj) > Math.max(tol, Math.abs(zbroj) * 0.005)) {
            nalazi.push({ tablica: redni, stupac: ime, vrsta: 'ukupno_ne_zbraja', prijavljeno: uk, zbroj: pyRound(zbroj, 3), razlika: pyRound(uk - zbroj, 3), natpis: cut(natpis, 90) })
          }
        }
      }
      const jePostotak = jePostotakRano || vrijednosti.every(([r]) => (c < r.length ? r[c].includes('%') : true))
      if (jePostotak && ostali.length && ostali.length >= 3) {
        const zbroj = ukupni.length ? ukupni[0][1] : pySum(ostali)
        if (zbroj >= 85 && zbroj <= 115 && Math.abs(zbroj - 100) > tol) {
          nalazi.push({ tablica: redni, stupac: ime, vrsta: 'postoci_ne_daju_sto', zbroj: pyRound(zbroj, 2), natpis: cut(natpis, 90) })
        }
      }
      const mn = N_IZ_NATPISA.exec(natpis)
      if (mn && ostali.length && !jePostotak && !PROSJEK_ZAGLAVLJE.test(ime || '')) {
        const nNatpis = Number(mn[1])
        const zbroj = pySum(ostali)
        const visekratnik = [1, 2, 3, 4, 5].some((k) => Math.abs(zbroj - k * nNatpis) <= Math.max(tol, nNatpis * 0.01))
        if (!visekratnik && Math.abs(zbroj - nNatpis) > Math.max(tol, nNatpis * 0.01) && 0.5 * nNatpis <= zbroj && zbroj <= 2 * nNatpis) {
          nalazi.push({ tablica: redni, stupac: ime, vrsta: 'n_ne_odgovara', n_natpis: nNatpis, zbroj: pyRound(zbroj, 2), natpis: cut(natpis, 90) })
        }
      }
    }
  })
  const findings: QualityFinding[] = nalazi.map((n) => ({
    id: `tablica-${n.vrsta.replaceAll('_', '-')}`,
    check: 'check_tablice',
    level: 'SIGNAL',
    severity: 'upozorenje',
    message:
      n.vrsta === 'ukupno_ne_zbraja'
        ? `T${n.tablica}, "${n.stupac}": redak Ukupno kaže ${n.prijavljeno}, a stupac zbraja ${n.zbroj} (razlika ${n.razlika})`
        : n.vrsta === 'postoci_ne_daju_sto'
          ? `T${n.tablica}, "${n.stupac}": postoci daju ${n.zbroj}, ne 100`
          : `T${n.tablica}, "${n.stupac}": natpis kaže n = ${n.n_natpis}, stupac zbraja ${n.zbroj}`,
    excerpt: n.natpis || undefined,
  }))
  return { tablica_ukupno: redni, brojcanih, pregled, nalazi, status: brojcanih === 0 ? 3 : nalazi.length ? 1 : 0, findings }
}
