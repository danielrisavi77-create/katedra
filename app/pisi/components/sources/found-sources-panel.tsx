'use client'

import { useCallback, useMemo, useState, useSyncExternalStore } from 'react'

import { createEvidenceStore, type EvidenceStore } from '../../../../lib/evidence/store'
import {
  candidateToManuscriptSource, discoverRequestBody, fetchFullTexts, foundSources, relevanceReasonOf, requestDiscover,
  type FoundSourcesState, type SourceCandidate,
} from '../../../../lib/manuscript/source-discovery'
import { sourceDoi } from '../../../../lib/manuscript/source-list'
import { FULL_TEXT_LABEL, PROVENANCE_LABEL } from '../../../../lib/manuscript/source-provenance'
import type { ManuscriptSourceV1, ManuscriptV1 } from '../../../../lib/manuscript/types'
import './found-sources-panel.css'

export function useFoundSources(projectId: string): FoundSourcesState {
  const get = useCallback(() => foundSources.get(projectId), [projectId])
  return useSyncExternalStore(foundSources.subscribe, get, get)
}

function authorLine(candidate: SourceCandidate): string {
  const families = candidate.authors.map((author) => author.family).filter(Boolean)
  const who = families.length > 3 ? `${families[0]} i sur.` : families.join(', ') || 'autor nepoznat'
  return [who, candidate.year ? `(${candidate.year})` : '', candidate.venue ?? ''].filter(Boolean).join(' · ')
}

/** Oznake porijekla: isti rječnik kao uputa modelu (lib/manuscript/source-provenance.ts). */
export function provenanceLabels(candidate: SourceCandidate, fullText: FoundSourcesState['fullText'][string] | undefined): string[] {
  return [
    // Ocjenski rad je dopušten izvor (odluka vlasnika 2026-12-12); student vidi da je to ocjenski rad.
    ...(candidate.type === 'thesis' ? ['ocjenski rad'] : []),
    candidate.id.startsWith('web:') ? PROVENANCE_LABEL.web : PROVENANCE_LABEL.registry,
    fullText === 'read' ? FULL_TEXT_LABEL : fullText === 'pending' ? 'dohvaćam otvoreni puni tekst…' : candidate.abstract ? 'sažetak iz registra, puni tekst nije pročitan' : 'samo metapodaci, puni tekst nije pročitan',
  ]
}

export interface FoundSourcesPanelProps {
  manuscript: ManuscriptV1
  /** `studio`: autopilot u prozoru za pregled (uklanjanje prije ulaska u rad); `drawer`: Literatura. */
  variant: 'studio' | 'drawer'
  onAddSource?: (source: ManuscriptSourceV1) => void
  onRemoveSource?: (id: string) => void
  fetchImpl?: typeof fetch
  evidenceStore?: EvidenceStore
}

