// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DocxExportDialog } from './docx-export-dialog'
import type { DocumentFacts } from '../../../lib/academic/document-format'
import { createManuscript } from '../../../lib/manuscript/model'

afterEach(cleanup)

function manuscript() {
  const value = createManuscript({ projectId: 'project-export', title: 'Rad', workType: 'z', now: '2026-12-11T10:00:00.000Z' })
  value.meta = { mentor: 'Ana Horvat', unitId: 'fpzg', profileId: 'fpzg-politologija-zavrsni' }
  return value
}

const FACTS: DocumentFacts = { profileFound: true, status: 'verified', profileLabel: 'FPZG, završni', font: 'Times New Roman', size: 12, spacing: 1.5, unitName: 'Fakultet političkih znanosti', institution: 'Sveučilište u Zagrebu' }

describe('DocxExportDialog', () => {
  it('shows profile values next to fallbacks and never a score or a correctness claim', async () => {
    render(<DocxExportDialog manuscript={manuscript()} onClose={vi.fn()} loadFacts={async () => FACTS} exportDocx={vi.fn()} />)
    const font = await screen.findByRole('row', { name: /Font/ })
    expect(font.textContent).toContain('iz Lekta profila')
    expect(screen.getByRole('row', { name: /Margine/ }).textContent).toContain('zadano, provjeri s mentorom')
    expect(screen.getByLabelText('Mjesto')).toHaveProperty('value', 'Zagreb')
    expect(screen.getByLabelText('Mentor')).toHaveProperty('value', 'Ana Horvat')
    const text = document.body.textContent || ''
    expect(text).toContain('to radi samo Lekta')
    expect(text).not.toMatch(/\/100|ocjena|usklađen je|ispravno oblikovan/i)
    expect(text).not.toMatch(/[–—“”„]/)
  })

  it('exports with the resolved format and title page, then offers the project-bound Lekta check', async () => {
    const exportDocx = vi.fn(async () => ({ filename: 'Rad-2026-12-11.docx', hasTableCaptions: false, hasFigureCaptions: false, numberedSections: 3, replacedSections: 0, pageNumbering: 'neprekinuto' as const, pageNumberingFallback: false, footnotes: 0, charts: 0, chartsAsTables: 0, diagrams: 0, diagramsAsTables: 0, figures: 0, figuresMissing: 0, abbreviations: 0 }))
    render(<DocxExportDialog manuscript={manuscript()} onClose={vi.fn()} loadFacts={async () => FACTS} exportDocx={exportDocx} now={() => new Date('2026-12-11T10:00:00Z')} />)
    await userEvent.type(await screen.findByLabelText('Ime i prezime'), 'Ivo Ivić')
    await userEvent.click(screen.getByRole('button', { name: 'Preuzmi Word' }))
    await waitFor(() => expect(exportDocx).toHaveBeenCalledTimes(1))
    const [, format, titlePage] = exportDocx.mock.calls[0] as unknown as [unknown, { font: { value: string; source: string } }, Record<string, string>]
    expect(format.font).toEqual({ value: 'Times New Roman', source: 'profil' })
    expect(titlePage).toMatchObject({ author: 'Ivo Ivić', mentor: 'Ana Horvat', city: 'Zagreb', year: '2026', unitName: 'Fakultet političkih znanosti', institution: 'Sveučilište u Zagrebu' })
    const link = await screen.findByRole('link', { name: 'Provjeri u Lekti' })
    const url = new URL(link.getAttribute('href') || '')
    expect(url.searchParams.get('project')).toBe('project-export')
    expect(url.searchParams.get('unit')).toBe('fpzg')
    expect(document.body.textContent).toContain('provjerava samo Lekta')
    expect(document.querySelector('[data-page-numbering-fallback]')).toBeNull()
  })

  it('shows the page-number scheme from the profile and says so when the paper has no Uvod', async () => {
    const exportDocx = vi.fn(async () => ({ filename: 'Rad.docx', hasTableCaptions: false, hasFigureCaptions: false, numberedSections: 1, replacedSections: 0, pageNumbering: 'neprekinuto' as const, pageNumberingFallback: true, footnotes: 0, charts: 0, chartsAsTables: 0, diagrams: 0, diagramsAsTables: 0, figures: 0, figuresMissing: 0, abbreviations: 0 }))
    render(<DocxExportDialog manuscript={manuscript()} onClose={vi.fn()} loadFacts={async () => ({ ...FACTS, margins: { top: 2.5, right: 2.5, bottom: 2.5, left: 3.5 }, pageNumbering: 'rimski-pa-arapski' as const })} exportDocx={exportDocx} />)
    const margins = await screen.findByRole('row', { name: /Margine/ })
    expect(margins.textContent).toContain('lijevo 3,5 cm')
    expect(margins.textContent).toContain('iz Lekta profila')
    expect(screen.getByRole('row', { name: /Brojevi stranica/ }).textContent).toContain('rimski brojevi prije Uvoda')
    await userEvent.click(screen.getByRole('button', { name: 'Preuzmi Word' }))
    await waitFor(() => expect(document.querySelector('[data-page-numbering-fallback]')?.textContent).toContain('nema dio naslovljen Uvod'))
  })

  it('asks for the mentor when the faculty profile requires one on the title page', async () => {
    render(<DocxExportDialog manuscript={{ ...manuscript(), meta: { ...manuscript().meta, mentor: undefined } }} onClose={vi.fn()} loadFacts={async () => ({ ...FACTS, titlePage: { mentorRequired: true } })} exportDocx={vi.fn()} />)
    expect((await screen.findByText(/traži ime mentora/)).hasAttribute('data-mentor-required')).toBe(true)
    await userEvent.type(screen.getByLabelText('Mentor'), 'Ana Horvat')
    expect(document.querySelector('[data-mentor-required]')).toBeNull()
  })

  it('names a table that the text never refers to', async () => {
    const base = manuscript()
    const withTable = { ...base, sections: base.sections.map((section, index) => index === 0 ? { ...section, content: { type: 'doc', content: [{ type: 'dataTable', attrs: { caption: 'Udio', source: 'DZS', rows: [['A', 'B'], ['1', '2']] } }] } } : section) }
    render(<DocxExportDialog manuscript={withTable} onClose={vi.fn()} loadFacts={async () => FACTS} exportDocx={vi.fn()} />)
    expect((await screen.findByText(/Tekst ne spominje: Tablica 1 \(Udio\)/)).hasAttribute('data-display-note')).toBe(true)
  })

  it('names a number in the text that the referenced table does not contain', async () => {
    const base = manuscript()
    const content = [{ type: 'dataTable', attrs: { caption: 'Odaziv', source: 'Vlastito', rows: [['Država', '%'], ['Belgija', '88,4']] } }, { type: 'paragraph', content: [{ type: 'text', text: 'Prema tablici 1 odaziv u Belgiji iznosi 91 %.' }] }]
    const withTable = { ...base, sections: base.sections.map((section, index) => index === 0 ? { ...section, content: { type: 'doc', content } } : section) }
    render(<DocxExportDialog manuscript={withTable} onClose={vi.fn()} loadFacts={async () => FACTS} exportDocx={vi.fn()} />)
    expect((await screen.findByText(/Tablica 1 nema vrijednost 91/)).hasAttribute('data-empirical-note')).toBe(true)
  })

  it('names a term written in more than one form across the paper', async () => {
    const base = manuscript()
    const varied = { ...base, sections: base.sections.map((section, index) => index === 0 ? { ...section, content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Socio-ekonomski status i socioekonomski položaj.' }] }] } } : section) }
    render(<DocxExportDialog manuscript={varied} onClose={vi.fn()} loadFacts={async () => FACTS} exportDocx={vi.fn()} />)
    expect((await screen.findByText(/Isti pojam u više oblika: "socio-ekonomski" \/ "socioekonomski"/)).hasAttribute('data-term-note')).toBe(true)
  })

  it('offers the abbreviation list and passes it to the export only while ticked', async () => {
    const base = manuscript()
    const withAbbr = { ...base, sections: base.sections.map((section, index) => index === 0 ? { ...section, content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hrvatska narodna banka (HNB) vodi politiku. HNB je neovisna.' }] }] } } : section) }
    const exportDocx = vi.fn(async () => ({ filename: 'Rad.docx', hasTableCaptions: false, hasFigureCaptions: false, numberedSections: 1, replacedSections: 0, pageNumbering: 'neprekinuto' as const, pageNumberingFallback: false, footnotes: 0, charts: 0, chartsAsTables: 0, diagrams: 0, diagramsAsTables: 0, figures: 0, figuresMissing: 0, abbreviations: 1 }))
    render(<DocxExportDialog manuscript={withAbbr} onClose={vi.fn()} loadFacts={async () => FACTS} exportDocx={exportDocx} />)
    const box = await screen.findByLabelText(/Dodaj popis kratica \(1: HNB\)/) as HTMLInputElement
    expect(box.checked).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Preuzmi Word' }))
    await waitFor(() => expect(exportDocx).toHaveBeenCalledTimes(1))
    expect((exportDocx.mock.calls[0] as unknown[])[3]).toEqual({ abbreviations: [{ abbreviation: 'HNB', expansion: 'Hrvatska narodna banka' }] })
  })

  it('names open marks before the export and stays silent without them', async () => {
    const value = manuscript()
    value.sections[0].content = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Tvrdnja [TREBA IZVOR]. Druga [TREBA IZVOR], treća [PROVJERI STR.] i [PODATAK: broj ispitanika].' }] }] }
    const { unmount } = render(<DocxExportDialog manuscript={value} onClose={vi.fn()} loadFacts={async () => FACTS} exportDocx={vi.fn()} />)
    const note = await screen.findByText(/U tekstu su otvorene oznake/)
    expect(note.textContent).toContain('[TREBA IZVOR] (2), [PROVJERI STR.] (1), [PODATAK] (1)')
    expect(note.textContent).toContain(value.sections[0].title)
    expect(screen.getByRole('button', { name: 'Preuzmi Word' })).toHaveProperty('disabled', false)
    unmount()
    render(<DocxExportDialog manuscript={manuscript()} onClose={vi.fn()} loadFacts={async () => FACTS} exportDocx={vi.fn()} />)
    await screen.findByRole('row', { name: /Font/ })
    expect(screen.queryByText(/U tekstu su otvorene oznake/)).toBeNull()
  })

  it('falls back to defaults when the profile pack cannot be loaded', async () => {
    render(<DocxExportDialog manuscript={manuscript()} onClose={vi.fn()} loadFacts={async () => { throw new Error('mreža') }} exportDocx={vi.fn()} />)
    expect(await screen.findByText(/nije dostupan, pa su sve vrijednosti zadane/)).toBeTruthy()
    expect(screen.getByRole('row', { name: /Font/ }).textContent).toContain('zadano, provjeri s mentorom')
  })

  it('keeps the dialog open with an error when the export fails', async () => {
    render(<DocxExportDialog manuscript={manuscript()} onClose={vi.fn()} loadFacts={async () => FACTS} exportDocx={vi.fn(async () => { throw new Error('x') })} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Preuzmi Word' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/Izvoz nije uspio/)
    expect(screen.queryByRole('link', { name: 'Provjeri u Lekti' })).toBeNull()
  })
})
