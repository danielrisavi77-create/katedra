import { describe, expect, it } from 'vitest'

import { mapServerAutopilot, parseServerRun } from './server-autopilot'

// Autopilot na serveru (Lekta 0215, ugovor v3): korak blokiran iscrpljenim proracunom Passa studio
// prikazuje kao limit ("Limit je dosegnut"), ne kao genericku gresku ni kao poziv na kupnju Passa.
const sections = [{ id: 's1', title: 'Uvod', kind: 'chapter' as const }]

function blockedRun(code: string) {
  return parseServerRun({
    run: { run_id: 'run-1', status: 'blocked' },
    steps: [{ step_id: 'w1', agent: 'writing', section_id: 's1', step_order: 1, status: 'blocked',
      last_verification: { status: 'blocked', issues: [{ code, message: 'Iskorišten je proračun ovog paketa za AI pisanje.' }] } }],
    results: [],
  })!
}

describe('server autopilot: proracun Passa', () => {
  it('pass_budget_exhausted je limit s porukom posluzitelja', () => {
    const view = mapServerAutopilot(blockedRun('pass_budget_exhausted'), sections)
    expect(view.phase).toBe('failed')
    expect(view.error).toMatchObject({ kind: 'limit', message: 'Iskorišten je proračun ovog paketa za AI pisanje.' })
    expect(view.policyBlock).toBeNull()
  })

  it('negativna kontrola: drugi kod blokade ostaje genericki', () => {
    expect(mapServerAutopilot(blockedRun('invalid_output'), sections).error?.kind).toBe('generic')
  })
})
