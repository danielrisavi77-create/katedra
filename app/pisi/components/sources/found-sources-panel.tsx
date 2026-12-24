'use client'

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'

import { createEvidenceStore, type EvidenceStore } from '../../../../lib/evidence/store'
import {
  candidateToManuscriptSource, discoverRequestBody, fetchFullTexts, foundSources, fullTextKey, noteFullText, relevanceReasonOf, requestDiscover, screenSnapshot,
  QUOTA_STUDENT_ADVICE, quotaLine, quotaShortfalls, reviewedMap, searchWarnings,
  type FoundSourcesState, type SourceCandidate,
} from '../../../../lib/manuscript/source-discovery'
import { SCREEN_REASON_MIN } from '../../../../lib/manuscript/source-screening'
import { SCREEN_CALL_COST_LABEL, screeningFromRow, screenTopic, sourcesForAi, topicKey, VERDICT_LABEL } from '../../../../lib/manuscript/source-verdict'
import { defaultScreenCall, type ScreenCall } from './work-sources'
import { sourceDoi } from '../../../../lib/manuscript/source-list'
import { FULL_TEXT_LABEL, PROVENANCE_LABEL } from '../../../../lib/manuscript/source-provenance'
import type { ManuscriptSourceV1, ManuscriptV1 } from '../../../../lib/manuscript/types'
import { SourceFullTextActions } from './source-full-text-actions'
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
  /** Naplaćen probir jednog kandidata prije dodavanja (zadano /api/chat source_screen). */
  screenCall?: ScreenCall
}

/** Cijena jednog klika "Dodaj u rad" (probir relevantnosti jednog kandidata, gornja procjena). */
export const ADD_COST_NOTE = `"Dodaj u rad" najprije provjerava relevantnost izvora za temu (naplaćen AI poziv iz proračuna Passa, ${SCREEN_CALL_COST_LABEL}); u rad ulazi samo izvor kojem provjera potvrdi relevantnost s razlogom.`

/** fetch bez mreže baca TypeError s engleskim tekstom preglednika ("Failed to fetch"); studentu se ne pokazuje. */
function failureText(cause: unknown, fallback: string): string {
  if (cause instanceof TypeError) return 'Nema veze s poslužiteljem. Provjeri internet i pokušaj ponovno.'
  return cause instanceof Error && cause.message ? cause.message : fallback
}

