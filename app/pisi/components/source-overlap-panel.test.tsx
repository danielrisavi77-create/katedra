// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { createMemoryEvidenceStore } from '../../../lib/evidence/store'
import { createManuscript } from '../../../lib/manuscript/model'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'
import { SourceOverlapPanel } from './source-overlap-panel'

afterEach(cleanup)

const abstract = 'Povjerenje građana u lokalne institucije opada kada se odluke donose bez javne rasprave.'
const paper = (text: string): ManuscriptV1 => ({
  ...createManuscript({ projectId: 'p', workType: 'd' }),
  sources: [{ id: 's1', title: 'Naslov', abstract, verified: true }],
  sections: [{ id: 'r', title: 'Analiza', kind: 'chapter', order: 0, status: 'draft', updatedAt: '', content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] } }],
})

describe('SourceOverlapPanel', () => {
  it('na zahtjev pokazuje mjesto i izvor, bez postotka', async () => {
    const { container } = render(<SourceOverlapPanel manuscript={paper(abstract)} store={createMemoryEvidenceStore()} />)
    expect(container.querySelector('[data-kind]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Usporedi s izvorima' }))
    expect(await screen.findByText(/Isti niz od 13 riječi/)).toBeTruthy()
    expect(screen.getByText(/Naslov, sažetak/)).toBeTruthy()
    expect(container.textContent).not.toContain('%')
  })

  it('negativna kontrola: vlastiti tekst ne daje nalaz', async () => {
    const { container } = render(<SourceOverlapPanel manuscript={paper('Moja anketa obuhvatila je mještane triju općina tijekom proljeća.')} store={createMemoryEvidenceStore()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Usporedi s izvorima' }))
    expect(await screen.findByText(/nema preuzetih nizova/)).toBeTruthy()
    expect(container.querySelector('[data-kind]')).toBeNull()
  })
})
