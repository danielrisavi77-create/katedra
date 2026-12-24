'use client'

import { useEffect, useRef, useState } from 'react'

import { documentText } from '../../../lib/manuscript/model'
import type { ManuscriptVersion, VersionHistoryStatus } from '../../../lib/manuscript/versions-history'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'
import { compareManuscripts, type ManuscriptDiff } from '../../../lib/manuscript/version-diff'

const REASON_LABEL: Record<ManuscriptVersion['reason'], string> = { auto: 'Automatski', manual: 'Ručno', before_restore: 'Prije vraćanja', copy: 'Sigurnosna kopija' }
const EXCERPT_CHARS = 500

function formatDate(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString('hr-HR')
}

export function VersionHistoryPanel({ status, versions, onSaveNow, onRestore, current, onDownload, onDownloadAll, damaged = 0, onDownloadDamaged }: {
  status: VersionHistoryStatus
  versions: ManuscriptVersion[]
  onSaveNow: () => void
  onRestore: (versionId: string) => void
  /** Trenutni rukopis, za usporedbu s odabranom verzijom. */
  current?: Pick<ManuscriptV1, 'sections'>
  /** Preuzimanje jedne verzije kao .json, bez diranja trenutnog teksta. */
  onDownload?: (versionId: string) => void
  /** Sve verzije u jednoj datoteci; "Vrati backup" ih vraća u povijest. */
  onDownloadAll?: () => void
  /** Kopije koje se ne mogu otvoriti: ne vraćaju se, ali se mogu preuzeti. */
  damaged?: number
  onDownloadDamaged?: () => void
}) {
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [comparing, setComparing] = useState(false)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const restoreRef = useRef<HTMLButtonElement>(null)
  const ordered = [...versions].reverse()
  const preview = ordered.find((version) => version.id === previewId) || null

  useEffect(() => { if (confirming) cancelRef.current?.focus() }, [confirming])

  return (
    <div className="pis-version-history">
      <h4 id="pis-version-heading">Verzije rukopisa</h4>
      <p className="pis-boundary-note">Katedra povremeno sprema cijeli tekst rada u ovom pregledniku, a prije prihvata, uvoza i drugih većih promjena radi i sigurnosnu kopiju. Čuvaju se najnovije verzije. Ne sinkronizira se na poslužitelj i nestaje ako obrišeš podatke preglednika.</p>
      {status !== 'available' && status !== 'loading' && <p role="status">Lokalna povijest verzija nije dostupna. Verzije se možda ne spremaju.</p>}
      <button type="button" onClick={onSaveNow} disabled={status === 'unavailable'}>Spremi verziju sada</button>
      {ordered.length > 0 && onDownloadAll && <button type="button" onClick={onDownloadAll}>Preuzmi sve verzije</button>}
      {ordered.length === 0
        ? status === 'loading' ? <p role="status">Učitavam verzije…</p> : <p className="pis-boundary-note">Još nema spremljenih verzija.</p>
        : <ul className="pis-tool-list" aria-labelledby="pis-version-heading">
          {ordered.map((version) => (
            <li key={version.id}>
              <div>
                <b>{version.label}</b>
                <small>{formatDate(version.createdAt)} · {REASON_LABEL[version.reason]} · {version.wordCount} riječi · sekcija {version.sectionCount}</small>
              </div>
              <button type="button" aria-pressed={previewId === version.id} aria-label={`Pregledaj verziju od ${formatDate(version.createdAt)}`} onClick={() => { setPreviewId(previewId === version.id ? null : version.id); setConfirming(false); setComparing(false) }}>Pregledaj</button>
            </li>
          ))}
        </ul>}
      {damaged > 0 && onDownloadDamaged && <p className="pis-boundary-note">{damaged === 1 ? 'Jedna spremljena kopija ne može se otvoriti.' : `Broj kopija koje se ne mogu otvoriti: ${damaged}.`} <button type="button" onClick={onDownloadDamaged}>Preuzmi kao datoteku</button></p>}
      {preview && (
        <section aria-label="Pregled verzije" className="pis-version-preview">
          <h5>Pregled: {preview.label} ({formatDate(preview.createdAt)})</h5>
          {preview.manuscript.sections.map((section) => {
            const text = documentText(section.content)
            return <article key={section.id}><b>{section.title}</b><p>{text ? (text.length > EXCERPT_CHARS ? `${text.slice(0, EXCERPT_CHARS)}…` : text) : 'Prazna sekcija.'}</p></article>
          })}
          {current && <button type="button" aria-pressed={comparing} onClick={() => setComparing(!comparing)}>{comparing ? 'Sakrij usporedbu' : 'Usporedi s trenutnim tekstom'}</button>}
          {current && comparing && <VersionDiffView diff={compareManuscripts(preview.manuscript, current)} />}
          {onDownload && <button type="button" onClick={() => onDownload(preview.id)}>Preuzmi ovu verziju</button>}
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

const STATUS_LABEL: Record<ManuscriptDiff['sections'][number]['status'], string> = { dodano: 'Novo poglavlje', uklonjeno: 'Uklonjeno poglavlje', izmijenjeno: 'Izmijenjeno', isto: 'Bez promjena' }
const MAX_SHOWN_CHANGES = 12
const signed = (value: number): string => (value > 0 ? `+${value}` : String(value))

/** Što se promijenilo od odabrane verzije do trenutnog teksta, po poglavljima i odlomcima. */
export function VersionDiffView({ diff }: { diff: ManuscriptDiff }) {
  if (!diff.changedSections) return <p role="status">Trenutni tekst jednak je ovoj verziji.</p>
  return (
    <div className="pis-version-diff" aria-label="Usporedba s trenutnim tekstom">
      <p>Od ove verzije: {diff.changedSections} {diff.changedSections === 1 ? 'promijenjeno poglavlje' : 'promijenjenih poglavlja'}, {signed(diff.wordDelta)} riječi.</p>
      <ul className="pis-tool-list">
        {diff.sections.filter((section) => section.status !== 'isto').map((section) => (
          <li key={section.sectionId}>
            <div>
              <b>{section.title}</b>
              <small>{STATUS_LABEL[section.status]}{section.previousTitle ? ` (prije: ${section.previousTitle})` : ''} · {signed(section.wordDelta)} riječi</small>
            </div>
            {section.changes.length > 0 && <ul className="pis-diff-changes">
              {section.changes.slice(0, MAX_SHOWN_CHANGES).map((change, index) => (
                <li key={index} data-change={change.kind}>
                  {change.kind === 'dodano' ? <ins>+ {change.text.length > 300 ? `${change.text.slice(0, 300)}…` : change.text}</ins> : <del>− {change.text.length > 300 ? `${change.text.slice(0, 300)}…` : change.text}</del>}
                </li>
              ))}
              {section.changes.length > MAX_SHOWN_CHANGES && <li>… još {section.changes.length - MAX_SHOWN_CHANGES} promjena</li>}
            </ul>}
          </li>
        ))}
      </ul>
    </div>
  )
}
