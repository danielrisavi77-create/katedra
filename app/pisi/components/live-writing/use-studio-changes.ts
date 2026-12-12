'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import { createAiLedgerAttempt } from '../../../../lib/manuscript/ai-ledger'
import { streamAiTask } from '../../../../lib/manuscript/ai-task-client'
import { getBrowserStorage } from '../../../../lib/manuscript/browser-storage'
import { ChatStreamError } from '../../../../lib/manuscript/chat-stream'
import { isChapterTask, type LiveSession } from '../../../../lib/manuscript/live-writing'
import { plainTextDocument } from '../../../../lib/manuscript/model'
import { isRestoreSnapshotSafe, recordManuscriptVersion } from '../../../../lib/manuscript/versions-history'
import type { ManuscriptV1 } from '../../../../lib/manuscript/types'
import { splitAnswerNotes } from '../../../../lib/academic/answer-notes'
import { planChangeRequest, planChangeSteps, type ChangeKey, type ChangeScope } from './studio-changes'

export interface ChangeRequest {
  scope: ChangeScope
  selected: ChangeKey[]
  note: string
  /** Poglavlje koje student gleda (opseg "Poglavlje"). */
  taskId: string | null
}

export interface ChangeOutcome { ok: boolean; message: string }
export interface ChangeProgress { step: number; steps: number; chapter: string }

export interface StudioChangesOptions {
  manuscript: ManuscriptV1
  session: LiveSession
  signedIn: boolean
  /** Zamjenjuje tekst poglavlja koje još čeka odluku (prijedlog); ništa ne ulazi u rukopis. */
  editChapter: (taskId: string, text: string, notes?: string[]) => void
  revisePlan?: (request: string) => void
  /** Plan se smije mijenjati samo dok se piše plan, prije prvog poglavlja. */
  canRevisePlan: boolean
  onNeedPass?: () => void
}

/**
 * "Promijeni": odabrane izmjene primjenjuju se redom, svaka kao novi prijedlog nad prethodnim.
 * Prije prvog koraka sprema se verzija rukopisa, a prethodni tekst svakog poglavlja čuva se za povrat.
 * Tekst ostaje prijedlog dok ga student ne prihvati; poglavlja koja su već u rukopisu ovdje se ne mijenjaju.
 */
