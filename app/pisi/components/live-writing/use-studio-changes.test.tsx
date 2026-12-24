// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createLiveSession, liveReducer } from '../../../../lib/manuscript/live-writing'
import { createManuscript } from '../../../../lib/manuscript/model'

const streamAiTask = vi.hoisted(() => vi.fn())
vi.mock('../../../../lib/manuscript/ai-task-client', () => ({ streamAiTask }))
const saveVersion = vi.hoisted(() => vi.fn())
vi.mock('../../../../lib/manuscript/version-store', () => ({ saveVersion, isVersionSafe: (result: string) => result === 'saved' }))

import { ChatStreamError } from '../../../../lib/manuscript/chat-stream'
import { useStudioChanges } from './use-studio-changes'

function pendingSession() {
  let s = createLiveSession('chat')
  s = liveReducer(s, { type: 'init', source: 'chat', tasks: [{ id: 't1', kind: 'chapter', title: '1. Uvod', status: 'pending', sectionId: 's1' }] })
  s = liveReducer(s, { type: 'start_task', taskId: 't1' })
  s = liveReducer(s, { type: 'set_text', taskId: 't1', text: 'Izvorni prijedlog.' })
  return liveReducer(s, { type: 'finish_chapter', taskId: 't1' })
}

beforeEach(() => { streamAiTask.mockReset(); saveVersion.mockReset().mockResolvedValue('saved') })

describe('useStudioChanges', () => {
  it('keeps the original proposal for revert when the run is cancelled after the first step', async () => {
    const manuscript = createManuscript({ projectId: 'p', workType: 'z' })
    const editChapter = vi.fn()
    const cancelRef: { current: () => void } = { current: () => {} }
    // Student pritisne "Prekini" tek što je prvi korak gotov.
    streamAiTask.mockImplementation(async () => { cancelRef.current(); return 'Kraća verzija.' })
    const { result } = renderHook(() => useStudioChanges({ manuscript, session: pendingSession(), signedIn: true, editChapter, canRevisePlan: false }))
    cancelRef.current = () => result.current.cancel()
    let outcome: { ok: boolean } | undefined
    await act(async () => { outcome = await result.current.apply({ scope: 'chapter', selected: ['shorter', 'formal'], note: '', taskId: 't1' }) })
    expect(outcome?.ok).toBe(false)
    expect(editChapter).toHaveBeenCalledWith('t1', 'Kraća verzija.', [])
    expect(result.current.canRevert('t1')).toBe(true)
    act(() => result.current.revert('t1'))
    expect(editChapter).toHaveBeenLastCalledWith('t1', 'Izvorni prijedlog.')
  })

  it('iskorišten proračun Passa otvara kupnju', async () => {
    const manuscript = createManuscript({ projectId: 'p', workType: 'z' })
    const onNeedPass = vi.fn()
    streamAiTask.mockRejectedValue(new ChatStreamError('Iskorišten je proračun.', 402, 'budget'))
    const { result } = renderHook(() => useStudioChanges({ manuscript, session: pendingSession(), signedIn: true, editChapter: vi.fn(), canRevisePlan: false, onNeedPass }))
    await act(async () => { await result.current.apply({ scope: 'chapter', selected: ['shorter'], note: '', taskId: 't1' }) })
    expect(onNeedPass).toHaveBeenCalledTimes(1)
  })

  it('bez potvrđene verzije ništa se ne mijenja, a drugi pritisak dok se ona sprema ne pokreće drugu izmjenu', async () => {
    const manuscript = createManuscript({ projectId: 'p', workType: 'z' })
    const editChapter = vi.fn()
    streamAiTask.mockResolvedValue('Kraća verzija.')
    const { result } = renderHook(() => useStudioChanges({ manuscript, session: pendingSession(), signedIn: true, editChapter, canRevisePlan: false }))
    const request = { scope: 'chapter' as const, selected: ['shorter' as const], note: '', taskId: 't1' }
    saveVersion.mockResolvedValueOnce('full')
    await act(async () => { expect((await result.current.apply(request)).ok).toBe(false) })
    expect(editChapter).not.toHaveBeenCalled()
    await act(async () => { const both = await Promise.all([result.current.apply(request), result.current.apply(request)]); expect(both.map((outcome) => outcome.ok)).toEqual([true, false]) })
    expect(editChapter).toHaveBeenCalledTimes(1)
  })

  it('popis napomena nakon teksta ide uz poglavlje, ne u tekst prijedloga', async () => {
    const manuscript = createManuscript({ projectId: 'p', workType: 'z' })
    const editChapter = vi.fn()
    streamAiTask.mockResolvedValue('Kraća verzija (Horvat, 2020) [PROVJERI STR.].\n\nRUČNO PROVJERI:\n- [PROVJERI STR.] uz Horvat (2020).')
    const { result } = renderHook(() => useStudioChanges({ manuscript, session: pendingSession(), signedIn: true, editChapter, canRevisePlan: false }))
    await act(async () => { await result.current.apply({ scope: 'chapter', selected: ['shorter'], note: '', taskId: 't1' }) })
    expect(editChapter).toHaveBeenCalledWith('t1', 'Kraća verzija (Horvat, 2020) [PROVJERI STR.].', ['[PROVJERI STR.] uz Horvat (2020).'])
  })
})
