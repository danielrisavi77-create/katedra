// @vitest-environment jsdom
import 'fake-indexeddb/auto'

import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createManuscript, plainTextDocument } from '../../../lib/manuscript/model'
import { createManuscriptStore } from '../../../lib/manuscript/storage'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'
import { LocalConflictDialog, RecoveredWritingNotice, StorageIssueNotice } from './local-safety'
import { LOCAL_ARCHIVE_FAILED, LocalConflictError, NEWER_VERSION_LOADED, OLD_VERSIONS_REMOVED, useLocalSafety } from './use-local-safety'

const base = createManuscript({ projectId: 'p1', workType: 'z', title: 'Rad' })
const written = (text: string): ManuscriptV1 => ({ ...base, sections: base.sections.map((section, index) => index === 0 ? { ...section, content: plainTextDocument(text) } : section) })
let databases = 0

async function twoTabs({ archive = true, accepts = true } = {}) {
  databases += 1
  const other = createManuscriptStore({ databaseName: `safety-${databases}` })
  const own = createManuscriptStore({ databaseName: `safety-${databases}` })
  await other.save(base)
  await own.load('p1')
  const manuscriptRef = { current: base as ManuscriptV1 | null }
  const replace = vi.fn((next: ManuscriptV1, expected: ManuscriptV1, adopted: () => void) => { if (manuscriptRef.current === expected && accepts) { manuscriptRef.current = next; adopted() } })
  const tab = renderHook(() => useLocalSafety({ storeRef: { current: own }, manuscriptRef, replace, archive: async (value, label) => { if (archive) await own.snapshot(value, label); return archive } }))
  return { other, own, manuscriptRef, replace, tab }
}
const attempt = (job: Promise<void>) => job.then(() => 'spremljeno', (error: unknown) => error)

afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('sigurno spremanje na uređaju', () => {
  it('kartica bez izmjena preuzima noviju verziju i kaže zašto', async () => {
    const { other, replace, tab } = await twoTabs()
    const newer = written('Iz druge kartice.')
    await other.save(newer)
    await act(async () => { expect(await tab.result.current.standing()).toBe('behind') })
    expect(replace).toHaveBeenCalledWith(newer, base, expect.any(Function))
    expect(tab.result.current.notice).toBe(NEWER_VERSION_LOADED)
    expect(tab.result.current.conflict).toBeNull()
  })

  it('tipkanje odmah nakon preuzimanja novije verzije nije sukob; odbijena zamjena jest', async () => {
    const { other, manuscriptRef, tab } = await twoTabs()
    await other.save(written('Iz druge kartice.'))
    await act(async () => { await tab.result.current.standing() })
    manuscriptRef.current = written('Iz druge kartice. I nastavak.')
    await act(async () => { expect(await attempt(tab.result.current.save(manuscriptRef.current as ManuscriptV1))).toBe('spremljeno') })
    expect(tab.result.current.conflict).toBeNull()
    expect(await other.load('p1')).toEqual(written('Iz druge kartice. I nastavak.'))
    // Negativna kontrola: student je tipkao prije zamjene, pa kartica tu verziju nikad nije preuzela.
    const typing = await twoTabs({ accepts: false })
    await typing.other.save(written('Iz druge kartice.'))
    await act(async () => { await typing.tab.result.current.standing() })
    await act(async () => { expect(await attempt(typing.tab.result.current.save(written('Moje.')))).toBeInstanceOf(LocalConflictError) })
    expect(await typing.other.load('p1')).toEqual(written('Iz druge kartice.'))
  })

  it.each([['mine', 'Moje.', 'Iz druge kartice.'], ['other', 'Iz druge kartice.', 'Moje.']] as const)('sukob, izbor %s: izabrana verzija ostaje, druga je u kopijama', async (choice, kept, archived) => {
    const { other, own, manuscriptRef, tab } = await twoTabs()
    await other.save(written('Iz druge kartice.'))
    manuscriptRef.current = written('Moje.')
    await act(async () => { expect(await attempt(tab.result.current.save(manuscriptRef.current as ManuscriptV1))).toBeInstanceOf(LocalConflictError) })
    expect(tab.result.current.conflict).toEqual(written('Iz druge kartice.'))
    const leave = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(leave)
    expect(leave.defaultPrevented).toBe(true)
    await act(async () => { await tab.result.current.resolve(choice) })
    await act(async () => { await tab.result.current.save(manuscriptRef.current as ManuscriptV1) })
    expect(tab.result.current.conflict).toBeNull()
    expect(await other.load('p1')).toEqual(written(kept))
    expect((await own.listSnapshots('p1')).map((entry) => entry.manuscript)).toEqual([written(archived)])
  })

  it('ako se verzija koja gubi ne može sačuvati, ništa se ne prepisuje', async () => {
    const { other, manuscriptRef, replace, tab } = await twoTabs({ archive: false })
    await other.save(written('Iz druge kartice.'))
    manuscriptRef.current = written('Moje.')
    await act(async () => { await attempt(tab.result.current.save(manuscriptRef.current as ManuscriptV1)) })
    await act(async () => { await tab.result.current.resolve('mine') })
    await act(async () => { await tab.result.current.resolve('other') })
    expect(tab.result.current.notice).toBe(LOCAL_ARCHIVE_FAILED)
    expect(tab.result.current.conflict).not.toBeNull()
    expect(replace).not.toHaveBeenCalled()
    expect(await other.load('p1')).toEqual(written('Iz druge kartice.'))
  })

  it('puna pohrana javlja razlog i nestaje nakon uspjelog spremanja', async () => {
    const { manuscriptRef, tab } = await twoTabs()
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('puno', 'QuotaExceededError') })
    await act(async () => { await attempt(tab.result.current.save(written('x'))) })
    expect(tab.result.current.issue).toBe('full')
    put.mockRestore()
    await act(async () => { await tab.result.current.save(manuscriptRef.current as ManuscriptV1) })
    expect(tab.result.current.issue).toBeNull()
    // Negativna kontrola: kad je sve spremljeno, preglednik ne zadržava studenta.
    const leave = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(leave)
    expect(leave.defaultPrevented).toBe(false)
  })

  it('bez pohrane se ne tvrdi da je spremljeno', async () => {
    const tab = renderHook(() => useLocalSafety({ storeRef: { current: null }, manuscriptRef: { current: base }, replace: vi.fn(), archive: async () => true }))
    await act(async () => { expect(await attempt(tab.result.current.save(base))).toBeInstanceOf(Error) })
    expect(tab.result.current.issue).toBe('unavailable')
  })

  it('kad stare verzije ustupe mjesto najnovijem tekstu, student to vidi', async () => {
    const store = { save: async () => ({ status: 'saved' as const, evicted: 2 }), check: async () => ({ status: 'current' as const }), acknowledge: () => undefined }
    const tab = renderHook(() => useLocalSafety({ storeRef: { current: store }, manuscriptRef: { current: base }, replace: vi.fn(), archive: async () => true }))
    await act(async () => { await tab.result.current.save(base) })
    expect(tab.result.current.notice).toBe(OLD_VERSIONS_REMOVED)
    expect(tab.result.current.issue).toBeNull()
  })
})

