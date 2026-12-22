// Port `rad-audit/scripts/check_hipoteze.py` (faza G1): odgovara li rad na ono sto je sam postavio. Svaka postavljena
// hipoteza (H1, H2...) mora dobiti izricitu presudu; rupa u numeraciji se prijavljuje. Ne presuduje je li presuda TOCNA
// (to trazi podatke i citanje). Svi nalazi su SIGNAL. Jedinica je ODLOMAK, ne recenica (kvar iz paketa).

import { py, stripChars } from '../style/text'
import { bodyBeforeLiterature, commonSentences, cut, type PaperText, type QualityFinding } from './common'

const POGLAVLJE_HIP = py(
  String.raw`^\s*(?:\d+(?:\.\d+)*\.?\s*)?(?:istra[žz]iva[čc]k\w+\s+)?hipotez\w*(?:\s+\w+){0,3}\s*:?\s*$`,
  'im',
)
const POGLAVLJE_CILJ = py(
  String.raw`^\s*(?:\d+(?:\.\d+)*\.?\s*)?(?:svrha\s+i\s+)?cilj\w*(?:\s+i\s+hipotez\w*)?(?:\s+\w+){0,3}\s*:?\s*$`,
  'im',
)
const SADRZAJ_REDAK = /^.*\t\s*\d{1,3}\s*$/gmu
const KRAJ_POGLAVLJA = py(String.raw`^\s*(?:\d+(?:\.\d+)*\.?\s*)?[A-ZČĆŠŽĐ][^\n]{2,70}$`, 'gim')
const OZNAKA_H = py(String.raw`\bH\s?(\d{1,2})[a-z]?\b`, 'g')
const PRESUDA = py(
  String.raw`\b(prihva[ćc]\w+|odbac\w+|potvr[đd]\w+|nije\s+potvr[đd]\w+|ni(?:je|su)\s+prihva[ćc]\w+|djelomi[čc]n\w+|opovrg\w+|ne\s+mo[žz]e\s+se\s+prihvatiti|osnovan\w*|neosnovan\w*|podr[žz]an\w*|nepodr[žz]an\w*|poduprt\w*|poduprijet\w*|potkrijepljen\w*)`,
  'i',
)

/** Hipoteza nazvana rednim brojem: "prva hipoteza", "četvrta je hipoteza", "prve tri hipoteze", "sve hipoteze", "hipoteza 2". */
const REDNI = ['prv', 'drug', 'treć', 'četvrt', 'pet', 'šest', 'sedm', 'osm', 'devet', 'deset']
const NABROJENO = ['', 'jedn', 'dvij', 'tri', 'četiri', 'pet', 'šest', 'sedam', 'osam', 'devet', 'deset']
const REDNA_HIPOTEZA = py(String.raw`\b(${REDNI.join('|')})(?:a|u|e|oj|om|i|o|og|ih|im)?\b(?:\s+(?:(?:i|te|,)\s+)?(${REDNI.join('|')})(?:a|u|e|oj|om)\b)?(?:\s+(?!i\b)\w+){0,3}?\s+hipotez\w*`, 'gi')
const PRVIH_N = py(String.raw`\bprv(?:e|ih|im)\s+(dvij|tri|četiri|pet|šest)\w*\s+hipotez\w*`, 'gi')
const SVE_HIPOTEZE = py(String.raw`\b(?:sve|svih|svim|obje|obiju|objema|nijedna|nijednu)\b(?:\s+\w+){0,3}?\s+hipotez\w*`, 'i')
const BROJ_HIPOTEZE = py(String.raw`\bhipotez\w*\s+(?:br\.\s*)?(\d{1,2})\b`, 'gi')
/** Presuda riječima uz one iz PRESUDA: "hipoteza je dobila potporu", "nalaz je u skladu s trećom hipotezom". */
const PRESUDA_RIJECIMA = py(String.raw`\b(?:potpor\w+|podupir\w+|u\s+skladu\s+s\w*|suprotno|protivno|ne\s+slaže\w*|obara\w*|oboren\w*|(?:ni)?je\s+točn\w*)\b`, 'i')

/** Hipoteze o kojima rečenica presuđuje riječima; rečenica bez presude ne vraća ništa. */
function presudeneRijecima(recenica: string, postavljene: readonly number[]): number[] {
  if (!PRESUDA.test(recenica) && !PRESUDA_RIJECIMA.test(recenica)) return []
  if (SVE_HIPOTEZE.test(recenica)) return [...postavljene]
  const out: number[] = []
  for (const m of recenica.matchAll(PRVIH_N)) for (let h = 1; h <= NABROJENO.indexOf(m[1].toLowerCase()); h++) out.push(h)
  for (const m of recenica.matchAll(REDNA_HIPOTEZA)) for (const korijen of [m[1], m[2]]) if (korijen) out.push(REDNI.indexOf(korijen.toLowerCase()) + 1)
  for (const m of recenica.matchAll(BROJ_HIPOTEZE)) out.push(Number(m[1]))
  return out.filter((h) => postavljene.includes(h))
}

