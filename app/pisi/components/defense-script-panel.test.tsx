// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createManuscript } from '../../../lib/manuscript/model'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'
import { DefenseScriptPanel } from './defense-script-panel'

afterEach(cleanup)

const base = createManuscript({ projectId: 'p', workType: 'd' })
const paper: ManuscriptV1 = { ...base, sources: [{ id: 's', title: 'Izvor', verified: true }], sections: base.sections.map((section, index) => (index ? section : { ...section, content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Rad istražuje izlaznost.' }] }] } })) }

describe('DefenseScriptPanel', () => {
  it('ne zove model sam; na zahtjev piše nacrt i upozorava na brojku koje nema', async () => {
    const stream = vi.fn(async () => 'Izlaznost je 99 %. [mjesto: Uvod]')
    render(<DefenseScriptPanel manuscript={paper} questions={[]} stream={stream} />)
    expect(stream).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Napiši nacrt govora' }))
    expect((await screen.findByRole('alert')).textContent).toContain('99')
    expect(stream).toHaveBeenCalledWith(expect.objectContaining({ manuscript: expect.objectContaining({ sources: [] }) }))
  })

  it('pokazuje grešku postojećeg puta, bez nacrta', async () => {
    render(<DefenseScriptPanel manuscript={paper} questions={[]} stream={vi.fn(async () => { throw new Error('Potrošen je proračun.') })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Napiši nacrt govora' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Potrošen je proračun.')
    expect(screen.queryByRole('button', { name: 'Preuzmi nacrt (.md)' })).toBeNull()
  })
})
