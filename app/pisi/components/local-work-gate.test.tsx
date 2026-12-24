// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { claimProject } from '../../../lib/manuscript/local-owner'
import { LocalWorkGate } from './local-work-gate'

const auth = vi.hoisted(() => ({ user: null as null | { id: string } }))
vi.mock('../../../lib/hooks/useAuth', () => ({ useAuth: () => ({ user: auth.user, loading: false }) }))

const mounted = vi.fn()
function Workspace() {
  mounted(JSON.parse(localStorage.getItem('rp_manifest') || '{}').projectId ?? null)
  return <p>Radni prostor</p>
}
const view = () => <LocalWorkGate><Workspace /></LocalWorkGate>
const open = (projectId: string) => { localStorage.setItem('rp_manifest', JSON.stringify({ projectId })); localStorage.setItem(`katedra_manuscript_ready:${projectId}`, '1') }

beforeEach(() => { localStorage.clear(); mounted.mockClear(); auth.user = null; window.history.replaceState({}, '', '/pisi') })
afterEach(cleanup)

it('odjavljenom se tuđi rad ne otvara ni na tren; može se prijaviti ili početi novi', async () => {
  open('rad-ane'); claimProject(localStorage, 'rad-ane', 'ana')
  render(view())
  expect(await screen.findByRole('heading', { name: /pripada računu koji nije prijavljen/ })).toBeTruthy()
  expect(mounted).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'Započni novi rad bez prijave' }))
  expect(screen.getByText('Radni prostor')).toBeTruthy()
  expect(mounted).toHaveBeenLastCalledWith(null)
})

it('odjava iz druge kartice zatvara otvoreni rad, a prijava drugog računa ga ne pokazuje', async () => {
  auth.user = { id: 'ana' }
  open('rad-ane'); claimProject(localStorage, 'rad-ane', 'ana')
  const { rerender } = render(view())
  expect(await screen.findByText('Radni prostor')).toBeTruthy()
  auth.user = null
  rerender(view())
  await waitFor(() => expect(screen.queryByText('Radni prostor')).toBeNull())
  auth.user = { id: 'iva' }
  mounted.mockClear()
  rerender(view())
  expect(await screen.findByText('Radni prostor')).toBeTruthy()
  expect(mounted.mock.calls.flat()).not.toContain('rad-ane')
})

it('stari rad bez zapisanog vlasnika ne otvara se drugome kad se zna tko ga je spremao na račun', async () => {
  open('stari-rad')
  localStorage.setItem('katedra-manuscript-sync-meta:ana.stari-rad', JSON.stringify({ revision: 1, hash: 'h', syncedAt: '' }))
  auth.user = { id: 'iva' }
  render(view())
  await screen.findByText('Radni prostor')
  expect(mounted.mock.calls.flat()).not.toContain('stari-rad')
})

it('poveznica na tuđi rad ne otvara ga drugom računu', async () => {
  auth.user = { id: 'iva' }
  claimProject(localStorage, 'rad-ane', 'ana')
  window.history.replaceState({}, '', '/pisi?projectId=rad-ane&tip=z')
  render(view())
  await screen.findByText('Radni prostor')
  expect(window.location.search).toBe('?tip=z')
})

it('gost koji se prijavi ostaje u istom otvorenom radu (radni prostor se ne otvara iznova)', async () => {
  const mounts = vi.fn()
  const Once = () => { return <input aria-label="tekst" ref={(node) => { if (node) mounts() }} /> }
  open('rad-gosta')
  const { rerender } = render(<LocalWorkGate><Once /></LocalWorkGate>)
  await userEvent.type(await screen.findByLabelText('tekst'), 'napisano')
  auth.user = { id: 'ana' }
  rerender(<LocalWorkGate><Once /></LocalWorkGate>)
  await new Promise((resolve) => setTimeout(resolve, 30))
  expect(screen.getByLabelText('tekst')).toHaveProperty('value', 'napisano')
})
