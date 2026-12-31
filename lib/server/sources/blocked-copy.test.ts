import { describe, expect, it } from 'vitest'

import { thinMaterialNote } from '../../../app/pisi/components/live-writing/source-stage'
import { fullTextTargets, unreadReason } from '../../manuscript/source-discovery'
import { fetchOpenFullText } from './fulltext'
import { hasOpenCopy, onlyBlockedCopy } from './open-access'
import { testClient } from './testing'
import type { SourceCandidate } from './types'

const work = (id: string, url: string, extra: Partial<SourceCandidate> = {}) =>
  ({ id, title: id, type: 'thesis', doi: null, url, oaPdfUrl: null, openAccess: true, provider: ['openalex'], authors: [], ...extra }) as SourceCandidate

describe('kopije koje odbijaju automatski dohvat (Dabar, CroRIS)', () => {
  const dabar = work('openalex:W1', 'https://urn.nsk.hr/urn:nbn:hr:225:575534')
  const croris = work('openalex:W2', 'https://www.croris.hr/crosbi/publikacija/resolve/croris/826056')
  const open = work('openalex:W3', 'https://journal.example.org/a', { type: 'article' })

  it('ne broje se kao otvorena kopija i ne troše mjesto u dohvatu', () => {
    for (const candidate of [dabar, croris]) expect(hasOpenCopy(candidate)).toBe(false)
    const all = [dabar, croris, open]
    expect(fullTextTargets(all, new Set(all.map((c) => c.id))).map((c) => c.id)).toEqual(['openalex:W3'])
    expect(unreadReason(dabar, undefined)).toContain('dodaješ sam')
  })

  it('rad s DOI-jem ili drugom adresom i dalje se pokušava', () => {
    expect(onlyBlockedCopy({ ...dabar, doi: '10.1000/x' })).toBe(false)
    expect(onlyBlockedCopy({ ...dabar, oaPdfUrl: 'https://hrcak.srce.hr/file/1' })).toBe(false)
  })

  it('provjera posjetitelja (418) javlja se kao izvor koji dodaje student', async () => {
    const http = testClient([
      { match: 'repozitorij.example.hr/robots.txt', status: 404, body: 'no' },
      { match: 'repozitorij.example.hr/object', status: 418, body: 'bot' },
    ], {})
    const got = await fetchOpenFullText({ doi: null, title: 't', oaPdfUrl: 'https://repozitorij.example.hr/object/a:1' }, { http, env: {} })
    expect(got).toMatchObject({ ok: false, code: 'needs_student' })
  })

  it('premalo punog teksta kaže se studentu', () => {
    expect(thinMaterialNote(1, 13)).toContain('1 od 13')
    expect(thinMaterialNote(3, 13)).toBe('')
    expect(thinMaterialNote(2, 2)).toBe('')
  })
})
