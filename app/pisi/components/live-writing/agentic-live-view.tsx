'use client'

import { useEffect, useMemo, useReducer, useRef } from 'react'

import { createLiveSession, isRevealing, liveReducer } from '../../../../lib/manuscript/live-writing'
import type { AgenticTimelineStep } from '../agentic-timeline'
import { buildAgentLiveTasks } from './agent-tasks'
import { LiveWritingStudio } from './live-writing-studio'
import { usePrefersReducedMotion } from './use-reduced-motion'

/** Adapter B: shows a polled agentic run as live tasks and reveals each delivered section progressively. */
export function AgenticLiveView({ steps, results, sections, onHide }: {
  steps: readonly AgenticTimelineStep[]
  results: readonly Record<string, unknown>[]
  sections: ReadonlyArray<{ id: string; title: string }>
  onHide?: () => void
}) {
  const [session, dispatch] = useReducer(liveReducer, undefined, () => createLiveSession('agent'))
  const reduced = usePrefersReducedMotion()
  const synced = useRef(false)
  const mapped = useMemo(() => buildAgentLiveTasks({ steps, results, sections }), [steps, results, sections])

  useEffect(() => {
    dispatch({ type: 'sync_agent', tasks: mapped.tasks, targets: mapped.targets, initial: !synced.current })
    synced.current = true
  }, [mapped])

  const revealing = isRevealing(session)
  useEffect(() => {
    if (!revealing) return
    if (reduced) { dispatch({ type: 'reveal', chars: Number.MAX_SAFE_INTEGER }); return }
    const timer = window.setInterval(() => dispatch({ type: 'reveal', chars: 6 }), 28)
    return () => window.clearInterval(timer)
  }, [revealing, reduced])

  if (session.tasks.length === 0) return null
  return (
    <LiveWritingStudio
      variant="inline"
      session={session}
      heading="Rad uživo"
      subheading="Koraci tijeka i tekst koji stiže"
      decisionsElsewhere
      reducedMotion={reduced}
      onClose={onHide}
      footerNote="Tekst se ovdje samo prikazuje. Prihvaćanje u rukopis i provjera izvora rade se u pregledu rezultata ispod."
    />
  )
}
