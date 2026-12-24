// Port `rad-audit/scripts/check_statistika.py` (faza C3): slaze li se opis s prijavljenim brojem. Rjecenica "razlika je
// statisticki znacajna (p = 0,322)" ima brojku koja postoji i potpuno je pogresno opisana.
// Provjerava: p >= alfa opisan kao znacajan i p < alfa kao neznacajan, `p = 0,000`, p izvan [0, 1], test koji se nigdje ne
// imenuje, deklaraciju razine znacajnosti. Ne provjerava je li test dobro odabran (traži podatke).
// Razina: proturjecje i savjeti su SIGNAL; p izvan [0, 1] je HARD (nemoguca vrijednost); `p = 0,000` je SIGNAL (notacija).

import { py } from '../style/text'
import { bodyBeforeLiterature, commonSentences, cut, type PaperText, type QualityFinding } from './common'

const P_VRIJEDNOST = py(String.raw`\bp\s*(=|<|>|≤|≥|<=|>=)\s*(0?[,.]\d+|[01](?![,.\d]))`, 'gi')

const ALFA_UZORCI: RegExp[] = [
  py(String.raw`(?:α|\balfa\b|\balpha\b)\s*(?:[=<≤]|je|iznosi|postavljen\w*(?:\s+je)?(?:\s+na)?|od)\s*(0?[,.]\d+)`, 'i'),
  py(String.raw`(?:razin\w+|prag\w*|signifikantnost\w*|granic\w+)[^.;!?]{0,70}?p\s*[<≤]\s*(0?[,.]\d+)`, 'i'),
  py(
    String.raw`(?:razin\w+|prag\w*|granic\w+)\s+(?:\w+\s+){0,3}?(?:zna[čc]ajnost\w*|signifikantnost\w*)[^.;!?]{0,40}?(?:iznosi|postavljen\w*(?:\s+je)?(?:\s+na)?|je|=|od)\s*(0?[,.]\d+)`,
    'i',
  ),
  py(String.raw`zna[čc]ajn\w*\s+(?:se\s+)?(?:smatra\w*|uzima\w*|dr[žz]al\w*|progla[šs]\w*)[^.;!?]{0,30}?p\s*[<≤]\s*(0?[,.]\d+)`, 'i'),
]

/** "značajnim kad je p manji od 0,05", "p niži od 5 %" i "razina značajnosti od 5 %": prag izrečen riječima ili postotkom. */
const ALFA_RIJECIMA: RegExp[] = [
  py(String.raw`(?:značajn\w*|razin\w+|prag\w*|granic\w+)[^.;!?]{0,70}?\bp(?:-vrijednost\w*)?\s+(?:je\s+)?(?:manj\w+|niž\w+)\s+od\s+(0?[,.]\d+)`, 'i'),
  py(String.raw`(?:p-vrijednost\w*|\bp)\s+(?:manj\w+|niž\w+)\s+od\s+(0?[,.]\d+)[^.;!?]{0,60}?značajn`, 'i'),
]
const ALFA_POSTOTAK = py(String.raw`(?:razin\w+|prag\w*)\s+(?:statističk\w+\s+)?(?:značajnost\w*|signifikantnost\w*|rizik\w*)[^.;!?]{0,40}?(\d{1,2}(?:[,.]\d+)?)\s*(?:%|posto\b)`, 'i')

const ZNACAJNO = py(String.raw`\b(statistički\s+)?znača[jn]\w*`, 'i')
const NIJE_ZNACAJNO = py(
  String.raw`(\bni(?:je|su)\b(?:\s+\w+){0,4}?\s+znača[jn]|\bnema\b(?:\s+\w+){0,3}?\s+znača[jn]|\bbez\b(?:\s+\w+){0,3}?\s+znača[jn]|\bne\s+razlikuj\w*|\bneznača[jn]\w*|\bizostal\w+(?:\s+\w+){0,3}?\s+znača[jn]|\bveće\s+od\s+0?[,.]0\d)`,
  'i',
)
const TESTOVI = py(
  String.raw`\b(t-?test|Studentov|Mann-?Whitney|Wilcoxon|Kruskal-?Wallis|ANOVA|analiz\w+\s+varijanc\w+|hi-?kvadrat|χ2|χ²|hi2|Fisher\w*|Pearson\w*|Spearman\w*|korelacij\w+|regresij\w+|Shapiro-?Wilk|Kolmogorov|Levene\w*|z-?test|F-?test)`,
  'i',
)
const GRANICA = py(String.raw`,\s*(?=(?:dok|a|ali|no|međutim|dočim|nego|pri\s+čemu)\b)|\s(?=dok\b)`, 'g')