function section(body: string, uzorak: RegExp): string {
  const m = new RegExp(uzorak.source, uzorak.flags.replace('g', '')).exec(body)
  if (!m) return ''
  const ostatak = body.slice(m.index + m[0].length)
  const re = new RegExp(KRAJ_POGLAVLJA.source, KRAJ_POGLAVLJA.flags)
  re.lastIndex = 2
  const k = re.exec(ostatak)
  return k ? ostatak.slice(0, k.index) : ostatak.slice(0, 4000)
}

export interface HypothesesResult {
  postavljene: number[]
  spomen: Record<string, number>
  presudene: number[]
  bez_presude: number[]
  rupe: number[]
  ima_poglavlje: boolean
  ciljeva_nadeno: number
  /** Izlazni kod izvornika: 3 = rad nema numerirane hipoteze (provjera se ne moze provesti). */
  status: 0 | 1 | 3
  findings: QualityFinding[]
}

export function checkHypotheses(paper: PaperText): HypothesesResult {
  const cells = paper.cells ?? []
  const tijelo = `${bodyBeforeLiterature(paper.body).replace(SADRZAJ_REDAK, '')}\n${cells.join('\n')}`
  const imaPoglavlje = new RegExp(POGLAVLJE_HIP.source, POGLAVLJE_HIP.flags).test(tijelo)
  const spomen = new Map<number, string[]>()
  const presudene = new Set<number>()
  for (const raw of tijelo.split('\n')) {
    const r = raw.trim()
    if (!r) continue
    const brojevi = new Set(Array.from(r.matchAll(OZNAKA_H), (m) => Number(m[1])))
    if (!brojevi.size) continue
    const imaPresudu = PRESUDA.test(r)
    for (const b of brojevi) {
      spomen.set(b, [...(spomen.get(b) ?? []), cut(r, 200)])
      if (imaPresudu) presudene.add(b)
    }
  }
  const postavljene = Array.from(spomen.keys()).sort((a, b) => a - b)
  if (postavljene.length) for (const recenica of commonSentences(tijelo)) for (const h of presudeneRijecima(recenica, postavljene)) presudene.add(h)
  const bezPresude = postavljene.filter((h) => !presudene.has(h))
  const rupe: number[] = []
  if (postavljene.length) for (let h = 1; h <= Math.max(...postavljene); h++) if (!spomen.has(h)) rupe.push(h)
  const odsjecak = section(tijelo, POGLAVLJE_CILJ)
  const ciljevi = odsjecak
    .split('\n')
    .filter((x) => {
      const n = Array.from(x.trim()).length
      return n >= 25 && n <= 300 && !new RegExp(OZNAKA_H.source, 'u').test(x)
    })
    .map((x) => stripChars(x, ' -•\t'))
  const spomenCount: Record<string, number> = {}
  for (const k of postavljene) spomenCount[String(k)] = spomen.get(k)!.length
  const status: 0 | 1 | 3 = !postavljene.length ? 3 : bezPresude.length || rupe.length ? 1 : 0
  const findings: QualityFinding[] = []
  if (bezPresude.length) {
    findings.push({
      id: 'hipoteza-bez-presude',
      check: 'check_hipoteze',
      level: 'SIGNAL',
      severity: 'upozorenje',
      message: `hipoteza bez izricite presude (${bezPresude.length}): ${bezPresude.map((h) => `H${h}`).join(', ')}`,
      advice: 'Postavljena je, ali nijedna recenica ne kaze je li prihvacena, odbacena, potvrdena, podrzana ili djelomicno potvrdena.',
    })
  }
  if (rupe.length) {
    findings.push({
      id: 'hipoteza-rupa-numeracije',
      check: 'check_hipoteze',
      level: 'SIGNAL',
      severity: 'upozorenje',
      message: `rupa u numeraciji hipoteza: ${rupe.map((h) => `H${h}`).join(', ')} se nigdje ne spominje, a viši brojevi postoje`,
    })
  }
  return {
    postavljene,
    spomen: spomenCount,
    presudene: Array.from(presudene).sort((a, b) => a - b),
    bez_presude: bezPresude,
    rupe,
    ima_poglavlje: imaPoglavlje,
    ciljeva_nadeno: ciljevi.length,
    status,
    findings,
  }
}
