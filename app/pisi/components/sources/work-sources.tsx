'use client'

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'

import { createEvidenceStore, type EvidenceStore } from '../../../../lib/evidence/store'
import { screenSourcesTask } from '../../../../lib/manuscript/ai-task-client'
import type { SourceScreenSnapshot } from '../../../../lib/manuscript/ai-task-contract'
import { foundSources, type SourceCandidate } from '../../../../lib/manuscript/source-discovery'
import { sourceDoi } from '../../../../lib/manuscript/source-list'
import { PROVENANCE_LABEL, sourceProvenance } from '../../../../lib/manuscript/source-provenance'
import {
  OVERRIDE_MIN_CHARS, SCREEN_BATCH, SCREEN_CALL_COST_LABEL, screeningState, screenTopic, sourcesToScreen, VERDICT_LABEL, withOverride,
  type SourceScreeningUpdate,
} from '../../../../lib/manuscript/source-verdict'
import type { ManuscriptSourceV1, ManuscriptV1 } from '../../../../lib/manuscript/types'
import { screenWorkSources, workScreeningNote, type ScreenCallResult } from '../live-writing/source-stage'
import { SourceFullTextActions } from './source-full-text-actions'
import './work-sources.css'

export type ScreenCall = (manuscript: ManuscriptV1, snapshot: SourceScreenSnapshot) => Promise<ScreenCallResult>

/** Naplaćen probir kroz /api/chat (source_screen); presude potpisuje server i šalje ih tek nakon naplate. */
export const defaultScreenCall: ScreenCall = (manuscript, sourceScreen) => screenSourcesTask({ manuscript, sourceScreen })

export const SCREEN_COST_NOTE = `Provjera relevantnosti je naplaćen AI poziv iz proračuna Passa (${SCREEN_CALL_COST_LABEL} za do ${SCREEN_BATCH} izvora).`

/** DOI (i kao poveznica) ili mrežna adresa; ostalo bi ušlo u popis literature kao adresa izvora. */
const LINK_OR_DOI = /^(?:https?:\/\/[^\s.]+\.\S+|(?:doi:\s*)?10\.\d{4,9}\/\S+|(?:[\w-]+\.)+[a-z]{2,}(?:\/\S*)?)$/i

const errorText = (cause: unknown) => cause instanceof Error && cause.message ? cause.message : 'Provjera relevantnosti trenutno nije dostupna.'

/**
 * Literatura: izvori rada sa stanjem probira relevantnosti za temu (odluka vlasnika 2026-12-12: svaki izvor mora biti
 * relevantan). Katedra koristi samo izvore s presudom "da" ili studentove izvore uz pisano obrazloženje (ide u izjavu o
 * AI-ju). Ručno dodan izvor se odmah provjerava; studentov izvor se nikad ne briše sam, samo se vidljivo ne koristi.
 */
