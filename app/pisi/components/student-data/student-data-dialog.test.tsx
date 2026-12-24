// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { withStudentData } from '../../../../lib/academic/data-need'
import type { StudentDataV1 } from '../../../../lib/empirical/data/student-data'
import { createManuscript } from '../../../../lib/manuscript/model'
import type { ManuscriptV1 } from '../../../../lib/manuscript/types'
import { useState } from 'react'
import { LiveWritingLauncherView, type ChatLiveWriting } from '../live-writing/live-writing-launcher'
import { StudentDataDialog } from './student-data-dialog'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const fetchMock = vi.fn()
beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock) })

const TABLE = ['Ime i prezime;E-mail;Spol;Stres', 'Ana Horvat;ana@primjer.hr;1;3,1', 'Marko Babić;marko@primjer.hr;2;2,4', 'Iva Novak;iva@primjer.hr;1;3,9', 'Luka Marić;luka@primjer.hr;2;2,0', 'Ema Kovač;ema@primjer.hr;1;3,3'].join('\n')
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))

describe('Imaš li podatke?', () => {
  it('od zalijepljene tablice do rezultata: osobni podaci se uklanjaju, ništa ne ide na mrežu', async () => {
    const onSave = vi.fn<(data: StudentDataV1) => void>()
    render(<StudentDataDialog onSave={onSave} onClose={() => {}} />)
    click(/^Imam/)
    fireEvent.change(screen.getByLabelText(/Ili zalijepi tablicu/), { target: { value: TABLE } })
    click('Učitaj zalijepljeno')
    expect(screen.getByRole('heading', { name: 'Ukloni osobne podatke' })).toBeTruthy()
    expect(screen.getByText('E-mail')).toBeTruthy()
    // E-pošta se ne može proglasiti neosobnom; nastavak bez uklanjanja ne postoji.
    expect(screen.queryByRole('button', { name: 'Dalje' })).toBeNull()
    click('Ukloni stupce')
    expect(screen.queryByLabelText('Stupac E-mail')).toBeNull()
    const next = screen.getByRole('button', { name: 'Dalje' }) as HTMLButtonElement
    expect(next.disabled).toBe(true)
    const spol = within(screen.getByLabelText('Stupac Spol'))
    fireEvent.change(spol.getByLabelText('1 znači'), { target: { value: 'žensko' } })
    fireEvent.change(spol.getByLabelText('2 znači'), { target: { value: 'muško' } })
    fireEvent.click(screen.getByLabelText(/značenje odgovora su točni/))
    click('Dalje')
    click('Dodaj usporedbu')
    fireEvent.change(screen.getByLabelText('Što uspoređuješ'), { target: { value: 'Stres' } })
    click('Izračunaj')
    expect(screen.getByRole('alert').textContent).toMatch(/Dovrši ili ukloni pitanje/)
    fireEvent.change(screen.getByLabelText('Prema čemu'), { target: { value: 'Spol' } })
    click('Izračunaj')
    await screen.findByRole('heading', { name: 'Rezultati iz tvojih podataka' })
    expect(screen.getByText(/Welchov t-test\)/)).toBeTruthy()
    click('Spremi')
    const saved = onSave.mock.calls[0][0]
    expect(saved.results?.n).toBe(5)
    expect(JSON.stringify(saved)).not.toMatch(/Horvat|Babić|primjer\.hr|Ime i prezime/)
    expect(JSON.stringify(saved)).toMatch(/žensko/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('ljestvica: student upisuje autora i primjer tvrdnje, a prazna polja se ne spremaju', async () => {
    const onSave = vi.fn<(data: StudentDataV1) => void>()
    render(<StudentDataDialog onSave={onSave} onClose={() => {}} />)
    click(/^Imam/)
    fireEvent.change(screen.getByLabelText(/Ili zalijepi tablicu/), { target: { value: ['a;b', '1;2', '2;3', '4;4', '5;4', '3;3'].join('\n') } })
    click('Učitaj zalijepljeno')
    fireEvent.click(screen.getByLabelText(/značenje odgovora su točni/))
    click('Dalje')
    fireEvent.click(screen.getByText('Imam upitnik s ljestvicom'))
    click('Dodaj ljestvicu')
    fireEvent.change(screen.getByPlaceholderText('npr. Zadovoljstvo poslom'), { target: { value: 'Stres' } })
    for (const name of ['a', 'b']) fireEvent.click(within(screen.getByRole('group', { name: 'Tvrdnje u ljestvici' })).getByLabelText(name))
    click('Izračunaj')
    await screen.findByRole('region', { name: 'Podaci o ljestvicama' })
    fireEvent.change(screen.getByLabelText('Autor'), { target: { value: 'Cohen' } })
    fireEvent.change(screen.getByLabelText('Primjer jedne tvrdnje'), { target: { value: 'Osjećam se napeto.' } })
    // Povratak na pitanja i ponovni izračun ne gube upisano.
    click('Natrag'); click('Izračunaj')
    await screen.findByRole('region', { name: 'Podaci o ljestvicama' })
    expect((screen.getByLabelText('Autor') as HTMLInputElement).value).toBe('Cohen')
    click('Spremi')
    expect(onSave.mock.calls[0][0].results?.variables.find((item) => item.label === 'Stres')?.instrument).toEqual({ author: 'Cohen', example: 'Osjećam se napeto.' })
  })

  it('bez podataka: izbor prati upute fakulteta', () => {
    const onSave = vi.fn()
    const view = render(<StudentDataDialog profileId="ffzg-psihologija-diplomski" onSave={onSave} onClose={() => {}} />)
    click(/^Nemam/)
    expect(screen.queryByRole('button', { name: /Pregledni rad/ })).toBeNull()
    expect(screen.getByRole('note').textContent).toMatch(/traži vlastito istraživanje/)
    view.unmount()
    render(<StudentDataDialog profileId="vub-zavrsni-sestrinstvo" onSave={onSave} onClose={() => {}} />)
    click(/^Nemam/)
    expect(screen.getByRole('button', { name: /Prikaz slučaja/ })).toBeTruthy()
    click(/^Pregledni rad/)
    expect(onSave.mock.calls[0][0]).toMatchObject({ status: 'nemam', alternative: 'pregled' })
  })
})

describe('pitanje prije plana', () => {
  function Harness({ initial, live }: { initial: ManuscriptV1; live: ChatLiveWriting }) {
    const [manuscript, setManuscript] = useState(initial)
    return <LiveWritingLauncherView manuscript={manuscript} live={live} passActive signedIn onOpenPass={() => {}} onStudentData={(data) => setManuscript((latest) => withStudentData(latest, data))} />
  }
  const live = (start: () => void) => ({ session: { tasks: [], phase: 'idle', activeTaskId: null, plan: null }, start, available: 5, serverAvailable: false, awaitingPlanApproval: false }) as unknown as ChatLiveWriting
  const base = (workType: 's' | 'd', title: string): ManuscriptV1 => { const m = createManuscript({ projectId: 'p', title, workType }); return { ...m, meta: { ...m.meta, institution: 'Filozofski fakultet', program: 'Psihologija' } } }

  it('diplomski iz psihologije pita prije početka, a pisanje kreće nakon spremljenog odgovora', async () => {
    const start = vi.fn()
    render(<Harness initial={base('d', 'Stres studenata')} live={live(start)} />)
    click(/Napiši rad uživo/)
    expect(start).not.toHaveBeenCalled()
    click(/^Prikupit ću ih/)
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1))
    expect(screen.getByTestId('podaci-stanje').textContent).toMatch(/tek prikupljaš/)
  })
  it('seminarski bez istraživanja kreće odmah (negativna kontrola)', () => {
    const start = vi.fn()
    render(<Harness initial={base('s', 'Pojam države')} live={live(start)} />)
    click(/Napiši rad uživo/)
    expect(start).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
