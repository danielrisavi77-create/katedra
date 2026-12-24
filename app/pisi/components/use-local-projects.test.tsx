// @vitest-environment jsdom
import 'fake-indexeddb/auto'

import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, expect, it } from 'vitest'

import { claimProject } from '../../../lib/manuscript/local-owner'
import { createManuscript } from '../../../lib/manuscript/model'
import { createManuscriptStore } from '../../../lib/manuscript/storage'
import { LocalProjectsList } from './cloud-sync-control'
import { useLocalProjects } from './use-local-projects'

function List({ viewer, current }: { viewer: string | null; current: string }) {
  return <><p>učitano</p><LocalProjectsList projects={useLocalProjects(viewer, current)} /></>
}

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory()
  localStorage.clear()
  const store = createManuscriptStore()
  for (const [projectId, title] of [['rad-gosta', 'Rad gosta'], ['raniji-rad', 'Raniji rad'], ['tudji-rad', 'Tuđi rad'], ['bez-vlasnika', 'Nečiji rad']]) await store.save(createManuscript({ projectId, title, workType: 'z' }))
  store.close()
  claimProject(localStorage, 'raniji-rad', 'ana-0001')
  claimProject(localStorage, 'tudji-rad', 'iva-0001')
  localStorage.setItem('rp_manifest', JSON.stringify({ projectId: 'rad-gosta' }))
})
afterEach(cleanup)

it('uz otvoren rad gosta račun vidi svoj raniji rad, i samo njega', async () => {
  render(<List viewer="ana-0001" current="rad-gosta" />)
  const link = await screen.findByRole('link', { name: /Raniji rad/ })
  expect(link.getAttribute('href')).toBe('/pisi?projectId=raniji-rad')
  expect(screen.getAllByRole('link')).toHaveLength(1)
})

it('odjava skriva popis odmah, a gost ga nema', async () => {
  const { rerender } = render(<List viewer="ana-0001" current="rad-gosta" />)
  await screen.findByRole('link', { name: /Raniji rad/ })
  rerender(<List viewer={null} current="rad-gosta" />)
  await waitFor(() => expect(screen.queryByRole('link')).toBeNull())
})
