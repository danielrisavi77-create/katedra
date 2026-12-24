// @vitest-environment jsdom
import { beforeEach, expect, it } from 'vitest'

import { writeSyncMeta } from './cloud-sync'
import { claimSyncedProjects } from './legacy-owner'
import { claimProject, enterLocalWork, localProjectsOf, ownerOf } from './local-owner'

const meta = { revision: 1, hash: 'h', syncedAt: '' }
beforeEach(() => localStorage.clear())

it('stari rad pripada računu koji ga je jedini spremao, pa ga drugi račun ne preuzima', () => {
  localStorage.setItem('rp_manifest', JSON.stringify({ projectId: 'stari-rad' }))
  localStorage.setItem('katedra_manuscript_ready:stari-rad', '1')
  // Negativna kontrola: bez zapisa vlasnika stari rad vidi bilo koji račun.
  expect(localProjectsOf(localStorage, 'iva-0001', [{ projectId: 'stari-rad' }])).toHaveLength(1)
  writeSyncMeta(localStorage, 'ana-0001.stari-rad', meta)
  claimSyncedProjects(localStorage)
  expect(ownerOf(localStorage, 'stari-rad')).toBe('ana-0001')
  expect(localProjectsOf(localStorage, 'iva-0001', [{ projectId: 'stari-rad' }])).toHaveLength(0)
  expect(enterLocalWork(localStorage, null, null)).toEqual({ status: 'locked' })
})

it('nejasan vlasnik se ne pogađa, a postojeći se ne mijenja', () => {
  for (const key of ['ana-0001.zajednicki', 'iva-0001.zajednicki', 'ana-0001.ivin', 'bez-racuna', 'a.b.c']) writeSyncMeta(localStorage, key, meta)
  claimProject(localStorage, 'ivin', 'iva-0001')
  claimSyncedProjects(localStorage)
  expect(['zajednicki', 'ivin', 'bez-racuna', 'b'].map((id) => ownerOf(localStorage, id))).toEqual([null, 'iva-0001', null, null])
})
