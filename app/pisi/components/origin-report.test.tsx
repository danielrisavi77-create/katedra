// @vitest-environment jsdom

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { act, cleanup, render, renderHook, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createManuscript, plainTextDocument } from '../../../lib/manuscript/model'
import { originLogKey, type OriginState } from '../../../lib/manuscript/origin-log'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'
import { FocusTrap } from './focus-trap'
import { OriginReportLauncher } from './origin-report'
import { useOriginLog } from './use-origin-log'

const KATEDRA = 'Obvezno glasanje povećava izlaznost birača u gotovo svim promatranim državama svijeta.'
const NO_TASKS: never[] = []

const write = (manuscript: ManuscriptV1, text: string): ManuscriptV1 => ({ ...manuscript, sections: manuscript.sections.map((section, index) => index ? section : { ...section, content: plainTextDocument(text) }) })

beforeEach(() => localStorage.clear())
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function openReport(manuscript: ManuscriptV1, origin: OriginState | null) {
  return render(<OriginReportLauncher manuscript={manuscript} tasks={NO_TASKS} readOrigin={() => origin} versionHistory={{ status: 'available', versions: [] }} aiLedger={{ schemaVersion: 1, projectId: 'p1', entries: [], status: 'available' }} log={[]} />)
}

describe('Kako je rad nastajao', () => {
  it('od prihvata u aplikaciji do izvještaja: Katedrina većina je na vrhu i ne može se sakriti', async () => {
    const user = userEvent.setup()
    const empty = createManuscript({ projectId: 'p1', workType: 's', title: 'Izlaznost' })
    const hook = renderHook(({ manuscript }) => useOriginLog(manuscript, NO_TASKS, true), { initialProps: { manuscript: empty } })
    act(() => hook.result.current.accept(empty.sections[0], KATEDRA, 'draft'))
    const written = write(empty, KATEDRA)
    hook.rerender({ manuscript: written })
    const origin = hook.result.current.read()
    expect(localStorage.getItem(originLogKey('p1'))).toContain('K11')

    openReport(written, origin)
    await user.click(screen.getByRole('button', { name: 'Otvori izvještaj' }))
    const dialog = screen.getByRole('dialog', { name: 'Kako je rad nastajao' })
    expect(within(dialog).getByText(/^Većinu ovog teksta napisala je Katedra: 100\s% riječi\.$/)).toBeTruthy()
    expect(within(dialog).getByText(/Ovo nije dokaz autorstva/)).toBeTruthy()
    // Udio stoji prije svega ostalog, a jedine kontrole su ispis i zatvaranje.
    expect(dialog.querySelector('article > section')?.getAttribute('data-verdict')).toBe('katedra_vecina')
    expect(within(dialog).getAllByRole('button').map((button) => button.textContent)).toEqual(['Ispiši ili spremi PDF', 'Zatvori'])
    expect(dialog.querySelectorAll('input, select, details')).toHaveLength(0)
  })

  it('kontrola: bez bilješke tekst nije ni Katedrin ni studentov', async () => {
    const user = userEvent.setup()
    openReport(write(createManuscript({ projectId: 'p1', workType: 's' }), KATEDRA), null)
    await user.click(screen.getByRole('button', { name: 'Otvori izvještaj' }))
    expect(screen.queryByText(/Većinu ovog teksta/)).toBeNull()
    expect(within(screen.getByRole('row', { name: /Student upisao/ })).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['0', '0\u00a0%'])
    expect(within(screen.getByRole('row', { name: /^Nije zabilježeno/ })).getAllByRole('cell')[1].textContent).toBe('100\u00a0%')
  })

  it('ispisuje s imenom rada, a Escape zatvara samo izvještaj', async () => {
    const user = userEvent.setup()
    const print = vi.fn()
    vi.stubGlobal('print', print)
    const closeDrawer = vi.fn()
    document.title = 'Katedra'
    const manuscript = createManuscript({ projectId: 'p1', workType: 's', title: 'Izlaznost' })
    render(<FocusTrap onEscape={closeDrawer}><OriginReportLauncher manuscript={manuscript} tasks={NO_TASKS} readOrigin={() => null} log={[]} /></FocusTrap>)
    await user.click(screen.getByRole('button', { name: 'Otvori izvještaj' }))
    expect(document.title).toBe('Kako je rad nastajao, Izlaznost')
    await user.click(screen.getByRole('button', { name: 'Ispiši ili spremi PDF' }))
    expect(print).toHaveBeenCalledOnce()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(closeDrawer).not.toHaveBeenCalled()
    expect(document.title).toBe('Katedra')
    expect(document.activeElement?.textContent).toBe('Otvori izvještaj')
  })

  it('preglednik bez ispisa dobiva poruku', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('print', undefined)
    openReport(createManuscript({ projectId: 'p1', workType: 's' }), null)
    await user.click(screen.getByRole('button', { name: 'Otvori izvještaj' }))
    await user.click(screen.getByRole('button', { name: 'Ispiši ili spremi PDF' }))
    expect(screen.getByRole('alert').textContent).toContain('ne podržava ispis')
  })

  it('u ispisu se skriva samo aplikacija i alatna traka, ne udio', () => {
    const css = readFileSync(resolve(process.cwd(), 'app/pisi/components/origin-report.css'), 'utf8')
    const print = css.slice(css.indexOf('@media print'))
    expect([...print.matchAll(/([^{}]+)\{[^}]*display: none/g)].map((match) => match[1].trim())).toEqual(['body[data-origin-report] > :not(.pis-origin-root)', '.pis-origin-toolbar'])
  })
})
