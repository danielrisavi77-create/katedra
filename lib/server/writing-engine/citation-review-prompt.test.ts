import { describe, expect, it } from 'vitest'
import { citationReviewOutputTokens, CITATION_REVIEW_TASK_LINE } from './citation-review-prompt'
import { buildTaskMessages, engineOverlay, TASK_INPUT_CAP, taskOutputTokens } from './index'
import { parseWritingTaskRequest } from './request'

const request = (chapterText: string, reviewSentences?: string[]) => {
  const parsed = parseWritingTaskRequest({
    projectId: 'p', task: { kind: 'citation_check', sectionId: 's' },
    context: { manuscript: { title: 'Rad', workType: 'z', sections: [{ id: 's', title: '1. Uvod', kind: 'chapter', text: '' }], sources: [], meta: {} }, chapterText, ...(reviewSentences ? { reviewSentences } : {}) },
  })
  if (!parsed.ok) throw new Error('parse')
  const context = { ...parsed.value, profile: null, overlay: engineOverlay(parsed.value.manuscript.meta) }
  return { task: parsed.value.task, context, text: buildTaskMessages(parsed.value.task, context).map((message) => message.content).join('\n') }
}

describe('uputa drugog pogleda na tvrdnje bez izvora', () => {
  it('svaka rečenica nosi samo svoj odlomak, a izlaz se mjeri po broju rečenica', () => {
    const { text, task, context } = request('Prvi odlomak. Zato vrijedi prvo.\n\nDrugi odlomak. Zato vrijedi drugo.', ['Zato vrijedi drugo.'])
    expect(text).toContain(CITATION_REVIEW_TASK_LINE)
    expect(text).toContain('1. REČENICA: Zato vrijedi drugo.\nODLOMAK: Drugi odlomak. Zato vrijedi drugo.')
    expect(text).not.toContain('Prvi odlomak.')
    expect(taskOutputTokens(task, context, { ceiling: 100_000 })).toBe(citationReviewOutputTokens(1))
  })

  it('najveći dopušteni pregled stane pod granicu ulaza; bez rečenica ostaje obična provjera', () => {
    const paragraphs = Array.from({ length: 10 }, (_, index) => `${'Ovo je duga rečenica o temi. '.repeat(40)}Zaključak ${'abcdefghij'[index]}.`)
    const { text } = request(paragraphs.join('\n'), paragraphs.map((_, index) => `Zaključak ${'abcdefghij'[index]}.`))
    expect(text.length).toBeLessThan(TASK_INPUT_CAP)
    expect(request('Prvi odlomak.').text).not.toContain(CITATION_REVIEW_TASK_LINE)
  })
})
