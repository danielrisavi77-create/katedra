// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createLiveSession, liveReducer, type LiveAction, type LiveSession } from '../../../../lib/manuscript/live-writing'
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
    expect(screen.getByRole('region', { name: 'Otvorena mjesta' }).textContent).toContain('Teza nije potkrijepljena.')
    expect(screen.getByRole('region', { name: 'Čeka tebe' }).textContent).not.toContain('Teza nije potkrijepljena.')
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

describe('odobrenje plana na mobitelu', () => {
  const chapter = (title: string, role: 'uvod' | 'analiza', subchapters: object[] = []) => ({ title, role, kind: 'chapter' as const, pages: 3, content: 'Sadržaj poglavlja.', visuals: [], subchapters })
  const planned = (thesis: string) => {
    const s = [
      { type: 'init', source: 'chat', tasks: [{ id: 'plan', kind: 'plan', title: 'Plan rada', status: 'pending' }] },
      { type: 'start_task', taskId: 'plan' },
      { type: 'set_plan', streaming: false, plan: { thesis, question: 'Je li oporavak vrijednosni?', origin: 'ai', visuals: [], perspectives: [{ label: 'Ekonomska', position: 'Prihod raste.', why: 'Mjeri vrijednost.' }, { label: 'Okolišna', position: 'Pritisak raste.', why: 'Mjeri trošak.' }],
        chapters: [chapter('Uvod', 'uvod'), chapter('Analiza', 'analiza', [{ title: 'Prihod', words: 600, content: 'Usporedba.', sources: ['I1'], additionalSources: ['[E] statistika'] }])] } },
    ] as LiveAction[]
    return s.reduce(liveReducer, createLiveSession())
  }
  it('gumb radi kad plan prolazi provjeru, a kad ne prolazi piše zašto', () => {
    const props = { planAwaitingApproval: true, onApprovePlan: () => true }
    mount(planned('Oporavak je vrijednosni, ne volumni.'), props)
    expect((screen.getByRole('button', { name: 'Odobri plan i počni pisati' }) as HTMLButtonElement).disabled).toBe(false)
    expect(screen.queryByText('Plan se još ne može odobriti.')).toBeNull()
    cleanup()
    mount(planned('TBD'), props)
    expect((screen.getByRole('button', { name: 'Odobri plan i počni pisati' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('Plan se još ne može odobriti.').parentElement?.textContent).toMatch(/\. \S.{10,}/)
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

describe('mobile plan approval', () => {
  const plan = {
    thesis: 'Teza rada.', question: 'Pitanje?', perspectives: [{ label: 'A', position: 'za', why: 'važno' }, { label: 'B', position: 'protiv', why: 'važno' }],
    visuals: [], origin: 'ai',
    chapters: [{ title: 'Razrada', role: 'razrada', pages: 4, content: 'Sadržaj.', visuals: [], subchapters: [{ title: 'Pojam', words: 400, content: 'Opis.', sources: ['I1'], additionalSources: ['[E] pregled literature'] }] }],
  }
  /** Novi rad: poglavlja iz početnog sadržaja već su zadaci (prazni) kad plan stigne na odobrenje. */
  function planned(): LiveSession {
    let s = liveReducer(createLiveSession('chat'), { type: 'init', source: 'chat', tasks: [
      { id: 'plan', kind: 'plan', title: 'Plan rada', status: 'pending' },
      { id: 't1', kind: 'chapter', title: 'Razrada', status: 'pending', sectionId: 's1' },
      { id: 't2', kind: 'chapter', title: 'Zaključak', status: 'pending', sectionId: 's2' },
    ] })
    s = liveReducer(s, { type: 'start_task', taskId: 'plan' })
    return { ...s, plan: { text: '', streaming: false, plan } } as unknown as LiveSession
  }

  it('shows the plan and its approval instead of an empty chapter', async () => {
    const onApprovePlan = vi.fn(() => true)
    mount(planned(), { planAwaitingApproval: true, onApprovePlan })
    expect(screen.getByRole('heading', { name: 'Plan rada' })).toBeTruthy()
    expect(screen.queryByText('Ovo poglavlje još čeka pisanje.')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Odobri plan i počni pisati' }))
    expect(onApprovePlan).toHaveBeenCalledTimes(1)
  })

  it('negative control: once writing starts the chapter is shown, not the plan', () => {
    let s = planned()
    s = liveReducer({ ...s, tasks: s.tasks.map((task) => task.id === 'plan' ? { ...task, status: 'done' as const } : task) }, { type: 'start_task', taskId: 't1' })
    s = liveReducer(s, { type: 'set_text', taskId: 't1', text: 'Tekst poglavlja.' })
    mount(s, { planAwaitingApproval: false, onApprovePlan: () => true })
    expect(screen.queryByRole('heading', { name: 'Plan rada' })).toBeNull()
    expect(screen.getByText('Tekst poglavlja.')).toBeTruthy()
  })
})
