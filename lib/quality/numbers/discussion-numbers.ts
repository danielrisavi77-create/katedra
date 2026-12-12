// Port `rad-audit/scripts/brojke_iz_rasprave.py`: svaka brojka o VLASTITOM istrazivanju u Raspravi/Zakljucku mora
// postojati u Rezultatima. Brojka u cijoj RECENICI stoji citat "(54)" pripisana je literaturi. Uz to provjerava tvrdnju o
// zaokruzivanju p-vrijednosti ("na dvije decimale") naspram p u tablicama. Svi nalazi su SIGNAL.
//
// Izvornik reze odsjecke tekstom "OD:DO" (`--rezultati "5. REZULTATI:6. RASPRAVA"`); isti nacin je ovdje zadrzan, a pozivatelj
// koji ima strukturirane dijelove rukopisa moze izravno predati `resultsText` i `claimsText`.

import { py } from '../style/text'
import { cut, type PaperText, type QualityFinding } from './common'

const BROJ = /\d{1,3},\d{1,3}/gu
const CITAT_BLIZU = /\(\s*\d{1,3}\s*(?:[,;–-]\s*\d{1,3}\s*)*\)/u
const RIJECI_DECIMALA: Record<string, number> = { jednu: 1, dvije: 2, tri: 3, 'četiri': 4 }

export const DEFAULT_RESULTS_SPEC = '5. REZULTATI:6. RASPRAVA'
export const DEFAULT_CLAIMS_SPEC = '6. RASPRAVA:8. POPIS'

/** `_odsjecak(t, "OD:DO")`: od ZADNJEG pojavljivanja OD do zadnjeg pojavljivanja DO (ako je iza OD). */
export function sliceBySpec(t: string, spec: string): string {
  const k = spec.indexOf(':')
  const od = k < 0 ? spec : spec.slice(0, k)
  const doo = k < 0 ? '' : spec.slice(k + 1)
  const i = t.lastIndexOf(od)
  if (i < 0) return ''
  const j = t.lastIndexOf(doo)
  return j > i ? t.slice(i, j) : t.slice(i)
}

export interface RoundingClaim {
  tvrdi: number
  nadjeno: number[]
  prekrsaji: number[]
}

export function checkPDecimals(body: string, cells: string[]): RoundingClaim | null {
  const izvor = `${body}\n${cells.join('\n')}`
  const mrec = /[^.!?]*zaokružen\w*[^.!?]*[.!?]/iu.exec(body)
  if (!mrec) return null
  const tvrdnje: number[] = []
  for (const m of mrec[0].matchAll(py(String.raw`\b(\w+)\s+decimal`, 'gi'))) {
    const r = m[1].toLowerCase()
    const v = RIJECI_DECIMALA[r] || (/^\d+$/u.test(r) ? Number(r) : null)
    if (v) tvrdnje.push(v)
  }
  if (!tvrdnje.length) return null
  const tvrdi = Math.max(...tvrdnje)
  const stvarno = new Set(Array.from(izvor.matchAll(py(String.raw`\bp\s*[=<]\s*0,(\d+)`, 'g')), (m) => m[1].length))
  return { tvrdi, nadjeno: Array.from(stvarno).sort((a, b) => a - b), prekrsaji: Array.from(stvarno).filter((d) => d > tvrdi).sort((a, b) => a - b) }
}

export interface DiscussionNumbersResult {
  /** false = odsjecak nije nadjen (izlazni kod 3 izvornika: provjera se ne moze provesti, ne zeleno). */
  applicable: boolean
  reason?: string
  u_rezultatima: number
  pripisano_literaturi: number
  vlastitih: number
  nedostaju: Array<{ brojka: string; kontekst: string }>
  drugdje: Array<{ brojka: string; kontekst: string }>
  zaokruzivanje_p: RoundingClaim | null
  findings: QualityFinding[]
}

export interface DiscussionNumbersInput extends PaperText {
  resultsSpec?: string
  claimsSpec?: string
  /** Vec izdvojen tekst Rezultata i Rasprave/Zakljucka (zaobilazi "OD:DO" specifikaciju). */
  resultsText?: string
  claimsText?: string
}

