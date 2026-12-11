import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { compareReports, DEFAULT_THRESHOLDS } from './compare-core.mjs'

const report = (dimensions, extra = {}) => ({ label: 'x', summary: { dimensions, overall: 0.8, invariantFailures: 0, ...extra.summary }, cases: extra.cases ?? [] })

describe('compareReports', () => {
  it('prolazi kad je kandidat jednak ili bolji', () => {
    const result = compareReports(report({ thesis: 0.8, fillers: 0.9 }), report({ thesis: 0.85, fillers: 0.9 }))
    expect(result.ok).toBe(true)
  })
  it('pad točno na pragu prolazi, iznad praga pada', () => {
    expect(compareReports(report({ thesis: 0.8 }), report({ thesis: 0.8 - DEFAULT_THRESHOLDS.dimension })).ok).toBe(true)
    const result = compareReports(report({ thesis: 0.8 }), report({ thesis: 0.7 }))
    expect(result.ok).toBe(false)
    expect(result.regressions[0].dimension).toBe('thesis')
  })
  it('nedefinirani prag ne briše zadani', () => {
    expect(compareReports(report({ thesis: 0.8 }), report({ thesis: 0.5 }), { dimension: undefined }).ok).toBe(false)
  })
  it('prag se može prilagoditi', () => {
    expect(compareReports(report({ thesis: 0.8 }), report({ thesis: 0.7 }), { dimension: 0.2 }).ok).toBe(true)
  })
  it('izgubljena dimenzija je regresija', () => {
    expect(compareReports(report({ thesis: 0.8 }), report({})).ok).toBe(false)
  })
  it('pad ukupne ocjene i nove neuspjele invarijante su regresija', () => {
    expect(compareReports(report({ thesis: 0.8 }), report({ thesis: 0.8 }, { summary: { overall: 0.7 } })).ok).toBe(false)
    expect(compareReports(report({ thesis: 0.8 }), report({ thesis: 0.8 }, { summary: { invariantFailures: 2 } })).ok).toBe(false)
  })
  it('pad jedne dimenzije u jednom slučaju hvata i kad prosjek drži', () => {
    const base = report({ thesis: 0.8 }, { cases: [{ id: 'a', rubric: { scores: { thesis: 1 } } }, { id: 'b', rubric: { scores: { thesis: 0.6 } } }] })
    const cand = report({ thesis: 0.8 }, { cases: [{ id: 'a', rubric: { scores: { thesis: 0.6 } } }, { id: 'b', rubric: { scores: { thesis: 1 } } }] })
    const result = compareReports(base, cand)
    expect(result.ok).toBe(false)
    expect(result.regressions[0].caseId).toBe('a')
  })
  it('slučaj koji nedostaje u kandidatu je regresija', () => {
    expect(compareReports(report({ thesis: 0.8 }, { cases: [{ id: 'a' }] }), report({ thesis: 0.8 })).ok).toBe(false)
  })
})

describe('compare.mjs (CLI)', () => {
  const write = (name, data) => {
    const dir = mkdtempSync(join(tmpdir(), 'cmp-'))
    const file = join(dir, name)
    writeFileSync(file, JSON.stringify(data))
    return file
  }
  const run = (...args) => spawnSync(process.execPath, ['scripts/evals/compare.mjs', ...args], { encoding: 'utf8' })
  it('izlazni kod 0 za prolaz, 1 za regresiju, 2 za krivu uporabu', () => {
    const base = write('b.json', report({ thesis: 0.8 }))
    expect(run(base, write('c.json', report({ thesis: 0.8 }))).status).toBe(0)
    const worse = run(base, write('d.json', report({ thesis: 0.5 })))
    expect(worse.status).toBe(1)
    expect(worse.stdout).toContain('REGRESIJA')
    expect(run(base).status).toBe(2)
    expect(run(base, base, '--threshold=7').status).toBe(2)
  })
})
