// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createMemoryEvidenceStore } from '../../../../lib/evidence/store'
import { rememberedCheck, writeCheck } from '../../../../lib/manuscript/citation-check-memory'
import type { CitationFinding } from '../../../../lib/manuscript/citation-check'
import { createLiveSession, type LiveSession } from '../../../../lib/manuscript/live-writing'
import { plainTextDocument } from '../../../../lib/manuscript/model'
import type { ManuscriptSectionV1, ManuscriptSourceV1, ManuscriptV1 } from '../../../../lib/manuscript/types'

const evidence = vi.hoisted(() => ({ store: null as unknown }))
vi.mock('../../../../lib/evidence/store', async (original) => ({ ...(await original<typeof import('../../../../lib/evidence/store')>()), createEvidenceStore: () => evidence.store }))

import { ManuscriptEditor } from '../manuscript-editor'
import { useCitationCheckMemory } from './use-citation-check-memory'

const sources: ManuscriptSourceV1[] = [
  { id: 'h', title: 'Stres u upravi', authors: 'Horvat, Ana', year: '2020', urlOrDoi: '10.1234/stres', verified: true },
  { id: 'k', title: 'Plaće', authors: 'Kovač, Ivo', year: '2018', abstract: 'Sažetak o plaćama.', verified: true },
]
const TEXT = 'Stres zaposlenika raste s opterećenjem (Horvat, 2020, str. 12). Druge nalaze donosi Kovač (2018).\n\nOdlomak bez izvora.\n\nTvrdnja s bilješkom.^[Kovač, Plaće, 2018]'
const PASSAGE = 'Istraživanje pokazuje da stres zaposlenika raste s radnim opterećenjem i nejasnim ulogama u organizaciji, osobito u javnoj upravi.'
const section = (text = TEXT): ManuscriptSectionV1 => ({ id: 's1', title: 'Razrada', kind: 'chapter', order: 0, status: 'draft', content: plainTextDocument(text), updatedAt: '' })

let store: ReturnType<typeof createMemoryEvidenceStore>
beforeEach(async () => {
  localStorage.clear()
  store = createMemoryEvidenceStore()
  evidence.store = store
  await store.put('p1', { sourceId: 'h', fileName: 'h.pdf', pageCount: 1, pageKind: 'printed', hints: {}, textChars: 200, ingestedAt: '1', passages: [{ id: 'a', sourceId: 'h', pageLabel: '12', pageKind: 'printed', passage: 1, text: PASSAGE, charStart: 0, charEnd: 200 }] })
  document.elementFromPoint ??= () => null
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect ??= () => new DOMRect()
})
afterEach(cleanup)

async function open(citations: { projectId: string; sources: ManuscriptSourceV1[] } | undefined = { projectId: 'p1', sources }) {
  const onChange = vi.fn()
  const view = render(<ManuscriptEditor section={section()} citations={citations} onChange={onChange} onSelectionChange={vi.fn()} />)
  await waitFor(() => expect(view.container.querySelector('.ProseMirror')).toBeTruthy())
  return { ...view, onChange }
}
/** Klik kroz ProseMirror (mousedown i mouseup bez pomaka). */
let clicks = 0
function click(element: Element) {
  // Dva brza klika na istom mjestu ProseMirror broji kao dvoklik.
  clicks += 20
  const root = element.closest('.ProseMirror') as HTMLElement & { pmViewDesc?: unknown }
  const at = { clientX: clicks % 1000, clientY: 5, button: 0, bubbles: true }
  document.elementFromPoint = () => element
  ;(document as unknown as { caretRangeFromPoint: unknown }).caretRangeFromPoint = () => { const range = document.createRange(); range.setStart(element.firstChild ?? element, 0); return range }
  root.getBoundingClientRect = () => new DOMRect(0, 0, 1000, 100)
  act(() => { fireEvent.mouseDown(element, at); fireEvent.mouseUp(element, at) })
}
const marks = (container: HTMLElement) => [...container.querySelectorAll('.pis-citation')]
const panel = () => screen.queryByRole('region', { name: /Izvor citata/ })

