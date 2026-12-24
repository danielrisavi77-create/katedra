// @vitest-environment jsdom

import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import type { VersionList } from '../../../lib/manuscript/version-store'
import { useVersions } from './use-versions'

const places = vi.hoisted(() => ({ loadVersions: vi.fn(), moveLocalVersions: vi.fn() }))
vi.mock('../../../lib/manuscript/version-store', () => places)

const list = (label: string) => ({ status: 'available', versions: [{ label }], damaged: [] }) as unknown as VersionList
const answers = new Map<string, (value: VersionList) => void>()
beforeEach(() => {
  answers.clear()
  places.moveLocalVersions.mockReset().mockResolvedValue(undefined)
  places.loadVersions.mockReset().mockImplementation((projectId: string) => new Promise((resolve) => { answers.set(projectId, resolve) }))
})
afterEach(cleanup)

it('zakašnjeli odgovor za prethodni rad ne prikazuje se u novom', async () => {
  const { result, rerender } = renderHook(({ id }) => useVersions(id, true, 0), { initialProps: { id: 'p1' } })
  expect(result.current.status).toBe('loading')
  rerender({ id: 'p2' })
  answers.get('p2')?.(list('drugi'))
  await waitFor(() => expect(result.current.versions[0]?.label).toBe('drugi'))
  answers.get('p1')?.(list('prvi'))
  await new Promise((resolve) => setTimeout(resolve, 5))
  expect(result.current.versions[0]?.label).toBe('drugi')
  // Povratak na prvi rad ne pokazuje popis drugoga ni na trenutak.
  rerender({ id: 'p1' })
  expect(result.current).toMatchObject({ status: 'loading', versions: [] })
})

it('stara povijest prenosi se i kad je popis zatvoren, a popis se tada ne čita', () => {
  renderHook(() => useVersions('p1', false, 0))
  expect(places.moveLocalVersions).toHaveBeenCalledWith('p1')
  expect(places.loadVersions).not.toHaveBeenCalled()
})
