'use client'

import { useCallback, useEffect, useMemo, useRef } from 'react'

import { getBrowserStorage } from '../../../lib/manuscript/browser-storage'
import { createOriginRecorder, type OriginRecorder, type OriginTask } from '../../../lib/manuscript/origin-log'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'

const SAVE_DELAY_MS = 1500

/** Bilježi podrijetlo teksta dok student piše. Isključivanje ne postoji: izvještaj inače kaže "nije zabilježeno". */
export function useOriginLog(manuscript: ManuscriptV1 | null, tasks: readonly OriginTask[], ready: boolean) {
  const recorderRef = useRef<{ projectId: string; recorder: OriginRecorder } | null>(null)
  const projectId = manuscript?.projectId

  const recorder = useCallback((): OriginRecorder | null => {
    if (!projectId) return null
    if (recorderRef.current?.projectId !== projectId) recorderRef.current = { projectId, recorder: createOriginRecorder(getBrowserStorage, projectId) }
    return recorderRef.current.recorder
  }, [projectId])

  useEffect(() => {
    if (!ready || !manuscript) return
    const current = recorder()
    if (!current) return
    current.observe(manuscript, tasks)
    const timer = setTimeout(() => current.save(), SAVE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [manuscript, ready, recorder, tasks])

  useEffect(() => {
    const flush = () => { recorderRef.current?.recorder.save() }
    window.addEventListener('pagehide', flush)
    return () => { window.removeEventListener('pagehide', flush); flush() }
  }, [])

  return useMemo(() => ({
    accept: (section: { id: string; title: string } | undefined, text: string, action: string) => { if (section) recorder()?.accept(section, text, action) },
    offer: (text: string) => recorder()?.offer(text),
    expectExternal: () => recorder()?.expectExternal(),
    read: () => { const current = recorder(); current?.save(); return current?.state() ?? null },
  }), [recorder])
}
