import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { buildReport, MIN_RADOVA_ZA_ZAKLJUCAK, renderHtml, renderMarkdown, summarize } from './izvjestaj-za-fakultet.mjs'

const ROOT = resolve(__dirname, '../..')
const crit = (final) => [{ criterion: 'argumentacija', final }, { criterion: 'izvori', final: 'katedra' }]
const measured = (id, finals, extra = {}) => ({
  id, profileId: 'p', status: 'izmjereno',
  hard: { ok: true, failed: [], counts: { sources: 10, verifiedSources: 8, sourcesWithLocator: 4, leakedSources: 0 } },
  similarity: { coverage: 0.02, longestRun: 7, flagged: false },
  pairwise: { ok: true, tally: { win: 1, tie: 0, loss: 1 }, lostCriteria: [], positionBiased: 0, errors: [], criteria: crit(finals) },
  ...extra,
})
const fixture = (n, extra = {}) => ({ label: 'obranjeni', mode: 'datoteke (bez API ključeva)', generatedAt: '2026-12-11T10:00:00Z', cases: Array.from({ length: n }, (_, i) => measured(`c${i}`, i % 2 ? 'original' : 'katedra')), ...extra })
const md = (report) => renderMarkdown(buildReport(report))

describe('izvjestaj-za-fakultet', () => {
  it('broji pobjede, neriješeno i poraze po kriteriju iz ulaza', () => {
    const s = summarize(fixture(6))
    expect(s.measured).toBe(6)
    expect(s.criteria.find((c) => c.criterion === 'argumentacija')).toMatchObject({ win: 3, loss: 3, tie: 0 })
    expect(s.criteria.find((c) => c.criterion === 'izvori')).toMatchObject({ win: 6 })
    expect(s.hard.counts).toMatchObject({ sources: 60, verifiedSources: 48 })
    const text = md(fixture(6))
    expect(text).toContain('| argumentacija | 3 | 0 | 3 |')
    expect(text).toContain('48 (80,0 %) je označeno')
    expect(text).not.toContain('manje od')
    expect(text).toContain('je označeno provjerenim, a 24 ima DOI ili poveznicu')
    expect(text).not.toMatch(/lokator|stranic[ae] ili odjeljak/)
  })
  it('prazan ulaz kaže da nema podataka i ne iznosi brojke', () => {
    for (const empty of [{}, { cases: [] }, null]) {
      const text = md(empty)
      expect(text).toContain('Nema podataka')
      expect(text).not.toContain('Pobjede Katedre')
    }
  })
  it('bez valjano izmjerenih slučajeva nema tablice pobjeda', () => {
    const text = md({ cases: [{ id: 'a', status: 'preskoceno' }, { id: 'b', status: 'ceka' }] })
    expect(text).toContain('Nema nijednog valjano izmjerenog para')
    expect(text).not.toContain('Pobjede Katedre')
    expect(text).toContain('preskočeno: 1')
  })
  it('premalo radova nosi ogradu, dovoljno radova je nema; nevaljan sudac ne ulazi u rezultate', () => {
    expect(md(fixture(MIN_RADOVA_ZA_ZAKLJUCAK - 1))).toContain(`manje od ${MIN_RADOVA_ZA_ZAKLJUCAK} radova`)
    const bad = fixture(5); bad.cases[0].pairwise.ok = false
    expect(summarize(bad).measured).toBe(4)
    expect(md(bad)).toContain('nije bio valjan')
  })
  it('ograde su uvijek tu; sudac istog davatelja daje upozorenje, a bez toga ga nema (negativna kontrola)', () => {
    const plain = md(fixture(6))
    expect(plain).toContain('barem prošao obranu')
    expect(plain).toContain('kontaminacija')
    expect(plain).not.toContain('UPOZORENJE')
    expect(md(fixture(6, { judgeSameProvider: true }))).toContain('UPOZORENJE')
  })
  it('bez izvora i sličnosti kaže da podataka nema', () => {
    const text = md({ cases: [{ id: 'a', status: 'izmjereno', pairwise: { ok: true, tally: { win: 0, tie: 1, loss: 0 }, positionBiased: 0, criteria: [{ criterion: 'k', final: 'tie' }] } }] })
    expect(text).toContain('podataka o izvorima nema')
    expect(text).toContain('Sličnost nije izmjerena')
  })
  it('html izlazi znakove i nema em crtica, gradijenata ni sjena; md nema em crtica', () => {
    const html = renderHtml(buildReport(fixture(6), { fakultet: '<b>"FPZG"</b>' }))
    expect(html).toContain('&lt;b&gt;')
    expect(html).not.toContain('<b>')
    expect(html).toContain('Literata')
    for (const bad of ['—', '–', 'gradient', 'shadow', 'border-radius']) { expect(html).not.toContain(bad); expect(md(fixture(6))).not.toContain(bad) }
  })
  it('CLI: piše md i html, a bez ulaza izlazi s 2', () => {
    const dir = mkdtempSync(join(tmpdir(), 'izv-'))
    const input = join(dir, 'obranjeni.json')
    writeFileSync(input, JSON.stringify(fixture(6)))
    const run = (a) => spawnSync(process.execPath, ['scripts/evals/izvjestaj-za-fakultet.mjs', ...a], { cwd: ROOT, encoding: 'utf8' })
    const ok = run([`--in=${input}`, `--out=${join(dir, 'r')}`])
    expect(ok.status, ok.stderr).toBe(0)
    expect(existsSync(join(dir, 'r.md')) && existsSync(join(dir, 'r.html'))).toBe(true)
    expect(readFileSync(join(dir, 'r.md'), 'utf8')).toContain('# Katedra naspram obranjenih radova')
    expect(run([`--in=${join(dir, 'nema.json')}`]).status).toBe(2)
    writeFileSync(input, '{ nije json')
    expect(run([`--in=${input}`]).status).toBe(2)
  })
})
