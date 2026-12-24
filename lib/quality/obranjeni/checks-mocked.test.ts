// HARD put brojki, argumenta i sažetka: stvarne provjere ga iz teksta ne mogu proizvesti (p izvan raspona se ne prepoznaje u tekstu),
// pa se obavezna grana "HARD nalaz obara slučaj" dokazuje ubrizganim nalazom.
import { describe, expect, it, vi } from 'vitest'

vi.mock('../numbers', () => ({ checkNumbers: () => ({ findings: [{ id: 'ledger-brojke-proturjece', check: 'consistency_check', level: 'HARD', severity: 'greska', message: 'različite brojke za isti claim' }] }) }))
vi.mock('../argument', () => ({ checkArgument: () => ({ preskoceno: [], findings: [{ id: 'argument-x', check: 'check_argument', level: 'HARD', severity: 'greska', message: 'x' }] }) }))
vi.mock('../summary', () => ({ checkSummary: () => ({ findings: [{ id: 'sazetak-x', check: 'provjeri_sazetak', level: 'SIGNAL', severity: 'upozorenje', message: 'y' }] }) }))

import { runHardChecks } from './checks'

describe('runHardChecks: HARD nalaz drugih provjera', () => {
  const r = runHardChecks({ sections: [{ title: 'Uvod', text: 'Tekst.' }], sources: [] }, { wordCount: { min: 0, max: 99999 } } as never, { sections: [] }, { titles: [], authors: [], identifiers: [] } as never)
  it('HARD brojki i argumenta obara, SIGNAL sažetka ne', () => {
    const failed = r.checks.filter((c) => !c.ok).map((c) => c.name)
    expect(failed).toContain('brojke: bez HARD nalaza')
    expect(failed).toContain('argument: bez HARD nalaza')
    expect(failed).not.toContain('sazetak: bez HARD nalaza')
    expect(r.signals.some((s) => s.source === 'sazetak')).toBe(true)
    expect(r.counts.hardFindings).toBe(2)
  })
})