export function checkDiscussionNumbers(input: DiscussionNumbersInput): DiscussionNumbersResult {
  const cells = input.cells ?? []
  const body = input.body
  const rezSpec = input.resultsSpec ?? DEFAULT_RESULTS_SPEC
  const tvrSpec = input.claimsSpec ?? DEFAULT_CLAIMS_SPEC
  const rez = `${input.resultsText ?? sliceBySpec(body, rezSpec)}\n${cells.join('\n')}`
  const tvr = input.claimsText ?? sliceBySpec(body, tvrSpec)
  const base = { u_rezultatima: 0, pripisano_literaturi: 0, vlastitih: 0, nedostaju: [], drugdje: [], zaokruzivanje_p: null as RoundingClaim | null }
  if (!tvr.trim()) {
    return { applicable: false, reason: `odsjecak '${tvrSpec}' nije nadjen; rad vjerojatno nema zasebnu Raspravu`, findings: [], ...base }
  }
  if (!rez.trim()) return { applicable: false, reason: `odsjecak '${rezSpec}' nije nadjen`, findings: [], ...base }

  const uRezultatima = new Set(rez.match(BROJ) ?? [])
  const uRadu = new Set(`${body}\n${cells.join('\n')}`.match(BROJ) ?? [])
  const recenice = Array.from(tvr.matchAll(/[^.!?]*[.!?]/gu), (m) => [m.index, m[0]] as [number, string])
  const recenicaOd = (poz: number): string => {
    for (const [start, tekst] of recenice) if (start <= poz && poz < start + tekst.length) return tekst
    return ''
  }
  const vlastite: Array<[string, string]> = []
  let tude = 0
  for (const m of tvr.matchAll(BROJ)) {
    const prije = m.index > 0 ? tvr.slice(m.index - 1, m.index) : ''
    const poslije = tvr.slice(m.index + m[0].length, m.index + m[0].length + 1)
    if (prije === '(' && poslije === ')') {
      tude += 1
      continue
    }
    if (CITAT_BLIZU.test(recenicaOd(m.index))) {
      tude += 1
      continue
    }
    vlastite.push([m[0], tvr.slice(Math.max(0, m.index - 55), m.index + m[0].length + 12).replaceAll('\n', ' ')])
  }
  const nedostaju = vlastite.filter(([b]) => !uRezultatima.has(b) && !uRadu.has(b)).map(([brojka, kontekst]) => ({ brojka, kontekst }))
  const drugdje = vlastite.filter(([b]) => !uRezultatima.has(b) && uRadu.has(b)).map(([brojka, kontekst]) => ({ brojka, kontekst }))
  const zaokruzivanje = checkPDecimals(body, cells)
  const findings: QualityFinding[] = []
  for (const n of nedostaju) {
    findings.push({
      id: 'rasprava-brojka-bez-pokrica',
      check: 'brojke_iz_rasprave',
      level: 'SIGNAL',
      severity: 'upozorenje',
      message: `brojka ${n.brojka} iz Rasprave/Zakljucka nema pokrice u Rezultatima ni u tablicama`,
      advice: 'Ili je u Rezultatima pod drugim zaokruzenjem, ili je tvrdnja iz literature bez citata, ili je pogresna.',
      excerpt: cut(n.kontekst.trim(), 120),
    })
  }
  if (zaokruzivanje?.prekrsaji.length) {
    findings.push({
      id: 'rasprava-zaokruzivanje-p',
      check: 'brojke_iz_rasprave',
      level: 'SIGNAL',
      severity: 'upozorenje',
      message: `Statisticki postupci tvrde najvise ${zaokruzivanje.tvrdi} decimale, a u radu postoje p-vrijednosti s ${zaokruzivanje.prekrsaji.join(', ')} decimala`,
    })
  }
  return {
    applicable: true,
    u_rezultatima: uRezultatima.size,
    pripisano_literaturi: tude,
    vlastitih: vlastite.length,
    nedostaju,
    drugdje,
    zaokruzivanje_p: zaokruzivanje,
    findings,
  }
}

