// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { resetProfileHintCache } from '../../../../lib/academic/profile-hint-client'
import { createLiveSession, liveReducer, type LiveAction, type LiveSession } from '../../../../lib/manuscript/live-writing'
import { appendPlainText, createManuscript, documentText } from '../../../../lib/manuscript/model'
import type { ManuscriptV1 } from '../../../../lib/manuscript/types'
import { recordManuscriptVersion } from '../../../../lib/manuscript/versions-history'
import { LiveWritingStudio, type LiveWritingStudioProps } from './live-writing-studio'

// jsdom nema raspored: ProseMirror pri pomicanju do pokazivača traži okvire raspona.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList
Range.prototype.getBoundingClientRect = () => new DOMRect()
if (!('getClientRects' in Text.prototype)) Object.assign(Text.prototype, { getClientRects: () => [] })

afterEach(() => { cleanup(); vi.unstubAllGlobals(); resetProfileHintCache(); window.localStorage.clear() })

const actions: LiveAction[] = [
  { type: 'init', source: 'chat', tasks: [{ id: 'c1', kind: 'chapter', title: '1. Uvod', status: 'pending', sectionId: 's0' }, { id: 'c2', kind: 'chapter', title: '2. Razrada', status: 'pending', sectionId: 's1' }] },
  { type: 'start_task', taskId: 'c1' }, { type: 'append_text', taskId: 'c1', delta: 'Uvodna tvrdnja (Horvat, 2021, str. 14).\n\nDruga rečenica uvoda.' }, { type: 'finish_chapter', taskId: 'c1' },
  { type: 'start_task', taskId: 'c2' }, { type: 'append_text', taskId: 'c2', delta: 'Razrada teme.' }, { type: 'finish_chapter', taskId: 'c2' },
  { type: 'finish' },
]
const session = (extra: LiveAction[] = []): LiveSession => [...actions, ...extra].reduce(liveReducer, createLiveSession())
function manuscript(meta: ManuscriptV1['meta'] = {}): ManuscriptV1 {
  const base = createManuscript({ projectId: 'p', title: 'Rad na daljinu', workType: 's' })
  return { ...base, meta, sections: base.sections.map((section, index) => ({ ...section, id: `s${index}` })), sources: [{ id: 'h', title: 'Rad od kuće', authors: 'Horvat, Ivan', year: '2021', verified: true, abstract: 'Sažetak o radu od kuće.' }] }
}
const mount = (props: Partial<LiveWritingStudioProps> = {}) => render(<LiveWritingStudio session={session()} variant="overlay" manuscript={manuscript()} signedIn onEdit={() => {}} {...props} />)
const openTab = async (name: string) => {
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: /^Pregled rada/ }))
  if (name !== 'Sadržaj') await user.click(screen.getByRole('tab', { name }))
  return within(screen.getByRole('tabpanel'))
}

