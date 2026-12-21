// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createManuscript } from '../../../../lib/manuscript/model'
import { foundSources } from '../../../../lib/manuscript/source-discovery'
import { RequestedLengthField } from '../requested-length-field'
import { FoundSourcesPanel } from './found-sources-panel'

afterEach(() => { cleanup(); foundSources.resetForTests() })
const manuscript = createManuscript({ projectId: 'u1', title: 'Tema rada', workType: 'd' })

describe('manjak izvora u panelu', () => {
  it('pokazuje brojke i bez ijednog kandidata, a odluku prosljeđuje koraku', async () => {
    foundSources.set('u1', { quotaNeeds: { profileBooks: 3, books: 3, primary: 4, halfReviewed: false } })
    render(<FoundSourcesPanel manuscript={manuscript} variant="studio" />)
    expect(screen.getByText('knjige 0 od 3 (pravilo profila)')).toBeTruthy()
    expect(screen.getByText('službeni i primarni izvori 0 od 4')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Svjesno nastavljam/ })).toBeNull()
    let answer: Promise<boolean> = Promise.resolve(false)
    act(() => { answer = foundSources.waitQuota('u1') })
    fireEvent.click(screen.getByRole('button', { name: /Svjesno nastavljam/ }))
    expect(await answer).toBe(true)
  })

  it('negativna kontrola: bez podataka o kvotama nema ničega', () => {
    const { container } = render(<FoundSourcesPanel manuscript={manuscript} variant="studio" />)
    expect(container.innerHTML).toBe('')
  })
})

describe('polje za traženi opseg', () => {
  it('sprema valjan unos, briše prazan i ne primjenjuje nevaljan', () => {
    const onChange = vi.fn()
    render(<RequestedLengthField onChange={onChange} />)
    fireEvent.change(screen.getByLabelText('Od'), { target: { value: '40' } })
    expect(onChange).toHaveBeenLastCalledWith({ min: 40, unit: 'stranice' })
    fireEvent.change(screen.getByLabelText('Do'), { target: { value: '30' } })
    expect(onChange).toHaveBeenLastCalledWith(undefined)
    expect(screen.getByRole('alert').textContent).toContain('nije valjan')
    fireEvent.change(screen.getByLabelText('Do'), { target: { value: '60' } })
    expect(onChange).toHaveBeenLastCalledWith({ min: 40, max: 60, unit: 'stranice' })
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
