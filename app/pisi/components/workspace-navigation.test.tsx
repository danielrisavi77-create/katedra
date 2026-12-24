// @vitest-environment jsdom

import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ThemeProvider } from '../../theme-provider'
import { MobileWorkspaceNav } from './mobile-workspace-nav'
import { saveStatusOf, WorkspaceNavigation } from './workspace-navigation'

afterEach(cleanup)

function renderNavigation(overrides: Partial<React.ComponentProps<typeof WorkspaceNavigation>> = {}) {
  const props: React.ComponentProps<typeof WorkspaceNavigation> = {
    projectTitle: 'Digitalizacija javne uprave',
    saveStatus: 'saved',
    syncStatus: 'local_only',
    totalWords: 1240,
    account: <a className="pis-account" href="/racun">daniel@example.com</a>,
    onOpenTools: vi.fn(),
    onExport: vi.fn(),
    ...overrides,
  }

  return render(<ThemeProvider><WorkspaceNavigation {...props} /></ThemeProvider>)
}

describe('WorkspaceNavigation', () => {
  it('keeps project identity and workspace status in the topbar without an agent label', () => {
    renderNavigation()

    expect(screen.queryByText('Autonomni agenti')).toBeNull()

    expect(screen.getByRole('link', { name: /Katedra početna/i })).toBeTruthy()
    expect(screen.queryByText('Teorijski okvir')).toBeNull()
    expect(screen.getByRole('status').textContent).toMatch(/Spremljeno/i)
    expect(screen.getByText(/1[,.]?240/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'daniel@example.com' })).toBeTruthy()
        expect(screen.getByRole('button', { name: /Dodatne radnje/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Izvezi DOCX/i })).toBeTruthy()
  })

  it('odjava je u izborniku samo prijavljenom korisniku', async () => {
    const user = userEvent.setup()
    renderNavigation({ signedIn: true })
    await user.click(screen.getByRole('button', { name: /Dodatne radnje/i }))
    expect(screen.getByRole('menuitem', { name: 'Odjava' }).getAttribute('href')).toBe('/racun?odjava=1#odjava')
    cleanup()
    renderNavigation()
    await user.click(screen.getByRole('button', { name: /Dodatne radnje/i }))
    expect(screen.queryByRole('menuitem', { name: 'Odjava' })).toBeNull()
  })

  it('calls project and export callbacks from desktop actions', async () => {
    const user = userEvent.setup()
    const onOpenTools = vi.fn()
    const onExport = vi.fn()

    renderNavigation({ onOpenTools, onExport })

    await user.click(screen.getByRole('button', { name: /Dodatne radnje/i }))
    await user.click(screen.getByRole('menuitem', { name: /^Alati/i }))
    await user.click(screen.getByRole('button', { name: /Izvezi DOCX/i }))

    expect(onOpenTools).toHaveBeenCalledOnce()
    expect(onExport).toHaveBeenCalledOnce()
  })

  it('opens the mobile overflow menu and closes it with Escape', async () => {
    const user = userEvent.setup()
    renderNavigation()

    const trigger = screen.getByRole('button', { name: /Dodatne radnje/i })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')

    await user.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const menu = screen.getByRole('menu', { name: /Dodatne radnje/i })
    expect(within(menu).getByRole('menuitem', { name: /^Alati/i })).toBeTruthy()
    expect(within(menu).getByRole('menuitem', { name: /Izvezi DOCX/i })).toBeTruthy()

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu', { name: /Dodatne radnje/i })).toBeNull()
  })
})

describe('WorkspaceNavigation clarity', () => {
  it('disables the secondary export action with an explanation while the manuscript is empty', () => {
    const onExport = vi.fn()
    renderNavigation({ totalWords: 0, onExport })

    const button = screen.getByRole('button', { name: /Izvezi DOCX/i }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(button.title).toMatch(/prve riječi/)
    expect(button.className).toContain('pis-export-button')
  })

  it('labels the save indicator in words and hides the redundant local-only sync dot', () => {
    renderNavigation()
    expect(screen.getByRole('status').textContent).toContain('Spremljeno na ovom uređaju')
    expect(document.querySelector('.pis-sync-state')).toBeNull()
  })

  it.each([['saving', 'Sprema se…', 'Sprema se…'], ['account', 'Spremljeno na računu', 'Na računu'], ['error', 'Nije spremljeno', 'Nije spremljeno']] as const)('stanje %s ima točan natpis i na uskom zaslonu', (saveStatus, label, short) => {
    renderNavigation({ saveStatus })
    expect(document.querySelector('.pis-save-label')?.textContent).toBe(label)
    expect(document.querySelector('.pis-save-short')?.textContent).toBe(short)
  })

  it('stanje vrijedi samo za tekst koji je otvoren', () => {
    const [old, current] = [{}, {}]
    expect(saveStatusOf(current, null, false)).toBe('saving')
    expect(saveStatusOf(current, { status: 'saved', value: old }, false)).toBe('saving')
    expect(saveStatusOf(current, { status: 'saved', value: current }, false)).toBe('saved')
    // Neuspjeh stoji i dok se tipka dalje; račun s istim tekstom je potvrda i kad uređaj ne sprema.
    expect(saveStatusOf(current, { status: 'error', value: old }, false)).toBe('error')
    expect(saveStatusOf(current, { status: 'error', value: current }, true)).toBe('account')
  })

  it('labels metadata sync when it is active', () => {
    renderNavigation({ syncStatus: 'synced' })
    expect(document.querySelector('.pis-sync-state')?.textContent).toContain('Metapodaci sinkronizirani')
  })

  it('exposes the primary navigation from the overflow menu for narrow screens', async () => {
    const user = userEvent.setup()
    const onNavigate = vi.fn()
    renderNavigation({ onNavigate, activeNavItem: 'writing' })
    await user.click(screen.getByRole('button', { name: /Dodatne radnje/i }))
    await user.click(screen.getByRole('menuitem', { name: 'Predaja' }))
    expect(onNavigate).toHaveBeenCalledWith('lekta')
  })
})

describe('MobileWorkspaceNav', () => {
  it('marks only the active workspace context and changes context on click', async () => {
    const user = userEvent.setup()
    const onMobileViewChange = vi.fn()

    render(<MobileWorkspaceNav activeMobileView="editor" onMobileViewChange={onMobileViewChange} />)

    const nav = screen.getByRole('navigation', { name: /Radni prostor/i })
    expect(nav.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
    expect(within(nav).getByRole('button', { name: 'Rukopis' }).getAttribute('aria-current')).toBe('page')

    await user.click(within(nav).getByRole('button', { name: 'Katedra' }))
    expect(onMobileViewChange).toHaveBeenCalledWith('assistant')
  })
})
