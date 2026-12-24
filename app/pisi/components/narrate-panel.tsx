'use client'

import { useState } from 'react'

import { WRITING_TASK_LIMITS } from '../../../lib/manuscript/ai-task-contract'
import { DictationButton } from './dictation-button'
import '../speech.css'

/** Ispričaj poglavlje: prijepis koji student ispravlja, zatim prijedlog kroz postojeći tijek prijedloga. */
export function NarratePanel({ sectionId, sectionTitle, busy, onDraft }: { sectionId: string; sectionTitle: string; busy: boolean; onDraft: (transcript: string) => void }) {
  const [open, setOpen] = useState(false)
  // Prijepis po poglavlju: promjena poglavlja ne briše ono što je student već ispričao.
  const [transcripts, setTranscripts] = useState<Record<string, string>>({})
  const transcript = transcripts[sectionId] ?? ''
  const update = (next: (current: string) => string) => setTranscripts((current) => ({ ...current, [sectionId]: next(current[sectionId] ?? '').slice(0, WRITING_TASK_LIMITS.selectionChars) }))

  return (
    <div className="pis-speech pis-speech-narrate">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>Ispričaj poglavlje</button>
      {open && (
        <section className="pis-speech-panel" aria-label={`Ispričaj poglavlje ${sectionTitle}`}>
          <p className="pis-boundary-note">Ispričaj što želiš reći, ispravi prijepis, a Katedra ga složi u nacrt iz tvojih riječi.</p>
          <DictationButton key={sectionId} onText={(text) => update((current) => (current ? `${current} ${text}` : text))} />
          <label>Prijepis<textarea value={transcript} onChange={(event) => update(() => event.target.value)} placeholder="Govori ili tipkaj." /></label>
          <button type="button" disabled={busy || transcript.trim().length < 40} onClick={() => onDraft(transcript.trim())}>Složi nacrt iz mojih riječi</button>
          <p className="pis-boundary-note">Prijedlog se ne upisuje sam. Prije prihvata pogledaj &quot;Ručno provjeri&quot;.</p>
        </section>
      )}
    </div>
  )
}
