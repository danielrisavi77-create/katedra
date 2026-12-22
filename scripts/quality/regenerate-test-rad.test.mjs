import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { assertScratchSafe, briefHasFullQuestion, fingerprint, hasFacultyLayer, hasOutline, hasPlan, metadataOnlyLines, planChapterFor, prepareScratch, researchQuestionFrom, styleSummary } from './regenerate-test-rad.mjs'

const FIX = 'tests/fixtures/katedra-pkg'
const run = (...args) => spawnSync(process.execPath, ['scripts/quality/regenerate-test-rad.mjs', ...args], { encoding: 'utf8' })

/** Izlazna mapa test-rada u malom: slučaj, izvori, plan i dva odgovora. Izvora ima dovoljno za minSources profila. */
function makeOut() {
  const root = mkdtempSync(join(tmpdir(), 'regen-src-'))
  const out = join(root, 'out')
  mkdirSync(join(root, 'cases'), { recursive: true })
  mkdirSync(join(out, 'izvori'), { recursive: true })
  mkdirSync(join(out, 'odgovori', 'sinteticki-populizam'), { recursive: true })
  cpSync(join(FIX, 'regen-slucaj.json'), join(root, 'cases', 'sinteticki-populizam.json'))
  const names = ['Prvi', 'Drugi', 'Treci', 'Cetvrti', 'Peti', 'Sesti', 'Sedmi', 'Osmi', 'Deveti', 'Deseti', 'Jedanaesti', 'Dvanaesti', 'Trinaesti', 'Cetrnaesti', 'Petnaesti', 'Sesnaesti', 'Sedamnaesti', 'Osamnaesti', 'Devetnaesti', 'Dvadeseti']
  const sources = names.map((family, i) => ({
    id: `doi:10.1/${i}`, title: `Naslov ${i} o populizmu`, authors: [{ family, given: 'Ime' }], year: 2015 + (i % 9), venue: 'Casopis', type: 'article', doi: `10.1/${i}`, url: `https://doi.org/10.1/${i}`,
    oaPdfUrl: null, abstract: i % 2 === 0 ? `Sazetak rada ${i} o populistickom stilu u politickoj komunikaciji na drustvenim mrezama.` : null, language: 'hr', citedBy: null, provider: ['crossref'], peerReviewed: true, retrievedAt: '',
  }))
  sources.push({ ...sources[0], id: 'doi:10.1/izuzeti', title: 'Sintetički naslov obranjenog rada o populizmu', authors: [{ family: 'Izuzeti', given: 'Autor' }], doi: null, url: 'https://repozitorij.example.hr/object/sint:1' })
  writeFileSync(join(out, 'izvori', 'sinteticki-populizam.json'), JSON.stringify(sources))
  const ans = join(out, 'odgovori', 'sinteticki-populizam')
  cpSync(join(FIX, 'regen-plan.txt'), join(ans, 'plan.txt'))
  cpSync(join(FIX, 'regen-poglavlje-01.txt'), join(ans, 'poglavlje-01.txt'))
  cpSync(join(FIX, 'regen-provjera-citata-01.txt'), join(ans, 'provjera-citata-01.txt'))
  cpSync(join(FIX, 'regen-poglavlje-02.txt'), join(ans, 'poglavlje-02.txt'))
  writeFileSync(join(ans, 'upiti.txt'), JSON.stringify({ hr: ['populizam'], en: ['populism'] }))
  return { root, out }
}

