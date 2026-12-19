// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createManuscript, plainTextDocument } from '../../../lib/manuscript/model'
import { manuscriptFingerprint, type ManuscriptVersion } from '../../../lib/manuscript/versions-history'
import { VersionHistoryPanel } from './version-history-panel'

afterEach(() => cleanup())

const base = createManuscript({ projectId: 'p1', workType: 'z' })
const manuscript = { ...base, sections: base.sections.map((s, i) => (i === 0 ? { ...s, content: plainTextDocument('Sadržaj stare verzije') } : s)) }
const version: ManuscriptVersion = { id: 'v1', createdAt: '2026-05-01T10:00:00.000Z', reason: 'auto', label: 'Automatska verzija', wordCount: 3, sectionCount: manuscript.sections.length, fingerprint: manuscriptFingerprint(manuscript), manuscript }

describe('VersionHistoryPanel', () => {
  it('lists, previews and restores only after confirmation, with focus on the safe choice', async () => {
    const user = userEvent.setup()
    const onRestore = vi.fn()
    render(<VersionHistoryPanel status="available" versions={[version]} onSaveNow={vi.fn()} onRestore={onRestore} />)
    expect(screen.getByText(/3 riječi/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /Pregledaj verziju/ }))
    expect(screen.getByText('Sadržaj stare verzije')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Vrati ovu verziju' }))
    expect(onRestore).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Odustani' }))
    await user.click(screen.getByRole('button', { name: 'Odustani' }))
    expect(onRestore).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Vrati ovu verziju' }))
    await user.click(screen.getByRole('button', { name: 'Potvrdi vraćanje' }))
    expect(onRestore).toHaveBeenCalledWith('v1')
  })

  it('shows an empty state, save-now action and unavailable notice', async () => {
    const user = userEvent.setup()
    const onSaveNow = vi.fn()
    render(<VersionHistoryPanel status="invalid" versions={[]} onSaveNow={onSaveNow} onRestore={vi.fn()} />)
    expect(screen.getByText('Još nema spremljenih verzija.')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toMatch(/nije dostupna/)
    await user.click(screen.getByRole('button', { name: 'Spremi verziju sada' }))
    expect(onSaveNow).toHaveBeenCalled()
  })

  it('uspoređuje odabranu verziju s trenutnim tekstom po poglavljima i odlomcima', async () => {
    const user = userEvent.setup()
    const current = { sections: manuscript.sections.map((s, i) => (i === 0 ? { ...s, content: plainTextDocument('Sadržaj nove verzije rada') } : s)) }
    render(<VersionHistoryPanel status="available" versions={[version]} onSaveNow={vi.fn()} onRestore={vi.fn()} current={current} />)
    await user.click(screen.getByRole('button', { name: /Pregledaj verziju/ }))
    await user.click(screen.getByRole('button', { name: 'Usporedi s trenutnim tekstom' }))
    expect(screen.getByText(/1 promijenjeno poglavlje, \+1 riječi/)).toBeTruthy()
    expect(screen.getByText('+ Sadržaj nove verzije rada')).toBeTruthy()
    expect(screen.getByText('− Sadržaj stare verzije')).toBeTruthy()
  })

  it('bez razlike javlja da je tekst jednak verziji', async () => {
    const user = userEvent.setup()
    render(<VersionHistoryPanel status="available" versions={[version]} onSaveNow={vi.fn()} onRestore={vi.fn()} current={manuscript} />)
    await user.click(screen.getByRole('button', { name: /Pregledaj verziju/ }))
    await user.click(screen.getByRole('button', { name: 'Usporedi s trenutnim tekstom' }))
    expect(screen.getByRole('status').textContent).toBe('Trenutni tekst jednak je ovoj verziji.')
  })
})
