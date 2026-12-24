// Port `katedra-lite/scripts/provjeri_izracune.py`: izbor formule, ne aritmetika. Provjerava DEKLARACIJE (osnovica, jedinica,
// vrsta indeksa, postotni bod, nominalno/realno) i zbroj udjela u modelu. Ne zna koji je pokazatelj trebao biti upotrijebljen.
// Jezicna zastita izvornika (`jezik.guard`, samo hrvatski) je odgovornost pozivatelja: ovu provjeru zovi samo nad hrvatskim tekstom.

import { loadMarkdown, py } from '../style/text'
import { cut, fixed, pyFloatStr, pySum, type QualityFinding, type QualityState } from './common'

const RAST_POSTO = py(
  String.raw`(?:poveća\w*|porast\w*|smanji\w*|pad\w*|rast\w*|snizi\w*|uveća\w*)[^.!?]{0,70}?\bza\s+([\d.,]+)\s*(?:%|posto\b)`,
  'i',
)
/** Relativna promjena ("za 2,9 %", "za oko 5 posto"): dvije takve u rečenici su dvije promjene, ne razlika dviju stopa. */
const PROMJENA_ZA = /\bza\s+(?:oko\s+|približno\s+|gotovo\s+|više\s+od\s+|samo\s+|čak\s+|još\s+|dodatnih\s+)?[\d.,]+(?:\s*(?:do|i|[–-])\s*[\d.,]+)?\s*%/giu
const BOD = py(String.raw`postotn\w+\s+bod`, 'i')
const OSNOVICA = py(
  String.raw`(u\s+odnosu\s+na|naspram|prema\s+\d{4}|u\s+usporedbi\s+s|\bs\s+\d{4}\.|\bod\s+\d{4}\.|bazn\w+|osnovic\w+)`,
  'i',
)
const CAGR = py(String.raw`\b(CAGR|prosječn\w+\s+godišnj\w+\s+stop\w+)`, 'i')
const CAGR_OZNAKA = py(String.raw`\bCAGR\b`)
const INDEKS = py(String.raw`\bindeks\w*\b`, 'i')
// Bazni ili lančani indeks postoji samo za cjenovni i ekonomski indeks (potrošačke cijene, proizvodnja, BDP). Indeks u anketi ili
// ljestvici (zbirni indeks tvrdnji, pouzdanost) nema baznog ni lančanog oblika pa se ne označava.
const EKONOMSKI_INDEKS = py(String.raw`\b(?:cijen\w*|potrošačk\w*|inflacij\w*|deflator\w*|BDP|CPI|HICP|tečaj\w*|plać\w*|proizvodnj\w*|industrijsk\w*|trgovin\w*\s+na\s+malo|dionic\w*|burz\w*|CROBEX|troškov\w*|zaposlenost\w*|obujm\w*)\b`, 'i')
const ANKETNI_INDEKS = py(String.raw`\b(?:anket\w*|upitnik\w*|ljestvic\w*|skal\w*|ispitanik\w*|pouzdanost\w*|Cronbach\w*|čestic\w*|tvrdnj\w*|samoprijav\w*|respondent\w*)\b`, 'i')
const LANCANI = py(String.raw`\b(lančan\w+|bazn\w+)\b`, 'i')
const REALNO = py(String.raw`\b(realn\w+|nominaln\w+|deflacionir\w+|stalnim\s+cijenama|tekućim\s+cijenama)\b`, 'i')
const NOVAC_RAST = py(String.raw`(?:prihod\w*|plać\w*|dohod\w*|BDP)\D{0,40}(?:porast\w*|rast\w*|poveća\w*)`, 'i')

// "vrijednost" je novčana samo uz novac u rečenici; vrijednost instrumenta, mjere ili tvrdnje nema nominalni ni realni oblik.
const VRIJEDNOST_RAST = py(String.raw`vrijednost\w*\D{0,40}(?:porast\w*|rast\w*|poveća\w*)`, 'i')
const NOVAC = py(String.raw`(?:\b(?:novčan\w*|eur\w*|kun[aeiu]\w*|HRK|USD|milijun\w*|milijard\w*|tržišn\w*|cijen\w*|imovin\w*|nekretnin\w*|prodaj\w*|izvoz\w*|uvoz\w*|dionic\w*|promet\w*)|€)`, 'i')

export type CalculationRule = 'postotni_bod' | 'osnovica' | 'cagr' | 'indeks' | 'realno' | 'udjeli_zbroj'

export interface CalculationFinding {
  pravilo: CalculationRule
  stanje: QualityState
  poruka: string
  recenica: string
}

export interface CalculationsResult {
  nalazi: CalculationFinding[]
  findings: QualityFinding[]
}

function recenice(tekst: string): string[] {
  return tekst
    .split(/(?<=[.!?])\s+/u)
    .map((r) => r.trim())
    .filter(Boolean)
}

