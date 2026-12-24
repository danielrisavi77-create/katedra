// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createManuscript } from '../../../lib/manuscript/model'
import type { ManuscriptSectionV1, ManuscriptV1 } from '../../../lib/manuscript/types'
import { WordReturnPanel } from './word-return-panel'

afterEach(cleanup)

const manuscript: ManuscriptV1 = createManuscript({ projectId: 'p', workType: 's' })
const withText = (text: string): ManuscriptSectionV1[] => manuscript.sections.map((section, index) => (index ? section : { ...section, content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] } }))
const paper = { ...manuscript, sections: withText('Izlaznost je 47 % (Horvat, 2020).') }

describe('WordReturnPanel', () => {
  it('pokazuje promjene i gubitke, a u rukopis unosi tek odabrano', async () => {
    const onApply = vi.fn()
    const readFile = vi.fn(async () => ({ ok: true as const, sections: withText('Izlaznost je mala.'), notes: [], wordCount: 3, text: '' }))
    const { container } = render(<WordReturnPanel manuscript={paper} onApply={onApply} readFile={readFile} />)
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [new File(['x'], 'mentor.docx')] } })
    expect(await screen.findByText(/uspoređen s trenutnim rukopisom/)).toBeTruthy()
    expect(screen.getByText('Citat: (Horvat, 2020)')).toBeTruthy()
    expect(screen.getByText(/Nije se moglo provjeriti/)).toBeTruthy()
    const button = screen.getByRole('button', { name: 'Unesi odabrano u rukopis' })
    expect((button as HTMLButtonElement).disabled).toBe(true)
    expect(onApply).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(button)
    expect(JSON.stringify(onApply.mock.calls[0][0].sections[0].content)).toContain('Izlaznost je mala.')
  })
  it('kad domaćin ne unese promjene, ploča ne javlja da su unesene', async () => {
    const readFile = vi.fn(async () => ({ ok: true as const, sections: withText('Izlaznost je mala.'), notes: [], wordCount: 3, text: '' }))
    for (const [entered, message] of [[false, /Promjene nisu unesene/], [true, /Uneseno promjena: 1/]] as const) {
      const { container } = render(<WordReturnPanel manuscript={paper} onApply={async () => entered} readFile={readFile} />)
      fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [new File(['x'], 'mentor.docx')] } })
      fireEvent.click(await screen.findByRole('checkbox'))
      fireEvent.click(screen.getByRole('button', { name: 'Unesi odabrano u rukopis' }))
      expect(await screen.findByText(message)).toBeTruthy()
      cleanup()
    }
  })
})
