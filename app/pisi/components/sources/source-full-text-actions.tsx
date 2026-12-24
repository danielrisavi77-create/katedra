'use client'

import { useRef, useState, type ChangeEvent } from 'react'

import { ingestFile } from '../../../../lib/evidence/ingest'
import type { EvidenceStore } from '../../../../lib/evidence/store'
import { EvidenceIngestError, type EvidenceSourceRecord } from '../../../../lib/evidence/types'
import { foundSources, sourcePageUrl, unreadReason, type FoundSourcesState, type SourceCandidate } from '../../../../lib/manuscript/source-discovery'
import { belongsToWork, hasCheckableTitle, isUsableFullText } from '../../../../lib/server/sources/fulltext-quality'

/** Zašto se PDF ne veže bez studentove izričite potvrde, ili null kad provjere prolaze. */
export function pdfDoubt(record: EvidenceSourceRecord, candidate: Pick<SourceCandidate, 'title' | 'authors' | 'doi'>): string | null {
  if (!hasCheckableTitle(candidate.title)) return 'Naslov izvora je prekratak da bih provjerila pripada li mu ovaj PDF.'
  if (!belongsToWork(record, { title: candidate.title, families: candidate.authors.map((author) => author.family), doi: candidate.doi })) return 'Ovaj PDF izgleda kao drugo djelo: na početku ne nalazim naslov, DOI ni autora ovog izvora.'
  if (!isUsableFullText(record)) return 'U PDF-u ima vrlo malo teksta: možda je samo naslovnica ili sažetak.'
  return null
}

/**
 * Izvor čiji puni tekst nije pročitan: razlog, "Otvori izvor" (nova kartica) i "Dodaj PDF", koji datoteku čita u
 * pregledniku (isti put kao ručno dodani izvori) i odlomke sa stranicama veže uz upravo ovaj izvor.
 */
export function SourceFullTextActions({ projectId, candidate, sourceId, state, store }: {
  projectId: string
  candidate: SourceCandidate
  /** Id pod kojim izvor stoji u radu (ili id kandidata dok još nije dodan). */
  sourceId: string
  state: FoundSourcesState
  store: EvidenceStore
}) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState<{ record: EvidenceSourceRecord; doubt: string } | null>(null)
  const fullText = state.fullText[candidate.id]
  const own = state.ownPdf?.includes(candidate.id) ?? false
  const url = sourcePageUrl(candidate)

  const bind = async (record: EvidenceSourceRecord) => {
    try { await store.put(projectId, record) } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : 'PDF nije spremljen: pohrana u pregledniku nije dostupna.')
      return
    }
    setPending(null)
    foundSources.set(projectId, (current) => ({
      fullText: { ...current.fullText, [candidate.id]: 'read' },
      ownPdf: [...new Set([...(current.ownPdf ?? []), candidate.id])],
    }))
  }

  const pick = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setError('')
    setPending(null)
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { setError('Odaberi PDF datoteku.'); return }
    setBusy(true)
    try {
      const record = await ingestFile(file, sourceId)
      const doubt = pdfDoubt(record, candidate)
      if (doubt) setPending({ record, doubt })
      else await bind(record)
    } catch (cause) {
      setError(cause instanceof EvidenceIngestError ? cause.message : 'PDF nije moguće pročitati.')
    } finally { setBusy(false) }
  }

  const remove = async () => {
    try { await store.remove(projectId, sourceId) } catch { setError('PDF nije uklonjen: pohrana u pregledniku nije dostupna.'); return }
    foundSources.set(projectId, (current) => {
      const { [candidate.id]: _gone, ...rest } = current.fullText
      return { fullText: rest, ownPdf: (current.ownPdf ?? []).filter((id) => id !== candidate.id) }
    })
  }

  if (fullText === 'pending') return null
  if (fullText === 'read') {
    if (!own) return null
    return (
      <div className="pis-fulltext">
        <small role="status">Puni tekst pročitan iz tvog PDF-a; datoteka ostaje na ovom uređaju.</small>
        {error && <small className="pis-found-error" role="alert">{error}</small>}
        <div className="pis-fulltext-actions"><button type="button" onClick={() => void remove()} aria-label={`Ukloni PDF ${candidate.title}`}>Ukloni PDF</button></div>
      </div>
    )
  }

  return (
    <div className="pis-fulltext">
      <small>{unreadReason(candidate, state.fullTextReason?.[candidate.id])}</small>
      <div className="pis-fulltext-actions">
        {url && <a className="pis-found-open" href={url} target="_blank" rel="noopener noreferrer" aria-label={`Otvori izvor ${candidate.title} (nova kartica)`}>Otvori izvor</a>}
        <button type="button" disabled={busy} onClick={() => input.current?.click()} aria-label={`Dodaj PDF ${candidate.title}`}>{busy ? 'Čitam PDF…' : 'Dodaj PDF'}</button>
        <input ref={input} type="file" hidden accept=".pdf,application/pdf" data-testid={`pdf-${candidate.id}`} onChange={(event) => void pick(event)} />
      </div>
      {pending && (
        <div className="pis-fulltext-warning" role="alert">
          <p>{pending.doubt} Nisam ga vezala uz izvor.</p>
          <div className="pis-fulltext-actions">
            <button type="button" onClick={() => setPending(null)}>Odustani</button>
            <button type="button" onClick={() => void bind(pending.record)}>Provjerio sam, ipak veži</button>
          </div>
        </div>
      )}
      {error && <small className="pis-found-error" role="alert">{error}</small>}
    </div>
  )
}
