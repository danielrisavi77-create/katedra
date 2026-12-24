'use client'

import { useEffect, useRef, useState } from 'react'

import type { DefenseQuestion } from '../../../lib/defense/defense-pack'
import { answersRequest, checkDefenseDraft, SPEECH_MINUTES, speechRequest, type DefenseRequest, type DraftCheck } from '../../../lib/defense/defense-script'
import { streamAiTask } from '../../../lib/manuscript/ai-task-client'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'
import './paper-review-panel.css'

interface Draft { kind: 'govor' | 'odgovori'; text: string; trimmed: string[]; check?: DraftCheck }

/** Govor od 5 do 10 minuta i odgovori na vjerojatna pitanja (lib/defense/defense-script): nacrt na zahtjev, u proračunu Katedre. */
export function DefenseScriptPanel({ manuscript, questions, stream = streamAiTask }: { manuscript: ManuscriptV1; questions: readonly DefenseQuestion[]; stream?: typeof streamAiTask }) {
  const [minutes, setMinutes] = useState(7)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const controller = useRef<AbortController | null>(null)

  useEffect(() => () => { controller.current?.abort() }, [])

  const write = async (kind: Draft['kind'], request: DefenseRequest) => {
    const own = new AbortController()
    controller.current?.abort()
    controller.current = own
    setBusy(true); setError('')
    setDraft({ kind, text: '', trimmed: request.trimmed })
    try {
      // Popis literature ovdje nije potreban, a zauzimao bi mjesto tekstu rada.
      const text = await stream({ manuscript: { ...manuscript, sources: [] }, task: request.task, ledger: 'defense', context: { materials: request.materials }, signal: own.signal, onText: (value) => { if (controller.current === own) setDraft({ kind, text: value, trimmed: request.trimmed }) } })
      if (controller.current === own) setDraft({ kind, text, trimmed: request.trimmed, check: checkDefenseDraft(manuscript, text) })
    } catch (failure) {
      if (!own.signal.aborted) setError(failure instanceof Error ? failure.message : 'Nacrt nije uspio.')
    } finally {
      if (controller.current === own) setBusy(false)
    }
  }

  const download = () => {
    if (!draft) return
    const url = URL.createObjectURL(new Blob([draft.text], { type: 'text/markdown;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `obrana-${draft.kind}.md`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }

  const check = draft?.check

  return (
    <div className="pis-review" data-defense-script>
      <h4>Govor i odgovori</h4>
      <p>Katedra piše nacrt iz teksta rada. Troši AI proračun kao i druga pomoć u pisanju. Nacrt pročitaj i prepravi svojim riječima.</p>
      <label>Trajanje govora <select value={minutes} onChange={(event) => setMinutes(Number(event.target.value))}>{SPEECH_MINUTES.map((value) => <option key={value} value={value}>{value} minuta</option>)}</select></label>
      <div className="pis-inline-actions">
        <button type="button" disabled={busy} onClick={() => void write('govor', speechRequest(manuscript, minutes))}>Napiši nacrt govora</button>
        <button type="button" disabled={busy || !questions.length} onClick={() => void write('odgovori', answersRequest(manuscript, questions))}>Napiši odgovore na pitanja</button>
      </div>
      {busy && <p role="status">Pišem nacrt…</p>}
      {error && <p role="alert">{error}</p>}
      {draft?.text && <div className="pis-speech-feedback" aria-busy={busy}><p style={{ whiteSpace: 'pre-wrap' }}>{draft.text}</p></div>}
      {check && draft && (
        <>
          <p>{draft.kind === 'govor' ? `Riječi: ${check.words}, oko ${check.minutes.toLocaleString('hr-HR')} minuta pri 110 riječi u minuti.` : `Riječi: ${check.words}.`}</p>
          {draft.trimmed.length > 0 && <p>Rad je dulji od onoga što stane u jedan zahtjev, pa su ova poglavlja poslana skraćena: {draft.trimmed.join('; ')}. Provjeri da u nacrtu ne nedostaje nešto iz sredine.</p>}
          {check.unknownNumbers.length > 0 && <p role="alert">Brojke kojih u radu nema: {check.unknownNumbers.join(', ')}. Ne izgovaraj ih dok ne provjeriš.</p>}
          {check.unknownPlaces.length > 0 && <p role="alert">Navedena mjesta kojih u radu nema: {check.unknownPlaces.join('; ')}.</p>}
          {check.withoutPlace > 0 && <p>Dijelova bez navedenog mjesta u radu: {check.withoutPlace}.</p>}
          {check.places.length > 0 && (
            <ul className="pis-tool-list">
              {check.places.map((item, index) => <li key={index}><div><b>{item.about}</b><small>{item.place}: {item.quote ? `„${item.quote}”` : 'nema bliske rečenice u tom poglavlju, provjeri ručno.'}</small></div></li>)}
            </ul>
          )}
          <p className="pis-boundary-note">Provjera uspoređuje samo brojke i mjesta. Ne potvrđuje da nacrt vjerno prenosi rad.</p>
          <button type="button" onClick={download}>Preuzmi nacrt (.md)</button>
        </>
      )}
    </div>
  )
}
