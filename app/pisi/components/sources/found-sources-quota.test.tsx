// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { AcademicCatalog } from '../../../../lib/manuscript/academic-catalog'
import { createManuscript } from '../../../../lib/manuscript/model'
import { foundSources } from '../../../../lib/manuscript/source-discovery'
import { MobileStart } from '../mobile-start'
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

describe('traženi opseg na mobilnom početku', () => {
  const catalog = {
    units: [{ id: 'pravo', name: 'Pravni fakultet', inst: 'Zagreb' }],
    profiles: [
      { id: 'pravo-integrirani-diplomski', unitId: 'pravo', label: 'Pravo', workTypes: ['graduate'] },
      { id: 'pravo-socijalni-rad-diplomski', unitId: 'pravo', label: 'Socijalni rad', workTypes: ['graduate'] },
    ],
  } as unknown as AcademicCatalog

  it('poveznica otvara isto polje, odabrani studij i opseg idu u rezultat', () => {
    const onComplete = vi.fn()
    render(<MobileStart catalog={catalog} catalogLoading={false} initialTip="d" initialValues={{ unitId: 'pravo', institution: 'Pravni fakultet' }} onComplete={onComplete} />)
    expect(screen.queryByLabelText('Od')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Upiši traženi opseg' }))
    fireEvent.change(screen.getByLabelText('Studij (neobavezno)'), { target: { value: 'pravo-integrirani-diplomski' } })
    fireEvent.change(screen.getByLabelText('Od'), { target: { value: '40' } })
    fireEvent.click(screen.getByRole('button', { name: /Napravi plan/ }))
    expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ profileId: 'pravo-integrirani-diplomski', requestedLength: { min: 40, unit: 'stranice' } }))
  })

  it('negativna kontrola: bez unosa i bez studija rezultat nema opseg ni profil', () => {
    const onComplete = vi.fn()
    render(<MobileStart catalog={catalog} catalogLoading={false} initialTip="d" initialValues={{ unitId: 'pravo', institution: 'Pravni fakultet' }} onComplete={onComplete} />)
    fireEvent.click(screen.getByRole('button', { name: /Napravi plan/ }))
    expect(onComplete.mock.calls[0][0].profileId).toBe('')
    expect(onComplete.mock.calls[0][0]).not.toHaveProperty('requestedLength')
  })
})
