import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { BudgetGuard, estimateCaseCostUsd } from './budget'
import { exclusionOf, validateObranjeniCase, type ObranjeniCase } from './case'
import { leakedSources } from './checks'
import { coverageFromCounts, matrixReport, pairPassed, type PackProfile, type PairOutcome } from './matrix'
import { parseOaiPage, selectCases } from './oai'
import { buildBlindPacket } from './packet'
import { aggregatePairwise, runPairwise, validatePairwiseOutput, type PairwiseRequest } from './pairwise'
import { compareAbstract, compareToOriginal } from './similarity'
import type { QualityManuscript, RubricDimension } from '../rubric'

const casesDir = path.join(__dirname, '../../../evals/obranjeni')
const mk = (text: string): QualityManuscript => ({ sections: [{ title: 'Rad', text }], sources: [] })

describe('slucaj obranjenog rada', () => {
  it('tri predloska su TODO, validni i bez teksta rada', () => {
    const files = readdirSync(casesDir).filter((f) => f.startsWith('predlozak-') && f.endsWith('.json'))
    expect(files).toHaveLength(3)
    for (const f of files) {
      const raw = JSON.parse(readFileSync(path.join(casesDir, f), 'utf8'))
      expect(raw.template).toBe(true)
      expect(JSON.stringify(raw)).toContain('TODO')
      expect(validateObranjeniCase(raw).ok, f).toBe(true)
    }
  })
  it('negativna kontrola: predugo polje (tekst rada) i prazan popis izuzeca padaju', () => {
    const raw = JSON.parse(readFileSync(path.join(casesDir, 'predlozak-zavrsni.json'), 'utf8'))
    expect(validateObranjeniCase({ ...raw, topic: 'x'.repeat(401) }).errors.join(' ')).toContain('predugo polje')
    expect(validateObranjeniCase({ ...raw, exclusion: { titles: [], authors: [], identifiers: [], repositoryUrls: [] } }).ok).toBe(false)
    expect(validateObranjeniCase({}).ok).toBe(false)
  })
  it('exclusionOf uvijek stavlja naslov slucaja, handle, URN i repozitorij na popis', () => {
    const raw = JSON.parse(readFileSync(path.join(casesDir, 'predlozak-zavrsni.json'), 'utf8')) as ObranjeniCase
    const ex = exclusionOf({ ...raw, title: 'Naslov X', repository: { name: 'Dabar', url: 'https://r.example/a', handle: 'hdl.handle.net/1/2', urn: 'urn:nbn:hr:1:2' } })
    expect(ex.titles).toContain('Naslov X')
    expect(ex.identifiers).toEqual(expect.arrayContaining(['hdl.handle.net/1/2', 'urn:nbn:hr:1:2']))
    expect(ex.repositoryUrls).toContain('https://r.example/a')
  })
  it('leakedSources hvata izvornik u popisu literature (i ne diže lažnu uzbunu)', () => {
    const ex = { titles: ['Povjerenje u institucije Europske unije'], authors: ['Kovač, Ana'], identifiers: ['10.1000/orig.1'], repositoryUrls: [] }
    expect(leakedSources([{ title: 'Drugi rad', doi: '10.1000/ORIG.1' }, { title: 'Povjerenje u institucije Europske unije', authors: 'Kovač, Ana' }], ex)).toHaveLength(2)
    expect(leakedSources([{ title: 'Eurobarometar i izbori', authors: 'Horvat, Ivan' }], ex)).toHaveLength(0)
  })
})

describe('slicnost s izvornikom', () => {
  const original = 'Povjerenje građana u institucije Europske unije razlikuje se među državama članicama jer se nacionalni konteksti razlikuju u povijesnom iskustvu i političkoj kulturi pojedinih zemalja članica'
  it('doslovno prepisan odlomak je oznacen, a neovisan tekst nije', () => {
    const copied = `Uvodna rečenica koja nije u izvorniku. ${original} Zaključna rečenica.`
    const r = compareToOriginal(copied, original)
    expect(r.flagged).toBe(true)
    expect(r.longestRun).toBeGreaterThanOrEqual(25)
    const independent = compareToOriginal('Eurobarometar mjeri stavove ispitanika prema institucijama kroz ponovljena anketna istraživanja s reprezentativnim uzorcima po državama.', original)
    expect(independent.flagged).toBe(false)
    expect(independent.coverage).toBe(0)
  })
})

