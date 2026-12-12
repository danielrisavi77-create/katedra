import { describe, expect, it } from 'vitest'

import { CITATION_CHUNK_CHARS, CITATION_SINGLE_MAX_CHARS, citationCheckParts } from '../../manuscript/citation-chunks'
import { buildTaskMessages, TASK_INPUT_CAP, WritingTaskInputError } from './index'
import { parseWritingTaskRequest } from './request'

function chapter(chars: number): string {
  const paragraphs: string[] = []
  for (let n = 1; paragraphs.join('\n\n').length < chars; n += 1) {
    paragraphs.push(Array.from({ length: 8 }, (_, s) => `Tvrdnja ${n}.${s + 1} o populizmu i medijima oslanja se na literaturu (Horvat, 2020, str. ${s + 1}).`).join(' '))
  }
  return paragraphs.join('\n\n')
}

function build(chapterText: string, options: { sources?: number; longTitles?: boolean } = {}) {
  const long = options.longTitles ? ' s vrlo dugim podnaslovom koji opisuje kontekst, razdoblje i metodu istraživanja'.repeat(2) : ''
  const sources = Array.from({ length: options.sources ?? 40 }, (_, i) => ({
    id: `s${i}`, title: `Naslov izvora broj ${i} o populizmu, medijima i demokraciji u Europi`, authors: `Prezime${i}, Ime`, year: '2020', verified: true,
  }))
  const parsed = parseWritingTaskRequest({
    projectId: 'p1',
    task: { kind: 'citation_check', sectionId: 'teorija' },
    context: {
      manuscript: { title: `Populizam na društvenim mrežama${long}`, workType: 'z', sections: [{ id: 'teorija', title: `Teorijski okvir${long}`, kind: 'chapter', text: '' }], sources, meta: {} },
      chapterText,
    },
  })
  if (!parsed.ok) throw new Error('error' in parsed ? parsed.error : 'parse')
  return buildTaskMessages(parsed.value.task, { ...parsed.value, profile: null, overlay: null })
}

/** Poglavlje od 1,5 granice ulaza (90.000 znakova uz granicu od 60.000; unutar WRITING_TASK_LIMITS.chapterTextChars). */
const LONG = Math.round(TASK_INPUT_CAP * 1.5)

const chars = (messages: Array<{ content: string }>) => messages.reduce((total, message) => total + message.content.length, 0)

describe('provjera citata dugog poglavlja kroz stroj za upute', () => {
  it('negativna kontrola: poglavlje od 1,5 granice ulaza ne stane u jednu provjeru (400 iz stroja)', () => {
    expect(() => build(chapter(LONG))).toThrow(WritingTaskInputError)
    expect(() => build(chapter(LONG))).toThrow(/predugo za jednu provjeru citata/)
  })

  it('svaki dio stane pod granicu ulaza i zadržava popis izvora, i uz duge naslove i 40 izvora', () => {
    const text = chapter(LONG)
    const parts = citationCheckParts(text)
    expect(parts.length).toBeGreaterThan(1)
    for (const options of [{}, { longTitles: true }]) {
      for (const part of parts) {
        const messages = build(part, options)
        expect(chars(messages)).toBeLessThanOrEqual(TASK_INPUT_CAP)
        expect(messages[0].content).toContain(part)
        // Uz dio od najviše CITATION_CHUNK_CHARS ostaje mjesta za izvore: barem prvih deset je u popisu.
        for (let i = 0; i < 10; i += 1) expect(messages[0].content, `izvor ${i}`).toContain(`Prezime${i}`)
      }
    }
  })

  it('poglavlje koje stane u jedan dio i dalje stane u jednu provjeru (isti put kao prije dijeljenja)', () => {
    const text = chapter(CITATION_SINGLE_MAX_CHARS - 1_500)
    expect(text.length).toBeLessThanOrEqual(CITATION_SINGLE_MAX_CHARS)
    expect(citationCheckParts(text)).toEqual([text])
    expect(chars(build(text, { longTitles: true }))).toBeLessThanOrEqual(TASK_INPUT_CAP)
    expect(CITATION_CHUNK_CHARS).toBeLessThan(CITATION_SINGLE_MAX_CHARS)
  })
})
