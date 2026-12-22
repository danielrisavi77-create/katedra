'use client'

import { useEffect, useId, useRef, useState } from 'react'

import './change-dialog.css'
import { CHANGE_OPTIONS, CHANGE_SCOPES, applyLabel, type ChangeKey, type ChangeScope } from './studio-changes'
import type { ChangeOutcome, ChangeProgress, ChangeRequest } from './use-studio-changes'

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export interface ChangeDialogProps {
  /** Poglavlje koje student trenutno gleda; opseg "Poglavlje" djeluje na njega. */
  taskId: string | null
  chapterTitle?: string
  canChangePlan: boolean
  busy: boolean
  progress: ChangeProgress | null
  onApply: (request: ChangeRequest) => Promise<ChangeOutcome>
  onCancel: () => void
  onClose: () => void
}

/** Središnji prozor "Što da promijenim?": opseg kao podcrtane kartice i višestruki izbor s kvadratnim kvačicama. */
export function ChangeDialog({ taskId, chapterTitle, canChangePlan, busy, progress, onApply, onCancel, onClose }: ChangeDialogProps) {
  const [scope, setScope] = useState<ChangeScope>('chapter')
  const [selected, setSelected] = useState<ChangeKey[]>([])
  const [note, setNote] = useState('')
  const [outcome, setOutcome] = useState<ChangeOutcome | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  useEffect(() => { closeRef.current = onClose })
  const busyRef = useRef(busy)
  useEffect(() => { busyRef.current = busy })
  const titleId = useId()
  const noteId = useId()
  const count = selected.length + (note.trim() ? 1 : 0)

  // Prozor je modalan: Escape i Tab ostaju unutar njega, a studio ispod (s vlastitim hvatanjem fokusa) ih ne vidi.
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    rootRef.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation()
        if (!busyRef.current) closeRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const items = Array.from(rootRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) || [])
      if (!items.length) return
      event.stopPropagation()
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (!rootRef.current?.contains(active)) { event.preventDefault(); first.focus() }
      else if (event.shiftKey && active === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => { document.removeEventListener('keydown', onKeyDown, true); previous?.focus() }
  }, [])

  const toggle = (key: ChangeKey) => setSelected((current) => current.includes(key) ? current.filter((item) => item !== key) : [...current, key])

  const submit = async () => {
    if (busy || count === 0) return
    setOutcome(null)
    const result = await onApply({ scope, selected, note, taskId })
    setOutcome(result)
    if (result.ok) { setSelected([]); setNote('') }
  }

  const scopeHint = scope === 'chapter' ? (chapterTitle ? `Djeluje na: ${chapterTitle}` : 'Djeluje na poglavlje koje gledaš.') : scope === 'work' ? 'Djeluje na sva poglavlja koja još čekaju tvoju odluku.' : canChangePlan ? 'Plan se ponovno izrađuje prije pisanja.' : 'Plan se može mijenjati samo dok se plan piše, prije prvog poglavlja.'

  return (
    <div className="pis-mc-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
      <div ref={rootRef} className="pis-mc" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="pis-mc-head">
          <h2 id={titleId}>Što da promijenim?</h2>
          <button type="button" className="pis-m-link" onClick={onClose} disabled={busy}>Zatvori</button>
        </div>

        <div className="pis-mc-tabs" role="radiogroup" aria-label="Opseg izmjene">
          {CHANGE_SCOPES.map((item) => (
            <button key={item.key} type="button" role="radio" aria-checked={scope === item.key} className={scope === item.key ? 'is-on' : ''} onClick={() => setScope(item.key)}>{item.label}</button>
          ))}
        </div>
        <p className="pis-mc-scope">{scopeHint}</p>

        <ul className="pis-mc-options" aria-label="Izmjene">
          {CHANGE_OPTIONS.map((option) => (
            <li key={option.key}>
              <label>
                <input type="checkbox" checked={selected.includes(option.key)} onChange={() => toggle(option.key)} />
                <span className="pis-mc-box" aria-hidden="true"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="square"><path d="M4 12l5 5L20 6" /></svg></span>
                <span className="pis-mc-name">{option.label}</span>
                {option.hint && <span className="pis-mc-hint">{option.hint}</span>}
              </label>
            </li>
          ))}
        </ul>

        <label htmlFor={noteId} className="pis-mp-label pis-mc-note-label">Nešto drugo</label>
        <input id={noteId} className="pis-mc-note" value={note} maxLength={500} placeholder="npr. više Ferrere, manje Eurobarometra" onChange={(event) => setNote(event.target.value)} />

        {busy && progress && <p className="pis-mc-status" role="status">Primjenjujem {progress.step} od {progress.steps}: {progress.chapter}…</p>}
        {outcome && !busy && <p className="pis-mc-status" role={outcome.ok ? 'status' : 'alert'} data-ok={outcome.ok || undefined}>{outcome.message}</p>}

        {busy
          ? <button type="button" className="pis-m-ghost pis-mc-cancel" onClick={onCancel}>Prekini</button>
          : <button type="button" className="pis-mc-btn" disabled={count === 0} onClick={() => void submit()}>{applyLabel(count)}</button>}
        <p className="pis-mc-foot">Prethodna verzija se sprema. Izmjene su prijedlog dok ih ne prihvatiš.</p>
      </div>
    </div>
  )
}
