// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useReducer } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createLiveSession, liveReducer, type LiveAction, type LiveSession, type LiveTask } from '../../../../lib/manuscript/live-writing'
import { BUDGET_EXHAUSTED_MESSAGE } from '../../../../lib/ai/reservation-denial'
import { LiveWritingStudio } from './live-writing-studio'

afterEach(cleanup)

const tasks: LiveTask[] = [
  { id: 'plan', kind: 'plan', title: 'Plan rada', status: 'pending' },
  { id: 'c1', kind: 'chapter', title: '1. Uvod', status: 'pending', sectionId: 's1' },
  { id: 'c2', kind: 'chapter', title: '2.1 Teorijski okvir', status: 'pending', sectionId: 's2' },
  { id: 'review', kind: 'review', title: 'Tvoj pregled', status: 'pending' },
]
const build = (actions: LiveAction[]): LiveSession => actions.reduce(liveReducer, liveReducer(createLiveSession(), { type: 'init', source: 'chat', tasks }))

describe('LiveWritingStudio', () => {
  it('shows five steps from real task states and only the agents that have work in the session', () => {
    const session = build([
      { type: 'complete_task', taskId: 'plan' },
      { type: 'start_task', taskId: 'c1' }, { type: 'append_text', taskId: 'c1', delta: 'Uvod.' }, { type: 'finish_chapter', taskId: 'c1' },
      { type: 'start_task', taskId: 'c2', activity: 'Pišem 2.1 Teorijski okvir…' },
    ])
    render(<LiveWritingStudio session={session} />)
    const steps = within(screen.getByRole('list', { name: 'Tijek izrade' })).getAllByRole('listitem')
    // Sesija nema korak izvora ni pregleda, pa ih studio ne izmišlja.
    expect(steps.map((item) => item.textContent)).toEqual(['Plan, gotovo', 'Pisanje, u tijeku', 'Gotovo'])
    expect(steps.map((item) => item.getAttribute('aria-current'))).toEqual([null, 'step', null])
    const agents = within(screen.getByRole('list', { name: 'Agenti' })).getAllByRole('listitem')
    expect(agents.map((item) => item.querySelector('strong')?.textContent)).toEqual(['Planer', 'Pisac'])
    expect(screen.getByRole('heading', { name: '1 agent radi' })).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('Pišem 2.1 Teorijski okvir…')
    fireEvent.click(screen.getByRole('button', { name: 'Pregled rada, čeka te 1' }))
    const chapters = within(screen.getByRole('list', { name: 'Poglavlja rada' })).getAllByRole('listitem')
    expect(chapters.map((item) => item.getAttribute('data-status'))).toEqual(['needs_decision', 'running'])
    expect(chapters[0].textContent).toContain('čeka tvoju odluku')
  })

  it('shows the produced-before-block notice next to a recovered server chapter and statement', () => {
    const notice = 'Ovaj tekst nastao je i naplaćen prije nego što su pravila fakulteta zaustavila pisanje.'
    const serverTasks: LiveTask[] = [...tasks.slice(1, 3).map((task) => ({ ...task, status: 'needs_decision' as const })), { id: 'statement', kind: 'statement', title: 'Izjava', status: 'done' }]
    const session = build([{ type: 'sync_server', tasks: serverTasks, texts: { c1: 'Uvod sa servera.', c2: 'Okvir sa servera.' }, notices: { c1: notice, statement: notice }, phase: 'completed', error: null, statement: 'Izjava sa servera.' }])
    render(<LiveWritingStudio session={session} />)
    const notes = screen.getAllByRole('note').map((note) => note.textContent)
    // Staro ponasanje: nijedna napomena; oporavljeni tekst izgledao je kao obican prijedlog.
    expect(notes).toEqual([notice, notice])
    expect(within(document.getElementById('lws-chapter-c1') as HTMLElement).getByRole('note').textContent).toBe(notice)
    expect(within(document.getElementById('lws-chapter-c2') as HTMLElement).queryByRole('note')).toBeNull()
  })

  it('uz iskorišten proračun nudi Pass, a uz drugi limit ne', () => {
    const failed = (message: string) => build([{ type: 'start_task', taskId: 'c1' }, { type: 'fail_task', taskId: 'c1', message, kind: 'limit' }])
    const onNeedPass = vi.fn()
    const view = render(<LiveWritingStudio session={failed(BUDGET_EXHAUSTED_MESSAGE)} onNeedPass={onNeedPass} />)
    fireEvent.click(screen.getByRole('button', { name: 'Otvori Pass' }))
    expect(onNeedPass).toHaveBeenCalledTimes(1)
    view.rerender(<LiveWritingStudio session={failed('Dnevni limit.')} onNeedPass={onNeedPass} />)
    expect(screen.queryByRole('button', { name: 'Otvori Pass' })).toBeNull()
  })

  it('renders an error state with its message', () => {
    const session = build([{ type: 'start_task', taskId: 'c1' }, { type: 'fail_task', taskId: 'c1', message: 'Aktiviraj Pass za ovaj projekt.', kind: 'billing' }])
    render(<LiveWritingStudio session={session} />)
    expect(screen.getByRole('alert').textContent).toContain('Aktiviraj Pass za ovaj projekt.')
    const writer = within(screen.getByRole('list', { name: 'Agenti' })).getAllByRole('listitem')[1]
    expect(writer.getAttribute('data-state')).toBe('stuck')
    expect(writer.textContent).toContain('Aktiviraj Pass za ovaj projekt.')
  })

  it('appends streamed text to the live chapter with a caret, and finished chapters stay readable', () => {
    function Harness() {
      const [session, dispatch] = useReducer(liveReducer, tasks, (initial) => liveReducer(createLiveSession(), { type: 'init', source: 'chat', tasks: initial }))
      ;(globalThis as { push?: (action: LiveAction) => void }).push = dispatch
      return <LiveWritingStudio session={session} reducedMotion />
    }
    render(<Harness />)
    const push = (globalThis as unknown as { push: (action: LiveAction) => void }).push
    act(() => { push({ type: 'start_task', taskId: 'c1' }); push({ type: 'append_text', taskId: 'c1', delta: 'Prvi dio ' }) })
    expect(screen.getByText(/Prvi dio/)).toBeTruthy()
    expect(document.querySelector('[data-live-caret]')).not.toBeNull()
    act(() => { push({ type: 'append_text', taskId: 'c1', delta: 'i drugi dio.' }) })
    expect(screen.getByText('Prvi dio i drugi dio.', { exact: false }).textContent).toContain('Prvi dio i drugi dio.')
    act(() => { push({ type: 'finish_chapter', taskId: 'c1' }); push({ type: 'start_task', taskId: 'c2' }); push({ type: 'append_text', taskId: 'c2', delta: 'Teorija' }) })
    expect(screen.getByText(/Prvi dio i drugi dio\./)).toBeTruthy()
    expect(document.querySelectorAll('[data-live-caret]')).toHaveLength(1)
  })

  it('offers accept, edit and reject per finished chapter and keeps nothing decided by itself', () => {
    const onAccept = vi.fn(); const onReject = vi.fn(); const onEdit = vi.fn()
    const session = build([{ type: 'start_task', taskId: 'c1' }, { type: 'append_text', taskId: 'c1', delta: 'Nacrt uvoda.' }, { type: 'finish_chapter', taskId: 'c1' }])
    render(<LiveWritingStudio session={session} onAccept={onAccept} onReject={onReject} onEdit={onEdit} />)
    expect(screen.getByText(/prijedlog, još nije u rukopisu/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Prihvati u rukopis' }))
    expect(onAccept).toHaveBeenCalledWith('c1')
    fireEvent.click(screen.getByRole('button', { name: 'Odbaci' }))
    expect(onReject).toHaveBeenCalledWith('c1')
    fireEvent.click(screen.getByRole('button', { name: 'Uredi' }))
    const box = screen.getByLabelText(/Uredi tekst poglavlja/) as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: 'Moja verzija.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Spremi izmjene' }))
    expect(onEdit).toHaveBeenCalledWith('c1', 'Moja verzija.')
  })

  it('offers "Prihvati sve" only after the run is completed', () => {
    const chapters: LiveAction[] = [
      { type: 'start_task', taskId: 'c1' }, { type: 'append_text', taskId: 'c1', delta: 'a' }, { type: 'finish_chapter', taskId: 'c1' },
      { type: 'start_task', taskId: 'c2' }, { type: 'append_text', taskId: 'c2', delta: 'b' }, { type: 'finish_chapter', taskId: 'c2' },
    ]
    const onAcceptAll = vi.fn()
    const { rerender } = render(<LiveWritingStudio session={build(chapters)} onAcceptAll={onAcceptAll} />)
    expect(screen.queryByRole('button', { name: /Prihvati sve/ })).toBeNull()
    rerender(<LiveWritingStudio session={build([...chapters, { type: 'finish' }])} onAcceptAll={onAcceptAll} />)
    fireEvent.click(screen.getByRole('button', { name: 'Prihvati sve (2)' }))
    expect(onAcceptAll).toHaveBeenCalled()
  })

  it('shows pause and stop while running, and resume after a pause', () => {
    const onPause = vi.fn(); const onStop = vi.fn(); const onResume = vi.fn()
    const running = build([{ type: 'start_task', taskId: 'c1' }])
    const { rerender } = render(<LiveWritingStudio session={running} onPause={onPause} onStop={onStop} onResume={onResume} />)
    fireEvent.click(screen.getByRole('button', { name: 'Pauziraj' }))
    fireEvent.click(screen.getByRole('button', { name: 'Zaustavi' }))
    expect(onPause).toHaveBeenCalled(); expect(onStop).toHaveBeenCalled()
    rerender(<LiveWritingStudio session={liveReducer(liveReducer(running, { type: 'request_pause' }), { type: 'pause' })} onPause={onPause} onStop={onStop} onResume={onResume} />)
    fireEvent.click(screen.getByRole('button', { name: 'Nastavi pisanje' }))
    expect(onResume).toHaveBeenCalled()
  })

  it('hides decision buttons when decisions happen elsewhere (agentic run)', () => {
    const session = build([{ type: 'start_task', taskId: 'c1' }, { type: 'append_text', taskId: 'c1', delta: 'a' }, { type: 'finish_chapter', taskId: 'c1' }])
    render(<LiveWritingStudio session={session} decisionsElsewhere footerNote="Odluči u pregledu." />)
    expect(screen.queryByRole('button', { name: 'Prihvati u rukopis' })).toBeNull()
    expect(screen.getByText('Odluči u pregledu.')).toBeTruthy()
  })

  it('lets the student scroll freely in either direction while the agent writes, and resumes on request', () => {
    const scrollTo = vi.fn()
    Element.prototype.scrollTo = scrollTo as unknown as typeof Element.prototype.scrollTo
    const session = build([{ type: 'start_task', taskId: 'c1' }, { type: 'append_text', taskId: 'c1', delta: 'Tekst' }])
    const { rerender } = render(<LiveWritingStudio session={session} reducedMotion />)
    expect(scrollTo).toHaveBeenCalled()
    scrollTo.mockClear()
    fireEvent.wheel(screen.getByLabelText('Dokument koji nastaje'), { deltaY: 40 })
    const more = liveReducer(session, { type: 'append_text', taskId: 'c1', delta: ' još teksta' })
    rerender(<LiveWritingStudio session={more} reducedMotion />)
    expect(scrollTo).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Prati pisanje' }))
    expect(scrollTo).toHaveBeenCalled()
  })

  it('uses instant scrolling and a static (non-animated) state under reduced motion', () => {
    const scrollTo = vi.fn()
    Element.prototype.scrollTo = scrollTo as unknown as typeof Element.prototype.scrollTo
    const session = build([{ type: 'start_task', taskId: 'c1' }, { type: 'append_text', taskId: 'c1', delta: 'Tekst' }])
    const { container, rerender } = render(<LiveWritingStudio session={session} reducedMotion />)
    expect(container.querySelector('.lws')?.getAttribute('data-reduced-motion')).toBe('true')
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: 'auto' }))
    rerender(<LiveWritingStudio session={session} reducedMotion={false} />)
    rerender(<LiveWritingStudio session={liveReducer(session, { type: 'append_text', taskId: 'c1', delta: '!' })} reducedMotion={false} />)
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: 'smooth' }))
  })

  it('exposes overall progress to assistive technology', () => {
    const session = build([{ type: 'complete_task', taskId: 'plan' }, { type: 'start_task', taskId: 'c1', activity: 'Pišem 1. Uvod…' }])
    render(<LiveWritingStudio session={session} />)
    expect(screen.getByRole('progressbar').getAttribute('aria-valuetext')).toBe('1 od 4 koraka gotovo')
  })
})

