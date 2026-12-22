// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createLiveSession, liveReducer, type LiveSession } from '../../../../lib/manuscript/live-writing'
import { createManuscript } from '../../../../lib/manuscript/model'
import { LiveWritingStudio } from './live-writing-studio'

afterEach(cleanup)

function session(phase: 'running' | 'completed'): LiveSession {
  let s = createLiveSession('chat')
  s = liveReducer(s, { type: 'init', source: 'chat', tasks: [
    { id: 't1', kind: 'chapter', title: '1. Uvod', status: 'pending', sectionId: 's1' },
    { id: 't2', kind: 'chapter', title: '2. Razrada', status: 'pending', sectionId: 's2' },
  ] })
  for (const id of ['t1', 't2']) {
    s = liveReducer(s, { type: 'start_task', taskId: id })
    s = liveReducer(s, { type: 'set_text', taskId: id, text: 'Tekst poglavlja.' })
    s = liveReducer(s, { type: 'finish_chapter', taskId: id })
  }
  if (phase === 'completed') s = liveReducer(s, { type: 'finish' })
  return {
    ...s,
    phase,
    audit: { status: 'done', summary: 'Sažetak pregleda.', findings: [{ severity: 'vazno', note: 'Teza nije potkrijepljena.', fix: 'treba_autora', place: 'Uvod', quote: 'Rad istražuje.' }] },
  } as LiveSession
}

function mount(s: LiveSession, extra: Record<string, unknown> = {}) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {} }))
  const manuscript = createManuscript({ projectId: 'p', title: 'Rad', workType: 'z' })
  return render(<LiveWritingStudio session={s} variant="overlay" manuscript={manuscript} signedIn onClose={() => {}} {...extra} />)
}

describe('mobile studio review access', () => {
  it('shows the audit findings in the document and leads to them from the review tab', async () => {
    const user = userEvent.setup()
    mount(session('completed'))
    expect(screen.getByRole('region', { name: 'Završni pregled' }).textContent).toContain('Teza nije potkrijepljena.')
    await user.click(screen.getByRole('button', { name: /^Pregled rada/ }))
    await user.click(screen.getByRole('tab', { name: 'Provjera' }))
    expect(screen.getByRole('region', { name: 'Prije predaje' }).textContent).toContain('Pročitaj 1 važan nalaz')
  })

  it('offers bulk accept and the whole work only after the run completed', async () => {
    const onAcceptAll = vi.fn()
    const running = mount(session('running'), { onAcceptAll })
    expect(screen.queryByRole('button', { name: /Prihvati sve/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Otvori cijeli rad' })).toBeNull()
    running.unmount()
    mount(session('completed'), { onAcceptAll })
    await userEvent.setup().click(screen.getByRole('button', { name: 'Prihvati sve (2)' }))
    expect(onAcceptAll).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Otvori cijeli rad' })).toBeTruthy()
  })

  it('lets the student remove the finish card without losing the way to the whole work', async () => {
    const user = userEvent.setup()
    mount(session('completed'))
    await user.click(screen.getByRole('button', { name: 'Makni karticu' }))
    expect(screen.queryByRole('region', { name: 'Rad je napisan' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Otvori cijeli rad' })).toBeTruthy()
  })
})

describe('mobile studio source review', () => {
  it('shows the found sources while the sources step runs, even though chapter tasks already exist', async () => {
    const { foundSources } = await import('../../../../lib/manuscript/source-discovery')
    foundSources.set('p', { candidates: [{ id: 'doi:10.1000/x', title: 'Pronađeni rad', authors: [], year: 2020, venue: null, type: 'article', doi: '10.1000/x', url: null, oaPdfUrl: null, abstract: null, language: 'en', citedBy: null, provider: ['openalex'], peerReviewed: true, retrievedAt: '' }], phase: 'review' })
    let s = createLiveSession('chat')
    s = liveReducer(s, { type: 'init', source: 'chat', tasks: [
      { id: 'sources', kind: 'sources', title: 'Izvori', status: 'pending' },
      { id: 't1', kind: 'chapter', title: '1. Uvod', status: 'pending', sectionId: 's1' },
    ] })
    s = liveReducer(s, { type: 'start_task', taskId: 'sources' })
    mount(s)
    expect(await screen.findByRole('button', { name: 'Ukloni izvor Pronađeni rad' })).toBeTruthy()
    cleanup()
    // Negativna kontrola: kad korak izvora ne radi, panel se ne prikazuje na mobitelu.
    mount(liveReducer(s, { type: 'complete_task', taskId: 'sources' }))
    expect(screen.queryByRole('button', { name: 'Ukloni izvor Pronađeni rad' })).toBeNull()
    foundSources.resetForTests()
  })
})
