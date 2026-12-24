// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createAiLedgerAttempt } from '../../../lib/manuscript/ai-ledger'
import { createManuscript } from '../../../lib/manuscript/model'
import { AiStatementPanel } from './ai-statement-panel'

const manuscript = createManuscript({ projectId: 'p1', title: 'Izmišljeni rad', workType: 'd' })
const erf = { ...manuscript, meta: { ...manuscript.meta, unitId: 'erf' } }
const unused = () => screen.getByRole('checkbox', { name: /Nisam koristio/ }) as HTMLInputElement
const statement = () => screen.getByRole('region', { name: 'Tekst izjave' }).textContent

beforeEach(() => window.localStorage.clear())
afterEach(cleanup)

describe('AiStatementPanel', () => {
  it('lets a student without any record declare no use and keeps the answer', async () => {
    const view = render(<AiStatementPanel manuscript={manuscript} />)
    await userEvent.click(unused())
    expect(statement()).toContain('nisam koristio/la alate umjetne inteligencije')
    view.unmount()
    render(<AiStatementPanel manuscript={manuscript} />)
    expect(unused().checked).toBe(true)
  })

  it('blocks "nisam koristio" with a reason, lets the student set the level, and drops a stale confirmation', async () => {
    createAiLedgerAttempt(window.localStorage, { projectId: 'p1', proposalId: 'a', sectionId: manuscript.sections[0].id, action: 'draft' }, undefined, { locks: null, events: null }).complete()
    render(<AiStatementPanel manuscript={erf} />)
    expect(unused().disabled).toBe(true)
    expect(screen.getByText(/Zapis pokazuje da si/)).toBeTruthy()
    expect((screen.getByRole('option', { name: /Razina 1/ }) as HTMLOptionElement).disabled).toBe(true)
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Razina' }), '3')
    expect(statement()).toContain('u skladu s Razinom 3')
    const confirm = screen.getByRole('checkbox', { name: /Pročitao/ }) as HTMLInputElement
    await userEvent.click(confirm)
    expect(confirm.checked).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Dodaj alat' }))
    expect(confirm.checked).toBe(false)
    expect(screen.getByText(/promijenila nakon tvoje potvrde/)).toBeTruthy()
  })
})
