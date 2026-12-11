import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const run = (...args) => spawnSync(process.execPath, ['scripts/evals/run.mjs', ...args], { encoding: 'utf8', env: { ...process.env, KATEDRA_EVALS_LIVE: '' } })

describe('run.mjs', () => {
  it('offline: sve invarijante prompta prolaze za seed slučajeve i piše JSON i markdown izvješće', () => {
    const out = mkdtempSync(join(tmpdir(), 'evrep-'))
    const result = run(`--out=${out}`, '--manuscripts=evals/fixtures/demo', '--label=t')
    expect(result.status, result.stderr).toBe(0)
    const report = JSON.parse(readFileSync(join(out, 't.json'), 'utf8'))
    expect(report.cases).toHaveLength(6)
    expect(report.summary.invariantFailures).toBe(0)
    expect(report.summary.measuredCases).toBe(1)
    expect(report.summary.dimensions.thesis).toBe(1)
    expect(readFileSync(join(out, 't.md'), 'utf8')).toContain('Izvješće kvalitete')
  })
  it('negativna kontrola: kriva očekivana činjenica spec-a obara invarijantu (izlaz 1)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'evcases-'))
    mkdirSync(dir, { recursive: true })
    cpSync('evals/cases/fpzg-politologija-zavrsni.json', join(dir, 'x.json'))
    const broken = JSON.parse(readFileSync(join(dir, 'x.json'), 'utf8'))
    broken.expect.citationKey = 'ieee'
    writeFileSync(join(dir, 'x.json'), JSON.stringify(broken))
    const result = run(`--cases=${dir}`, `--out=${mkdtempSync(join(tmpdir(), 'evrep-'))}`)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('citatni dijalekt')
  })
  it('--live je zaštićen: bez env zastavice izlaz 2, sa zastavicom bez klijenta izlaz 2, sa klijentom 3 (stub)', () => {
    expect(run('--live').status).toBe(2)
    const env = { ...process.env, KATEDRA_EVALS_LIVE: '1' }
    const exec = (...a) => spawnSync(process.execPath, ['scripts/evals/run.mjs', ...a], { encoding: 'utf8', env })
    expect(exec('--live').status).toBe(2)
    expect(exec('--live', '--client=./nema.mjs').status).toBe(3)
  })
})
