'use client'

import { useEffect, useId, useRef, useState } from 'react'

import type { AiCapabilityId } from '../../../../lib/academic-suite/process-facts'
import {
  saveMentorPermission,
  type AcademicPolicyBlock,
  type SaveMentorPermissionResult,
} from '../../../../lib/academic-suite/mentor-permission-client'
import { FocusTrap } from '../focus-trap'
import './mentor-permission-dialog.css'

export const MENTOR_PERMISSION_COPY = {
  title: 'Dopuštenje mentora',
  body: 'Tvoj fakultet ima pravilo o korištenju AI-ja za tekst rada. Ako ti je mentor dopustio korištenje AI-ja, potvrdi to i Katedra će pisati.',
  checkbox: 'Potvrđujem da mi je mentor dopustio korištenje AI alata za pisanje ovog rada.',
  record: 'Potvrda se sprema uz ovaj projekt s datumom potvrde. Ako se pravilo fakulteta promijeni, Katedra će te pitati ponovno.',
  confirm: 'Potvrdi i nastavi',
  cancel: 'Odustani',
} as const

export type MentorPermissionUnlock = {
  /** Server-stamped confirmation time; null when the rule no longer needs a confirmation. */
  at: string | null
  acknowledged: AiCapabilityId[]
}

export type MentorPermissionDialogProps = {
  open: boolean
  projectId: string
  /** Parsed 403 body from /api/chat (parseAcademicPolicyBlock). */
  block: AcademicPolicyBlock | null
  onClose: () => void
  /** Called once the server accepted the confirmation; retry the blocked request here. */
  onUnlocked: (unlock: MentorPermissionUnlock) => void
  /** Injectable for tests; defaults to the real POST /api/projects/ai-ack client. */
  save?: typeof saveMentorPermission
}

export function MentorPermissionDialog(props: MentorPermissionDialogProps) {
  if (!props.open || !props.block?.mentorUnlockable || !props.block.sourceFactId) return null
  // A confirmation belongs to the rule on screen, never to the next one.
  return <OpenMentorPermissionDialog key={`${props.projectId}:${props.block.capability}:${props.block.sourceFactId}`} {...props} block={props.block} factId={props.block.sourceFactId} />
}

function failureMessage(result: Exclude<SaveMentorPermissionResult, { status: 'saved' } | { status: 'not-required' }>): string {
  if (result.status === 'policy-changed') return 'Pravilo fakulteta se u međuvremenu promijenilo. Zatvori ovaj prozor i pokušaj ponovno da vidiš novo pravilo.'
  if (result.status === 'statement-outdated') return 'Tekst potvrde je zastario. Osvježi stranicu i potvrdi ponovno.'
  return result.error || 'Potvrdu trenutno nije moguće spremiti. Pokušaj ponovno.'
}

function OpenMentorPermissionDialog({ projectId, block, factId, onClose, onUnlocked, save = saveMentorPermission }: MentorPermissionDialogProps & { block: AcademicPolicyBlock; factId: string }) {
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const requestRef = useRef<AbortController | null>(null)
  useEffect(() => () => { requestRef.current?.abort() }, [])
  const ids = useId()
  const titleId = `${ids}-title`
  const bodyId = `${ids}-body`

  const submit = async () => {
    if (!confirmed || busy) return
    setBusy(true)
    setError('')
    const controller = new AbortController()
    requestRef.current = controller
    const result = await save({ projectId, capability: block.capability, factId, confirmed: true, signal: controller.signal })
    if (controller.signal.aborted) return
    setBusy(false)
    if (result.status === 'saved') onUnlocked({ at: result.at, acknowledged: result.acknowledged })
    else if (result.status === 'not-required') onUnlocked({ at: null, acknowledged: [] })
    else setError(failureMessage(result))
  }

  return (
    <div className="pis-mentor-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
      <FocusTrap onEscape={() => { if (!busy) onClose() }}>
        <div className="pis-mentor-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={bodyId} tabIndex={-1}>
          <h2 id={titleId}>{MENTOR_PERMISSION_COPY.title}</h2>
          <p id={bodyId} className="pis-mentor-lead">{MENTOR_PERMISSION_COPY.body}</p>
          <label className="pis-mentor-consent">
            <input type="checkbox" checked={confirmed} disabled={busy} onChange={(event) => setConfirmed(event.target.checked)} />
            <span>{MENTOR_PERMISSION_COPY.checkbox}</span>
          </label>
          <p className="pis-mentor-note">{MENTOR_PERMISSION_COPY.record}</p>
          {error && <p className="pis-mentor-error" role="alert">{error}</p>}
          <div className="pis-mentor-actions">
            <button type="button" onClick={onClose} disabled={busy}>{MENTOR_PERMISSION_COPY.cancel}</button>
            <button type="button" className="pis-mentor-primary" disabled={!confirmed || busy} aria-busy={busy || undefined} onClick={() => void submit()}>
              {busy ? 'Spremam…' : MENTOR_PERMISSION_COPY.confirm}
            </button>
          </div>
        </div>
      </FocusTrap>
    </div>
  )
}