describe('klik na citat', () => {
  it('otvara izvor, odlomak sa stranicom i poveznicu, bez izmjene teksta', async () => {
    const { container, onChange } = await open()
    await waitFor(() => expect(marks(container).map((mark) => mark.textContent)).toEqual(['(Horvat, 2020, str. 12)', 'Kovač (2018)']))
    click(marks(container)[0])
    expect(panel()?.textContent).toContain('Stres u upravi')
    await screen.findByText(PASSAGE)
    expect(screen.getByText('Str. 12, stranica iz citata')).toBeTruthy()
    expect(screen.getByRole('link', { name: /Otvori izvor/ }).getAttribute('href')).toBe('https://doi.org/10.1234/stres')
    expect(panel()?.textContent).toContain('nema ranije provjere')
    // Podudarnost riječi nikad nije ocjena potpore.
    expect(panel()?.textContent).not.toMatch(/Izvor podupire|ne podupire/)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('izvor bez punog teksta to jasno kaže; sažetak nije odlomak', async () => {
    const { container } = await open()
    await waitFor(() => expect(marks(container)).toHaveLength(2))
    click(marks(container)[1])
    await screen.findByText(/nema punog teksta ovog izvora/)
    expect(screen.queryByText('Najbliži odlomci')).toBeNull()
    expect(screen.getByText(/a ne odlomak punog teksta/)).toBeTruthy()
  })

  it('fusnota otvara izvor iz bilješke', async () => {
    const { container } = await open()
    click(container.querySelector('sup.pis-footnote') as Element)
    expect(panel()?.textContent).toContain('Fusnota: Kovač, Plaće, 2018')
    expect(screen.getByRole('heading', { name: 'Plaće' })).toBeTruthy()
  })

  it('negativna kontrola: običan tekst ne otvara ploču, a bez izvora nema oznaka ni gumba', async () => {
    const first = await open()
    await waitFor(() => expect(marks(first.container)).toHaveLength(2))
    click(first.container.querySelectorAll('.ProseMirror p')[1])
    expect(panel()).toBeNull()
    first.unmount()
    const plain = render(<ManuscriptEditor section={section()} onChange={vi.fn()} onSelectionChange={vi.fn()} />)
    await waitFor(() => expect(plain.container.querySelector('.ProseMirror')).toBeTruthy())
    expect(marks(plain.container)).toEqual([])
    expect(screen.queryByRole('button', { name: 'Izvor citata' })).toBeNull()
  })

  it('tipkovnica: gumb premješta fokus na ploču, Escape je zatvara', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Izvor citata' }))
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Izvor citata'))
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
    expect(panel()).toBeNull()
  })

  it('ranija provjera: nalaz modela je označen kao procjena, a rečenica bez nalaza nije potvrđena', async () => {
    const finding: CitationFinding = { id: '1', quote: 'Stres zaposlenika raste s opterećenjem (Horvat, 2020, str. 12).', problem: 'izvor_ne_podupire', note: 'Građa govori o ulogama.', severity: 'vazno', origin: 'ai', located: true, sourceKey: 'I1', relation: 'contextualizes' }
    writeCheck(localStorage, 'p1', 's1', rememberedCheck({ text: TEXT, findings: [finding], sources, at: '2026-12-20T10:00:00Z' }))
    const { container } = await open()
    await waitFor(() => expect(marks(container)).toHaveLength(2))
    click(marks(container)[0])
    expect(panel()?.textContent).toContain('Izvor samo kontekstualizira tvrdnju. Građa govori o ulogama. To je procjena modela, a ne dokaz.')
    click(marks(container)[1])
    expect(panel()?.textContent).toContain('nije prijavila problem s ovom rečenicom. To je procjena modela, a ne dokaz.')
    expect(panel()?.textContent).not.toContain('kontekstualizira')
  })
})

describe('useCitationCheckMemory', () => {
  const manuscript = { projectId: 'p1', title: 'Rad', sources, sections: [section()] } as unknown as ManuscriptV1
  const session = (status: 'done' | 'failed'): LiveSession => ({ ...createLiveSession('chat'), chapters: { c: { taskId: 'c', sectionId: 's1', title: '', text: TEXT, decision: 'pending', citations: { status, findings: [], counts: { total: 0, kriticno: 0, vazno: 0, sitno: 0, markers: 0 }, uncitedSources: [] } } } })
  function Host({ value }: { value: LiveSession }) { useCitationCheckMemory(manuscript, value); return null }

  it('pamti dovršenu provjeru, a neuspjelu ne', () => {
    render(<Host value={session('failed')} />)
    expect(localStorage.length).toBe(0)
    render(<Host value={session('done')} />)
    expect(localStorage.getItem('katedra_citation_checks_v1:p1')).toContain('"s1"')
  })
})
