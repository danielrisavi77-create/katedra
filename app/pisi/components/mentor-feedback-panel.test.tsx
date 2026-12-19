// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { plainTextDocument } from '../../../lib/manuscript/model'
import { MentorFeedbackPanel } from './mentor-feedback-panel'

afterEach(() => cleanup())

const manuscript = { sections: [{ id: 'u', title: 'Uvod', kind: 'frontmatter' as const, order: 0, status: 'draft' as const, updatedAt: '', content: plainTextDocument('Novi tekst uvoda.') }] }

describe('MentorFeedbackPanel', () => {
  it('zalijepljeni e-mail postaje zadaci i javlja koliko je dodano', async () => {
    const user = userEvent.setup()
    const onImport = vi.fn(() => 2)
    render(<MentorFeedbackPanel manuscript={manuscript} tasks={[]} onAdd={vi.fn()} onToggle={vi.fn()} onImport={onImport} />)
    await user.click(screen.getByText('Uvezi mentorove komentare'))
    await user.type(screen.getByLabelText(/Mentorov e-mail/), 'Poštovani,{enter}1. Uvod treba tezu.{enter}2. Literatura nije potpuna.{enter}LP')
    await user.click(screen.getByRole('button', { name: 'Pretvori u zadatke' }))
    expect(onImport).toHaveBeenCalledWith([{ text: 'Uvod treba tezu.', origin: 'tekst' }, { text: 'Literatura nije potpuna.', origin: 'tekst' }])
    expect(screen.getByRole('status').textContent).toBe('Dodano zadataka: 2.')
  })

  it('zadatak pokazuje poglavlje, mentora, tekst iz Worda i napomenu kad je taj tekst izmijenjen', () => {
    render(<MentorFeedbackPanel manuscript={manuscript} onAdd={vi.fn()} onToggle={vi.fn()} onImport={() => 0}
      tasks={[{ id: 'a', text: 'Navedite izvor.', done: false, sectionId: 'u', author: 'Ana Horvat', anchor: 'stari tekst uvoda', origin: 'word' }, { id: 'b', text: 'Gotovo.', done: true }]} />)
    expect(screen.getByText(/Poglavlje: Uvod · Mentor: Ana Horvat/)).toBeTruthy()
    expect(screen.getByText(/Uz tekst: „stari tekst uvoda”/)).toBeTruthy()
    expect(screen.getByText(/Tekst uz ovaj komentar je u međuvremenu izmijenjen/)).toBeTruthy()
    expect(screen.getByText('Riješeno 1 od 2.')).toBeTruthy()
  })

  it('otvorena primjedba s poglavljem nudi pripremu izmjene; riješena i bez poglavlja ne', async () => {
    const user = userEvent.setup()
    const onWorkOn = vi.fn()
    const task = { id: 'a', text: 'Uvod treba tezu.', done: false, sectionId: 'u' }
    render(<MentorFeedbackPanel manuscript={manuscript} onAdd={vi.fn()} onToggle={vi.fn()} onImport={() => 0} onWorkOn={onWorkOn}
      tasks={[task, { id: 'b', text: 'Bez poglavlja.', done: false }, { id: 'c', text: 'Gotovo.', done: true, sectionId: 'u' }]} />)
    const buttons = screen.getAllByRole('button', { name: 'Pripremi izmjenu s Katedrom' })
    expect(buttons).toHaveLength(1)
    await user.click(buttons[0])
    expect(onWorkOn).toHaveBeenCalledWith(task)
  })
})

