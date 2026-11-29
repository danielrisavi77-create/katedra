'use client'

import { useEffect, useMemo, useState } from 'react'

import { buildDeadlineIcs, computeReminders, pickVisibleReminder, type ReminderMilestone } from '../../../lib/project/deadline-reminders'

const STORAGE_PREFIX = 'katedra.deadline-reminders.v1.'

function readDismissed(key: string): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(key) || '[]')
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

export function DeadlineReminder({ projectId, title, deadline, milestones, now }: { projectId: string; title: string; deadline?: string; milestones?: readonly ReminderMilestone[]; now?: Date }) {
  const storageKey = STORAGE_PREFIX + projectId
  const [dismissed, setDismissed] = useState<string[] | null>(null)
  const [clock, setClock] = useState<Date | null>(now ?? null)

  // Čitanje localStorage tek nakon montiranja (SSR-siguran hidratacijski prolaz).
  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect */
    setDismissed(readDismissed(storageKey))
    if (!now) setClock(new Date())
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [storageKey, now])

  // Bez zadanog `now`: sat se osvježava u lokalnoj ponoći te pri povratku na karticu/fokus,
  // pa odbrojavanje i prag napreduju bez ponovnog montiranja.
  useEffect(() => {
    if (now) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = () => {
      setClock(new Date())
      schedule()
    }
    const schedule = () => {
      if (timer !== undefined) clearTimeout(timer)
      const current = new Date()
      const nextMidnight = new Date(current.getFullYear(), current.getMonth(), current.getDate() + 1)
      timer = setTimeout(refresh, Math.max(1000, nextMidnight.getTime() - current.getTime() + 1000))
    }
    const onVisibility = () => { if (document.visibilityState === 'visible') refresh() }
    schedule()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', refresh)
    return () => {
      if (timer !== undefined) clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', refresh)
    }
  }, [now])

  const reminders = useMemo(() => (clock ? computeReminders({ deadline, milestones, now: clock }) : []), [clock, deadline, milestones])
  if (!clock || !dismissed) return null
  const visible = pickVisibleReminder(reminders, dismissed)
  if (!visible) return null

  function dismiss() {
    if (!visible) return
    const next = [...(dismissed ?? []), visible.key]
    setDismissed(next)
    try { window.localStorage.setItem(storageKey, JSON.stringify(next)) } catch { /* privatni način: odbacivanje vrijedi do zatvaranja stranice */ }
  }

  function downloadIcs() {
    const ics = deadline && clock ? buildDeadlineIcs({ deadline, title, projectId, now: clock }) : null
    if (!ics) return
    const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'rok-predaje.ics'
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <aside className="pis-deadline-reminder" role="status" aria-label="Podsjetnik na rok" data-threshold={visible.threshold}>
      <div>
        <b>{visible.message}</b>
        <span>Ovo je podsjetnik u aplikaciji: vidiš ga samo kad otvoriš Katedru. Ne šaljemo e-poštu ni obavijesti. Za obavijest u kalendaru preuzmi .ics.</span>
      </div>
      <div className="pis-deadline-reminder-actions">
        {visible.id === 'deadline' && deadline && <button type="button" onClick={downloadIcs}>Preuzmi .ics</button>}
        <button type="button" onClick={dismiss}>Odbaci</button>
      </div>
    </aside>
  )
}
