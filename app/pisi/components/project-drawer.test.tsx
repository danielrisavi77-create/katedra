// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createManuscript } from '../../../lib/manuscript/model'
import { ProjectDrawer } from './project-drawer'

vi.mock('./paid-project-setup', () => ({
  PaidProjectSetup: ({ onAcceptDraft }: { onAcceptDraft?: unknown }) => (
    <div data-testid="paid-project-setup" data-has-accept={String(Boolean(onAcceptDraft))} />
  ),
}))

afterEach(() => cleanup())

describe('ProjectDrawer agentic entry point', () => {
  it('uses student-goal drawer tabs and keeps agent status out of primary navigation', () => {
    const manuscript = createManuscript({ projectId: 'project-1', workType: 'z' })
    render(
      <ProjectDrawer
        open
        manuscript={manuscript}
        legacyChecks={{}}
        mentorTasks={[]}
        lektaSummary={{ score: null, checkedAt: '', fixedTotal: 0, issues: [] }}
        passActive
        onClose={vi.fn()}
        onMetaChange={vi.fn()}
        onAddSource={vi.fn()}
        onRemoveSource={vi.fn()}
        onAddMentorTask={vi.fn()}
        onToggleMentorTask={vi.fn()}
        onBackup={vi.fn()}
        onRestore={vi.fn()}
        onImportText={vi.fn()}
      />,
    )

    expect(screen.getByRole('button', { name: 'Projekt' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Pravila' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Povijest' })).toBeTruthy()
    // Primary destinations are not repeated in the tools drawer.
    for (const primary of ['Literatura', 'Mentor', 'Lekta', 'Plan']) expect(screen.queryByRole('button', { name: primary })).toBeNull()
    expect(screen.getByRole('button', { name: 'Pomo\u0107' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Agenti' })).toBeNull()
  })

  it('opens local history, exports metadata and reports unavailable ledger storage', async () => {
    const user = userEvent.setup()
    const manuscript = createManuscript({ projectId: 'project-1', workType: 'z' })
    const props = {
      open: true,
      manuscript,
      legacyChecks: {},
      mentorTasks: [],
      lektaSummary: { score: null, checkedAt: '', fixedTotal: 0, issues: [] },
      passActive: true,
      onClose: vi.fn(),
      onMetaChange: vi.fn(),
      onAddSource: vi.fn(),
      onRemoveSource: vi.fn(),
      onAddMentorTask: vi.fn(),
      onToggleMentorTask: vi.fn(),
      onBackup: vi.fn(),
      onRestore: vi.fn(),
      onImportText: vi.fn(),
    }
    const onExportAiLedger = vi.fn()
    const ledger = { schemaVersion: 1 as const, projectId: 'project-1', entries: [], status: 'available' as const }
    const view = render(<ProjectDrawer {...props} requestedTab="history" aiLedger={ledger} onExportAiLedger={onExportAiLedger} />)

    expect(screen.getByRole('heading', { name: 'Lokalna povijest projekta' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Izvezi AI evidenciju' }))
    expect(onExportAiLedger).toHaveBeenCalledOnce()
    view.rerender(<ProjectDrawer {...props} requestedTab="history" aiLedger={{ ...ledger, status: 'unavailable' }} onExportAiLedger={onExportAiLedger} />)
    expect((screen.getByRole('button', { name: 'Izvezi AI evidenciju' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByRole('status').textContent).toContain('nije dostupna')

    view.rerender(<ProjectDrawer {...props} requestedTab="defense" />)
    expect(screen.getByText('Priprema obrane')).toBeTruthy()
  })

  it('passes the manuscript accept callback into the agentic setup', async () => {
    const user = userEvent.setup()
    const manuscript = createManuscript({ projectId: 'project-1', workType: 'z' })

    render(
      <ProjectDrawer
        open
        manuscript={manuscript}
        legacyChecks={{}}
        mentorTasks={[]}
        lektaSummary={{ score: null, checkedAt: '', fixedTotal: 0, issues: [] }}
        passActive
        onClose={vi.fn()}
        onMetaChange={vi.fn()}
        onAddSource={vi.fn()}
        onRemoveSource={vi.fn()}
        onAddMentorTask={vi.fn()}
        onToggleMentorTask={vi.fn()}
        onBackup={vi.fn()}
        onRestore={vi.fn()}
        onImportText={vi.fn()}
        onAcceptDraft={vi.fn().mockResolvedValue(undefined)}
        requestedTab="agents"
      />,
    )

    expect(screen.getByTestId('paid-project-setup').getAttribute('data-has-accept')).toBe('true')
  })

  const baseProps = () => ({
    open: true,
    manuscript: createManuscript({ projectId: 'project-1', workType: 'z' }),
    legacyChecks: {}, mentorTasks: [],
    lektaSummary: { score: null, checkedAt: '', fixedTotal: 0, issues: [] },
    passActive: true, onClose: vi.fn(), onMetaChange: vi.fn(), onAddSource: vi.fn(), onRemoveSource: vi.fn(),
    onAddMentorTask: vi.fn(), onToggleMentorTask: vi.fn(), onBackup: vi.fn(), onRestore: vi.fn(), onImportText: vi.fn(),
  })

  it('opens a primary destination as a single panel without the tools tab strip', () => {
    render(<ProjectDrawer {...baseProps()} requestedTab="sources" />)
    expect(screen.getByRole('heading', { name: 'Literatura' })).toBeTruthy()
    expect(screen.queryByRole('navigation', { name: 'Alati' })).toBeNull()
  })

  it('hides the legacy process counter when nothing is recorded and shows the shared next step', () => {
    render(<ProjectDrawer {...baseProps()} requestedTab="plan" />)
    expect(screen.queryByText(/Stari procesni koraci/)).toBeNull()
    expect(screen.queryByText(/starije verzije/)).toBeNull()
    expect(screen.getByText('Dodaj literaturu ili upute.')).toBeTruthy()
  })

  it('shows the legacy counter under a plain name when steps were recorded', () => {
    render(<ProjectDrawer {...baseProps()} legacyChecks={{ a: true }} requestedTab="plan" />)
    expect(screen.getByText('Koraci iz starije verzije alata')).toBeTruthy()
  })
})
