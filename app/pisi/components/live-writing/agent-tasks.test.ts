import { describe, expect, it } from 'vitest'

import { buildAgentLiveTasks } from './agent-tasks'

const step = (id: string, agent: string, status: string, sectionId?: string) => ({ id, agent, verifier: `${agent}_verifier`, status, attempt: 1, sectionId })

describe('buildAgentLiveTasks', () => {
  const sections = [{ id: 's1', title: '1. Uvod' }]

  it('maps run steps to tasks with statuses, kinds and the live activity line', () => {
    const { tasks } = buildAgentLiveTasks({ sections, steps: [step('p', 'planning', 'verified'), step('r', 'sources', 'running'), step('w', 'writing', 'pending', 's1'), step('x', 'review', 'blocked'), step('y', 'export', 'failed')] })
    expect(tasks.map((task) => [task.kind, task.status])).toEqual([['plan', 'done'], ['sources', 'running'], ['chapter', 'pending'], ['review', 'needs_decision'], ['review', 'error']])
    expect(tasks[1].activity).toContain('…')
    expect(tasks[2].title).toBe('1. Uvod')
    expect(tasks[2].sectionId).toBe('s1')
    expect(tasks[3].activity).toMatch(/odluku/)
  })

  it('collects delivered section text by step id, falling back to section id, and ignores empty output', () => {
    const steps = [step('w1', 'writing', 'verified', 's1')]
    expect(buildAgentLiveTasks({ sections, steps, results: [{ stepId: 'w1', output: ' Tekst uvoda ' }] }).targets).toEqual({ w1: 'Tekst uvoda' })
    expect(buildAgentLiveTasks({ sections, steps, results: [{ sectionId: 's1', output: 'Po sekciji' }] }).targets).toEqual({ w1: 'Po sekciji' })
    expect(buildAgentLiveTasks({ sections, steps, results: [{ stepId: 'w1', output: '  ' }] }).targets).toEqual({})
  })

  it('treats a writing step without a known section as a plain task', () => {
    const { tasks } = buildAgentLiveTasks({ sections, steps: [step('w', 'writing', 'running', 'missing')] })
    expect(tasks[0].kind).not.toBe('chapter')
  })
})
