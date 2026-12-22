'use client'

import { type ChangeEvent, type FormEvent, useState } from 'react'

import type { ManuscriptAiAction, ManuscriptMaterialContext } from '../../../lib/manuscript/context'
import type { AiProposalV1 } from '../../../lib/manuscript/types'

const PRIMARY_TYPES: Array<{ id: ManuscriptAiAction; label: string }> = [
  { id: 'question', label: 'Postavi pitanje' },
  { id: 'improve', label: 'Poboljšaj označeno' },
  { id: 'draft', label: 'Napiši nacrt sekcije' },
  { id: 'next', label: 'Predloži sljedeći korak' },
]
const MORE_TYPES: Array<{ id: ManuscriptAiAction; label: string; needsSelection?: boolean }> = [
  { id: 'expand', label: 'Razradi označeno', needsSelection: true },
  { id: 'shorten', label: 'Skrati označeno', needsSelection: true },
  { id: 'review', label: 'Pregledaj logiku i izvore' },
  { id: 'mentor', label: 'Pretvori mentorov komentar u plan' },
  { id: 'coach', label: 'Postavi mi pitanja' },
]

/** Odgovor studentu (savjet, pitanja, recenzija), a ne tekst rada: "Prihvati" bi ga dopisao na kraj poglavlja. */
const ANSWER_ACTIONS: ReadonlySet<string> = new Set<ManuscriptAiAction>(['question', 'next', 'review', 'mentor', 'coach'])

function typeLabel(id: ManuscriptAiAction): string {
  const found = [...PRIMARY_TYPES, ...MORE_TYPES].find((type) => type.id === id)
  return `Vrsta zahtjeva: ${found ? found.label : id}`
}

const MATERIAL_ACCEPT = '.docx,.pdf,.txt,.md,image/*'

