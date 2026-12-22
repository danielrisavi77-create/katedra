'use client'

import { acceptTrackedMoves, trackedChangesNote } from '../../../lib/docx/tracked-changes.mjs'
import { useState, type ReactNode } from 'react'

import { anchorStatus, FeedbackImportError, parseDocxComments, parseFeedbackText, type MentorFeedbackItem, type MentorTaskV1 } from '../../../lib/manuscript/mentor-feedback'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'

/** Mentorove primjedbe kao zadaci: ručni unos, komentari iz Wordove datoteke ili zalijepljeni e-mail (Val 9). */
export function MentorFeedbackPanel({ manuscript, tasks, onAdd, onToggle, onImport, onWorkOn, children }: {
  manuscript: Pick<ManuscriptV1, 'sections'>
  tasks: readonly MentorTaskV1[]
  onAdd: (text: string) => void
  onToggle: (id: string) => void
  /** Vraća broj stvarno dodanih zadataka (duplikati se preskaču). */
  onImport: (items: MentorFeedbackItem[]) => number
  /** Otvara poglavlje primjedbe i upisuje uputu za Katedrin prijedlog izmjene (student ga šalje sam). */
  onWorkOn?: (task: MentorTaskV1) => void
  /** Dodatni način unosa (primjedbe sa slike). */
  children?: ReactNode
}) {
  const [text, setText] = useState('')
  const [email, setEmail] = useState('')
  const [status, setStatus] = useState('')
  const titles = new Map(manuscript.sections.map((section) => [section.id, section.title]))
  const done = tasks.filter((task) => task.done).length

  const report = (found: number, added: number, what: string) => {
    if (!found) setStatus(`U ${what} nisam pronašla nijednu primjedbu.`)
    else if (!added) setStatus(`Sve primjedbe iz ${what} već su na popisu.`)
    else setStatus(`Dodano zadataka: ${added}${found > added ? ` (${found - added} već postoji)` : ''}.`)
  }

  const importDocx = async (file: File) => {
    setStatus('Čitam komentare…')
    try {
      const bytes = await file.arrayBuffer()
      const items = await parseDocxComments(bytes)
      report(items.length, onImport(items), 'Wordovoj datoteci')
      const note = trackedChangesNote((await acceptTrackedMoves(bytes)).marks)
      if (note) setStatus((current) => `${current} ${note}`)
    } catch (error) {
      setStatus(error instanceof FeedbackImportError ? error.message : 'Komentare nije bilo moguće pročitati.')
    }
  }

  const importEmail = () => {
    const items = parseFeedbackText(email).map((item): MentorFeedbackItem => ({ text: item, origin: 'tekst' }))
    report(items.length, onImport(items), 'tekstu')
    if (items.length) setEmail('')
  }

  return (
    <section>
      <p className="pis-kicker">Povratne informacije</p><h3>Komentar postaje zadatak.</h3>
      <form className="pis-inline-form" onSubmit={(event) => { event.preventDefault(); if (text.trim()) { onAdd(text.trim()); setText('') } }}>
        <input value={text} onChange={(event) => setText(event.target.value)} placeholder="npr. Uvod treba jasniju tezu" aria-label="Nova mentorova primjedba" /><button type="submit">Dodaj</button>
      </form>
      <details className="pis-mentor-import">
        <summary>Uvezi mentorove komentare</summary>
        <label>Wordova datoteka s komentarima (.docx)
          <input type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void importDocx(file) }} />
        </label>
        <label>Mentorov e-mail ili napomene
          <textarea value={email} onChange={(event) => setEmail(event.target.value)} rows={5} placeholder="Zalijepi tekst; svaka numerirana točka ili odlomak postaje jedan zadatak." />
        </label>
        <button type="button" onClick={importEmail} disabled={!email.trim()}>Pretvori u zadatke</button>
        <p className="pis-boundary-note">Komentari ostaju samo na ovom uređaju. Katedra ih ne tumači: rastavlja ih na zadatke i pokušava pronaći poglavlje na koje se odnose.</p>
      </details>
      {children}
      {status && <p role="status">{status}</p>}
      {tasks.length > 0 && <p className="pis-boundary-note">Riješeno {done} od {tasks.length}.</p>}
      <ul className="pis-tool-list pis-mentor-tasks">
        {tasks.map((task) => {
          const anchor = anchorStatus(manuscript, task)
          const section = task.sectionId ? titles.get(task.sectionId) : undefined
          return (
            <li key={task.id} className={task.done ? 'is-done' : ''}>
              <label><input type="checkbox" checked={task.done} onChange={() => onToggle(task.id)} /><span>{task.text}</span></label>
              {task.suggestion && <small>Zadatak: {task.suggestion}</small>}
              {(section || task.author || task.anchor) && <small>
                {[section && `Poglavlje: ${section}`, task.author && `Mentor: ${task.author}`].filter(Boolean).join(' · ')}
                {task.anchor && <> {section || task.author ? '· ' : ''}Uz tekst: „{task.anchor.length > 120 ? `${task.anchor.slice(0, 120)}…` : task.anchor}”</>}
              </small>}
              {!task.done && onWorkOn && task.sectionId && <button type="button" className="pis-link-button" onClick={() => onWorkOn(task)}>Pripremi izmjenu s Katedrom</button>}
              {!task.done && anchor === 'izmijenjeno' && <small>Tekst uz ovaj komentar je u međuvremenu izmijenjen. Provjeri je li primjedba riješena pa je označi.</small>}
            </li>
          )
        })}
        {!tasks.length && <li className="is-empty">Nema otvorenih mentorovih komentara.</li>}
      </ul>
    </section>
  )
}
