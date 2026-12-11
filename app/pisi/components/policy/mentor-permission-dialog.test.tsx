// @vitest-environment jsdom

import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { AcademicPolicyBlock, SaveMentorPermissionResult } from '../../../../lib/academic-suite/mentor-permission-client'
import { MENTOR_PERMISSION_COPY, MentorPermissionDialog } from './mentor-permission-dialog'

afterEach(() => { cleanup() })

const BLOCK: AcademicPolicyBlock = {
  reason: 'ACADEMIC_POLICY_BLOCK', capability: 'generate_large_sections', stance: 'banned',
  sourceFactId: 'fpzg-ai-2026', mentorUnlockable: true,
}

function renderDialog(overrides: Partial<Parameters<typeof MentorPermissionDialog>[0]> = {}) {
  const props = {
    open: true, projectId: 'project-1', block: BLOCK, onClose: vi.fn(), onUnlocked: vi.fn(),
    save: vi.fn(async (): Promise<SaveMentorPermissionResult> => ({ status: 'saved', at: '2026-12-11T10:00:00.000Z', acknowledged: ['generate_large_sections'] })),
    ...overrides,
  }
  return { props, view: render(<MentorPermissionDialog {...props} />) }
}

describe('MentorPermissionDialog', () => {
  it('shows the Croatian copy and saves only after the checkbox is ticked', async () => {
    const user = userEvent.setup()
    const { props } = renderDialog()

    expect(screen.getByRole('dialog', { name: MENTOR_PERMISSION_COPY.title })).toBeTruthy()
    expect(screen.getByText(MENTOR_PERMISSION_COPY.body)).toBeTruthy()
    expect(screen.getByText(/sprema uz ovaj projekt s datumom/)).toBeTruthy()
    const confirm = screen.getByRole('button', { name: MENTOR_PERMISSION_COPY.confirm }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)

    await user.click(screen.getByRole('checkbox', { name: MENTOR_PERMISSION_COPY.checkbox }))
    await user.click(confirm)

    expect(props.save).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 'project-1', capability: 'generate_large_sections', factId: 'fpzg-ai-2026', confirmed: true,
    }))
    expect(props.onUnlocked).toHaveBeenCalledWith({ at: '2026-12-11T10:00:00.000Z', acknowledged: ['generate_large_sections'] })
  })

  it('tells the student to re-read a rule that changed and does not unlock', async () => {
    const user = userEvent.setup()
    const { props } = renderDialog({ save: vi.fn(async (): Promise<SaveMentorPermissionResult> => ({ status: 'policy-changed', sourceFactId: 'fpzg-ai-2027' })) })

    await user.click(screen.getByRole('checkbox'))
    await user.click(screen.getByRole('button', { name: MENTOR_PERMISSION_COPY.confirm }))

    expect(screen.getByRole('alert').textContent).toMatch(/promijenilo/)
    expect(props.onUnlocked).not.toHaveBeenCalled()
  })

  it('renders nothing for a block without a mentor unlock', () => {
    const { view } = renderDialog({ block: { ...BLOCK, mentorUnlockable: false } })
    expect(view.container.innerHTML).toBe('')
    cleanup()
    const second = renderDialog({ block: { ...BLOCK, sourceFactId: null } })
    expect(second.view.container.innerHTML).toBe('')
  })

  it('does not unlock after the dialog switched to another rule mid-save', async () => {
    const user = userEvent.setup()
    let finish!: (result: SaveMentorPermissionResult) => void
    const save = vi.fn(() => new Promise<SaveMentorPermissionResult>((resolve) => { finish = resolve }))
    const { props, view } = renderDialog({ save })
    await user.click(screen.getByRole('checkbox'))
    await user.click(screen.getByRole('button', { name: MENTOR_PERMISSION_COPY.confirm }))

    view.rerender(<MentorPermissionDialog {...props} block={{ ...BLOCK, sourceFactId: 'fpzg-ai-2027' }} />)
    await act(async () => { finish({ status: 'saved', at: '2026-12-11T10:00:00.000Z', acknowledged: ['generate_large_sections'] }) })

    expect(props.onUnlocked).not.toHaveBeenCalled()
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false)
  })
})