function broj(s: string): number {
  return Number(s.replace(',', '.'))
}

/** Prag iz prve deklaracije u tekstu (`_deklaracija_praga`). */
export function declaredAlpha(tekst: string): number | null {
  for (const uzorak of ALFA_UZORCI) {
    const m = uzorak.exec(tekst ?? '')
    if (m) return broj(m[1])
  }
  for (const uzorak of ALFA_RIJECIMA) {
    const m = uzorak.exec(tekst ?? '')
    if (m) return broj(m[1])
  }
  const postotak = ALFA_POSTOTAK.exec(tekst ?? '')
  return postotak && broj(postotak[1]) <= 10 ? broj(postotak[1]) / 100 : null
}

function hasAlphaDeclaration(r: string): boolean {
  return ALFA_UZORCI.some((u) => u.test(r)) || ALFA_RIJECIMA.some((u) => u.test(r)) || ALFA_POSTOTAK.test(r)
}

/** Surecenice; `;` unutar zagrade se ne rezе. */
function segments(r: string): Array<[number, number, string]> {
  const granice: number[] = []
  let dubina = 0
  for (let i = 0; i < r.length; i++) {
    const ch = r[i]
    if (ch === '(') dubina++
    else if (ch === ')') dubina = Math.max(0, dubina - 1)
    else if (ch === ';' && dubina === 0) granice.push(i + 1)
  }
  for (const m of r.matchAll(GRANICA)) {
    const prije = r.slice(0, m.index)
    if ((prije.match(/\(/g) ?? []).length === (prije.match(/\)/g) ?? []).length) granice.push(m.index + m[0].length)
  }
  const tocke = [0, ...Array.from(new Set(granice)).sort((a, b) => a - b), r.length]
  const out: Array<[number, number, string]> = []
  for (let i = 0; i + 1 < tocke.length; i++) if (tocke[i + 1] > tocke[i]) out.push([tocke[i], tocke[i + 1], r.slice(tocke[i], tocke[i + 1])])
  return out
}

export interface StatisticsResult {
  proturjecje: Array<{ p: string; prag: number; opis: 'neznačajno' | 'značajno'; recenica: string }>
  nemoguc_p: Array<{ p: string; recenica: string; zasto: string }>
  bez_testa: string[]
  ukupno_p: number
  test_imenovan_u_radu: boolean
  deklarirana_alfa: number | null
  primijenjeni_prag: number
  /** Izlazni kod izvornika: 3 = rad nema nijednu p-vrijednost (provjera se ne moze provesti), 1 = nalaz, 0 = uredno. */
  status: 0 | 1 | 3
  findings: QualityFinding[]
}

