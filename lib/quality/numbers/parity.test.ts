// Paritetni test RP6 (brojke): TS portovi moraju dati isto kao izvorne Python skripte iz katedra-pkg na fiksnim tekstovima.
// Ocekivani JSON je zamrznut izvodom `fixtures/gen-expected.py` (python3, jednom, lokalno) i commitan.
// Svaka provjera ima pozitivan (nalaz) i negativan (uredan rad) primjer; razine nalaza su SIGNAL, osim HARD za sukob ledgera.

import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkCalculationModel, checkCalculationText } from './calculations'
import { checkDiscussionNumbers, checkPDecimals } from './discussion-numbers'
import { checkHypotheses } from './hypotheses'
import { detectDomain, sampleMismatches, sumOfCategories } from './inventory'
import { evaluateClaims, type LedgerClaim } from './ledger-consistency'
import { checkNumbers, checkPropagation, compareLayers, layersFromMarkdown, lonelyValues, type Layers } from './index'
import { checkStatistics } from './statistics'
import { checkTables } from './tables'
import { checkTextClaims, collectClaims, claimConflicts } from './text-claims'
import { commonSentences, docParagraphs, paperTextFromMarkdown } from './common'
import { loadMarkdown } from '../style/text'

const DIR = path.join(__dirname, 'fixtures')
const NAMES = ['bolesni-rad', 'zdravi-rad', 'brojke-bolesno', 'brojke-uredno', 'statistika-bolesno', 'statistika-uredno'] as const

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const read = (f: string) => fs.readFileSync(path.join(DIR, f), 'utf8').replace(/\r\n?/g, '\n')
const expected = (name: string) => JSON.parse(fs.readFileSync(path.join(DIR, 'expected', `${name}.expected.json`), 'utf8')) as Json
const ledgerExpected = JSON.parse(fs.readFileSync(path.join(DIR, 'expected', 'ledger.expected.json'), 'utf8')) as Json
const scenarios = JSON.parse(fs.readFileSync(path.join(DIR, 'ledger-scenariji.json'), 'utf8')) as Json

/** Python JSON zapisuje cijele float vrijednosti kao 140.0; JS ih cita kao 140, pa je usporedba brojcana. */
const STANJA: Record<string, string> = { '❌': 'greska', '⚠️': 'upozorenje', '✅': 'ok' }
/** Izvornik pise stanje kao emoji, port kao kod (`greska`/`upozorenje`/`ok`); usporedba ih izjednacuje. */
const kodovi = (x: unknown): unknown =>
  Array.isArray(x)
    ? x.map(kodovi)
    : x && typeof x === 'object'
      ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === 'stanje' && typeof v === 'string' ? (STANJA[v] ?? v) : kodovi(v)]))
      : x
const same = (ts: unknown, py: unknown) => expect(JSON.parse(JSON.stringify(ts))).toEqual(kodovi(py))

describe.each(NAMES)('paritet brojki: %s', (name) => {
  const md = read(`${name}.md`)
  const py = expected(name)
  const paper = paperTextFromMarkdown(md)

  it('brojke koje rad sam izvodi (provjeri_brojke_u_tekstu)', () => {
    const r = checkTextClaims(md)
    expect(r.tvrdnji).toBe(py.brojke_u_tekstu.tvrdnji)
    const claims = collectClaims(docParagraphs(md))
    expect(claims.map((c) => [c.pojam, c.vrsta, c.vrijednost, c.od, c.poglavlje, c.recenica])).toEqual(py.brojke_u_tekstu.tvrdnje)
    same(r.proturjecja, py.brojke_u_tekstu.proturjecja)
    expect(claimConflicts(claims)).toEqual(r.proturjecja)
  })

  it('izbor formule (provjeri_izracune)', () => {
    same(checkCalculationText(loadMarkdown(md).paragraphs.join('\n')), py.izracuni)
  })

  it('p-vrijednosti (check_statistika)', () => {
    const { findings, status, ...r } = checkStatistics(paper)
    void findings
    void status
    same(r, py.statistika)
  })

  it('hipoteze (check_hipoteze)', () => {
    const { findings, status, ...r } = checkHypotheses(paper)
    void findings
    void status
    same(r, py.hipoteze)
  })

  it('aritmetika tablica (check_tablice)', () => {
    const { findings, status, ...r } = checkTables(md)
    void findings
    void status
    same(r, py.tablice)
  })

  it('inventar: domena, zbroj kategorija, uzorak (numbers_inventory)', () => {
    const text = `${paper.body}\n${(paper.cells ?? []).join('\n')}`
    const { domain, scores } = detectDomain(text)
    expect(domain).toBe(py.inventar.domena)
    expect(scores).toEqual(py.inventar.bodovi)
    const rec = commonSentences(text)
    same(sumOfCategories(rec), py.inventar.zbrojevi)
    same(sampleMismatches(rec), py.inventar.uzorci)
  })

  it('zaokruzivanje p u Raspravi (brojke_iz_rasprave)', () => {
    same(checkPDecimals(paper.body, paper.cells ?? []), py.rasprava.p_decimale)
    const d = checkDiscussionNumbers(paper)
    expect(d.applicable).toBe(!py.rasprava.tvrdnje_prazno && !py.rasprava.rezultati_prazno)
  })
})