describe('parna usporedba sa zamjenom polozaja', () => {
  const kat = mk('Katedrin rad tvrdi da povjerenje varira među državama članicama.')
  const orig = mk('Izvorni rad opisuje povjerenje u institucije bez jasne teze.')
  const crit: RubricDimension[] = ['thesis', 'introElements']
  const quoteOf = (m: QualityManuscript) => m.sections[0].text.slice(0, 30)
  /** Sudac koji uvijek bira Katedru (prepoznaje po tekstu), neovisno o polozaju. */
  const judgeKatedra = async (req: PairwiseRequest) => {
    const katIsA = req.a.sections[0].text === kat.sections[0].text
    return { verdicts: req.criteria.map((c) => ({ criterion: c, winner: katIsA ? 'A' : 'B', rationale: 'bolja teza', evidence: [{ side: 'A', quote: quoteOf(req.a) }] })) }
  }
  /** Pristrani sudac: uvijek bira A. */
  const judgeAlwaysA = async (req: PairwiseRequest) => ({ verdicts: req.criteria.map((c) => ({ criterion: c, winner: 'A', rationale: 'prvi', evidence: [{ side: 'B', quote: quoteOf(req.b) }] })) })

  it('dosljedan sudac daje pobjedu Katedre u oba redoslijeda', async () => {
    const r = await runPairwise(judgeKatedra, kat, orig, crit)
    expect(r.ok).toBe(true)
    expect(r.tally).toEqual({ win: 2, tie: 0, loss: 0 })
    expect(r.criteria.every((c) => c.run1 === 'katedra' && c.run2 === 'katedra' && !c.positionBiased)).toBe(true)
  })
  it('pristranost polozaja (uvijek A) daje neriješeno, ne pobjedu', async () => {
    const r = await runPairwise(judgeAlwaysA, kat, orig, crit)
    expect(r.tally).toEqual({ win: 0, tie: 2, loss: 0 })
    expect(r.positionBiased).toBe(2)
  })
  it('poraz i mjesovit ishod se broje po kriteriju', () => {
    const ok = (winner: 'A' | 'B' | 'tie', c: RubricDimension, a: QualityManuscript, b: QualityManuscript) => ({ criterion: c, winner, rationale: 'r', evidence: [{ side: 'A' as const, quote: a.sections[0].text.slice(0, 30) }] })
    // prolaz 1: Katedra=A; prolaz 2: Katedra=B
    const r1 = validatePairwiseOutput({ verdicts: [ok('B', 'thesis', kat, orig), ok('A', 'introElements', kat, orig)] }, kat, orig, crit)
    const r2 = validatePairwiseOutput({ verdicts: [ok('A', 'thesis', orig, kat), ok('B', 'introElements', orig, kat)] }, orig, kat, crit)
    const agg = aggregatePairwise(r1, r2, crit)
    expect(agg.criteria.map((c) => c.final)).toEqual(['original', 'katedra'])
    expect(agg.tally).toEqual({ win: 1, tie: 0, loss: 1 })
  })
  it('citat koji ne postoji u rukopisu ili nedostaje obara mjerenje', () => {
    const bad = validatePairwiseOutput({ verdicts: [{ criterion: 'thesis', winner: 'A', rationale: 'r', evidence: [{ side: 'A', quote: 'izmišljeni citat koji ne postoji' }] }] }, kat, orig, crit)
    expect(bad.ok).toBe(false)
    const agg = aggregatePairwise(bad, bad, crit)
    expect(agg.ok).toBe(false)
    expect(agg.criteria).toHaveLength(0)
  })
})

describe('slijepi paket', () => {
  it('kljuc se slaze s rasporedom, paket je determinističan i ne sadrzi oznake u parovima', () => {
    const items = [1, 2, 3, 4, 5, 6].map((i) => ({ caseId: `c${i}`, katedra: `KAT-TEKST-${i}`, original: `ORIG-TEKST-${i}` }))
    const a = buildBlindPacket(items, 'sjeme')
    const b = buildBlindPacket(items, 'sjeme')
    expect(a).toEqual(b)
    for (const p of a.pairs) {
      const k = a.key[p.pairId]
      expect(p.A).toContain(k.A === 'katedra' ? 'KAT-TEKST' : 'ORIG-TEKST')
      expect(p.B).toContain(k.B === 'katedra' ? 'KAT-TEKST' : 'ORIG-TEKST')
      expect(a.gradingSheet).toContain(p.pairId)
    }
    expect(a.gradingSheet).not.toMatch(/KAT-TEKST|ORIG-TEKST|c1\b/)
    expect(new Set(Object.values(a.key).map((k) => k.A)).size).toBe(2)
  })
})