export function checkCalculationText(tekst: string): CalculationFinding[] {
  const nalazi: CalculationFinding[] = []
  const dodaj = (stanje: QualityState, pravilo: CalculationRule, poruka: string, r: string) =>
    nalazi.push({ pravilo, stanje, poruka, recenica: cut(r, 180) })
  for (const r of recenice(tekst)) {
    const m = RAST_POSTO.exec(r)
    if (m && !BOD.test(r)) {
      const postotaka = (r.match(/[\d.,]+\s*%/gu) ?? []).length
      const promjena = (r.match(PROMJENA_ZA) ?? []).length
      if (postotaka >= 2 && promjena >= postotaka) {
        // Više relativnih promjena u istoj rečenici: jedinica je postotak.
      } else if (postotaka >= 2) {
        dodaj('greska', 'postotni_bod', 'razlika dviju stopa izražava se u POSTOTNIM BODOVIMA, ne u postocima', r)
      } else if (!OSNOVICA.test(r)) {
        dodaj('upozorenje', 'postotni_bod', 'ako je riječ o razlici dvaju udjela, jedinica je postotni bod; ako je relativna promjena, „%” je u redu', r)
      }
    }
    if (m && !OSNOVICA.test(r)) dodaj('upozorenje', 'osnovica', 'rast bez navedene osnovice — u odnosu na koju godinu ili vrijednost?', r)
    if (CAGR.test(r) && !CAGR_OZNAKA.test(r)) {
      dodaj(
        'upozorenje',
        'cagr',
        '„prosječna godišnja stopa” i CAGR nisu isto: aritmetički prosjek godišnjih stopa razlikuje se od složene stope. Napiši koju si upotrijebio',
        r,
      )
    }
    if (INDEKS.test(r) && !LANCANI.test(r) && EKONOMSKI_INDEKS.test(r) && !ANKETNI_INDEKS.test(r)) dodaj('upozorenje', 'indeks', 'indeks bez oznake je li bazni ili lančani — dva različita broja pod istim imenom', r)
    if ((NOVAC_RAST.test(r) || (VRIJEDNOST_RAST.test(r) && NOVAC.test(r))) && !REALNO.test(r)) {
      dodaj('upozorenje', 'realno', 'rast novčane veličine bez oznake je li nominalan ili realan; bez deflacioniranja dio rasta je inflacija', r)
    }
  }
  return nalazi
}

/** Udjeli koji ne daju sto: kljucevi `*_udio`, `*_postotak`, `*_share` modela (`model.json`). */
export function checkCalculationModel(model: unknown): CalculationFinding[] {
  const nalazi: CalculationFinding[] = []
  if (!model || typeof model !== 'object' || Array.isArray(model)) return nalazi
  const skupine = new Map<string, Array<[string, number]>>()
  for (const [kljuc, v] of Object.entries(model as Record<string, unknown>)) {
    if (typeof v !== 'number') continue
    const m = /^(.+?)_(udio|postotak|share)(?:_([\p{L}\p{N}_]+))?$/u.exec(kljuc)
    if (!m) continue
    const cut_ = m[1].lastIndexOf('_')
    const naziv = m[3] ?? (cut_ < 0 ? m[1] : m[1].slice(0, cut_))
    skupine.set(naziv, [...(skupine.get(naziv) ?? []), [kljuc, v]])
  }
  for (const [skupina, stavke] of skupine) {
    if (stavke.length < 2) continue
    const zbroj = pySum(stavke.map(([, v]) => v))
    if (zbroj >= 90 && zbroj <= 110 && Math.abs(zbroj - 100) > 0.15) {
      nalazi.push({
        pravilo: 'udjeli_zbroj',
        stanje: 'greska',
        poruka: `udjeli u skupini „${skupina}” daju ${fixed(zbroj, 2)}, ne 100. Zbroj se računa iz PRIKAZANIH (zaokruženih) vrijednosti — v. rad-docx/references/brojke.md`,
        recenica: cut(stavke.map(([k, v]) => `${k}=${pyFloatStr(v)}`).join(', '), 180),
      })
    }
  }
  return nalazi
}

export function checkCalculations(input: { text?: string; model?: unknown }): CalculationsResult {
  const nalazi = [
    ...(input.text !== undefined ? checkCalculationText(loadMarkdown(input.text).paragraphs.join('\n')) : []),
    ...(input.model !== undefined ? checkCalculationModel(input.model) : []),
  ]
  const findings: QualityFinding[] = nalazi.map((n) => ({
    id: `izracun-${n.pravilo}`,
    check: 'provjeri_izracune',
    level: 'SIGNAL',
    severity: n.stanje === 'greska' ? 'greska' : 'upozorenje',
    message: n.poruka,
    excerpt: n.recenica,
  }))
  return { nalazi, findings }
}