export function WritingComposer({
  sectionTitle,
  selectionText,
  proposal,
  proposalNotes,
  busy = false,
  onRun,
  onUpload,
  materials,
  onRemoveUpload,
  onAccept,
  onInsert,
  onReject,
  onEdit,
  onToggleFocus,
  preset,
}: {
  sectionTitle: string
  selectionText?: string
  proposal?: AiProposalV1 | null
  /** Napomene nakon teksta (RUČNO PROVJERI) uz prijedlog; ne ulaze u tekst prijedloga ni u sekciju. */
  proposalNotes?: readonly string[]
  busy?: boolean
  /** Obećanje s `false` znači da zahtjev nije uspio: upisano pitanje se tada vraća u polje. */
  onRun: (action: ManuscriptAiAction, instruction?: string) => void | Promise<boolean | void>
  onUpload?: (file: File) => Promise<{ warnings?: string[] } | void>
  materials?: ManuscriptMaterialContext[]
  onRemoveUpload?: (name: string) => void
  onAccept?: () => void
  onInsert?: () => void
  onReject?: () => void
  onEdit?: (text: string) => void
  onToggleFocus?: () => void
  /** Unaprijed pripremljen zahtjev (npr. mentorova primjedba); novi `id` ga ponovno upisuje. Ne šalje se sam. */
  preset?: { id: number; action: ManuscriptAiAction; text: string } | null
}) {
  const [prompt, setPrompt] = useState('')
  const [requestType, setRequestType] = useState<ManuscriptAiAction>('question')
  const [localAttachments, setLocalAttachments] = useState<string[]>([])
  const [localAttachmentWarnings, setLocalAttachmentWarnings] = useState<Record<string, string[]>>({})
  const [removedAttachments, setRemovedAttachments] = useState<string[]>([])
  const [uploadError, setUploadError] = useState('')
  const [uploading, setUploading] = useState(false)
  // Novi pripremljeni zahtjev upisuje se jednom, pri renderu (bez efekta), pa ga student zatim slobodno uređuje.
  const [presetId, setPresetId] = useState<number | null>(null)
  if (preset && preset.id !== presetId) {
    setPresetId(preset.id)
    setPrompt(preset.text)
    setRequestType(preset.action)
  }
  const effectiveRequestType = !selectionText && (requestType === 'expand' || requestType === 'shorten') ? 'question' : requestType

  const attachments = Array.from(new Set([...(materials || []).map((material) => material.name), ...localAttachments])).filter((name) => !removedAttachments.includes(name))
  const attachmentWarnings = Object.fromEntries([
    ...(materials || []).map((material) => [material.name, material.warnings || []] as const),
    ...Object.entries(localAttachmentWarnings),
  ])

  const answer = Boolean(proposal && ANSWER_ACTIONS.has(proposal.action))

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const instruction = prompt.trim()
    if (!instruction || busy) return
    setPrompt('')
    void Promise.resolve(onRun(effectiveRequestType, instruction)).then((ok) => {
      if (ok === false) setPrompt((current) => current || instruction)
    })
  }

  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || [])
    event.target.value = ''
    if (!files.length || !onUpload) return
    setUploading(true)
    setUploadError('')
    const failed: string[] = []
    try {
      for (const file of files) {
        try {
          const result = await onUpload(file)
          setLocalAttachments((current) => current.includes(file.name) ? current : [...current, file.name])
          setLocalAttachmentWarnings((current) => ({ ...current, [file.name]: result && result.warnings ? result.warnings : [] }))
          setRemovedAttachments((current) => current.filter((name) => name !== file.name))
        } catch {
          failed.push(file.name)
        }
      }
      if (failed.length) {
        setUploadError(`Nije moguće dodati: ${failed.join(', ')}.`)
      }
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="pis-writing-composer-area">
      {selectionText && <blockquote className="pis-selection-preview">{'"'}{selectionText.slice(0, 180)}{selectionText.length > 180 ? '…' : ''}{'"'}</blockquote>}
      <form className="pis-writing-composer" onSubmit={submit}>
        <div className="pis-writing-composer-heading">
          <label htmlFor="pis-writing-prompt">Pitaj Katedru</label>
          <span>Aktivna sekcija: {sectionTitle}</span>
        </div>
        <div className="pis-writing-composer-type" role="group" aria-label="Vrsta zahtjeva">
          {PRIMARY_TYPES.map(({ id, label }) => (
            <button type="button" key={id} aria-pressed={effectiveRequestType === id} className={effectiveRequestType === id ? 'is-active' : ''} onClick={() => setRequestType(id)}>
              {id === 'improve' ? (selectionText ? 'Poboljšaj označeno' : 'Poboljšaj sekciju') : label}
            </button>
          ))}
        </div>
        <details className="pis-writing-composer-more">
          <summary>Više</summary>
          <div className="pis-writing-composer-more-list">
            {MORE_TYPES.map(({ id, label, needsSelection }) => (
              <button type="button" key={id} aria-pressed={effectiveRequestType === id} disabled={needsSelection && !selectionText} className={effectiveRequestType === id ? 'is-active' : ''} onClick={() => setRequestType(id)}>{label}</button>
            ))}
            {onToggleFocus && <button type="button" onClick={onToggleFocus}>Fokus način rada</button>}
          </div>
        </details>
        <p className="pis-writing-composer-current" aria-live="polite">{typeLabel(effectiveRequestType)}</p>
        <textarea id="pis-writing-prompt" aria-label="Pitaj Katedru" value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="Napiši pitanje ili naredbu za ovu sekciju…" />
        <div className="pis-writing-composer-footer">
          <div className="pis-writing-composer-tools">
            {onUpload && <label className="pis-chat-upload" title="Dodaj materijal">
              <span aria-hidden="true">+</span>
              <input type="file" multiple accept={MATERIAL_ACCEPT} aria-label="Dodaj materijal u chat" disabled={uploading} onChange={(event) => void upload(event)} />
            </label>}
            {attachments.length > 0 && <ul className="pis-chat-attachments" aria-label="Dodani materijali">
              {attachments.map((name, index) => <li key={`${name}-${index}`}><span title={name}>{name}</span>{attachmentWarnings[name]?.map((warning) => <small key={warning}>{warning}</small>)}<button type="button" aria-label={`Ukloni materijal ${name}`} onClick={() => { setRemovedAttachments((current) => current.includes(name) ? current : [...current, name]); setLocalAttachments((current) => current.filter((entry) => entry !== name)); setLocalAttachmentWarnings((current) => { const next = { ...current }; delete next[name]; return next }); onRemoveUpload?.(name) }}>×</button></li>)}
            </ul>}
            {uploading && <small>Dodajem materijal…</small>}
          </div>
          <button type="submit" className="is-primary" disabled={busy || !prompt.trim()}>Pošalji</button>
        </div>
        {uploadError && <p className="pis-assistant-error" role="alert">{uploadError}</p>}
      </form>

      {proposal && <section className={`pis-proposal is-${proposal.status}`} aria-live="polite">
        <div className="pis-proposal-label"><span>{answer ? 'Odgovor' : 'Prijedlog'}</span><b>{proposal.status === 'streaming' ? 'Katedra piše…' : proposal.status === 'stale' ? 'Tekst se u međuvremenu promijenio' : answer ? 'Nije dio rada' : 'Čeka tvoju odluku'}</b></div>
        <textarea aria-label="Tekst AI prijedloga" value={proposal.proposedText} onChange={(event) => onEdit?.(event.target.value)} readOnly={proposal.status === 'streaming'} />
        {proposalNotes && proposalNotes.length > 0 && <details className="pis-proposal-notes">
          <summary>Ručno provjeri ({proposalNotes.length})</summary>
          <ul>{proposalNotes.map((note, index) => <li key={`${index}-${note.slice(0, 24)}`}>{note}</li>)}</ul>
        </details>}
        {proposal.status === 'stale' ? <>
          <p className="pis-proposal-warning">Prijedlog više ne odgovara trenutnoj verziji rukopisa. Odbaci ga i pokreni novu provjeru.</p>
          <div className="pis-proposal-actions"><button type="button" onClick={onReject}>Odbaci</button></div>
        </> : proposal.status !== 'streaming' && <div className="pis-proposal-actions">
          {!answer && <button type="button" className="is-primary" onClick={onAccept}>Prihvati</button>}
          <button type="button" onClick={onInsert}>{answer ? 'Umetni u tekst' : 'Umetni ispod'}</button>
          <button type="button" onClick={onReject}>{answer ? 'Zatvori odgovor' : 'Odbaci'}</button>
        </div>}
      </section>}
    </div>
  )
}