export function useStudioChanges(options: StudioChangesOptions) {
  const optionsRef = useRef(options)
  useEffect(() => { optionsRef.current = options })
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<ChangeProgress | null>(null)
  const [previous, setPrevious] = useState<Record<string, string[]>>({})
  const controllerRef = useRef<AbortController | null>(null)
  useEffect(() => () => { controllerRef.current?.abort() }, [])

  const apply = useCallback(async (request: ChangeRequest): Promise<ChangeOutcome> => {
    const { manuscript, session, signedIn, editChapter, revisePlan, canRevisePlan, onNeedPass } = optionsRef.current
    if (controllerRef.current) return { ok: false, message: 'Izmjena je već u tijeku.' }
    if (!signedIn) return { ok: false, message: 'Prijavi se kako bi Katedra mogla pripremiti izmjene.' }

    if (request.scope === 'plan') {
      const text = planChangeRequest(request.selected, request.note)
      if (!text) return { ok: false, message: 'Odaberi izmjenu ili napiši što želiš.' }
      if (!revisePlan || !canRevisePlan) return { ok: false, message: 'Plan se može mijenjati samo dok se plan piše, prije prvog poglavlja.' }
      revisePlan(text)
      return { ok: true, message: 'Plan se ponovno izrađuje.' }
    }

    const steps = planChangeSteps(request.selected, request.note)
    if (steps.length === 0) return { ok: false, message: 'Odaberi izmjenu ili napiši što želiš.' }

    const chapterTasks = session.tasks.filter(isChapterTask)
    const wanted = request.scope === 'chapter' ? chapterTasks.filter((task) => task.id === request.taskId) : chapterTasks
    const changeable = wanted.filter((task) => {
      const chapter = session.chapters[task.id]
      return chapter && chapter.decision === 'pending' && chapter.text.trim() && task.status !== 'running'
    })
    const skippedAccepted = wanted.filter((task) => session.chapters[task.id]?.decision === 'accepted').length
    if (changeable.length === 0) {
      return { ok: false, message: skippedAccepted ? 'Poglavlje je već u rukopisu. Uredi ga u uredniku.' : 'Nema poglavlja koje se može promijeniti. Pričekaj da se tekst napiše.' }
    }

    // Verzija rukopisa prije prve izmjene; bez nje ništa ne mijenjamo.
    const safety = recordManuscriptVersion(getBrowserStorage(), manuscript, { reason: 'manual', label: 'Prije izmjena (Promijeni)' })
    if (!isRestoreSnapshotSafe(safety)) return { ok: false, message: 'Prethodnu verziju nije moguće spremiti pa izmjene nisu primijenjene.' }

    const controller = new AbortController()
    controllerRef.current = controller
    setBusy(true)
    try {
      let done = 0
      for (const task of changeable) {
        const chapter = session.chapters[task.id]
        let text = chapter.text
        const history = [text]
        const sectionId = chapter.sectionId
        for (const step of steps) {
          if (controller.signal.aborted) {
            if (history.length > 1) setPrevious((current) => ({ ...current, [task.id]: [...(current[task.id] || []), history[0]] }))
            return { ok: false, message: 'Izmjena je prekinuta.' }
          }
          setProgress({ step: done + 1, steps: changeable.length * steps.length, chapter: chapter.title })
          // Isti rukopis, ali s tekstom prijedloga: server dobiva ono što student zaista vidi.
          const working: ManuscriptV1 = { ...manuscript, sections: manuscript.sections.map((section) => section.id === sectionId ? { ...section, content: plainTextDocument(text) } : section) }
          const attempt = createAiLedgerAttempt(getBrowserStorage(), { projectId: manuscript.projectId, proposalId: globalThis.crypto?.randomUUID?.() || `chg-${Date.now().toString(36)}-${done}`, sectionId, action: step.action })
          try {
            const result = await streamAiTask({
              manuscript: working,
              task: { kind: step.kind, sectionId, ...(step.instruction ? { instruction: step.instruction } : {}) },
              signal: controller.signal,
              onResponse: (response) => attempt.setResponseIdentity(response.headers.get('x-katedra-model'), response.headers.get('x-request-id')),
              onText: () => undefined,
            })
            // Popis napomena nakon teksta (RUČNO PROVJERI) ide uz poglavlje, ne u tekst prijedloga.
            const split = splitAnswerNotes(result)
            if (!split.body) throw new Error('Katedra nije vratila tekst. Pokušaj ponovno.')
            attempt.complete()
            text = split.body
            history.push(text)
            editChapter(task.id, text, split.notes)
          } catch (error) {
            attempt.cancel()
            if (error instanceof DOMException && error.name === 'AbortError') {
              // Već primijenjeni koraci ostaju kao prijedlog; izvorni tekst mora ostati dostupan za povrat.
              if (history.length > 1) setPrevious((current) => ({ ...current, [task.id]: [...(current[task.id] || []), history[0]] }))
              return { ok: false, message: 'Izmjena je prekinuta.' }
            }
            attempt.fail()
            if (error instanceof ChatStreamError && error.status === 402 && error.reason !== 'budget') onNeedPass?.()
            // Što je do sada primijenjeno ostaje kao prijedlog; prethodni tekst je spremljen za povrat.
            if (history.length > 1) setPrevious((current) => ({ ...current, [task.id]: [...(current[task.id] || []), history[0]] }))
            return { ok: false, message: error instanceof Error ? error.message : 'Izmjena nije uspjela.' }
          } finally {
            done += 1
          }
        }
        setPrevious((current) => ({ ...current, [task.id]: [...(current[task.id] || []), history[0]] }))
      }
      const extra = skippedAccepted ? ` ${skippedAccepted} ${skippedAccepted === 1 ? 'poglavlje je' : 'poglavlja su'} već u rukopisu i nisu mijenjana.` : ''
      return { ok: true, message: `Izmjene su gotove kao prijedlog. Pročitaj i odluči.${extra}` }
    } finally {
      controllerRef.current = null
      setBusy(false)
      setProgress(null)
    }
  }, [])

  const cancel = useCallback(() => { controllerRef.current?.abort() }, [])

  /** Vraća prethodni tekst poglavlja (prije zadnje izmjene) kao prijedlog. */
  const revert = useCallback((taskId: string) => {
    const stack = previous[taskId]
    if (!stack?.length) return
    const text = stack[stack.length - 1]
    optionsRef.current.editChapter(taskId, text)
    setPrevious((current) => ({ ...current, [taskId]: (current[taskId] || []).slice(0, -1) }))
  }, [previous])

  return { apply, busy, progress, cancel, revert, canRevert: (taskId: string | null) => Boolean(taskId && previous[taskId]?.length) }
}
