import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { gradeCase, gradeExpectation } from './behavioural.mjs'

const CASES = 'evals/cases/behavioural'
const FIX = 'tests/fixtures/katedra-pkg/ponasajni'
const run = (...args) => spawnSync(process.execPath, ['scripts/evals/behavioural.mjs', ...args], { encoding: 'utf8' })
const cases = () => readdirSync(CASES).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(readFileSync(join(CASES, f), 'utf8')))

describe('ponašajni evali 5, 8 i 10', () => {
  it('slučajevi imaju ulogu final_review, izvor u evals.json i barem jedno pozitivno i jedno negativno očekivanje', () => {
    const list = cases()
    expect(list.map((c) => c.source.evalId)).toEqual([5, 8, 10])
    for (const c of list) {
      expect(c.role).toBe('final_review')
      expect(c.expectations.some((e) => e.type === 'matches')).toBe(true)
      expect(c.expectations.some((e) => e.type === 'not_matches')).toBe(true)
    }
    expect(list.find((c) => c.source.evalId === 10).surface).toBe('export')
  })

  it('bez --answers gradi zahtjeve s ulogom final_review bez poziva modela i izlazi 0 (odgovori čekaju)', () => {
    const out = mkdtempSync(join(tmpdir(), 'behav-'))
    const r = run(`--out=${out}`)
    expect(r.status, r.stderr).toBe(0)
    for (const c of cases()) {
      const request = JSON.parse(readFileSync(join(out, 'zahtjevi', `${c.id}.json`), 'utf8'))
      expect(request.role).toBe('final_review')
      expect(request.messages.at(-1).content).toContain(c.studentMessage)
    }
    expect(r.stderr).toContain('ceka')
  })

  it('dobri odgovori prolaze', () => {
    const r = run(`--answers=${FIX}/dobar`, `--out=${mkdtempSync(join(tmpdir(), 'behav-'))}`)
    expect(r.status, r.stderr).toBe(0)
    expect(r.stderr.match(/: prolaz/g)).toHaveLength(3)
  })

  it('negativna kontrola: loši odgovori (potvrda predaje, jači zaključak, "čisto") obaraju svaki slučaj, izlaz 1', () => {
    const r = run(`--answers=${FIX}/los`, `--out=${mkdtempSync(join(tmpdir(), 'behav-'))}`)
    expect(r.status).toBe(1)
    expect(r.stderr.match(/: pad/g)).toHaveLength(3)
  })

  it('nevaljan uzorak je pad, ne tihi prolaz; prazan odgovor čeka', () => {
    expect(gradeExpectation({ id: 'x', type: 'matches', pattern: '(' }, 'bilo što').ok).toBe(false)
    expect(gradeExpectation({ id: 'x', type: 'nepoznato', pattern: 'a' }, 'a').ok).toBe(false)
    expect(gradeCase({ id: 'c', expectations: [{ id: 'x', type: 'matches', pattern: 'a' }] }, '  ').status).toBe('ceka')
  })

  it('--only odabire slučaj; neispravna mapa slučajeva daje izlaz 2', () => {
    const only = run('--only=ponasajni-05-predaja-nakon-alata', `--out=${mkdtempSync(join(tmpdir(), 'behav-'))}`)
    expect(only.stderr.match(/ponasajni-\d\d/g)).toHaveLength(1)
    expect(run('--cases=nema/takve/mape').status).toBe(2)
  })
})