describe('matrica, proracun i odabir', () => {
  const profiles: PackProfile[] = [
    { id: 'a-zavrsni', unitId: 'a', label: 'A · zavrsni', status: 'partial', workTypes: ['final'] },
    { id: 'b-diplomski', unitId: 'b', label: 'B · diplomski', status: 'verified', workTypes: ['graduate'] },
    { id: 'c-zavrsni', unitId: 'c', label: 'C · zavrsni', status: 'verified', workTypes: ['final'] },
  ]
  const good = (id: string): PairOutcome => ({ caseId: id, measured: true, hardOk: true, similarityFlagged: false, pairwiseOk: true, tally: { win: 5, tie: 1, loss: 0 }, lostCriteria: [], tiedCriteria: [] })
  it('spremno tek kad svih 5 parova pobjeduje; poraz, nerijeseno i slicnost daju "nije spremno"; manjak radova "nema podataka"', () => {
    const five = ['1', '2', '3', '4', '5'].map(good)
    const lost = { ...good('x'), tally: { win: 2, tie: 1, loss: 3 }, lostCriteria: ['thesis'] }
    const tie = { ...good('t'), tally: { win: 2, tie: 2, loss: 2 } }
    const flagged = { ...good('f'), similarityFlagged: true }
    expect(pairPassed(tie)).toBe(false)
    const m = matrixReport(profiles, new Map([['b-diplomski', five], ['c-zavrsni', [...five.slice(0, 4), lost]], ['a-zavrsni', five.slice(0, 3)]]))
    const byId = Object.fromEntries(m.cells.map((c) => [c.profileId, c]))
    expect(byId['b-diplomski'].status).toBe('spremno')
    expect(byId['c-zavrsni']).toMatchObject({ status: 'nije spremno', lostCriteria: ['thesis'] })
    expect(byId['a-zavrsni'].status).toBe('nema podataka')
    expect(matrixReport(profiles, new Map([['b-diplomski', [...five.slice(0, 4), flagged]]])).cells.find((c) => c.profileId === 'b-diplomski')?.status).toBe('nije spremno')
    expect(m.cells[0].profileStatus).toBe('verified')
    expect(m).toMatchObject({ cellsTotal: 3, cellsWithTarget: 2, cellsMissingTheses: 1 })
    expect(coverageFromCounts(profiles, { 'b-diplomski': 5, 'a-zavrsni': 2 })).toMatchObject({ cellsWithTarget: 1, cellsMissingTheses: 2 })
  })
  it('proracun: procjena iz registra, nepoznat model nema cijenu, cuvar staje na limitu', () => {
    const est = estimateCaseCostUsd({ wordsTarget: 10000, writerModel: 'claude-sonnet-5-6', judgeModel: 'claude-opus-5-6' })
    expect(est.usd).toBeGreaterThan(0)
    expect(estimateCaseCostUsd({ wordsTarget: 10000, writerModel: 'nema-ga', judgeModel: 'claude-opus-5-6' })).toMatchObject({ usd: null, unknownModels: ['nema-ga'] })
    const g = new BudgetGuard(1)
    expect(g.canStart(0.6)).toBe(true)
    g.add(0.6)
    expect(g.canStart(0.6)).toBe(false)
    expect(g.canStart(null)).toBe(false)
    expect(new BudgetGuard(null).canStart(null)).toBe(true)
  })
  it('OAI-PMH snimljeni XML: parsiranje, preslikavanje na profil i izbor otvorenih najnovijih radova', () => {
    const fx = (n: string) => readFileSync(path.join(__dirname, '../../../evals/fixtures/oai', n), 'utf8')
    const p1 = parseOaiPage(fx('dabar-page1.xml'))
    const p2 = parseOaiPage(fx('dabar-page2.xml'))
    expect(p1.resumptionToken).toBe('tok-2')
    expect(p2.resumptionToken).toBeNull()
    expect(p1.records).toHaveLength(4)
    const pack = JSON.parse(readFileSync(path.join(__dirname, '../../../public/katedra-pack.json'), 'utf8'))
    const sel = selectCases([...p1.records, ...p2.records], pack.units, pack.profiles.filter((p: PackProfile) => p.status === 'verified'), { perCell: 5 })
    expect(sel.cases.map((c) => c.profileId)).toEqual(['fpzg-politologija-zavrsni', 'fpzg-politologija-zavrsni'])
    expect(sel.cases[0].year).toBe(2025)
    expect(sel.cases[0].exclusion.identifiers).toContain('urn:nbn:hr:111:000001')
    expect(sel.cases.every((c) => c.needsReview && validateObranjeniCase(c).ok)).toBe(true)
    expect(sel.skipped).toMatchObject({ notOpenAccess: 1, deleted: 1 })
    expect(sel.unmapped).toBe(2)
  })
})

it('ne spaja dva odvojena podudaranja u duži zajednički niz', () => {
  expect(compareToOriginal('a b c d e f', 'a b c d e x b c d e f', { coverageThreshold: 2, runThreshold: 6 }))
    .toMatchObject({ longestRun: 5, coverage: 1, flagged: false })
})

it('uspoređuje samo hrvatski sažetak uz podudaranje URN-a', () => {
  const sections = [{ title: 'Uvod', text: 'a b c d e f' }, { title: 'Sažetak', text: 'a b c\nKljučne riječi — d e f' }]
  const record = { urn: 'urn:1', abstract: 'a b c d e f' }
  expect(compareAbstract(sections, 'urn:1', record)).toEqual({ draftWords: 3, referenceWords: 6, coverage: 0, longestRun: 3 })
  expect(compareAbstract(sections, 'urn:2', record)).toBeUndefined()
  expect(compareAbstract(sections.slice(0, 1), 'urn:1', record)).toBeUndefined()
  expect(compareAbstract(sections, 'urn:1', { ...record, abstract: '' })).toBeUndefined()
})