describe('citation check panel', () => {
  const finding = { id: 'f1', quote: 'Udio je 40 %.', problem: 'brojka_bez_izvora' as const, note: 'Brojka bez citata.', severity: 'vazno' as const, origin: 'local' as const, located: true }
  const finished = (extra: LiveAction[] = []) => build([
    { type: 'start_task', taskId: 'c1' }, { type: 'append_text', taskId: 'c1', delta: 'Udio je 40 %. Drugo [TREBA IZVOR].' }, { type: 'finish_chapter', taskId: 'c1' },
    { type: 'start_citation_check', taskId: 'c1', findings: [finding], uncitedSources: ['Horvat, 2020, Politika'] }, ...extra,
  ])

  it('shows summary, severity chip, quote, note and highlights the quote and markers in the text', () => {
    const { container } = render(<LiveWritingStudio session={finished([{ type: 'citation_check_done', taskId: 'c1', findings: [finding] }])} />)
    const panel = screen.getByRole('region', { name: 'Provjera citata' })
    expect(within(panel).getByText('Citati: 1 otvoreno')).toBeTruthy()
    expect(within(panel).getByText('Važno')).toBeTruthy()
    expect(within(panel).getByText('Brojka bez citata.')).toBeTruthy()
    expect(container.querySelector('.lws-cite-hit')?.textContent).toBe('Udio je 40 %.')
    expect(container.querySelector('.lws-marker')?.textContent).toBe('Tvrdnja bez izvora')
    expect(within(panel).getByText(/ne citira \(1\)/)).toBeTruthy()
    // Accepting stays possible with open findings.
    expect((screen.getByRole('button', { name: 'Prihvati u rukopis' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('puts the finding beside its paragraph as a dismissible note, and records the outcome in the log', () => {
    render(<LiveWritingStudio session={finished([{ type: 'citation_check_done', taskId: 'c1', findings: [finding] }])} />)
    const note = screen.getByRole('complementary', { name: 'Provjera citata' })
    expect(note.textContent).toContain('Brojka bez citata.')
    expect(note.previousElementSibling?.textContent).toContain('Udio je 40 %.')
    expect(screen.getByRole('list', { name: 'Razgovor i odluke' }).textContent).toContain('1. Uvod. Citati: 1 otvoreno.')
    fireEvent.click(within(note).getByRole('button', { name: /Makni bilješku/ }))
    expect(screen.queryByRole('complementary', { name: 'Provjera citata' })).toBeNull()
    // Maknuta je samo bilješka: nalaz ostaje u popisu nalaza.
    expect(screen.getByRole('region', { name: 'Provjera citata' }).textContent).toContain('Brojka bez citata.')
  })

  it('says plainly when the AI check failed and does not claim "bez nalaza"', () => {
    render(<LiveWritingStudio session={finished([{ type: 'citation_check_failed', taskId: 'c1', message: 'mreža' }])} />)
    const panel = screen.getByRole('region', { name: 'Provjera citata' })
    expect(within(panel).getAllByText(/AI provjera nije uspjela/).length).toBeGreaterThan(0)
    expect(panel.textContent).not.toContain('bez nalaza')
  })

  it('shows the running state in the status line', () => {
    render(<LiveWritingStudio session={finished()} />)
    expect(screen.getByRole('status').textContent).toBe('Provjeravam citate: 1. Uvod…')
  })
})

describe('LiveWritingStudio autopilot cards', () => {
  const plan = { thesis: 'Oporavak je vrijednosni.', question: 'Je li?', perspectives: [{ label: 'Ekonomska', position: 'p' }], chapters: [
    { title: 'Uvod', role: 'uvod' as const, kind: 'chapter' as const, pages: 2, content: 'Kontekst.', visuals: [] },
    { title: 'Analiza', role: 'analiza' as const, kind: 'chapter' as const, pages: 4, content: 'Nalazi.', visuals: ['Tablica 1: prihod'] },
  ], visuals: [], origin: 'ai' as const }
  const planTasks: LiveTask[] = [{ id: 'plan', kind: 'plan', title: 'Plan rada', status: 'pending' }, { id: 'c1', kind: 'chapter', title: '1. Uvod', status: 'pending', sectionId: 's1' }, { id: 'audit', kind: 'audit', title: 'Završni pregled', status: 'pending' }]
  const base = (actions: LiveAction[]) => actions.reduce(liveReducer, liveReducer(createLiveSession(), { type: 'init', source: 'chat', tasks: planTasks }))

  it('shows assumptions and the plan card with thesis, question and chapters, and lets the student change the plan before writing starts', () => {
    const session = base([{ type: 'set_assumptions', items: ['Nema dodanih izvora.'] }, { type: 'start_task', taskId: 'plan' }, { type: 'set_plan', plan, streaming: false }])
    const onRevisePlan = vi.fn()
    render(<LiveWritingStudio session={session} onRevisePlan={onRevisePlan} />)
    expect(screen.getByRole('complementary', { name: 'Pretpostavke' }).textContent).toContain('Nema dodanih izvora.')
    const card = screen.getByRole('region', { name: 'Plan rada' })
    expect(card.textContent).toContain('Oporavak je vrijednosni.')
    expect(card.textContent).toContain('Je li?')
    expect(within(card).getByRole('list', { name: 'Poglavlja plana' }).textContent).toContain('oko 4 str. (1200 riječi)')
    fireEvent.click(within(card).getByRole('button', { name: 'Promijeni plan' }))
    const apply = within(card).getByRole('button', { name: 'Primijeni i ponovno planiraj' }) as HTMLButtonElement
    expect(apply.disabled).toBe(true)
    fireEvent.change(within(card).getByLabelText('Što želiš promijeniti u planu?'), { target: { value: 'Dodaj metodologiju' } })
    fireEvent.click(apply)
    expect(onRevisePlan).toHaveBeenCalledWith('Dodaj metodologiju')
  })

  it('hides "Promijeni plan" while the plan streams and once chapters have started', () => {
    const streaming = base([{ type: 'start_task', taskId: 'plan' }, { type: 'set_plan', plan, streaming: true }])
    const { rerender } = render(<LiveWritingStudio session={streaming} onRevisePlan={() => {}} />)
    expect(screen.getByRole('region', { name: 'Plan rada' }).getAttribute('aria-busy')).toBe('true')
    expect(screen.queryByRole('button', { name: 'Promijeni plan' })).toBeNull()
    const started = base([{ type: 'start_task', taskId: 'plan' }, { type: 'set_plan', plan, streaming: false }, { type: 'complete_task', taskId: 'plan' }, { type: 'start_task', taskId: 'c1' }])
    rerender(<LiveWritingStudio session={started} onRevisePlan={() => {}} />)
    expect(screen.queryByRole('button', { name: 'Promijeni plan' })).toBeNull()
  })

  it('shows the final review by severity with the Lekta call to action, and never offers resume after a policy block', () => {
    const audit = base([{ type: 'set_audit', audit: { status: 'done', summary: 'Teza stoji.', findings: [{ severity: 'kriticno', place: 'Analiza', quote: 'x', note: 'Nema izvora.', fix: 'treba_autora' }, { severity: 'sitno', place: '', quote: '', note: 'Ponavljanje.', fix: 'mehanicki' }] } }])
    const { unmount } = render(<LiveWritingStudio session={audit} lektaHref="https://lekta.example/?p=1" />)
    const card = screen.getByRole('region', { name: 'Završni pregled' })
    expect(card.textContent).toContain('Kritično (1)')
    expect(card.textContent).toContain('Sitno (1)')
    expect(card.textContent).toContain('samo Lekta')
    expect((within(card).getByRole('link', { name: 'Provjeri formu u Lekti' }) as HTMLAnchorElement).href).toBe('https://lekta.example/?p=1')
    unmount()
    const blocked = base([{ type: 'start_task', taskId: 'c1' }, { type: 'fail_task', taskId: 'c1', message: 'AI politika ustanove ne dopušta tekst.', kind: 'policy' }])
    render(<LiveWritingStudio session={blocked} onResume={() => {}} />)
    expect(screen.getByRole('alert').textContent).toContain('Fakultet ne dopušta AI tekst')
    expect(screen.queryByRole('button', { name: 'Nastavi pisanje' })).toBeNull()
  })
})