describe('regenerate-test-rad: čiste provjere', () => {
  it('RQ: skraćeni brief (staje na točki iza godine) nije pun, cijelo pitanje do upitnika jest', () => {
    const rq = 'u kojoj su mjeri političari koristili populistički stil u kampanji za izbore 2024. te razlikuju li se stranke?'
    expect(briefHasFullQuestion(`TEZA I PITANJE: Istraživačko pitanje rada glasi: ${rq}`, rq)).toBe(true)
    expect(briefHasFullQuestion('TEZA I PITANJE: Istraživačko pitanje rada glasi: u kojoj su mjeri političari koristili populistički stil u kampanji za izbore 2024.', rq)).toBe(false)
    expect(briefHasFullQuestion('bilo što', null)).toBeNull()
  })
  it('researchQuestionFrom vadi pitanje do upitnika, ne prekida na godini', () => {
    expect(researchQuestionFrom('Istraživačko pitanje glasi: koliko je bilo 2024. godine ispitanika?')).toBe('koliko je bilo 2024. godine ispitanika?')
    expect(researchQuestionFrom('Nema ničega.')).toBeNull()
  })
  it('outline: izostavljen zbog ograničenja nije prisutan', () => {
    expect(hasOutline('OUTLINE:\n1. Uvod\n2. Analiza')).toBe(true)
    expect(hasOutline('OUTLINE:\n(outline izostavljen zbog ograničenja konteksta)')).toBe(false)
    expect(hasOutline('nema')).toBe(false)
  })
  it('plan i sloj fakulteta: prisutni samo uz oznaku ili sadržaj', () => {
    expect(hasPlan('PLAN POGLAVLJA: x', null)).toBe(true)
    expect(hasPlan('nema plana', { content: 'Pristupi populizmu: Prvi (2020), Drugi (2021).' })).toBe(false)
    expect(hasPlan('Pristupi populizmu: Prvi (2020), Drugi (2021). ide u prompt', { content: 'Pristupi populizmu: Prvi (2020), Drugi (2021).' })).toBe(true)
    const overlay = { label: 'Fakultet političkih znanosti (FPZG)', houseStyle: ['Citat u tekstu (Prezime, godina: stranica): dvotočka pred stranicom'] }
    expect(hasFacultyLayer('... Citat u tekstu (Prezime, godina: stranica): dvotočka pred stranicom ...', overlay)).toBe(true)
    expect(hasFacultyLayer('bez sloja', overlay)).toBe(false)
    expect(hasFacultyLayer('x', null)).toBe(false)
  })
  it('izvori samo s metapodacima: redak bez retka građe ili s oznakom se broji, izvor sa sažetkom ne', () => {
    const brief = ['[I1] A (2020) | naslov', '  sažetak (izvadak): nešto', '[I2] B (2021) | naslov', '[I3] C (2022) | naslov | samo metapodaci: ne pripisuj tvrdnje', '  sažetak (izvadak): x', '- Izvor s oznakom "samo metapodaci"'].join('\n')
    expect(metadataOnlyLines(brief)).toBe(2)
  })
  it('poglavlje plana po naslovu iz briefa, inače po redu bez literature; stil sažet', () => {
    const plan = { chapters: [{ title: 'Uvod', role: 'uvod' }, { title: 'Analiza', role: 'analiza' }, { title: 'Literatura', role: 'literatura' }] }
    expect(planChapterFor('poglavlje-02', 'ULOGA: dio 2/3 "Analiza" (x)', plan).title).toBe('Analiza')
    expect(planChapterFor('poglavlje-02', 'bez uloge', plan).title).toBe('Analiza')
    expect(planChapterFor('poglavlje-01', '', null)).toBeNull()
    expect(styleSummary({ findings: [{ id: 'a' }, { id: 'a' }, { id: 'b' }], counts: { HARD: 1, SIGNAL: 2 } })).toEqual({ hard: 1, signal: 2, top: ['ax2', 'b'] })
  })
  it('scratch unutar izvorne mape ili iznad nje je odbijen', () => {
    expect(() => assertScratchSafe('/a/out/x', '/a/out')).toThrow(/preklapa/)
    expect(() => assertScratchSafe('/a', '/a/out')).toThrow(/preklapa/)
    expect(() => assertScratchSafe('/a/out', '/a/out')).toThrow(/preklapa/)
    expect(() => assertScratchSafe('/b/scratch', '/a/out')).not.toThrow()
  })
})

describe('regenerate-test-rad: cijela naredba', () => {
  it('ispisuje tablicu, ne dira izvornu mapu i piše zahtjeve samo u scratch', () => {
    const { root, out } = makeOut()
    const scratch = mkdtempSync(join(tmpdir(), 'regen-scratch-'))
    const before = fingerprint(out)
    const r = run(`--out=${out}`, '--case=sinteticki-populizam', `--cases=${join(root, 'cases')}`, `--scratch=${scratch}`)
    expect(r.status, r.stderr).toBe(0)
    expect(fingerprint(out)).toEqual(before)
    expect(existsSync(join(out, 'zahtjevi'))).toBe(false)
    expect(existsSync(join(scratch, 'zahtjevi', 'sinteticki-populizam', 'poglavlje-02.json'))).toBe(true)
    expect(r.stdout).toContain('| Korak | Poglavlje | Puno RQ u briefu | Outline | Plan | Sloj fakulteta |')
    const row2 = r.stdout.split('\n').find((l) => l.startsWith('| poglavlje-02'))
    expect(row2).toBeTruthy()
    const cells = row2.split('|').map((c) => c.trim())
    expect(cells[2]).toBe('Teorijski okvir')
    expect(cells[3]).toBe('da') // puno RQ u briefu uvoda (iz poglavlja 1)
    expect(cells[9]).toMatch(/^1\//) // meta-napomena u postojećem odgovoru je HARD nalaz stila
    expect(r.stdout).toContain('Izvora nakon izuzeća: 20')
  })

  it('negativna kontrola: scratch unutar izvorne mape daje izlaz 2 i ništa se ne piše u izvornik', () => {
    const { root, out } = makeOut()
    const before = fingerprint(out)
    const r = run(`--out=${out}`, '--case=sinteticki-populizam', `--cases=${join(root, 'cases')}`, `--scratch=${join(out, 'scratch')}`)
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('preklapa')
    expect(fingerprint(out)).toEqual(before)
    expect(existsSync(join(out, 'scratch'))).toBe(false)
  })

  it('test-rad bez promjene plana koristi postojeći plan, a snimljena promjena ostaje kakva jest', () => {
    const id = 'sinteticki-populizam'
    const popravak = (recorded) => {
      const { root, out } = makeOut()
      const file = join(out, 'odgovori', id, 'plan-popravak.txt')
      if (recorded) writeFileSync(file, recorded)
      const scratch = mkdtempSync(join(tmpdir(), 'regen-scratch-'))
      prepareScratch({ out, scratch, id, casesDir: join(root, 'cases') })
      expect(existsSync(file)).toBe(Boolean(recorded))
      return readFileSync(join(scratch, 'odgovori', id, 'plan-popravak.txt'), 'utf8')
    }
    expect(popravak(null)).toBe(readFileSync(join(FIX, 'regen-plan.txt'), 'utf8'))
    expect(popravak('snimljena promjena')).toBe('snimljena promjena')
  })

  it('neispravna uporaba: bez --out ili s nepoznatim slučajem izlaz je 2', () => {
    expect(run().status).toBe(2)
    const { out } = makeOut()
    expect(run(`--out=${out}`, '--case=nema').status).toBe(2)
  })
})
