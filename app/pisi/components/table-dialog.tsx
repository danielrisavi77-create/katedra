'use client'

// Dijalog tablice: student lijepi svoju tablicu (Excel, Google tablice, Word), upisuje natpis i izvor.
// Brojke nikad ne dolaze od modela; bez natpisa i izvora tablica se ne umeće (natpis s izvorom, Val 3).
import { useMemo, useState } from 'react'

import { parsePastedTable, TABLE_LIMITS, tableText, type TableData } from '../../../lib/manuscript/tables'
import { FocusTrap } from './focus-trap'

export function TableDialog({ initial, onSave, onClose }: { initial?: TableData | null; onSave: (data: TableData) => void; onClose: () => void }) {
  const [caption, setCaption] = useState(initial?.caption ?? '')
  const [source, setSource] = useState(initial?.source ?? '')
  const [pasted, setPasted] = useState(() => (initial ? initial.rows.map((row) => row.join('\t')).join('\n') : ''))
  const rows = useMemo(() => parsePastedTable(pasted), [pasted])
  const missing = [!rows.length && 'zalijepi tablicu', !caption.trim() && 'upiši natpis', !source.trim() && 'upiši izvor'].filter(Boolean) as string[]
  const save = () => { if (!missing.length) onSave({ caption: caption.trim(), source: source.trim(), rows }) }

  return (
    <div className="legal-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <FocusTrap onEscape={onClose}>
        <div className="legal-modal pis-table-dialog" role="dialog" aria-modal="true" aria-labelledby="pis-table-title" tabIndex={-1}>
          <h2 id="pis-table-title">{initial ? 'Uredi tablicu' : 'Nova tablica'}</h2>
          <p>Zalijepi tablicu iz Excela, Google tablica ili Worda. Prvi redak je zaglavlje. Katedra brojke ne mijenja i ne izmišlja.</p>
          <label>Natpis<input value={caption} maxLength={TABLE_LIMITS.captionChars} onChange={(event) => setCaption(event.target.value)} placeholder="npr. Udio studenata po godinama studija" /></label>
          <label>Tablica<textarea value={pasted} rows={8} onChange={(event) => setPasted(event.target.value)} placeholder={'Godina\tUdio (%)\n2023\t12,5'} /></label>
          <label>Izvor<input value={source} maxLength={TABLE_LIMITS.captionChars} onChange={(event) => setSource(event.target.value)} placeholder="npr. DZS (2024) ili izradio autor prema podacima istraživanja" /></label>
          <p className="pis-import-note" role="status">{rows.length ? `${rows.length} ${rows.length === 1 ? 'redak' : 'redaka'}, ${rows[0].length} ${rows[0].length === 1 ? 'stupac' : 'stupaca'}.` : 'Tablica je prazna.'}{missing.length ? ` Još: ${missing.join(', ')}.` : ''}</p>
          {rows.length > 0 && <pre className="pis-table-preview" aria-label="Pregled tablice">{tableText({ caption, source, rows })}</pre>}
          <div className="pis-import-actions">
            <button type="button" className="pis-primary-button" disabled={missing.length > 0} onClick={save}>{initial ? 'Spremi tablicu' : 'Umetni tablicu'}</button>
            <button type="button" className="pis-text-button" onClick={onClose}>Odustani</button>
          </div>
        </div>
      </FocusTrap>
    </div>
  )
}
