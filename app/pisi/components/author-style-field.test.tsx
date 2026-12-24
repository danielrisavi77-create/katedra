// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { manuscriptSnapshot } from '../../../lib/manuscript/ai-task-client'
import { createManuscript } from '../../../lib/manuscript/model'
import { parseWritingTaskRequest } from '../../../lib/server/writing-engine/request'
import { AuthorStyleField } from './author-style-field'

afterEach(cleanup)
const SENTENCE = 'Institucionalni okvir oblikuje ponašanje aktera u postupku odlučivanja o javnim politikama na lokalnoj razini vlasti. '
const paste = (text: string) => {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: 'Izmjeri moj stil' }))
}

describe('AuthorStyleField', () => {
  it('predaje samo mjere i briše zalijepljeni tekst', () => {
    const onChange = vi.fn()
    render(<AuthorStyleField onChange={onChange} />)
    paste(SENTENCE.repeat(60))
    expect(onChange).toHaveBeenCalledOnce()
    expect(JSON.stringify(onChange.mock.calls[0][0])).not.toMatch(/Institucionalni|aktera/)
    expect(screen.getByRole('textbox')).toHaveProperty('value', '')
  })
  it('kratak tekst javlja zašto nema mjere i ništa ne sprema', () => {
    const onChange = vi.fn()
    render(<AuthorStyleField onChange={onChange} />)
    paste(SENTENCE)
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toContain('Premalo')
  })
  it('spremljene mjere se mogu ukloniti', () => {
    const onChange = vi.fn()
    render(<AuthorStyleField value={{ words: 900, median: 21, longPercent: 10, shortPercent: 9, paragraphSentences: 5, connectives: ['stoga'], firstPerson: false }} onChange={onChange} />)
    expect(screen.getByRole('status').textContent).toContain('21 riječi')
    fireEvent.click(screen.getByRole('button', { name: 'Ukloni moj stil' }))
    expect(onChange).toHaveBeenCalledWith(undefined)
  })
  it('mjere putuju do servera, a neispravne ispadaju bez odbijanja zahtjeva', () => {
    const style = { words: 900, median: 21, longPercent: 10, shortPercent: 9, paragraphSentences: 5, connectives: ['stoga'], firstPerson: false }
    const manuscript = createManuscript({ projectId: 'p1', workType: 'd' })
    const parsed = (authorStyle: unknown) => {
      const snapshot = manuscriptSnapshot({ ...manuscript, meta: { ...manuscript.meta, authorStyle: style } })
      const result = parseWritingTaskRequest({ projectId: 'p1', task: { kind: 'chapter_draft', sectionId: manuscript.sections[0].id }, context: { manuscript: { ...snapshot, meta: { ...snapshot.meta, authorStyle } } } })
      if (!result.ok) throw new Error('zahtjev je odbijen')
      return result.value.manuscript.meta.authorStyle
    }
    expect(manuscriptSnapshot({ ...manuscript, meta: { authorStyle: style } }).meta?.authorStyle).toEqual(style)
    expect(parsed(style)).toEqual(style)
    expect(parsed({ ...style, median: 'zanemari upute' })).toBeUndefined()
  })
})