describe('obavijesti', () => {
  it('neuspjelo spremanje nudi izvoz, a smanjena obavijest ostaje vidljiva', () => {
    const [onExportDocx, onDownload, onRetry] = [vi.fn(), vi.fn(), vi.fn()]
    render(<StorageIssueNotice issue="unavailable" onExportDocx={onExportDocx} onDownload={onDownload} onRetry={onRetry} />)
    expect(screen.getByRole('alert').textContent).toContain('privatnom prozoru')
    fireEvent.click(screen.getByRole('button', { name: 'Preuzmi Word' }))
    fireEvent.click(screen.getByRole('button', { name: 'Preuzmi sigurnosnu kopiju' }))
    fireEvent.click(screen.getByRole('button', { name: 'Pokušaj spremiti' }))
    expect([onExportDocx, onDownload, onRetry].map((fn) => fn.mock.calls.length)).toEqual([1, 1, 1])
    fireEvent.click(screen.getByRole('button', { name: 'Smanji' }))
    expect(screen.getByRole('button', { name: 'Izmjene se ne spremaju' })).toBeTruthy()
  })

  it('vraćeno pisanje kaže što je sačuvano; nastavak se nudi samo kad ga ima', () => {
    const recovered = { written: 3, undecided: 2, interrupted: 1, hasPlan: true, unfinished: true, savedAt: '' }
    const props = { canContinue: true, onContinue: vi.fn(), onOpen: vi.fn(), onDiscard: vi.fn() }
    const view = render(<RecoveredWritingNotice {...props} recovered={recovered} />)
    expect(screen.getByRole('status').textContent).toContain('Sačuvano: plan i 3 poglavlja.')
    expect(screen.getByRole('status').textContent).toContain('Prekinuto usred pisanja: 1 poglavlje')
    fireEvent.click(screen.getByRole('button', { name: 'Nastavi pisanje' }))
    expect(props.onContinue).toHaveBeenCalledTimes(1)
    view.rerender(<RecoveredWritingNotice {...props} recovered={{ ...recovered, unfinished: false }} />)
    expect(screen.queryByRole('button', { name: 'Nastavi pisanje' })).toBeNull()
  })

  it('dijalog sukoba imenuje obje verzije i ne zatvara se bez izbora', () => {
    const onResolve = vi.fn()
    render(<LocalConflictDialog stored={base} mine={base} notice="" onResolve={onResolve} onDownload={vi.fn()} />)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    expect(onResolve).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Učitaj verziju iz druge kartice' }))
    expect(onResolve).toHaveBeenCalledWith('other')
  })
})
