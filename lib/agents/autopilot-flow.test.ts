import { describe, expect, it } from 'vitest'

import { classifyAgentRunFlow } from './autopilot-flow'

const unreadable = async () => { throw new Error('Aktivni kontekst rukopisa nije dostupan.') }

describe('classifyAgentRunFlow', () => {
  it('reads the frozen autopilot spec first', async () => {
    expect(await classifyAgentRunFlow({ readContextAutopilot: async () => ({ kind: 'autopilot' }), readIntakeProvider: unreadable })).toBe('autopilot')
    expect(await classifyAgentRunFlow({ readContextAutopilot: async () => undefined, readIntakeProvider: async () => null })).toBe('regular')
  })

  it('treats the autopilot intake trace as autopilot even when the context lost its spec', async () => {
    expect(await classifyAgentRunFlow({ readContextAutopilot: async () => undefined, readIntakeProvider: async () => 'katedra-autopilot' })).toBe('autopilot')
  })

  it('never turns an unreadable context into an ordinary run without a real provider trace', async () => {
    expect(await classifyAgentRunFlow({ readContextAutopilot: unreadable, readIntakeProvider: async () => null })).toBe('unknown')
    expect(await classifyAgentRunFlow({ readContextAutopilot: unreadable, readIntakeProvider: async () => 'unknown' })).toBe('unknown')
    expect(await classifyAgentRunFlow({ readContextAutopilot: unreadable, readIntakeProvider: unreadable })).toBe('unknown')
    expect(await classifyAgentRunFlow({ readContextAutopilot: unreadable, readIntakeProvider: async () => 'katedra-autopilot' })).toBe('autopilot')
    expect(await classifyAgentRunFlow({ readContextAutopilot: unreadable, readIntakeProvider: async () => 'anthropic' })).toBe('regular')
  })
})
