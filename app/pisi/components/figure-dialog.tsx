'use client'

// Dijalog slike: student dodaje svoju datoteku ili sliku koju smije koristiti, uz natpis, izvor, licenciju i
// opis. Bez licencije, natpisa i izvora slika se ne umeće; Katedra ne preuzima slike s weba.
import { useState } from 'react'

import { FIGURE_LICENSES, FIGURE_LIMITS, type FigureData, type FigureLicense } from '../../../lib/manuscript/figures'
import { figureStore, newImageId, prepareImageFile } from '../../../lib/manuscript/figure-store'
import { FocusTrap } from './focus-trap'

export function FigureDialog({ initial, onSave, onClose, prepare = prepareImageFile }: {
  initial?: FigureData | null
  onSave: (data: FigureData) => void
  onClose: () => void
  /** Samo za testove: obrada datoteke bez platna preglednika. */
  prepare?: typeof prepareImageFile
}) {
  const [file, setFile] = useState<File | null>(null)
  const [caption, setCaption] = useState(initial?.caption ?? '')
  const [source, setSource] = useState(initial?.source ?? '')
  const [license, setLicense] = useState<FigureLicense | ''>(initial?.license ?? '')
  const [alt, setAlt] = useState(initial?.alt ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const missing = [!initial && !file && 'odaberi sliku', !caption.trim() && 'upiši natpis', !source.trim() && 'upiši izvor', !license && 'odaberi licenciju'].filter(Boolean) as string[]

  const save = async () => {
    if (missing.length || !license) return
    setBusy(true)
    setError('')
    try {
      let base = initial ?? null
      if (file) {
        const prepared = await prepare(file)
        const imageId = newImageId()
        await figureStore().put(imageId, { bytes: prepared.bytes, mime: prepared.mime })
        base = { imageId, mime: prepared.mime, width: prepared.width, height: prepared.height, caption: '', source: '', license, alt: '' }
      }
      if (base) onSave({ ...base, caption: caption.trim(), source: source.trim(), license, alt: alt.trim() })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Slika se ne može dodati.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="legal-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <FocusTrap onEscape={onClose}>
        <div className="legal-modal pis-table-dialog" role="dialog" aria-modal="true" aria-labelledby="pis-figure-title" tabIndex={-1}>
          <h2 id="pis-figure-title">{initial ? 'Uredi sliku' : 'Nova slika'}</h2>
          <p>Dodaj svoju fotografiju, shemu ili snimku zaslona, ili sliku koju smiješ koristiti. Slika ostaje na ovom uređaju i ne šalje se na poslužitelj.</p>
          <label>Datoteka{initial ? ' (prazno: ostaje postojeća slika)' : ''}<input type="file" accept="image/png,image/jpeg,image/gif,image/webp" onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></label>
          <label>Natpis<input value={caption} maxLength={FIGURE_LIMITS.textChars} onChange={(event) => setCaption(event.target.value)} placeholder="npr. Zgrada Sabora na Markovu trgu" /></label>
          <label>Izvor<input value={source} maxLength={FIGURE_LIMITS.textChars} onChange={(event) => setSource(event.target.value)} placeholder="npr. fotografija autora (2026) ili Ime Prezime, Wikimedia Commons" /></label>
          <label>Licencija
            <select value={license} onChange={(event) => setLicense(event.target.value as FigureLicense | '')}>
              <option value="">Odaberi</option>
              {(Object.keys(FIGURE_LICENSES) as FigureLicense[]).map((key) => <option key={key} value={key}>{FIGURE_LICENSES[key]}</option>)}
            </select>
          </label>
          <label>Opis za čitače zaslona (nije obvezno)<input value={alt} maxLength={FIGURE_LIMITS.textChars} onChange={(event) => setAlt(event.target.value)} /></label>
          <p className="pis-import-note" role="status">{missing.length ? `Još: ${missing.join(', ')}.` : 'Spremno.'}</p>
          {error && <p role="alert">{error}</p>}
          <div className="pis-import-actions">
            <button type="button" className="pis-primary-button" disabled={missing.length > 0 || busy} onClick={() => void save()}>{busy ? 'Dodajem sliku' : initial ? 'Spremi sliku' : 'Umetni sliku'}</button>
            <button type="button" className="pis-text-button" onClick={onClose}>Odustani</button>
          </div>
        </div>
      </FocusTrap>
    </div>
  )
}
