import { afterEach, describe, expect, it, vi } from 'vitest'

import { parseWritingTaskRequest } from '../server/writing-engine/request'
import { aiTaskRequest, manuscriptSnapshot, streamAiTask } from './ai-task-client'
import { WRITING_TASK_LIMITS } from './ai-task-contract'
import { taskKindForAction } from './context'
import { createManuscript, plainTextDocument } from './model'

function manuscript() {
  const base = createManuscript({ projectId: 'p1', title: 'Rad', workType: 'z' })
  base.sections[0].content = plainTextDocument('Prvi odlomak.\n\nDrugi odlomak.')
  base.meta = { profileId: 'fpzg-politologija-zavrsni', unitId: 'fpzg', mentor: 'Dr. A', materials: ['interno'] }
  return base
}

afterEach(() => vi.unstubAllGlobals())

describe('ai task client', () => {
  it('sends a task and plain manuscript data, never a prompt or a capability', () => {
    const doc = manuscript()
    const request = aiTaskRequest(doc, { kind: 'improve', sectionId: doc.sections[0].id, instruction: 'Jasnije.' })
    expect(request).not.toHaveProperty('messages')
    expect(request).not.toHaveProperty('capability')
    expect(request.task).toEqual({ kind: 'improve', sectionId: doc.sections[0].id, instruction: 'Jasnije.' })
    expect(request.context.manuscript.sections[0].text).toBe('Prvi odlomak.\n\nDrugi odlomak.')
    expect(request.context.manuscript.meta).toEqual({ profileId: 'fpzg-politologija-zavrsni', unitId: 'fpzg', mentor: 'Dr. A' })
    expect(JSON.stringify(request)).not.toMatch(/BRIEF|PROTOKOL|ZADATAK|KUĆNI STIL/)
  })

  it('round-trips through the server parser', () => {
    const doc = manuscript()
    const parsed = parseWritingTaskRequest(aiTaskRequest(doc, { kind: 'chapter_draft', sectionId: doc.sections[1].id }, { previousChapter: { title: 'Uvod', text: 'x'.repeat(10_000) } }))
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(parsed.value.previousChapter?.text.length).toBe(WRITING_TASK_LIMITS.previousChapterChars)
  })

  it('bounds student words and attached materials to the server limits instead of failing', () => {
    const doc = manuscript()
    const request = aiTaskRequest(doc, { kind: 'question', sectionId: doc.sections[0].id, instruction: 'x'.repeat(10_000) }, {
      materials: [{ name: 'a.pdf', text: 'a'.repeat(50_000) }, { name: 'b.pdf', text: 'b'.repeat(50_000) }, { name: 'c.pdf', text: 'c'.repeat(50_000) }],
    })
    expect(request.task.instruction?.length).toBe(WRITING_TASK_LIMITS.instructionChars)
    expect(request.context.materials?.map((material) => material.text?.length)).toEqual([30_000, 30_000, 0])
    expect(parseWritingTaskRequest(request).ok).toBe(true)
  })

  it('maps every editor action to a task kind', () => {
    expect(taskKindForAction('draft')).toBe('chapter_draft')
    expect(taskKindForAction('review')).toBe('review_section')
    expect(taskKindForAction('coach')).toBe('coach')
  })

  it('streams the task from /api/chat', async () => {
    const encoder = new TextEncoder()
    const fetchMock = vi.fn(async () => new Response(new ReadableStream({ start(controller) { controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'content_block_delta', delta: { text: 'Odgovor.' } })}\n\n`)); controller.close() } }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const doc = manuscript()
    const text = await streamAiTask({ manuscript: doc, task: { kind: 'plan' }, onText: () => {} })
    expect(text).toBe('Odgovor.')
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/chat')
    expect(JSON.parse(String(init.body))).toMatchObject({ projectId: 'p1', task: { kind: 'plan' }, context: { manuscript: manuscriptSnapshot(doc) } })
  })
})
