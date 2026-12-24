// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { TextElsewhere } from './text-elsewhere'

afterEach(cleanup)
const view = (account: 'loading' | 'copy' | 'none' | 'unavailable', onRestore = vi.fn(async (): Promise<string | null> => null)) => {
  const handlers = { onUseAccount: vi.fn(), onStartHere: vi.fn(), onRestore }
  render(<TextElsewhere title="Moj rad" account={account} {...handlers} />)
  return handlers
}

it('bez kopije na računu kaže gdje je tekst i kako ga prenijeti, bez "0 riječi"', async () => {
  const { onStartHere, onUseAccount } = view('none')
  expect(screen.getByRole('heading', { name: 'Teksta ovog rada nema na ovom uređaju.' })).toBeTruthy()
  expect(screen.getByText(/uključi spremanje na račun/)).toBeTruthy()
  expect(screen.getByText(/Spremi lokalni backup/)).toBeTruthy()
  expect(document.body.textContent).not.toMatch(/0 riječi/)
  expect(screen.queryByRole('button', { name: 'Otvori tekst s računa' })).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Nisam još pisao, počni ovdje' }))
  expect(onStartHere).toHaveBeenCalledOnce()
  expect(onUseAccount).not.toHaveBeenCalled()
})

it('kad spremanje na račun ne radi, ne upućuje na njega', () => {
  view('unavailable')
  expect(screen.queryByText(/uključi spremanje na račun/)).toBeNull()
  expect(screen.getByText(/Spremi lokalni backup/)).toBeTruthy()
})

it('kopiju s računa otvara tek uz privolu', async () => {
  const { onUseAccount } = view('copy')
  const open = screen.getByRole('button', { name: 'Otvori tekst s računa' })
  expect(open).toHaveProperty('disabled', true)
  await userEvent.click(screen.getByRole('checkbox', { name: /Slažem se/ }))
  await userEvent.click(open)
  expect(onUseAccount).toHaveBeenCalledOnce()
})

it('pogrešnu datoteku objasni', async () => {
  view('none', vi.fn(async () => 'Datoteka nije kopija rada iz Katedre (.json).'))
  fireEvent.change(screen.getByLabelText(/Učitaj kopiju/), { target: { files: [new File(['x'], 'x.json')] } })
  expect((await screen.findByRole('alert')).textContent).toMatch(/nije kopija/)
})
