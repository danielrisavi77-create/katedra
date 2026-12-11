'use client'

import { FocusTrap } from './focus-trap'
import type { ImportMode } from '../../../lib/manuscript/docx-import'

export type PendingDocxImport = {
  fileName: string
  sectionTitles: string[]
  wordCount: number
  notes: string[]
  hasExistingText: boolean
}

export function DocxImportDialog({
  pending,
  onChoose,
  onCancel,
}: {
  pending: PendingDocxImport
  onChoose: (mode: ImportMode) => void
  onCancel: () => void
}) {
  const count = pending.sectionTitles.length
  return (
    <div className="legal-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel() }}>
      <FocusTrap onEscape={onCancel}>
        <div className="legal-modal pis-import-dialog" role="dialog" aria-modal="true" aria-labelledby="pis-import-title" tabIndex={-1}>
          <p className="pis-kicker">Uvoz Word dokumenta</p>
          <h2 id="pis-import-title">{pending.hasExistingText ? 'Što napraviti s postojećim tekstom?' : 'Uvezi dokument u rukopis'}</h2>
          <p><b>{pending.fileName}</b>: {count} {count === 1 ? 'poglavlje' : 'poglavlja'}, {pending.wordCount.toLocaleString('hr-HR')} riječi.</p>
          <ul>{pending.sectionTitles.map((title, index) => <li key={`${index}-${title}`}>{title}</li>)}</ul>
          {pending.notes.map((note) => <p key={note} className="pis-import-note" role="note">{note}</p>)}
          {pending.hasExistingText && <p>Prije uvoza spremamo verziju tvog rukopisa. Vratiš je iz Povijesti verzija.</p>}
          <div className="pis-import-actions">
            {pending.hasExistingText ? (
              <>
                <button type="button" className="pis-primary-button" onClick={() => onChoose('append')}>Dodaj kao nova poglavlja</button>
                <button type="button" className="pis-secondary-button" onClick={() => onChoose('replace')}>Zamijeni postojeći tekst</button>
              </>
            ) : (
              <button type="button" className="pis-primary-button" onClick={() => onChoose('replace')}>Uvezi</button>
            )}
            <button type="button" className="pis-text-button" onClick={onCancel}>Odustani</button>
          </div>
        </div>
      </FocusTrap>
    </div>
  )
}
