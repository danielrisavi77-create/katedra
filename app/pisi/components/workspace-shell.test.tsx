// @vitest-environment jsdom

import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { createManuscript } from '../../../lib/manuscript/model'
import { ThemeProvider } from '../../theme-provider'
import { normalizeWorkspaceResumeState, WorkspaceShell } from './workspace-shell'

afterEach(cleanup)

describe('WorkspaceShell', () => {
  it('renders outline, manuscript and Katedra as the three primary regions', () => {
    const manuscript = createManuscript({
      projectId: 'project-1',
      title: 'Digitalizacija javne uprave',
      workType: 'z',
    })

    render(
      <ThemeProvider><WorkspaceShell
        manuscript={manuscript}
        saveStatus="saved"
        activeMobileView="editor"
        onMobileViewChange={vi.fn()}
        onExport={vi.fn()}
        outline={<p>Sadržaj rukopisa</p>}
        editor={<p>Uređivi dokument</p>}
        assistant={<p>Katedra prijedlozi</p>}
      /></ThemeProvider>,
    )

    expect(screen.getByRole('navigation', { name: /struktura rada/i })).toBeTruthy()
    expect(screen.getByRole('main').textContent).toContain('Uređivi dokument')
    expect(screen.getByRole('complementary', { name: /katedra urednik/i }).textContent).toContain('Katedra prijedlozi')
    expect(screen.getByText(/spremljeno na ovom uređaju/i)).toBeTruthy()
  })

  it('na mobitelu otvara sadržaj rada iznad teksta i zatvara ga odabirom poglavlja', async () => {
    const user = (await import('@testing-library/user-event')).default.setup()
    const manuscript = createManuscript({ projectId: 'project-1', workType: 'z' })
    render(<ThemeProvider><WorkspaceShell
      manuscript={manuscript}
      saveStatus="saved"
      activeMobileView="editor"
      onMobileViewChange={vi.fn()}
      onExport={vi.fn()}
      outline={<button type="button" className="pis-section-open">Teorijski okvir</button>}
      editor={<p>Rukopis</p>}
      assistant={<p>Urednik</p>}
    /></ThemeProvider>)
    const toggle = screen.getByRole('button', { name: /sadržaj rada/i })
    const columns = () => screen.getByTestId('pis-writing-frame').querySelector('.pis-columns')!.getAttribute('data-outline-open')
    expect(columns()).toBe('false')
    await user.click(toggle)
    expect(columns()).toBe('true')
    await user.click(screen.getByRole('button', { name: 'Teorijski okvir' }))
    expect(columns()).toBe('false')
    await user.click(toggle)
    await user.click(screen.getByRole('button', { name: /zatvori sadržaj/i }))
    expect(columns()).toBe('false')
    // Bez ovog pravila gumb postoji, a sadržaj ostaje skriven na mobitelu.
    const css = readFileSync(resolve(__dirname, '../pisi.css'), 'utf8')
    expect(css).toMatch(/\.pis-columns\[data-outline-open='true'\] \.pis-outline-column \{ display: block;/)
  })

  it('renders the student project navigation beside the three writing regions', () => {
    const manuscript = createManuscript({ projectId: 'project-1', workType: 'z' })

    render(<ThemeProvider><WorkspaceShell
      manuscript={manuscript}
      saveStatus="saved"
      activeMobileView="editor"
      onMobileViewChange={vi.fn()}
      onExport={vi.fn()}
      outline={<p>Struktura</p>}
      editor={<p>Rukopis</p>}
      assistant={<p>Urednik</p>}
      activeNavItem="writing"
      onNavigate={vi.fn()}
      workType="z"
    /></ThemeProvider>)

    expect(screen.getByRole('navigation', { name: 'Projekt' })).toBeTruthy()
    expect(screen.getByRole('navigation', { name: /struktura rada/i })).toBeTruthy()
    expect(screen.getByRole('main').textContent).toContain('Rukopis')
    expect(screen.getByRole('complementary', { name: /katedra urednik/i }).textContent).toContain('Urednik')
    expect(screen.getByTestId('pis-writing-frame')).toBeTruthy()
  })

  it('keeps the overview mobile context as the default project context', async () => {
    const user = (await import('@testing-library/user-event')).default.setup()
    const onMobileViewChange = vi.fn()

    render(<ThemeProvider><WorkspaceShell
      manuscript={createManuscript({ projectId: 'project-1', workType: 'z' })}
      saveStatus="saved"
      activeMobileView="overview"
      onMobileViewChange={onMobileViewChange}
      onExport={vi.fn()}
      outline={<p>Struktura</p>}
      editor={<p>Rukopis</p>}
      assistant={<p>Urednik</p>}
    /></ThemeProvider>)

    const nav = screen.getByRole('navigation', { name: /radni prostor/i })
    expect(within(nav).getAllByRole('button')).toHaveLength(3)
    expect(within(nav).getByRole('button', { name: 'Pregled' }).getAttribute('aria-current')).toBe('page')
    expect(within(nav).getByRole('button', { name: 'Rukopis' })).toBeTruthy()
    expect(within(nav).getByRole('button', { name: 'Katedra' })).toBeTruthy()

    await user.click(within(nav).getByRole('button', { name: 'Katedra' }))
    expect(onMobileViewChange).toHaveBeenCalledWith('assistant')
  })

  it('derives the overview tab when the project home is displayed', () => {
    render(<ThemeProvider><WorkspaceShell
      manuscript={createManuscript({ projectId: 'project-1', workType: 'z' })}
      saveStatus="saved"
      activeMobileView="editor"
      onMobileViewChange={vi.fn()}
      onExport={vi.fn()}
      view="home"
      projectHome={<p>Pregled projekta</p>}
      outline={<p>Struktura</p>}
      editor={<p>Rukopis</p>}
      assistant={<p>Urednik</p>}
    /></ThemeProvider>)

    const nav = screen.getByRole('navigation', { name: /radni prostor/i })
    expect(within(nav).getByRole('button', { name: 'Pregled' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('main', { name: 'Projektna početna' }).textContent).toContain('Pregled projekta')
  })

  it('normalizes restored project home to the overview mobile context', () => {
    expect(normalizeWorkspaceResumeState({ projectHome: true, mobileView: 'editor' })).toEqual({
      projectHome: true,
      mobileView: 'overview',
    })
    expect(normalizeWorkspaceResumeState({ projectHome: false, mobileView: 'outline' })).toEqual({
      projectHome: false,
      mobileView: 'overview',
    })
  })

  it('keeps the tablet workspace from clipping the editor or assistant', () => {
    const css = readFileSync(resolve(process.cwd(), 'app/pisi/pisi.css'), 'utf8')

    expect(css).toContain('@media (min-width: 901px) and (max-width: 1240px)')
    expect(css).toContain('grid-template-columns: 180px minmax(480px, 1fr) 220px')
    expect(css).toContain('@media (max-width: 900px)')
  })

  it('announces the active mobile context and calls the requested view', async () => {
    const manuscript = createManuscript({ projectId: 'project-1', workType: 'z' })
    const onMobileViewChange = vi.fn()
    render(<ThemeProvider><WorkspaceShell
      manuscript={manuscript}
      saveStatus="saved"
      activeMobileView="editor"
      onMobileViewChange={onMobileViewChange}
      onExport={vi.fn()}
      outline={<p>Outline</p>}
      editor={<p>Editor</p>}
      assistant={<p>Assistant</p>}
    /></ThemeProvider>)

    const mobileNav = screen.getByRole('navigation', { name: /radni prostor/i })
    expect(mobileNav.querySelector('[aria-current="page"]')?.textContent).toMatch(/rukopis/i)
    const { default: userEvent } = await import('@testing-library/user-event')
    await userEvent.setup().click(screen.getByRole('button', { name: 'Katedra' }))
    expect(onMobileViewChange).toHaveBeenCalledWith('assistant')
  })

  it('announces the current agentic phase and project lock', () => {
    const manuscript = createManuscript({ projectId: 'project-1', workType: 'z' })
    render(<ThemeProvider><WorkspaceShell
      manuscript={manuscript}
      saveStatus="saved"
      activeMobileView="editor"
      onMobileViewChange={vi.fn()}
      onExport={vi.fn()}
      outline={<p>Outline</p>}
      editor={<p>Editor</p>}
      assistant={<p>Assistant</p>}
      view="dashboard"
      projectLocked
      activeAgentLabel="Sources"
      agenticContent={<p>Agentic screen</p>}
    /></ThemeProvider>)

    expect(screen.queryByText('Autonomni tijek')).toBeNull()
    expect(screen.queryByText('Projekt zaključan')).toBeNull()
    expect(screen.queryByText('Sources')).toBeNull()
    expect(screen.getByTestId('pis-workspace-root').getAttribute('data-workspace-view')).toBe('dashboard')
    expect(screen.getByRole('main', { name: 'Agentički workspace' }).textContent).toContain('Agentic screen')
  })

  it('does not expose the manual navigation inside an autonomous project', () => {
    render(<ThemeProvider><WorkspaceShell
      manuscript={createManuscript({ projectId: 'project-1', workType: 'z' })}
      saveStatus="saved"
      activeMobileView="editor"
      onMobileViewChange={vi.fn()}
      onExport={vi.fn()}
      outline={<p>Outline</p>}
      editor={<p>Editor</p>}
      assistant={<p>Assistant</p>}
      view="dashboard"
      projectMode="autonomous"
      projectLocked
      agenticContent={<p>Autonomous process</p>}
      activeNavItem="studio"
      onNavigate={vi.fn()}
      workType="z"
    /></ThemeProvider>)

    expect(screen.queryByRole('navigation', { name: 'Projekt' })).toBeNull()
    expect(screen.queryByRole('navigation', { name: /Radni prostor/i })).toBeNull()
    expect(screen.getByRole('main', { name: 'Agentički workspace' })).toBeTruthy()
  })
})
