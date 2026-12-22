'use client'

// Dijalog fusnote (umjesto window.prompt, koji na mobitelu reže tekst). Fusnota za objašnjenje dopuštena je u svakom
// radu; kad rad citira u tekstu, navod izvora ostaje u tekstu, a dijalog na to upozori, ali ne zabranjuje.
import { useState } from 'react'

import { looksLikeCitation, MAX_FOOTNOTE_CHARS } from '../../../lib/manuscript/footnotes'
import { FocusTrap } from './focus-trap'

export function FootnoteDialog({ initial = '', citesInText, onSave, onRemove, onClose }: {
  initial?: string
  /** Stil rada citira u tekstu (autor-godina ili brojevi); null kad stil nije poznat. */
  citesInText: boolean | null
  onSave: (text: string) => void
  onRemove?: () => void
  onClose: () => void
}) {
  const [text, setText] = useState(initial)
  // Zapis ^[...] ne podnosi uglate zagrade ni nove retke; inače bi se bilješka pri obradi teksta prepolovila.
  const clean = text.replace(/\[/g, '(').replace(/\]/g, ')').replace(/\s+/g, ' ').trim()
  return (
    <div className="legal-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <FocusTrap onEscape={onClose}>
        <div className="legal-modal pis-table-dialog" role="dialog" aria-modal="true" aria-labelledby="pis-footnote-title" tabIndex={-1}>
          <h2 id="pis-footnote-title">{initial ? 'Uredi fusnotu' : 'Nova fusnota'}</h2>
          <p>{citesInText === false
            ? 'Tvoj stil citira u fusnotama: ovdje ide navod izvora ili objašnjenje. Broj dodjeljuje Katedra.'
            : 'Fusnota služi za objašnjenje koje bi prekinulo rečenicu. Broj dodjeljuje Katedra.'}</p>
          <label>Tekst fusnote<textarea className="pis-footnote-text" value={text} rows={5} maxLength={MAX_FOOTNOTE_CHARS} onChange={(event) => setText(event.target.value)} /></label>
          {citesInText && looksLikeCitation(clean) && <p className="pis-import-note" role="note" data-footnote-citation>Ovo izgleda kao navod izvora. Tvoj rad citira u tekstu, pa izvor navedi u zagradi u rečenici, a u fusnoti ostavi samo objašnjenje.</p>}
          <div className="pis-import-actions">
            <button type="button" className="pis-primary-button" disabled={!clean} onClick={() => onSave(clean)}>{initial ? 'Spremi fusnotu' : 'Umetni fusnotu'}</button>
            {onRemove && <button type="button" className="pis-text-button" onClick={onRemove}>Ukloni fusnotu</button>}
            <button type="button" className="pis-text-button" onClick={onClose}>Odustani</button>
          </div>
        </div>
      </FocusTrap>
    </div>
  )
}
