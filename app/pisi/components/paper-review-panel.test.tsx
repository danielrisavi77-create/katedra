// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { createManuscript } from '../../../lib/manuscript/model'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'
import { PaperReviewPanel } from './paper-review-panel'

afterEach(cleanup)

const section = (id: string, title: string, order: number, text: string, kind: ManuscriptV1['sections'][number]['kind'] = 'chapter') =>
  ({ id, title, kind, order, status: 'draft' as const, updatedAt: '', content: { type: 'doc' as const, content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Podnaslov bez točke' }] }, { type: 'paragraph', content: [{ type: 'text', text }] }] } })
const paper: ManuscriptV1 = {
  ...createManuscript({ projectId: 'p', workType: 'd' }),
  sections: [
    section('r', 'Rezultati', 0, 'Hipoteza H1 nije potvrđena. Na lokalne izbore redovito izlazi 61 % ispitanika.'),
    section('z', 'Zaključak', 1, 'Hipoteza H1 je potvrđena. Na lokalne izbore redovito izlazi 68 % ispitanika.', 'conclusion'),
  ],
}

describe('PaperReviewPanel', () => {
  it('ne računa dok student ne zatraži; zatim pokazuje pitanja s mjestima i što nije pregledano', () => {
    const { container } = render(<PaperReviewPanel manuscript={paper} mentorTasks={[{ id: 'm', text: 'Suzi tezu.', done: false }]} />)
    expect(container.querySelector('[data-lens]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Pregledaj rad' }))
    expect(screen.getByText(/Hipoteza H1 ima dvije presude/)).toBeTruthy()
    expect(screen.getByText('Koja je brojka točna: 61 % ili 68 %?')).toBeTruthy()
    expect(screen.getByText(/„Suzi tezu.”/)).toBeTruthy()
    expect(container.querySelector('[data-lens="sazetak"]')?.getAttribute('data-status')).toBe('nije_provjereno')
  })

  it('nakon izmjene rada javlja da je pregled star; u obrani pokazuje samo slabe točke', () => {
    const { rerender, container } = render(<PaperReviewPanel manuscript={paper} weakPoints />)
    fireEvent.click(screen.getByRole('button', { name: 'Pronađi slabe točke' }))
    expect(container.querySelector('[data-lens]')).toBeNull()
    expect(screen.queryByText('Rad se od pregleda promijenio.')).toBeNull()
    rerender(<PaperReviewPanel manuscript={{ ...paper, sections: [...paper.sections] }} weakPoints />)
    expect(screen.getByText('Rad se od pregleda promijenio.')).toBeTruthy()
  })
})
