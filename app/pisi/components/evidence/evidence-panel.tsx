'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react'

import { hintsToSource, ingestFile, newSourceId } from '../../../../lib/evidence/ingest'
import { createEvidenceStore, type EvidenceStore } from '../../../../lib/evidence/store'
import { EVIDENCE_LIMITS, EvidenceIngestError, type EvidenceSourceRecord } from '../../../../lib/evidence/types'
import type { ManuscriptSourceV1, ManuscriptV1 } from '../../../../lib/manuscript/types'
import './evidence-panel.css'

export interface EvidencePanelProps {
  manuscript: Pick<ManuscriptV1, 'projectId' | 'sources'>
  onAddSource: (source: ManuscriptSourceV1) => void
  onRemoveSource: (sourceId: string) => void
  /** Zamjenjivo radi testova; zadano IndexedDB uz memorijski fallback. */
  store?: EvidenceStore
  /** Javlja trenutni popis zapisa (npr. za selectEvidenceForSection). */
  onRecordsChange?: (records: EvidenceSourceRecord[]) => void
}

const KIND_LABEL = {
  printed: 'tiskane oznake stranica',
  physical: 'fizicki brojevi stranica (provjeri str.)',
  none: 'bez paginacije (lokator: odlomak)',
} as const

function errorMessage(error: unknown): string {
  if (error instanceof Error && 'code' in error) return error.message
  return 'Izvor nije moguce obraditi.'
}

export function EvidencePanel({ manuscript, onAddSource, onRemoveSource, store: injected, onRecordsChange }: EvidencePanelProps) {
  const store = useMemo(() => injected ?? createEvidenceStore(), [injected])
  const [records, setRecords] = useState<EvidenceSourceRecord[]>([])
  const [drafts, setDrafts] = useState<Record<string, ManuscriptSourceV1>>({})
  const [progress, setProgress] = useState<{ name: string; page: number; total: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const projectId = manuscript.projectId

  const refresh = useCallback(async () => {
    try { setRecords(await store.list(projectId)) } catch { setError('Pohrana izvora nije dostupna.') }
  }, [store, projectId])

  useEffect(() => {
    let live = true
    store.list(projectId).then((next) => { if (live) setRecords(next) }, () => { if (live) setError('Pohrana izvora nije dostupna.') })
    return () => { live = false }
  }, [store, projectId])

  // Pozivatelj bi onRecordsChange trebao memoizirati (useCallback).
  useEffect(() => { onRecordsChange?.(records) }, [records, onRecordsChange])

  const added = useMemo(() => new Set(manuscript.sources.map((s) => s.id)), [manuscript.sources])

  async function handleFiles(files: FileList | File[]) {
    setError(null)
    for (const file of Array.from(files)) {
      if (records.length >= EVIDENCE_LIMITS.maxSources) { setError(`Najvise ${EVIDENCE_LIMITS.maxSources} izvora po projektu.`); break }
      const sourceId = newSourceId(file.name, file.size)
      try {
        setProgress({ name: file.name, page: 0, total: 0 })
        const record = await ingestFile(file, sourceId, (p) => setProgress({ name: file.name, ...p }))
        await store.put(projectId, record)
        setDrafts((d) => ({ ...d, [sourceId]: hintsToSource(sourceId, record.hints, record.fileName) }))
      } catch (e) {
        setError(`${file.name}: ${e instanceof EvidenceIngestError || e instanceof Error ? errorMessage(e) : 'greska'}`)
      }
    }
    setProgress(null)
    await refresh()
    if (input.current) input.current.value = ''
  }

  function onPick(event: ChangeEvent<HTMLInputElement>) { if (event.target.files?.length) void handleFiles(event.target.files) }
  function onDrop(event: DragEvent) { event.preventDefault(); setDragging(false); if (event.dataTransfer.files.length) void handleFiles(event.dataTransfer.files) }

  async function remove(sourceId: string) {
    await store.remove(projectId, sourceId)
    setDrafts((d) => { const { [sourceId]: _gone, ...rest } = d; return rest })
    if (added.has(sourceId)) onRemoveSource(sourceId)
    await refresh()
  }

  function patchDraft(record: EvidenceSourceRecord, patch: Partial<ManuscriptSourceV1>) {
    setDrafts((d) => ({ ...d, [record.sourceId]: { ...(d[record.sourceId] ?? hintsToSource(record.sourceId, record.hints, record.fileName)), ...patch } }))
  }

  return (
    <section className="pis-evidence" aria-labelledby="pis-evidence-title">
      <h2 id="pis-evidence-title" className="pis-evidence-title">Izvori (PDF)</h2>
      <p className="pis-evidence-note">Datoteke se obraduju u tvom pregledniku i ostaju na ovom uredaju. Stranica se citira samo ako je u izvoru potvrdena.</p>
      <div
        className="pis-evidence-drop"
        data-dragging={dragging ? 'true' : 'false'}
        onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <label className="pis-evidence-pick">
          <span>Povuci PDF, DOCX, TXT ili MD ovdje ili odaberi datoteke</span>
          <input ref={input} type="file" multiple accept=".pdf,.docx,.txt,.md,application/pdf,text/plain,text/markdown" onChange={onPick} />
        </label>
      </div>
      <div role="status" aria-live="polite" className="pis-evidence-status">
        {progress ? `Obrada: ${progress.name}${progress.total ? ` (stranica ${progress.page}/${progress.total})` : ''}` : ''}
      </div>
      {error ? <p role="alert" className="pis-evidence-error">{error}</p> : null}
      <ul className="pis-evidence-list">
        {records.map((record) => {
          const isAdded = added.has(record.sourceId)
          const draft = drafts[record.sourceId] ?? hintsToSource(record.sourceId, record.hints, record.fileName)
          const source = isAdded ? manuscript.sources.find((s) => s.id === record.sourceId) ?? draft : draft
          return (
            <li key={record.sourceId} className="pis-evidence-item" data-added={isAdded ? 'true' : 'false'}>
              <p className="pis-evidence-file">{record.fileName}</p>
              <p className="pis-evidence-meta">
                {record.pageCount ? `${record.pageCount} str.` : `${record.passages.length} odlomaka`} · {KIND_LABEL[record.pageKind]}
              </p>
              <div className="pis-evidence-fields">
                <label>Naslov<input value={source.title} readOnly={isAdded} onChange={(e) => patchDraft(record, { title: e.target.value })} /></label>
                <label>Autori<input value={source.authors ?? ''} readOnly={isAdded} onChange={(e) => patchDraft(record, { authors: e.target.value })} /></label>
                <label>Godina<input value={source.year ?? ''} readOnly={isAdded} inputMode="numeric" onChange={(e) => patchDraft(record, { year: e.target.value })} /></label>
                <label>DOI / poveznica<input value={source.urlOrDoi ?? ''} readOnly={isAdded} onChange={(e) => patchDraft(record, { urlOrDoi: e.target.value })} /></label>
              </div>
              <div className="pis-evidence-actions">
                {isAdded ? null : <button type="button" className="pis-evidence-add" onClick={() => onAddSource({ ...draft, title: draft.title.trim() || record.fileName })}>Dodaj u popis izvora</button>}
                <button type="button" className="pis-evidence-remove" onClick={() => void remove(record.sourceId)} aria-label={`Ukloni izvor ${record.fileName}`}>Ukloni</button>
              </div>
            </li>
          )
        })}
      </ul>
      {records.length === 0 && !progress ? <p className="pis-evidence-empty">Jos nema dodanih izvora.</p> : null}
    </section>
  )
}