describe('Pregled rada', () => {
  it('finds text in the written work and says when there is no match', async () => {
    const panel = await openTabWith()
    fireEvent.change(panel.getByRole('searchbox', { name: 'Traži u radu' }), { target: { value: 'druga REČ' } })
    expect(within(panel.getByRole('list', { name: 'Rezultati traženja' })).getAllByRole('button')).toHaveLength(1)
    expect(panel.getByText('Druga reč').tagName).toBe('MARK')
    fireEvent.change(panel.getByRole('searchbox', { name: 'Traži u radu' }), { target: { value: 'nepostojeće' } })
    expect(panel.getByRole('status').textContent).toContain('Nema rezultata')
  })
  const openTabWith = async () => { mount(); return openTab('Sadržaj') }

  it('opens the cited source from the text and shows only what the project holds about it', async () => {
    mount()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Izvor: Horvat, 2021, str. 14' }))
    const panel = within(screen.getByRole('tabpanel'))
    expect(panel.getByRole('heading', { name: 'Rad od kuće' })).toBeTruthy()
    expect(panel.getByText('Sažetak o radu od kuće.')).toBeTruthy()
    expect(panel.getByText(/ne odlomak iz punog teksta/)).toBeTruthy()
    cleanup()
    // Negativna kontrola: citat bez izvora na popisu nije gumb.
    mount({ manuscript: { ...manuscript(), sources: [] } })
    expect(screen.queryByRole('button', { name: /^Izvor:/ })).toBeNull()
  })

  it('takes the look from the faculty profile, and says plainly when there is none', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ profiles: [{ id: 'fet', label: 'FET, seminarski', status: 'verified', font: 'Arial', size: 11, spacing: 1.5, margins: { top: 2, right: 2, bottom: 2, left: 3 } }], units: [] }), { status: 200 })))
    const { container } = mount({ manuscript: manuscript({ profileId: 'fet' }) })
    await waitFor(() => expect((container.querySelector('.lws') as HTMLElement).style.getPropertyValue('--doc-font')).toContain('Katedra Arial'))
    const panel = await openTab('Izgled')
    expect(panel.getByText('Arial')).toBeTruthy()
    expect(panel.getByText(/lijevo 3 cm/)).toBeTruthy()
    expect(panel.queryByText(/nije odabran/)).toBeNull()
    cleanup()
    const bare = mount()
    expect((bare.container.querySelector('.lws') as HTMLElement).style.getPropertyValue('--doc-font')).toContain('Katedra Times')
    expect((await openTab('Izgled')).getByText(/profil fakulteta nije odabran/).textContent).toContain('Odaberi fakultet')
  })

  it('lists no repairs without a record of one, and restores a version only after confirmation', async () => {
    const onRestoreVersion = vi.fn()
    const base = manuscript()
    recordManuscriptVersion(window.localStorage, { ...base, sections: base.sections.map((section, index) => index ? section : { ...section, content: appendPlainText(section.content, 'Stari uvod.') }) }, { reason: 'manual', label: 'Prije izmjena' })
    mount({ manuscript: base, onRestoreVersion })
    const user = userEvent.setup()
    const panel = await openTab('Provjera')
    expect(panel.queryByRole('region', { name: 'Popravljeno bez tebe' })).toBeNull()
    await user.click(await panel.findByRole('button', { name: 'Vrati verziju: Prije izmjena' }))
    expect(onRestoreVersion).not.toHaveBeenCalled()
    await user.click(panel.getByRole('button', { name: 'Potvrdi' }))
    expect(onRestoreVersion).toHaveBeenCalledTimes(1)
  })

  it('closes on Escape without closing the studio', async () => {
    const onClose = vi.fn()
    mount({ onClose })
    await openTab('Sadržaj')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('Cijeli rad', () => {
  const openWhole = async (props: Partial<LiveWritingStudioProps> = {}) => {
    mount(props)
    await userEvent.setup().click(screen.getAllByRole('button', { name: 'Otvori cijeli rad' })[0])
    return screen.findByRole('dialog', { name: 'Cijeli rad' })
  }

  it('shows the same page count on the finish card as the pages themselves', async () => {
    mount()
    const card = within(screen.getByRole('region', { name: 'Rad je napisan' }))
    const shownCount = Number((await card.findByText(/^stranic[ae]$/)).previousElementSibling?.textContent)
    fireEvent.click(card.getByRole('button', { name: 'Otvori cijeli rad' }))
    const dialog = await screen.findByRole('dialog', { name: 'Cijeli rad' })
    expect(shownCount).toBeGreaterThan(1)
    expect(within(dialog).getAllByRole('region', { name: /^Stranica \d+$/ })).toHaveLength(shownCount)
  })

  it('shows pages with proposals marked, and accepts a proposal from there', async () => {
    const onAccept = vi.fn()
    const dialog = await openWhole({ onAccept })
    const pages = within(within(dialog).getByLabelText('Stranice rada'))
    expect(pages.getByText('Razrada teme.')).toBeTruthy()
    expect(pages.getAllByText('Prijedlog, još nije u rukopisu')).toHaveLength(2)
    fireEvent.click(pages.getAllByRole('button', { name: 'Prihvati' })[1])
    expect(onAccept).toHaveBeenCalledWith('c2')
  })

  it('opens the tapped paragraph in the editor; generated parts stay read-only', async () => {
    const onEditSection = vi.fn()
    const accepted = manuscript()
    accepted.sections[0] = { ...accepted.sections[0], content: appendPlainText(accepted.sections[0].content, 'Prihvaćeni uvod.') }
    const dialog = await openWhole({ manuscript: accepted, session: session([{ type: 'accept', taskId: 'c1' }]), onEditSection })
    const pages = within(within(dialog).getByLabelText('Stranice rada'))
    fireEvent.click(pages.getByText('Rad na daljinu'))
    expect(within(dialog).queryByRole('textbox')).toBeNull()
    expect(within(dialog).getByText(/Naslovnica se slaže iz podataka o radu/)).toBeTruthy()
    fireEvent.click(pages.getByText('Prihvaćeni uvod.'))
    const editor = await within(dialog).findByRole('textbox', { name: /Tekst dijela/ })
    expect(editor.textContent).toBe('Prihvaćeni uvod.')
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Masno' }))
    expect(onEditSection).not.toHaveBeenCalled()
    // Negativna kontrola: prijedlog se uređuje kao tekst, pa bez oblikovanja slova koje bi se pri prihvatu izgubilo.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sljedeći dio' }))
    await waitFor(() => expect(within(dialog).getByRole('textbox', { name: /Tekst dijela/ }).textContent).toBe('Razrada teme.'))
    expect(within(dialog).queryByRole('button', { name: 'Masno' })).toBeNull()
  })

  it('saves an edit of an accepted part to the manuscript when the student leaves the editor', async () => {
    const onEditSection = vi.fn()
    const accepted = manuscript()
    accepted.sections[0] = { ...accepted.sections[0], content: appendPlainText(accepted.sections[0].content, 'Prihvaćeni uvod.') }
    const dialog = await openWhole({ manuscript: accepted, session: session([{ type: 'accept', taskId: 'c1' }]), onEditSection })
    fireEvent.click(within(within(dialog).getByLabelText('Stranice rada')).getByText('Prihvaćeni uvod.'))
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Fusnota' }))
    fireEvent.change(within(dialog).getByLabelText('Tekst fusnote'), { target: { value: 'Nova bilješka.' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Spremi' }))
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Gotovo' }))
    expect(onEditSection).toHaveBeenCalledTimes(1)
    expect(onEditSection.mock.calls[0][0]).toBe('s0')
    expect(documentText(onEditSection.mock.calls[0][1])).toContain('^[Nova bilješka.]')
  })
})

describe('izmjene i naplata', () => {
  it('says the change costs AI budget without inventing a price, and stays off when nothing can change', () => {
    mount({ session: session([{ type: 'accept', taskId: 'c1' }, { type: 'accept', taskId: 'c2' }]) })
    fireEvent.click(screen.getByRole('button', { name: 'Makni karticu' }))
    expect((screen.getByLabelText('Zatraži izmjenu') as HTMLInputElement).disabled).toBe(true)
    cleanup()
    mount()
    fireEvent.click(screen.getByRole('button', { name: 'Makni karticu' }))
    const input = screen.getByLabelText('Zatraži izmjenu') as HTMLInputElement
    expect(input.disabled).toBe(false)
    const hint = document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent ?? ''
    expect(hint).toContain('Troši AI proračun')
    expect(hint).not.toMatch(/\d\s*(%|€)/)
    expect(screen.queryByRole('button', { name: /[Dd]opuni/ })).toBeNull()
  })
})

describe('Popravljeno bez tebe', () => {
  const before = 'Druga rečenica uvoda.'
  const after = 'Druga, uža rečenica uvoda.'
  const text = 'Uvodna tvrdnja (Horvat, 2021, str. 14).\n\n'
  const extra: LiveAction[] = [
    { type: 'start_citation_check', taskId: 'c1', findings: [], uncitedSources: [] }, { type: 'citation_check_done', taskId: 'c1', findings: [] },
    { type: 'source_repair_done', taskId: 'c1', base: text + before, text: text + after, findings: [], uncitedSources: [], log: { calls: 2, searches: 0, open: [], repairs: [{ id: 'popravak-1', action: 'ublazeno', problem: 'bez_izvora', before, after, reason: 'Rečenica je sužena.', model: true }] } },
  ]

  it('pokazuje što je bilo, što je sada i zašto, i nudi povratak', async () => {
    const onUndoRepair = vi.fn()
    mount({ session: session(extra), onUndoRepair })
    const section = within((await openTab('Provjera')).getByRole('region', { name: 'Popravljeno bez tebe' }))
    expect(section.getByText(before)).toBeTruthy()
    expect(section.getByText(after)).toBeTruthy()
    expect(section.getByText(/Rečenica je sužena/)).toBeTruthy()
    fireEvent.click(section.getByRole('button', { name: /^Vrati staro/ }))
    expect(onUndoRepair).toHaveBeenCalledWith('c1', 'popravak-1')
    cleanup()
    // Negativna kontrola: bez zapisa popravka odjeljka nema.
    mount()
    expect((await openTab('Provjera')).queryByRole('region', { name: 'Popravljeno bez tebe' })).toBeNull()
  })

  it('u planu novog izgleda nudi dodavanje podataka', () => {
    const onAddData = vi.fn()
    const plan = { thesis: 'T', question: 'P', perspectives: [], visuals: [], origin: 'ai' as const, chapters: [], research: { kind: 'empirijski' as const, basis: 'anketa' } }
    const waiting = [actions[0], { type: 'set_plan', plan }].reduce((state, action) => liveReducer(state, action as LiveAction), createLiveSession())
    mount({ session: waiting, planAwaitingApproval: true, onApprovePlan: () => true, onChangeResearchKind: () => true, onAddData })
    fireEvent.click(screen.getByRole('button', { name: 'Imam podatke, dodaj ih' }))
    expect(onAddData).toHaveBeenCalled()
  })
})
