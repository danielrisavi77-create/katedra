import { describe, expect, it } from 'vitest'
import type { ProcessFact, ProcessFactPack } from '@/lib/academic-suite/process-facts'
import { isAgentGenerationPolicyBlocked } from './policy-gate'

const now = new Date('2026-12-11T12:00:00Z')
const verifiedBan: ProcessFact = {
  id: 'fpzg-ai-2026', unitId: 'fpzg', scope: 'faculty', label: 'Pravilnik o AI-ju', aiPolicy: 'banned',
  status: 'verified', verifiedDate: '2026-12-01', source: { t: 'Pravilnik', u: 'https://example.test/ai' },
}
const facts: ProcessFactPack = { schemaVersion: '0.1', generatedAt: '2026-12-01', entries: [verifiedBan] }
const serverAck = { factId: 'fpzg-ai-2026', at: '2026-12-11T09:00:00.000Z', statementVersion: 'mentor-ai-v1' }

const gate = (row: unknown, extra: { fallbackUnitId?: string; facts?: ProcessFactPack | null } = {}) => isAgentGenerationPolicyBlocked({
  loadFacts: async () => (extra.facts === undefined ? facts : extra.facts),
  loadProjectRow: async () => {
    if (row instanceof Error) throw row
    return row as { unit_id?: unknown; gen?: unknown } | null
  },
  fallbackUnitId: extra.fallbackUnitId,
  now,
})

describe('agent run AI-policy gate (same as /api/chat)', () => {
  it('honours the saved mentor confirmation for the current verified rule', async () => {
    await expect(gate({ unit_id: 'fpzg', gen: {} })).resolves.toBe(true)
    await expect(gate({ unit_id: 'fpzg', gen: { aiAck: { generate_large_sections: serverAck } } })).resolves.toBe(false)
  })

  it.each([
    ['a superseded rule', { ...serverAck, factId: 'fpzg-ai-2025' }],
    ['a legacy client-written ack', { factId: 'fpzg-ai-2026', ackedAt: 1 }],
  ])('keeps the block for a confirmation of %s', async (_label, ack) => {
    await expect(gate({ unit_id: 'fpzg', gen: { aiAck: { generate_large_sections: ack } } })).resolves.toBe(true)
  })

  it('takes the faculty from the project row, not the manuscript snapshot', async () => {
    await expect(gate({ unit_id: 'fpzg', gen: {} }, { fallbackUnitId: 'other' })).resolves.toBe(true)
    await expect(gate({ unit_id: 'other', gen: {} }, { fallbackUnitId: 'fpzg' })).resolves.toBe(false)
    await expect(gate(null, { fallbackUnitId: 'fpzg' })).resolves.toBe(true)
  })

  it('allows generation when the faculty has no verified rule', async () => {
    await expect(gate({ unit_id: 'fpzg', gen: {} }, { facts: { ...facts, entries: [] } })).resolves.toBe(false)
  })

  it('fails closed on an unreadable policy pack or project row', async () => {
    await expect(gate({ unit_id: 'other', gen: {} }, { facts: null })).resolves.toBe(true)
    await expect(gate(new Error('read failed'))).resolves.toBe(true)
  })
})