export function WorkSources({ manuscript, onAddSource, onRemoveSource, onUpdateSources, onReplaceSource, screenCall = defaultScreenCall, evidenceStore }: {
  manuscript: ManuscriptV1
  onAddSource: (source: ManuscriptSourceV1) => void
  onRemoveSource: (id: string) => void
  onUpdateSources?: (update: SourceScreeningUpdate) => void
  onReplaceSource?: (source: ManuscriptSourceV1) => void
  screenCall?: ScreenCall
  evidenceStore?: EvidenceStore
}) {
  const [sourceTitle, setSourceTitle] = useState('')
  const [sourceUrl, setSourceUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const store = useMemo(() => evidenceStore ?? createEvidenceStore(), [evidenceStore])
  const unscreened = sourcesToScreen(manuscript)
  const topic = screenTopic(manuscript.title)

  const screen = async (sources: readonly ManuscriptSourceV1[], base: ManuscriptV1) => {
    setError('')
    setNote('')
    if (!onUpdateSources) return
    if (topic.replace(/[^\p{L}\p{N}]+/gu, '').length < 3) { setError('Relevantnost izvora provjerava se za naslov rada. Upiši naslov rada pa pokušaj ponovno.'); return }
    setBusy(true)
    try {
      const outcome = await screenWorkSources({ sources, topic, screenSources: (snapshot) => screenCall(base, snapshot) })
      if (outcome.kind === 'aborted') return
      const { update } = outcome.result
      if (Object.keys(update.screenings).length || update.remove.length) onUpdateSources(update)
      const rated = outcome.result.admitted + outcome.result.removed.length + outcome.result.blocked.length
      if (outcome.kind !== 'error' || rated) setNote(workScreeningNote(outcome.result))
      if (outcome.kind === 'error') setError(`${errorText(outcome.cause)} Neprovjereni izvori se ne koriste; pokušaj ponovno.`)
    } finally { setBusy(false) }
  }

  const addSource = () => {
    if (!sourceTitle.trim()) return
    if (sourceUrl.trim() && !LINK_OR_DOI.test(sourceUrl.trim())) { setNote(''); setError('To nije DOI ni poveznica. Upiši DOI (npr. 10.1234/abc) ili adresu (https://...), ili ostavi polje prazno.'); return }
    const source: ManuscriptSourceV1 = {
      id: `source-${crypto.randomUUID?.() || Date.now().toString(36)}`,
      title: sourceTitle.trim(),
      urlOrDoi: sourceUrl.trim() || undefined,
      origin: 'student',
      verified: false,
    }
    onAddSource(source)
    setSourceTitle('')
    setSourceUrl('')
    void screen([source], { ...manuscript, sources: [...manuscript.sources, source] })
  }

  const keep = (source: ManuscriptSourceV1) => {
    const next = withOverride(source, drafts[source.id] ?? '', new Date().toISOString())
    if (!next || !onReplaceSource) return
    onReplaceSource(next)
    setDrafts((current) => ({ ...current, [source.id]: '' }))
  }

  const withdraw = (source: ManuscriptSourceV1) => {
    if (!source.screening || !onReplaceSource) return
    const screening = { ...source.screening }
    delete screening.override
    onReplaceSource({ ...source, screening })
  }

  return (
    <div className="pis-work-sources">
      <div className="pis-inline-form"><input value={sourceTitle} onChange={(event) => setSourceTitle(event.target.value)} placeholder="Naslov izvora" /><input value={sourceUrl} onChange={(event) => setSourceUrl(event.target.value)} placeholder="DOI ili poveznica" /><button type="button" onClick={addSource} disabled={busy}>Dodaj</button></div>
      <p className="pis-boundary-note">Dodani izvor Katedra odmah provjerava za temu rada. {SCREEN_COST_NOTE}</p>
      <p className="pis-boundary-note"><a href="/podijeli">Podijeljene ili zalijepljene poveznice i datoteke</a></p>
      {unscreened.length > 0 && (
        <div className="pis-screen-banner" role="status">
          <p>{unscreened.length === 1 ? '1 izvor nije provjeren za temu rada, pa ga' : `${unscreened.length} izvora nije provjereno za temu rada, pa ih`} Katedra ne koristi u planu, poglavljima ni provjeri citata.</p>
          <button type="button" disabled={busy || !onUpdateSources} onClick={() => void screen(unscreened, manuscript)}>{busy ? 'Provjeravam…' : `Provjeri relevantnost izvora (${unscreened.length})`}</button>
        </div>
      )}
      {unscreened.length === 0 && manuscript.sources.length > 0 && onUpdateSources && (
        <details className="pis-screen-override">
          <summary>Ponovno provjeri sve izvore</summary>
          <p className="pis-boundary-note">Kad Katedra javi da provjera izvora više ne vrijedi (na primjer nakon promjene ključa na serveru), ponovna provjera daje nove presude. Izvor iz registra bez potvrđene relevantnosti tada izlazi iz rada, uz objašnjenje. {SCREEN_COST_NOTE}</p>
          <button type="button" disabled={busy} onClick={() => void screen(manuscript.sources, manuscript)}>{busy ? 'Provjeravam…' : `Ponovno provjeri sve izvore (${manuscript.sources.length})`}</button>
        </details>
      )}
      {note && <p className="pis-screen-note" role="status">{note}</p>}
      {error && <p className="pis-found-error" role="alert">{error}</p>}
      <ul className="pis-tool-list">
        {manuscript.sources.map((source) => {
          const state = screeningState(source, manuscript.title)
          const screening = source.screening
          const student = sourceProvenance(source) === 'student'
          const draft = drafts[source.id] ?? ''
          return (
            <li key={source.id} data-screening={state}>
              <div>
                <b>{source.title}</b>
                <small>{source.urlOrDoi || 'Bez poveznice'} · {PROVENANCE_LABEL[sourceProvenance(source)]} · {source.verified ? 'Identitet izvora provjeren' : 'provjeri prije uporabe'}</small>
                <small className="pis-screen-state">
                  {state === 'admitted' && `Relevantan za temu${screening?.reason ? `: ${screening.reason}` : ''}`}
                  {state === 'unscreened' && 'Nije provjeren za ovu temu: ne koristi se dok se ne provjeri.'}
                  {state === 'blocked' && screening && `${VERDICT_LABEL[screening.verdict]}${screening.reason ? `: ${screening.reason}` : ''}. Ne koristi se u radu.`}
                  {state === 'override' && screening?.override && `Zadržan uz tvoje obrazloženje (ide u izjavu o korištenju AI alata): ${screening.override.justification}`}
                </small>
                {state === 'blocked' && student && onReplaceSource && (
                  <details className="pis-screen-override">
                    <summary>Ipak koristi ovaj izvor (uz pisano obrazloženje)</summary>
                    <label>Zašto je ovaj izvor potreban za temu rada? Obrazloženje ide u izjavu o korištenju AI alata.
                      <textarea value={draft} onChange={(event) => setDrafts((current) => ({ ...current, [source.id]: event.target.value }))} maxLength={1000} rows={3} />
                    </label>
                    <button type="button" disabled={draft.replace(/\s+/g, ' ').trim().length < OVERRIDE_MIN_CHARS} onClick={() => keep(source)}>Zadrži uz obrazloženje</button>
                    <small>Najmanje {OVERRIDE_MIN_CHARS} znakova.</small>
                  </details>
                )}
                {state === 'override' && onReplaceSource && <button type="button" onClick={() => withdraw(source)}>Povuci obrazloženje</button>}
                {student && <OwnFullText projectId={manuscript.projectId} source={source} store={store} />}
              </div>
              <button type="button" onClick={() => onRemoveSource(source.id)}>Ukloni</button>
            </li>
          )
        })}
        {!manuscript.sources.length && <li className="is-empty">Još nema dodanih izvora.</li>}
      </ul>
    </div>
  )
}

/** Studentov izvor kao kandidat, da vlastiti PDF ide istim putem i istim provjerama kao uz pronađene izvore. */
export function ownCandidate(source: ManuscriptSourceV1): SourceCandidate {
  const doi = sourceDoi(source)
  const year = Number(source.year)
  return {
    id: source.id, title: source.title, year: Number.isFinite(year) && year > 0 ? year : null, venue: source.venue ?? null, type: 'other', doi,
    authors: (source.authors ?? '').split(';').map((name) => ({ family: name.split(',')[0].trim(), given: '' })).filter((author) => author.family),
    url: doi ? null : source.urlOrDoi ?? null, oaPdfUrl: null, abstract: source.abstract ?? null, language: null, citedBy: null, provider: [], peerReviewed: false, retrievedAt: '',
  }
}

/** "Dodaj PDF" uz ručno dodan izvor: bez toga student nema kamo priložiti literaturu koju već ima. */
function OwnFullText({ projectId, source, store }: { projectId: string; source: ManuscriptSourceV1; store: EvidenceStore }) {
  const get = useCallback(() => foundSources.get(projectId), [projectId])
  const state = useSyncExternalStore(foundSources.subscribe, get, get)
  const id = source.id
  // PDF priložen u ranijoj sjednici je u pohrani uređaja, a ne u stanju kartice.
  useEffect(() => {
    let live = true
    store.get(projectId, id).then((record) => {
      if (live && record) foundSources.set(projectId, (current) => ({ fullText: { ...current.fullText, [id]: 'read' }, ownPdf: [...new Set([...(current.ownPdf ?? []), id])] }))
    }, () => { /* bez pohrane stanje ostaje kakvo jest */ })
    return () => { live = false }
  }, [store, projectId, id])
  return <SourceFullTextActions projectId={projectId} candidate={ownCandidate(source)} sourceId={id} state={state} store={store} />
}
