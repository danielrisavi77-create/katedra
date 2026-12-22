'use client'

import { useId, useState } from 'react'

import { StudioIcon } from './studio-icons'
import type { ChangeOutcome, ChangeProgress } from './use-studio-changes'

export interface StudioComposerProps {
  /** Na što zahtjev djeluje; null kad još nema čega mijenjati. */
  target: string | null
  busy: boolean
  progress: ChangeProgress | null
  onSend: (text: string) => Promise<ChangeOutcome>
  onCancel: () => void
}

/** Zahtjev studenta vlastitim riječima: mijenja poglavlje koje čeka odluku (ili plan prije pisanja). Rezultat je prijedlog. */
export function StudioComposer({ target, busy, progress, onSend, onCancel }: StudioComposerProps) {
  const [text, setText] = useState('')
  const hintId = useId()
  const send = async () => {
    const value = text.trim()
    if (!value || !target || busy) return
    const outcome = await onSend(value)
    if (outcome.ok) setText('')
  }
  return (
    <form className="lws-composer" onSubmit={(event) => { event.preventDefault(); void send() }}>
      <div>
        <input value={text} maxLength={500} disabled={!target || busy} aria-label="Zatraži izmjenu" aria-describedby={hintId} placeholder={target ? 'Zatraži izmjenu' : 'Izmjene kad nešto bude napisano'} onChange={(event) => setText(event.target.value)} />
        {busy
          ? <button type="button" className="lws-round is-primary" aria-label="Prekini izmjenu" onClick={onCancel}><StudioIcon name="close" /></button>
          : <button type="submit" className="lws-round is-primary" aria-label="Pošalji zahtjev" disabled={!target || !text.trim()}><StudioIcon name="send" /></button>}
      </div>
      <p id={hintId} className="lws-composer-hint">{busy && progress ? `Mijenjam ${progress.chapter} (${progress.step} od ${progress.steps})…` : target ? `Djeluje na: ${target}. AI izmjena troši proračun paketa; vlastito uređivanje je besplatno.` : 'Vlastito uređivanje je uvijek besplatno.'}</p>
    </form>
  )
}
