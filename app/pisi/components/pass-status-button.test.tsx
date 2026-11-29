// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { PassStatusButton } from './pass-status-button'

afterEach(cleanup)

describe('PassStatusButton', () => {
  it('shows "Uskoro" when the Pass for the work type is not sellable', () => {
    render(<PassStatusButton status="needed" workType="s" sellablePasses={['zavrsni']} onOpen={() => {}} />)
    expect(screen.getByRole('button').textContent).toBe('Uskoro')
  })
  it('shows "Uskoro" by default (nothing sellable)', () => {
    render(<PassStatusButton status="idle" workType="d" onOpen={() => {}} />)
    expect(screen.getByRole('button').textContent).toBe('Uskoro')
  })
  it('shows "Aktiviraj Pass" when sellable and keeps active states', () => {
    render(<PassStatusButton status="needed" workType="s" sellablePasses={['seminarski']} onOpen={() => {}} />)
    expect(screen.getByRole('button').textContent).toBe('Aktiviraj Pass')
    cleanup()
    render(<PassStatusButton status="active" workType="s" onOpen={() => {}} />)
    expect(screen.getByRole('button').textContent).toBe('Pass aktivan')
  })
})