export function checkStatistics(paper: PaperText, alfa?: number | null): StatisticsResult {
  const cells = paper.cells ?? []
  const tijelo = `${bodyBeforeLiterature(paper.body)}\n${cells.join('\n')}\n${paper.footnotes ?? ''}`
  const deklarirana = declaredAlpha(tijelo)
  const prag = alfa !== undefined && alfa !== null ? alfa : deklarirana || 0.05
  const recenice = commonSentences(tijelo)
  const n: Omit<StatisticsResult, 'status' | 'findings' | 'test_imenovan_u_radu' | 'deklarirana_alfa' | 'primijenjeni_prag'> = {
    proturjecje: [],
    nemoguc_p: [],
    bez_testa: [],
    ukupno_p: 0,
  }
  recenice.forEach((r, i) => {
    const pogoci = Array.from(r.matchAll(P_VRIJEDNOST))
    if (!pogoci.length) return
    n.ukupno_p += pogoci.length
    const prethodna = i ? recenice[i - 1] : ''
    const imaTest = TESTOVI.test(r) || TESTOVI.test(prethodna)
    const deklaracija = hasAlphaDeclaration(r)
    const segmenti = segments(r)
    for (const mm of pogoci) {
      const start = mm.index
      const seg = segmenti.find(([a, b]) => a <= start && start < b)?.[2] ?? r
      const opis = ZNACAJNO.test(seg) || segmenti.length === 1 ? seg : ''
      const tvrdiNe = NIJE_ZNACAJNO.test(opis)
      const tvrdiDa = ZNACAJNO.test(opis) && !tvrdiNe && !deklaracija
      const op = mm[1]
      const sirovi = mm[2]
      const v = broj(sirovi)
      if (Number.isNaN(v)) continue
      if (v === 0 && ['=', '≤', '<='].includes(op)) {
        n.nemoguc_p.push({ p: `p ${op} ${sirovi}`, recenica: cut(r, 200), zasto: 'nula nije vjerojatnost; prijavljuje se p < 0,001' })
        continue
      }
      if (!(v >= 0 && v <= 1)) {
        n.nemoguc_p.push({ p: `p ${op} ${sirovi}`, recenica: cut(r, 200), zasto: 'p-vrijednost je izvan raspona [0, 1]' })
        continue
      }
      if (deklaracija && Math.abs(v - prag) < 1e-9) continue
      if (['=', '<', '≤', '<='].includes(op) && v < prag && tvrdiNe) {
        n.proturjecje.push({ p: `p ${op} ${sirovi}`, prag, opis: 'neznačajno', recenica: cut(r, 220) })
      } else if (['=', '>', '≥', '>='].includes(op) && v >= prag && tvrdiDa) {
        n.proturjecje.push({ p: `p ${op} ${sirovi}`, prag, opis: 'značajno', recenica: cut(r, 220) })
      }
    }
    if (!imaTest) n.bez_testa.push(cut(r, 180))
  })
  const testImenovan = TESTOVI.test(tijelo)
  const status: 0 | 1 | 3 = !n.ukupno_p ? 3 : n.proturjecje.length || n.nemoguc_p.length || !testImenovan ? 1 : 0
  const findings: QualityFinding[] = []
  if (n.ukupno_p) {
    if (deklarirana === null) {
      findings.push({
        id: 'statistika-alfa-nedeklarirana',
        check: 'check_statistika',
        level: 'SIGNAL',
        severity: 'upozorenje',
        message: 'razina značajnosti se nigdje ne deklarira, čitatelj ne zna prema čemu se sudi (uzet je 0,05)',
      })
    }
    for (const x of n.proturjecje) {
      findings.push({
        id: 'statistika-proturjecje',
        check: 'check_statistika',
        level: 'SIGNAL',
        severity: 'upozorenje',
        message: `${x.p} opisano kao "${x.opis}" uz prag ${x.prag}`,
        excerpt: x.recenica,
      })
    }
    for (const x of n.nemoguc_p) {
      const outOfRange = x.zasto.includes('izvan raspona')
      findings.push({
        id: outOfRange ? 'statistika-p-izvan-raspona' : 'statistika-p-nula',
        check: 'check_statistika',
        level: outOfRange ? 'HARD' : 'SIGNAL',
        severity: outOfRange ? 'greska' : 'upozorenje',
        message: `${x.p}: ${x.zasto}`,
        excerpt: x.recenica,
      })
    }
    if (!testImenovan) {
      findings.push({
        id: 'statistika-test-neimenovan',
        check: 'check_statistika',
        level: 'SIGNAL',
        severity: 'upozorenje',
        message: `nijedan statisticki test nije imenovan u cijelom radu, a prijavljeno je ${n.ukupno_p} p-vrijednosti`,
      })
    }
  }
  return { ...n, test_imenovan_u_radu: testImenovan, deklarirana_alfa: deklarirana, primijenjeni_prag: prag, status, findings }
}
