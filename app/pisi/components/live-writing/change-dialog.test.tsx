// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ChangeDialog } from './change-dialog'

afterEach(cleanup)

const base = { taskId: 't1', chapterTitle: 'Uvod', canChangePlan: false, busy: false, progress: null }

describe('ChangeDialog', () => {
  it('supports multi-select and counts the choices in the apply button', async () => {
    const user = userEvent.setup()
    const onApply = vi.fn(async () => ({ ok: true, message: 'gotovo' }) as never)
    render(<ChangeDialog {...base} onApply={onApply} onCancel={vi.fn()} onClose={vi.fn()} />)
    await user.click(screen.getByRole('checkbox', { name: /^Kraće/ }))
    await user.click(screen.getByRole('checkbox', { name: /^Formalnije/ }))
    expect((screen.getByRole('checkbox', { name: /^Kraće/ }) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByRole('checkbox', { name: /^Formalnije/ }) as HTMLInputElement).checked).toBe(true)
    await user.click(screen.getByRole('button', { name: /primijeni 2 izmjene/i }))
    expect(onApply).toHaveBeenCalledTimes(1)
  })

  it('closes on Escape without letting the event reach outer handlers', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    const outer = vi.fn()
    document.addEventListener('keydown', outer)
    render(<ChangeDialog {...base} onApply={vi.fn()} onCancel={vi.fn()} onClose={onClose} />)
    await user.keyboard('{Escape}')
    document.removeEventListener('keydown', outer)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(outer).not.toHaveBeenCalled()
  })
})