export function FoundSourcesPanel({ manuscript, variant, onAddSource, onRemoveSource, fetchImpl, evidenceStore, screenCall = defaultScreenCall }: FoundSourcesPanelProps) {
  const projectId = manuscript.projectId
  const state = useFoundSources(projectId)
  const [error, setError] = useState('')
  /** Ishod probira po kandidatu (odbijen s razlogom) i kandidat koji se upravo provjerava. */
  const [verdicts, setVerdicts] = useState<Record<string, string>>({})
  const [screening, setScreening] = useState<string | null>(null)
  /** Kandidati kojima je probir za ovu temu već rekao "ne" ili "možda": ponovni klik ne naplaćuje isti probir. */
  const [rejected, setRejected] = useState<Record<string, string>>({})
  const topicNow = topicKey(manuscript.title)
  const isRejected = (id: string) => rejected[id] === topicNow
  const store = useMemo(() => evidenceStore ?? createEvidenceStore(), [evidenceStore])
  // Već spremljeni odlomci (ranija sjednica, vlastiti PDF) znače da je izvor pročitan.
  useEffect(() => {
    if (!state.candidates.length && !state.maybe?.length) return
    let live = true
    store.list(projectId).then((records) => {
      if (live && records.length) noteFullText(projectId, records, [])
    }, () => { /* bez pohrane stanje ostaje kakvo jest */ })
    return () => { live = false }
  }, [store, projectId, state.candidates, state.maybe])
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
      foundSources.set(projectId, (current) => ({ candidates: found.candidates, maybe: found.maybe, queries: found.queries, phase: 'done', excluded: current.excluded, quotaNeeds: found.quotaNeeds ?? null, warnings: searchWarnings(found.warnings), reviewed: reviewedMap([...found.candidates, ...found.reserve, ...found.maybe]) }))
    } catch (cause) {
      foundSources.set(projectId, { phase: 'done' })
      setError(failureText(cause, 'Pretraga izvora trenutno nije dostupna.'))
    }
  }

  /**
   * "Dodaj u rad" (Literatura): naplaćen probir relevantnosti jednog kandidata za temu rada; u rad samo uz potpisano "da"
   * s razlogom. "Ne" ili "možda" ostaje vidljivo uz kandidata, izvor ne ulazi.
   */
  const add = async (candidate: SourceCandidate) => {
    setError('')
    const topic = screenTopic(manuscript.title)
    if (topic.replace(/[^\p{L}\p{N}]+/gu, '').length < 3) { setError('Relevantnost izvora provjerava se za naslov rada. Upiši naslov rada pa pokušaj ponovno.'); return }
    setScreening(candidate.id)
    let screened
    try {
      const { frame } = await screenCall(manuscript, screenSnapshot({ topic, concepts: [], candidates: [{ ...candidate, foundational: false }] }))
      const row = frame?.verdicts.find((item) => item.id === candidate.id)
      if (!frame || !row) { setVerdicts((current) => ({ ...current, [candidate.id]: 'Provjera nije dala presudu, pa izvor nije dodan. Pokušaj ponovno.' })); return }
      if (row.verdict !== 'yes' || row.reason.trim().length < SCREEN_REASON_MIN) {
        setRejected((current) => ({ ...current, [candidate.id]: frame.topicKey }))
        setVerdicts((current) => ({ ...current, [candidate.id]: `Nije dodano: ${VERDICT_LABEL[row.verdict]}${row.reason ? ` (${row.reason})` : ''}.` }))
        return
      }
      screened = screeningFromRow(row, frame)
    } catch (cause) {
      setError(failureText(cause, 'Provjera relevantnosti trenutno nije dostupna.'))
      return
    } finally { setScreening(null) }
    setVerdicts((current) => ({ ...current, [candidate.id]: '' }))
    foundSources.exclude(projectId, candidate.id, false)
    onAddSource?.({ ...candidateToManuscriptSource(candidate), screening: screened })
    if (fullTextKey(candidate) === null || !store) return
    // Vlastiti ili ranije spremljeni tekst se ne prepisuje novim dohvatom.
    const stored = await store.get(projectId, candidate.id).catch(() => null)
    if (stored) { noteFullText(projectId, [stored], []); return }
    foundSources.set(projectId, (current) => ({ fullText: { ...current.fullText, [candidate.id]: 'pending' } }))
    const result = await fetchFullTexts(projectId, [candidate], { fetchImpl })
    let read = false
    for (const record of result.records) { try { await store.put(projectId, record); read = true } catch { read = false } }
    noteFullText(projectId, read ? [{ sourceId: candidate.id }] : [], read ? [] : result.failures.length ? result.failures : [{ id: candidate.id, code: 'no_answer' }])
  }

  // U prozoru za pregled broje se i izvori koji tek ulaze (neuklonjeni kandidati).
  const counted: Array<{ id: string; type?: string }> = [...sourcesForAi(manuscript), ...(reviewing ? state.candidates.filter((candidate) => !excluded.has(candidate.id) && workSourceId(candidate) === null) : [])]
  const short = state.quotaNeeds ? quotaShortfalls(state.quotaNeeds, counted, state.reviewed) : []
  const warnings = state.warnings ?? []
  const notice = short.length || warnings.length || state.awaitingQuota ? (
    <section className="pis-quota" data-variant={variant} aria-label="Vrste izvora i upozorenja pretrage">
      {short.length > 0 && <>
        <h4>Manjak po vrstama izvora</h4>
        <ul>{short.map((item) => <li key={item.id}>{quotaLine(item)}</li>)}</ul>
        <p>{QUOTA_STUDENT_ADVICE}</p>
      </>}
      {warnings.length > 0 && (
        <details>
          <summary>Upozorenja pretrage ({warnings.length})</summary>
          <ul>{warnings.map((text) => <li key={text}>{text}</li>)}</ul>
        </details>
      )}
      {state.awaitingQuota && (
        <div className="pis-quota-actions" role="group" aria-label="Odluka o manjku izvora">
          <button type="button" onClick={() => foundSources.answerQuota(projectId, false)}>Stani i dodaj izvore</button>
          <button type="button" onClick={() => foundSources.answerQuota(projectId, true)}>Svjesno nastavljam bez toga</button>
        </div>
      )}
    </section>
  ) : null

  if (variant === 'studio' && !state.candidates.length) return notice
  return (
    <>
    {notice}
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
      {variant === 'drawer' && <p className="pis-found-note">{ADD_COST_NOTE}</p>}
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
                  {verdicts[candidate.id] && <small className="pis-found-reason" role="status">{verdicts[candidate.id]}</small>}
                  {!removed && <SourceFullTextActions projectId={projectId} candidate={candidate} sourceId={workId ?? candidate.id} state={state} store={store} />}
                </div>
                {reviewing
                  ? <button type="button" onClick={() => foundSources.exclude(projectId, candidate.id, !removed)} aria-label={`${removed ? 'Vrati' : 'Ukloni'} izvor ${candidate.title}`}>{removed ? 'Vrati' : 'Ukloni'}</button>
                  : variant === 'drawer'
                    ? added
                      ? <button type="button" onClick={() => { foundSources.exclude(projectId, candidate.id); onRemoveSource?.(workId as string) }} aria-label={`Ukloni iz rada ${candidate.title}`}>Ukloni</button>
                      : <button type="button" className="is-primary" disabled={screening !== null || isRejected(candidate.id)} onClick={() => void add(candidate)} aria-label={`${isRejected(candidate.id) ? 'Nije relevantan za temu' : 'Dodaj u rad'} ${candidate.title}`}>{screening === candidate.id ? 'Provjeravam…' : isRejected(candidate.id) ? 'Nije relevantan' : 'Dodaj u rad'}</button>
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
                    {verdicts[candidate.id] && <small className="pis-found-reason" role="status">{verdicts[candidate.id]}</small>}
                    <SourceFullTextActions projectId={projectId} candidate={candidate} sourceId={workSourceId(candidate) ?? candidate.id} state={state} store={store} />
                  </div>
                  {added ? <span className="pis-found-state">U radu</span> : <button type="button" disabled={screening !== null || isRejected(candidate.id)} onClick={() => void add(candidate)} aria-label={`${isRejected(candidate.id) ? 'Nije relevantan za temu' : 'Dodaj u rad'} ${candidate.title}`}>{screening === candidate.id ? 'Provjeravam…' : isRejected(candidate.id) ? 'Nije relevantan' : 'Dodaj u rad'}</button>}
                </li>
              )
            })}
          </ul>
        </details>
      )}
      {variant === 'drawer' && !state.candidates.length && state.phase !== 'searching' && <p className="pis-found-note">Pretraga koristi naslov rada. Pronađeni izvori ne ulaze u rad dok ih ne dodaš.</p>}
    </section>
    </>
  )
}
