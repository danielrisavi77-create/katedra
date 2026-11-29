'use client'

import { useEffect, useRef, useState } from 'react'

import { documentText } from '../../../lib/manuscript/model'
import type { ManuscriptVersion, VersionHistoryStatus } from '../../../lib/manuscript/versions-history'

const REASON_LABEL: Record<ManuscriptVersion['reason'], string> = { auto: 'Automatski', manual: 'Ručno', before_restore: 'Prije vraćanja' }
const EXCERPT_CHARS = 500

function formatDate(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString('hr-HR')
}

export function VersionHistoryPanel({ status, versions, onSaveNow, onRestore }: {
  status: VersionHistoryStatus
  versions: ManuscriptVersion[]
  onSaveNow: () => void
  onRestore: (versionId: string) => void
}) {
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const restoreRef = useRef<HTMLButtonElement>(null)
  const ordered = [...versions].reverse()
  const preview = ordered.find((version) => version.id === previewId) || null

  useEffect(() => { if (confirming) cancelRef.current?.focus() }, [confirming])

  return (
    <div className="pis-version-history">
      <h4 id="pis-version-heading">Verzije rukopisa</h4>
      <p className="pis-boundary-note">Katedra povremeno sprema cijeli tekst rada samo u ovom pregledniku (najviše {15} verzija). Ne sinkronizira se na poslužitelj i nestaje ako obrišeš podatke preglednika.</p>
      {status !== 'available' && <p role="status">Lokalna povijest verzija nije dostupna. Verzije se možda ne spremaju.</p>}
      <button type="button" onClick={onSaveNow} disabled={status === 'unavailable'}>Spremi verziju sada</button>
      {ordered.length === 0
        ? <p className="pis-boundary-note">Još nema spremljenih verzija.</p>
        : <ul className="pis-tool-list" aria-labelledby="pis-version-heading">
          {ordered.map((version) => (
            <li key={version.id}>
              <div>
                <b>{version.label}</b>
                <small>{formatDate(version.createdAt)} · {REASON_LABEL[version.reason]} · {version.wordCount} riječi · sekcija {version.sectionCount}</small>
              </div>
              <button type="button" aria-pressed={previewId === version.id} aria-label={`Pregledaj verziju od ${formatDate(version.createdAt)}`} onClick={() => { setPreviewId(previewId === version.id ? null : version.id); setConfirming(false) }}>Pregledaj</button>
            </li>
          ))}
        </ul>}
      {preview && (
        <section aria-label="Pregled verzije" className="pis-version-preview">
          <h5>Pregled: {preview.label} ({formatDate(preview.createdAt)})</h5>
          {preview.manuscript.sections.map((section) => {
            const text = documentText(section.content)
            return <article key={section.id}><b>{section.title}</b><p>{text ? (text.length > EXCERPT_CHARS ? `${text.slice(0, EXCERPT_CHARS)}…` : text) : 'Prazna sekcija.'}</p></article>
          })}
          {!confirming
            ? <button type="button" ref={restoreRef} onClick={() => setConfirming(true)}>Vrati ovu verziju</button>
            : <div role="alertdialog" aria-modal="false" aria-labelledby="pis-version-confirm-title" aria-describedby="pis-version-confirm-body">
              <b id="pis-version-confirm-title">Vratiti ovu verziju?</b>
              <p id="pis-version-confirm-body">Trenutni tekst bit će zamijenjen ovom verzijom. Prije toga se sprema nova verzija trenutnog stanja, pa se vraćanje može poništiti.</p>
              <button type="button" onClick={() => { onRestore(preview.id); setConfirming(false); setPreviewId(null) }}>Potvrdi vraćanje</button>
              <button type="button" ref={cancelRef} onClick={() => { setConfirming(false); setTimeout(() => restoreRef.current?.focus(), 0) }}>Odustani</button>
            </div>}
        </section>
      )}
    </div>
  )
}