describe('pozitivni i negativni primjeri po provjeri', () => {
  it('p = 0,32 uz "znacajno" je nalaz, p = 0,32 uz "nije znacajno" nije', () => {
    const lose = checkStatistics(paperTextFromMarkdown('Hi-kvadrat test. Druga razlika je statistički značajna (p = 0,32).'))
    expect(lose.proturjecje.map((x) => x.p)).toEqual(['p = 0,32'])
    expect(lose.findings.every((f) => f.level === 'SIGNAL')).toBe(true)
    const uredno = checkStatistics(paperTextFromMarkdown('Hi-kvadrat test. Razlika nije statistički značajna (p = 0,32).'))
    expect(uredno.proturjecje).toEqual([])
  })

  it('p = 0,000 je nemoguca vrijednost i SIGNAL, ne HARD', () => {
    const r = checkStatistics(paperTextFromMarkdown('t-test. Razlika je značajna (p = 0,000).'))
    expect(r.nemoguc_p).toHaveLength(1)
    expect(r.findings.some((f) => f.level === 'HARD')).toBe(false)
  })

  it('"sest od sedam" naspram "pet od sedam" je proturjecje; "posljednja tri" ne', () => {
    const sporno = checkTextClaims('# 3. Rezultati\n\nU šest od sedam koraka pokazalo se poboljšanje.\n\n# 4. Rasprava\n\nU pet od sedam koraka pokazalo se poboljšanje.')
    expect(sporno.proturjecja).toHaveLength(1)
    expect(sporno.proturjecja[0].vrsta).toBe('od')
    const uredno = checkTextClaims('# 3. Rezultati\n\nU šest od sedam koraka pokazalo se poboljšanje.\n\n# 4. Rasprava\n\nU posljednja tri koraka vidi se rast.')
    expect(uredno.proturjecja).toEqual([])
  })

  it('zbroj kategorija i uzorak (bolesni rad) postoje, zdravi rad ih nema', () => {
    const bolesni = expected('bolesni-rad').inventar
    expect(bolesni.uzorci[0].vrijednosti).toEqual([147, 152])
    expect(bolesni.zbrojevi).toHaveLength(1)
    const zdravi = expected('zdravi-rad').inventar
    expect(zdravi.uzorci).toEqual([])
    expect(zdravi.zbrojevi).toEqual([])
  })

  it('tablica: ukupno koje se ne zbraja je nalaz, uredna tablica nije', () => {
    expect(checkTables(read('statistika-bolesno.md')).nalazi.map((n) => n.vrsta)).toEqual(['ukupno_ne_zbraja', 'n_ne_odgovara', 'ukupno_ne_zbraja'])
    expect(checkTables(read('statistika-uredno.md')).nalazi).toEqual([])
  })
})

describe('ledger i model (consistency_check, provjeri_izracune.provjeri_model)', () => {
  it.each(['proturjecje', 'uredno', 'nedovoljno'])('evaluate_claims: %s', (ime) => {
    const { qualityFindings, ...r } = evaluateClaims(scenarios[ime] as LedgerClaim[])
    void qualityFindings
    same(r, ledgerExpected[ime])
  })

  it('HARD samo za blokirajuci sukob ledgera', () => {
    const lose = evaluateClaims(scenarios.proturjecje as LedgerClaim[]).qualityFindings
    expect(lose.map((f) => f.id).sort()).toEqual(['ledger-brojke-proturjece', 'ledger-negacija-proturjeci'])
    expect(lose.every((f) => f.level === 'HARD')).toBe(true)
    expect(evaluateClaims(scenarios.uredno as LedgerClaim[]).qualityFindings).toEqual([])
    const malo = evaluateClaims(scenarios.nedovoljno as LedgerClaim[]).qualityFindings
    expect(malo.map((f) => f.level)).toEqual(['SIGNAL'])
  })

  it('udjeli koji ne daju sto', () => {
    same(checkCalculationModel(scenarios.model.proturjecje), ledgerExpected.model.proturjecje)
    same(checkCalculationModel(scenarios.model.uredno), ledgerExpected.model.uredno)
    expect(ledgerExpected.model.uredno).toEqual([])
  })
})

describe('propagacija (propagacija.py)', () => {
  const layers = (): Layers => {
    const l = layersFromMarkdown([read('bolesni-rad.md')])
    for (const [k, v] of Object.entries(scenarios.slojevi_dodatno as Record<string, string[]>)) l[k as keyof Layers] = [...(l[k as keyof Layers] ?? []), ...v]
    return l
  }
  it('slojevi, zajednicke i osamljene vrijednosti jednaki Pythonu', () => {
    const l = layers()
    same(l, ledgerExpected.propagacija.slojevi)
    same(compareLayers(l), ledgerExpected.propagacija.zajednicke)
    same(lonelyValues(l), ledgerExpected.propagacija.osamljene)
  })
  it('nalazi su SIGNAL', () => {
    expect(checkPropagation(layers()).findings.every((f) => f.level === 'SIGNAL')).toBe(true)
  })
})

describe('razine nalaza', () => {
  it.each(NAMES)('%s: svaki nalaz je SIGNAL ili HARD, a HARD ima samo ledger/p izvan [0,1]', (name) => {
    const r = checkNumbers(read(`${name}.md`))
    for (const f of r.findings) expect(['SIGNAL', 'HARD']).toContain(f.level)
    expect(r.findings.filter((f) => f.level === 'HARD')).toEqual([])
  })
  it('rad bez p-vrijednosti, hipoteza i tablica ne prolazi nego je neprimjenjiv', () => {
    const r = checkNumbers(read('zdravi-rad.md'))
    expect(r.notApplicable.length).toBeGreaterThan(0)
  })
})
