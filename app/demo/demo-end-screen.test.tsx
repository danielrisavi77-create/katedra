// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { DocumentFacts } from '../../lib/academic/document-format'
import { demoManuscriptFixture, finishedSessionFixture } from './__fixtures__/demo-session'
import { DemoEndScreen } from './demo-end-screen'
import { summarizeDemo } from './demo-model'
import { DUCTURA_TODO_OZNAKA } from './ductura-tekst'

afterEach(() => cleanup())

const facts: DocumentFacts = { profileFound: true, status: 'verified', font: 'Times New Roman', size: 12, institution: 'Sveučilište u Zagrebu', unitName: 'Fakultet političkih znanosti' }
const loadFacts = vi.fn(async () => facts)
const summary = summarizeDemo(finishedSessionFixture(), demoManuscriptFixture(), { startedAt: 0, finishedAt: 754_000 })
const unfilled = { naslov: 'Kako to Ductura rješava', popunjeno: false, odlomci: [] }

function value(label: string): string {
  return screen.getByText(label).nextElementSibling?.textContent || ''
}

describe('DemoEndScreen', () => {
  it('shows the finished values, duration, sources with verification status and the Word export', async () => {
    const onExportDocx = vi.fn()
    const { container } = render(<DemoEndScreen summary={summary} manuscript={demoManuscriptFixture()} onExportDocx={onExportDocx} ductura={unfilled} loadFacts={loadFacts} />)

    expect(screen.getByRole('heading', { name: 'Rad je napisan' })).toBeTruthy()
    expect(value('Vrijeme izrade')).toBe('12 min 34 s')
    expect(value('Riječi')).toBe('10oko 1 str.')
    expect(value('Izvori na popisu rada')).toBe('3provjereno 2, neprovjereno 1')
    expect(value('Provjera citata')).toBe('3 za provjeru2 pogl., ozbiljnih 2')
    expect(value('Završni pregled')).toBe('1 nalazaozbiljnih 1')
    expect(value('Izjava o korištenju AI alata')).toBe('prijedlog napisan')
    expect(screen.getByText(/Plan rada: oko 8 str\. bez literature/)).toBeTruthy()

    await screen.findByRole('table')
    expect(loadFacts).toHaveBeenCalledWith('fpzg-politologija-zavrsni', 'fpzg')

    fireEvent.click(screen.getByRole('button', { name: 'Preuzmi Word prema pravilima fakulteta' }))
    expect(onExportDocx).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('link', { name: 'Provjeri formu u Lekti' }).getAttribute('href')).toContain('project=7f1c1e2a-0d5b-4b7e-9a51-3c2d1e0f9a8b')

    // Granica prema Lekti: nema vlastite ocjene forme ni tvrdnje o ispravnosti.
    const text = container.textContent || ''
    expect(text).toContain('Je li dokument formalno ispravan, provjerava samo Lekta.')
    expect(text).not.toMatch(/usklađen(ost)? \d|ocjena forme|formalno ispravan je|\d+\s?%/i)
    expect(text).not.toMatch(/[–—]/u)
  })

  it('shows a visible TODO marker instead of any Ductura claim until the owner fills the text in', () => {
    render(<DemoEndScreen summary={summary} manuscript={demoManuscriptFixture()} onExportDocx={vi.fn()} ductura={unfilled} loadFacts={loadFacts} />)
    const marker = document.querySelector('[data-todo="ductura"]')
    expect(marker?.textContent).toBe(DUCTURA_TODO_OZNAKA)
    expect(marker?.getAttribute('role')).toBe('note')
  })

  it('negative control: owner text replaces the marker, and a filled flag without text keeps it', () => {
    const { rerender } = render(<DemoEndScreen summary={summary} manuscript={demoManuscriptFixture()} onExportDocx={vi.fn()} ductura={{ ...unfilled, popunjeno: true, odlomci: ['Vlasnikov odlomak.'] }} loadFacts={loadFacts} />)
    expect(screen.getByText('Vlasnikov odlomak.')).toBeTruthy()
    expect(document.querySelector('[data-todo="ductura"]')).toBeNull()

    rerender(<DemoEndScreen summary={summary} manuscript={demoManuscriptFixture()} onExportDocx={vi.fn()} ductura={{ ...unfilled, popunjeno: true, odlomci: ['  '] }} loadFacts={loadFacts} />)
    expect(document.querySelector('[data-todo="ductura"]')).not.toBeNull()
  })

  it('never shows a failed AI citation check as a clean result', () => {
    const session = finishedSessionFixture()
    for (const id of ['chapter:s1', 'chapter:s2']) {
      const chapter = session.chapters[id]
      session.chapters[id] = { ...chapter, citations: { ...chapter.citations!, status: 'failed', aiFailed: true, counts: { total: 0, kriticno: 0, vazno: 0, sitno: 0, markers: 0 } } }
    }
    const failed = summarizeDemo(session, demoManuscriptFixture(), { startedAt: 0, finishedAt: 1_000 })
    render(<DemoEndScreen summary={failed} manuscript={demoManuscriptFixture()} onExportDocx={vi.fn()} ductura={unfilled} loadFacts={loadFacts} />)
    expect(value('Provjera citata')).toBe('nije dovršenaAI provjera nije uspjela u 2 pogl.; dovršeno 0 pogl., lokalnih nalaza 0, ozbiljnih 0')
    expect(value('Provjera citata')).not.toContain('0 za provjeru')
  })

  it('tells the presenter when chapters still wait for a decision', () => {
    const session = finishedSessionFixture()
    session.chapters['chapter:s2'] = { ...session.chapters['chapter:s2'], decision: 'pending' }
    session.tasks = session.tasks.map((task) => task.id === 'chapter:s2' ? { ...task, status: 'needs_decision' } : task)
    const pending = summarizeDemo(session, demoManuscriptFixture(), { startedAt: 0, finishedAt: 1_000 })
    render(<DemoEndScreen summary={pending} manuscript={demoManuscriptFixture()} onExportDocx={vi.fn()} ductura={unfilled} loadFacts={loadFacts} />)
    expect(screen.getByText(/Poglavlja koja još čekaju odluku: 1\./)).toBeTruthy()
  })
})
