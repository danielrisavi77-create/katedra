// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { WritingComposer } from './writing-composer'

afterEach(cleanup)

describe('WritingComposer', () => {
  it('upisuje pripremljeni zahtjev, ali ga šalje tek student', async () => {
    const user = userEvent.setup()
    const onRun = vi.fn()
    render(<WritingComposer sectionTitle="Uvod" onRun={onRun} preset={{ id: 1, action: 'improve', text: 'Mentorova primjedba: "Teza".' }} />)
    expect((screen.getByRole('textbox', { name: 'Pitaj Katedru' }) as HTMLTextAreaElement).value).toBe('Mentorova primjedba: "Teza".')
    expect(onRun).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: /Pošalji|Pitaj/ }))
    expect(onRun).toHaveBeenCalledWith('improve', 'Mentorova primjedba: "Teza".')
  })

  it('sends a question for the active section', async () => {
    const user = userEvent.setup()
    const onRun = vi.fn()
    render(<WritingComposer sectionTitle="Uvod" onRun={onRun} />)

    await user.type(screen.getByRole('textbox', { name: 'Pitaj Katedru' }), 'Pomozi mi razjasniti tezu.')
    await user.click(screen.getByRole('button', { name: 'Pošalji' }))

    expect(onRun).toHaveBeenCalledWith('question', 'Pomozi mi razjasniti tezu.')
  })

  it('sends the selected request type instead of treating every command as improve', async () => {
    const user = userEvent.setup()
    const onRun = vi.fn()
    render(<WritingComposer sectionTitle="Uvod" onRun={onRun} />)

    await user.click(screen.getByRole('button', { name: 'Napiši nacrt sekcije' }))
    await user.type(screen.getByRole('textbox', { name: 'Pitaj Katedru' }), 'Napiši početni nacrt.')
    await user.click(screen.getByRole('button', { name: 'Pošalji' }))

    expect(onRun).toHaveBeenCalledWith('draft', 'Napiši početni nacrt.')
  })

  it('resets selection-only actions when the editor selection disappears', async () => {
    const user = userEvent.setup()
    const onRun = vi.fn()
    const view = render(<WritingComposer sectionTitle="Uvod" selectionText="selected text" onRun={onRun} />)

    await user.click(screen.getByRole('button', { name: 'Razradi označeno' }))
    view.rerender(<WritingComposer sectionTitle="Uvod" onRun={onRun} />)
    await user.type(screen.getByRole('textbox', { name: 'Pitaj Katedru' }), 'Explain the next step.')
    await user.click(screen.getByRole('button', { name: 'Pošalji' }))

    expect(onRun).toHaveBeenCalledWith('question', 'Explain the next step.')
  })

  it('uploads a supported material through the compact plus control', async () => {
    const user = userEvent.setup()
    const onUpload = vi.fn().mockResolvedValue(undefined)
    render(<WritingComposer sectionTitle="Uvod" onRun={vi.fn()} onUpload={onUpload} />)

    const file = new File(['naslov'], 'upute.pdf', { type: 'application/pdf' })
    await user.upload(screen.getByLabelText('Dodaj materijal u chat'), file)

    expect(onUpload).toHaveBeenCalledWith(file)
    expect(await screen.findByText('upute.pdf')).toBeTruthy()
  })

  it('uploads every file selected through the multiple-file control', async () => {
    const user = userEvent.setup()
    const onUpload = vi.fn().mockResolvedValue(undefined)
    render(<WritingComposer sectionTitle="Uvod" onRun={vi.fn()} onUpload={onUpload} />)

    const files = [
      new File(['upute'], 'upute.txt', { type: 'text/plain' }),
      new File(['biljeske'], 'biljeske.md', { type: 'text/markdown' }),
    ]
    await user.upload(screen.getByLabelText('Dodaj materijal u chat'), files)

    expect(onUpload).toHaveBeenNthCalledWith(1, files[0])
    expect(onUpload).toHaveBeenNthCalledWith(2, files[1])
    expect(await screen.findByText('upute.txt')).toBeTruthy()
    expect(await screen.findByText('biljeske.md')).toBeTruthy()
  })

  it('shows an honest limitation returned for a non-text attachment', async () => {
    const user = userEvent.setup()
    const onUpload = vi.fn().mockResolvedValue({ warnings: ['Slika još nije dostupna tekstualnom razgovoru.'] })
    render(<WritingComposer sectionTitle="Uvod" onRun={vi.fn()} onUpload={onUpload} />)

    await user.upload(screen.getByLabelText('Dodaj materijal u chat'), new File(['image'], 'graf.png', { type: 'image/png' }))

    expect(await screen.findByText('Slika još nije dostupna tekstualnom razgovoru.')).toBeTruthy()
  })

  it('restores persisted materials and lets the user remove one', async () => {
    const user = userEvent.setup()
    const onRemoveUpload = vi.fn()
    render(<WritingComposer sectionTitle="Uvod" onRun={vi.fn()} materials={[{ name: 'upute.txt', text: 'tekst', warnings: [] }]} onRemoveUpload={onRemoveUpload} />)

    expect(screen.getByText('upute.txt')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Ukloni materijal upute.txt' }))

    expect(onRemoveUpload).toHaveBeenCalledWith('upute.txt')
    expect(screen.queryByText('upute.txt')).toBeNull()
  })

  it('shows four primary request types and keeps the rest under Više', () => {
    render(<WritingComposer sectionTitle="Uvod" onRun={vi.fn()} />)

    const group = screen.getByRole('group', { name: 'Vrsta zahtjeva' })
    expect(Array.from(group.querySelectorAll('button')).map((button) => button.textContent)).toEqual(['Postavi pitanje', 'Poboljšaj sekciju', 'Napiši nacrt sekcije', 'Predloži sljedeći korak'])
    expect(screen.getByText('Više')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Pregledaj logiku i izvore', hidden: true })).toBeTruthy()
    expect(screen.queryByRole('combobox')).toBeNull()
  })

  it('offers focus mode from the composer when provided', async () => {
    const user = userEvent.setup()
    const onToggleFocus = vi.fn()
    render(<WritingComposer sectionTitle="Uvod" onRun={vi.fn()} onToggleFocus={onToggleFocus} />)
    await user.click(screen.getByText('Više'))
    await user.click(screen.getByRole('button', { name: 'Fokus način rada' }))
    expect(onToggleFocus).toHaveBeenCalled()
  })

  it('napomene nakon teksta stoje uz prijedlog, odvojeno od teksta prijedloga', () => {
    const proposal = { id: 'p1', sectionId: 's1', action: 'draft', baseRevision: 'r', proposedText: 'Tekst rada.', status: 'ready' as const, createdAt: '2026-12-12T10:00:00.000Z' }
    render(<WritingComposer sectionTitle="Uvod" onRun={vi.fn()} proposal={proposal} proposalNotes={['[PROVJERI STR.] uz Horvat (2020).']} />)
    expect(screen.getByRole('textbox', { name: 'Tekst AI prijedloga' })).toHaveProperty('value', 'Tekst rada.')
    expect(screen.getByText('Ručno provjeri (1)')).toBeTruthy()
    expect(screen.getByText('[PROVJERI STR.] uz Horvat (2020).')).toBeTruthy()
  })

  it('odgovor na pitanje se ne nudi za prihvat u rad; nacrt i dalje da', () => {
    const base = { id: 'p1', sectionId: 's1', baseRevision: 'r', proposedText: 'Uvod je jasan.', status: 'ready' as const, createdAt: '2026-12-12T10:00:00.000Z' }
    const onReject = vi.fn()
    const { rerender } = render(<WritingComposer sectionTitle="Uvod" onRun={vi.fn()} proposal={{ ...base, action: 'question' }} onReject={onReject} />)
    expect(screen.getByText('Odgovor')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Prihvati' })).toBeNull()
    screen.getByRole('button', { name: 'Zatvori odgovor' }).click()
    expect(onReject).toHaveBeenCalledTimes(1)
    rerender(<WritingComposer sectionTitle="Uvod" onRun={vi.fn()} proposal={{ ...base, action: 'draft' }} />)
    expect(screen.getByRole('button', { name: 'Prihvati' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Odbaci' })).toBeTruthy()
  })

  it('neuspio zahtjev vraća upisano pitanje, uspješan ga briše', async () => {
    const user = userEvent.setup()
    const onRun = vi.fn(async () => false as boolean | void)
    render(<WritingComposer sectionTitle="Uvod" onRun={onRun} />)
    const field = screen.getByLabelText('Pitaj Katedru')
    await user.type(field, 'Je li uvod jasan?')
    await user.click(screen.getByRole('button', { name: 'Pošalji' }))
    await vi.waitFor(() => expect(field).toHaveProperty('value', 'Je li uvod jasan?'))
    onRun.mockResolvedValueOnce(undefined)
    await user.click(screen.getByRole('button', { name: 'Pošalji' }))
    expect(onRun).toHaveBeenCalledTimes(2)
    expect(field).toHaveProperty('value', '')
  })
})