export function FoundSourcesPanel({ manuscript, variant, onAddSource, onRemoveSource, fetchImpl, evidenceStore }: FoundSourcesPanelProps) {
  const projectId = manuscript.projectId
  const state = useFoundSources(projectId)
  const [error, setError] = useState('')
  const store = useMemo(() => evidenceStore ?? (variant === 'drawer' ? createEvidenceStore() : null), [evidenceStore, variant])
  /** Izvor u radu po id-u ili DOI-ju (student je mogao isti rad unijeti ručno pod drugim id-om). */
  const workSourceId = (candidate: SourceCandidate): string | null => {
    const doi = candidate.doi?.toLowerCase() ?? null
    return manuscript.sources.find((source) => source.id === candidate.id || (doi !== null && sourceDoi(source) === doi))?.id ?? null
  }
  const excluded = new Set(state.excluded)
  const reviewing = variant === 'studio' && state.phase === 'review'

  const search = async () => {
    setError('')
    const body = discoverRequestBody(manuscript)
    if (body.topic.length < 3) { setError('Upiši naslov rada da bi pretraga imala temu.'); return }
    foundSources.set(projectId, { phase: 'searching', message: undefined })
    try {
      const found = await requestDiscover(body, { fetchImpl })
      foundSources.set(projectId, (current) => ({ candidates: found.candidates, maybe: found.maybe, queries: found.queries, phase: 'done', excluded: current.excluded }))
    } catch (cause) {
      foundSources.set(projectId, { phase: 'done' })
      setError(cause instanceof Error ? cause.message : 'Pretraga izvora trenutno nije dostupna.')
    }
  }

  const add = async (candidate: SourceCandidate) => {
    foundSources.exclude(projectId, candidate.id, false)
    onAddSource?.(candidateToManuscriptSource(candidate))
    if (!candidate.doi || !store) return
    foundSources.set(projectId, (current) => ({ fullText: { ...current.fullText, [candidate.id]: 'pending' } }))
    const result = await fetchFullTexts(projectId, [candidate], { fetchImpl })
    let read = false
    for (const record of result.records) { try { await store.put(projectId, record); read = true } catch { read = false } }
    foundSources.set(projectId, (current) => ({ fullText: { ...current.fullText, [candidate.id]: read ? 'read' : 'none' } }))
  }

  if (variant === 'studio' && !state.candidates.length) return null
  return (
    <section className="pis-found" data-variant={variant} aria-labelledby={`pis-found-title-${variant}`} aria-busy={state.phase === 'searching'}>
      <header className="pis-found-head">
        <h3 id={`pis-found-title-${variant}`}>Pronađeni izvori</h3>
        {variant === 'drawer' && <button type="button" className="pis-found-search" disabled={state.phase === 'searching'} onClick={() => void search()}>{state.phase === 'searching' ? 'Tražim…' : 'Pronađi izvore'}</button>}
        {reviewing && <button type="button" className="pis-found-continue" onClick={() => foundSources.skip(projectId)}>Nastavi s ovim izvorima</button>}
      </header>
      <p className="pis-found-note">
        {reviewing
          ? 'Ovo su izvori iz bibliografskih registara. Ukloni one koje ne želiš; ostali ulaze u rad za nekoliko sekundi.'
          : 'Metapodaci su iz registara (OpenAlex, Crossref, Hrčak); nitko ih nije pročitao umjesto tebe. Prije predaje provjeri svaki izvor.'}
      </p>
      {state.message && <p className="pis-found-message" role="status">{state.message}</p>}
      {error && <p className="pis-found-error" role="alert">{error}</p>}
      {state.candidates.length > 0 && (
        <ul className="pis-found-list">
          {state.candidates.map((candidate) => {
            const workId = workSourceId(candidate)
            const added = workId !== null
            const removed = reviewing && excluded.has(candidate.id)
            return (
              <li key={candidate.id} className="pis-found-item" data-removed={removed ? 'true' : 'false'} data-in-work={added ? 'true' : 'false'}>
                <div className="pis-found-text">
                  <b>{candidate.title}</b>
                  <small>{authorLine(candidate)}</small>
                  <span className="pis-found-labels">{provenanceLabels(candidate, state.fullText[candidate.id]).map((label) => <em key={label}>{label}</em>)}</span>
                  {candidate.provider.includes('hrcak') && candidate.url ? <small className="pis-found-attribution"><a href={candidate.url} target="_blank" rel="noopener noreferrer">Izvor metapodataka: Hrčak</a></small> : null}
                </div>
                {reviewing
                  ? <button type="button" onClick={() => foundSources.exclude(projectId, candidate.id, !removed)} aria-label={`${removed ? 'Vrati' : 'Ukloni'} izvor ${candidate.title}`}>{removed ? 'Vrati' : 'Ukloni'}</button>
                  : variant === 'drawer'
                    ? added
                      ? <button type="button" onClick={() => { foundSources.exclude(projectId, candidate.id); onRemoveSource?.(workId as string) }} aria-label={`Ukloni iz rada ${candidate.title}`}>Ukloni</button>
                      : <button type="button" className="is-primary" onClick={() => void add(candidate)} aria-label={`Dodaj u rad ${candidate.title}`}>Dodaj u rad</button>
                    : <span className="pis-found-state">{added ? 'U radu' : 'Nije u radu'}</span>}
              </li>
            )
          })}
        </ul>
      )}
      {variant === 'drawer' && (state.maybe?.length ?? 0) > 0 && (
        <details className="pis-found-maybe">
          <summary>Možda relevantno ({state.maybe?.length}): ne ulaze u rad dok ih ne dodaš</summary>
          <ul className="pis-found-list">
            {(state.maybe ?? []).map((candidate) => {
              const added = workSourceId(candidate) !== null
              const reason = relevanceReasonOf(candidate)
              return (
                <li key={candidate.id} className="pis-found-item" data-in-work={added ? 'true' : 'false'}>
                  <div className="pis-found-text">
                    <b>{candidate.title}</b>
                    <small>{authorLine(candidate)}</small>
                    {reason && <small className="pis-found-reason">{reason}</small>}
                  </div>
                  {added ? <span className="pis-found-state">U radu</span> : <button type="button" onClick={() => void add(candidate)} aria-label={`Dodaj u rad ${candidate.title}`}>Dodaj u rad</button>}
                </li>
              )
            })}
          </ul>
        </details>
      )}
      {variant === 'drawer' && !state.candidates.length && state.phase !== 'searching' && <p className="pis-found-note">Pretraga koristi naslov rada. Pronađeni izvori ne ulaze u rad dok ih ne dodaš.</p>}
    </section>
  )
}
