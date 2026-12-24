'use client'

// Ploča citata: izvor na koji citat upućuje, najbliži odlomci iz pohranjenog punog teksta i ishod ranije provjere.
// Prikazuje samo što postoji na ovom uređaju; ne zove model i ne ocjenjuje potporu.
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'

import { createEvidenceStore, type EvidenceStore } from '../../../../lib/evidence/store'
import { clipAtWord } from '../../../../lib/evidence/text'
import type { EvidenceSourceRecord } from '../../../../lib/evidence/types'
import { getBrowserStorage } from '../../../../lib/manuscript/browser-storage'
import { checkForSentence, findingVerdict, readCheck, type RememberedFinding, type SentenceCheck } from '../../../../lib/manuscript/citation-check-memory'
import type { CitationRef } from '../../../../lib/manuscript/citation-lens'
import { nearestPassages, type LensPassage } from '../../../../lib/manuscript/citation-lens-passages'
import { canonicalLink } from '../../../../lib/manuscript/reference-format'
import type { ManuscriptSourceV1 } from '../../../../lib/manuscript/types'
import type { CitationLens, LensState } from './citation-lens'
import './citation-lens.css'

const MODEL_NOTE = 'To je procjena modela, a ne dokaz.'
const ABSTRACT_CHARS = 700

type OpenState = Extract<LensState, { kind: 'open' }>
type Records = Record<string, EvidenceSourceRecord | null> | 'greska'

export interface CitationLensProps {
  lens: CitationLens
  projectId: string
  sectionId: string
  sources: readonly ManuscriptSourceV1[]
  /** Zamjenjivo radi testova; zadano IndexedDB uz memorijski fallback. */
  store?: EvidenceStore
}

export function CitationLensButton({ lens }: { lens: CitationLens }) {
  const open = useSyncExternalStore(lens.subscribe, lens.getSnapshot, lens.getSnapshot).kind === 'open'
  return <button type="button" className={open ? 'is-active' : ''} title="Izvor i odlomci citata kod pokazivača (Alt+Enter)" onMouseDown={(event) => event.preventDefault()} onClick={() => lens.openAtCaret()}>Izvor citata</button>
}

export function CitationLensPanel({ lens, projectId, sectionId, sources, store }: CitationLensProps) {
  const state = useSyncExternalStore(lens.subscribe, lens.getSnapshot, lens.getSnapshot)
  useEffect(() => { lens.setSources(sources) }, [lens, sources])
  // Uređivač bez ploče (npr. popis literature) ne smije ostati s oznakama citata.
  useEffect(() => () => lens.setSources(null), [lens])
  return (
    <>
      <p className="sr-only" role="status">{state.kind === 'open' ? 'Otvoren je izvor citata. Alt+Enter premješta fokus na ploču.' : state.kind === 'none' ? 'U ovom odlomku nema citata.' : ''}</p>
      {state.kind === 'none' && (
        <section className="pis-lens" aria-label="Izvor citata">
          <p>U ovom odlomku nema citata. Postavi pokazivač na citat ili ga dodirni.</p>
          <button type="button" className="pis-lens-close" aria-label="Zatvori ploču citata" onClick={() => lens.close({ focusEditor: true })}>×</button>
        </section>
      )}
      {state.kind === 'open' && <OpenPanel key={`${sectionId}:${state.from}`} state={state} lens={lens} projectId={projectId} sectionId={sectionId} sources={sources} store={store} />}
    </>
  )
}

function scrollerOf(element: Element): Element | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (parent.scrollHeight > parent.clientHeight && /auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent
  }
  return null
}

function OpenPanel({ state, lens, projectId, sectionId, sources, store: injected }: CitationLensProps & { state: OpenState }) {
  const store = useMemo(() => injected ?? createEvidenceStore(), [injected])
  const [records, setRecords] = useState<Records | null>(null)
  const panel = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const titleId = useId()
  const { spot, sentence, request, takeFocus } = state
  const ids = useMemo(() => [...new Set(spot.refs.flatMap((ref) => ref.sourceId ?? []))], [spot])
  const check = useMemo(() => checkForSentence(readCheck(getBrowserStorage(), projectId, sectionId), sentence.parts), [projectId, sectionId, sentence])

  useEffect(() => {
    let live = true
    Promise.all(ids.map(async (id) => [id, await store.get(projectId, id)] as const)).then(
      (rows) => { if (live) setRecords(Object.fromEntries(rows)) },
      () => { if (live) setRecords('greska') },
    )
    return () => { live = false }
  }, [ids, projectId, store])

  useEffect(() => { if (takeFocus) heading.current?.focus() }, [request, takeFocus])

  // Tipkovnica zaslona smanjuje vidljivi dio, a fiksna ploča bi ostala iza nje.
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const place = () => {
      const covered = Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop))
      panel.current?.style.setProperty('--pis-lens-lift', `${covered > 80 ? covered : 0}px`)
      panel.current?.style.setProperty('--pis-lens-view', `${Math.round(viewport.height)}px`)
    }
    place()
    viewport.addEventListener('resize', place)
    viewport.addEventListener('scroll', place)
    return () => { viewport.removeEventListener('resize', place); viewport.removeEventListener('scroll', place) }
  }, [])

  // Ploča ne smije prekriti citat koji je student upravo dodirnuo.
  useEffect(() => {
    if (!records) return
    const citation = lens.spotElement()
    const area = panel.current?.getBoundingClientRect()
    const at = citation?.getBoundingClientRect()
    if (citation && area && at && at.bottom > area.top && at.right > area.left && at.left < area.right) scrollerOf(citation)?.scrollBy(0, at.bottom - area.top + 24)
  }, [lens, records])

  const general = check.state === 'provjereno' ? check.findings.filter((finding) => !finding.sourceId) : []
  const elsewhere = check.state === 'provjereno' && check.findings.some((finding) => finding.sourceId && !ids.includes(finding.sourceId))

  return (
    <section ref={panel} className="pis-lens" aria-labelledby={titleId} onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); lens.close({ focusEditor: true }) } }}>
      <header>
        <h2 id={titleId} ref={heading} tabIndex={-1}>Izvor citata{ids.length > 1 ? ` (${ids.length})` : ''}</h2>
        <button type="button" className="pis-lens-close" aria-label="Zatvori ploču citata" onClick={() => lens.close({ focusEditor: panel.current?.contains(document.activeElement) })}>×</button>
      </header>
      {sentence.text && <p className="pis-lens-sentence">{clipAtWord(sentence.text, 260)}</p>}
      {spot.note !== undefined && <p className="pis-lens-note"><b>Fusnota:</b> {spot.note}</p>}
      <CheckSummary check={check} general={general} elsewhere={elsewhere} />
      {spot.refs.length === 0 && <p>U ovoj fusnoti nije prepoznat izvor s popisa.</p>}
      {spot.refs.map((ref, index) => (
        <RefCard
          key={`${ref.raw}:${index}`}
          reference={ref}
          repeated={ref.sourceId !== null && spot.refs.findIndex((other) => other.sourceId === ref.sourceId) < index}
          sources={sources}
          records={records}
          sentence={sentence}
          findings={check.state === 'provjereno' ? check.findings.filter((finding) => finding.sourceId === ref.sourceId && ref.sourceId !== null) : []}
        />
      ))}
      <p className="pis-lens-foot">Oblik citata provjerava Lekta.</p>
    </section>
  )
}

const dateText = (iso: string): string => {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : ` ${date.getDate()}. ${date.getMonth() + 1}. ${date.getFullYear()}.`
}

function Finding({ finding }: { finding: RememberedFinding }) {
  const model = finding.origin !== 'local'
  return <li><b>{findingVerdict(finding)}.</b> {finding.note} {model ? MODEL_NOTE : 'Nalaz lokalne provjere, bez modela.'}</li>
}

function CheckSummary({ check, general, elsewhere }: { check: SentenceCheck; general: RememberedFinding[]; elsewhere: boolean }) {
  if (check.state === 'nije_provjereno') return <p className="pis-lens-check">Veza ove rečenice s izvorom nije potvrđena: za ovaj tekst nema ranije provjere na ovom uređaju.</p>
  const reported = check.findings.some((finding) => finding.origin !== 'local')
  return (
    <div className="pis-lens-check">
      <p>{reported ? `Provjera citata${dateText(check.at)} ima nalaz za ovu rečenicu.` : `Provjera citata${dateText(check.at)} nije prijavila problem s ovom rečenicom. ${MODEL_NOTE}`}</p>
      {elsewhere && <p>Nalaz se odnosi na drugi izvor iz iste rečenice.</p>}
      {general.length > 0 && <ul>{general.map((finding, index) => <Finding key={index} finding={finding} />)}</ul>}
    </div>
  )
}

function RefCard({ reference, repeated, sources, records, sentence, findings }: { reference: CitationRef; repeated: boolean; sources: readonly ManuscriptSourceV1[]; records: Records | null; sentence: OpenState['sentence']; findings: RememberedFinding[] }) {
  const source = sources.find((item) => item.id === reference.sourceId)
  const record = records && records !== 'greska' && source ? records[source.id] ?? null : null
  const passages = useMemo(() => (record ? nearestPassages({ sentence: sentence.text, claim: sentence.claim, record, pages: reference.pages }) : []), [record, sentence, reference])
  if (repeated) return null
  if (!source) return <article className="pis-lens-source"><h3>{reference.raw}</h3><p>Na popisu izvora rada nema ovog izvora.</p></article>
  const href = canonicalLink(source.urlOrDoi)
  const others = reference.alsoMatches.flatMap((id) => sources.find((item) => item.id === id)?.title ?? [])
  return (
    <article className="pis-lens-source">
      <h3>{source.title}</h3>
      <p className="pis-lens-meta">{[source.authors, source.year].filter(Boolean).join(', ') || 'Autor i godina nisu upisani'}{reference.pages.length ? ` · citat navodi str. ${reference.pages.length > 1 ? `${reference.pages[0]} do ${reference.pages[reference.pages.length - 1]}` : reference.pages[0]}` : ''}</p>
      {reference.listYear && <p>Citat navodi drugu godinu, a izvor na popisu je iz {reference.listYear}. Provjeri misliš li na njega.</p>}
      {others.length > 0 && <p>Citat jednako odgovara i ovom izvoru: {others.join('; ')}. Provjeri na koji misliš.</p>}
      {findings.length > 0 && <ul>{findings.map((finding, index) => <Finding key={index} finding={finding} />)}</ul>}
      {href && /^https?:\/\//i.test(href) ? <p><a href={href} target="_blank" rel="noopener noreferrer">Otvori izvor<span className="sr-only"> {source.title} (nova kartica)</span></a></p> : <p className="pis-lens-meta">Uz izvor nema upisane poveznice.</p>}
      {!records ? <p role="status">Učitavam građu…</p>
        : records === 'greska' ? <p>Pohrana izvora na ovom uređaju nije dostupna.</p>
        : <Material record={record} passages={passages} abstract={source.abstract} />}
    </article>
  )
}

function Material({ record, passages, abstract }: { record: EvidenceSourceRecord | null; passages: LensPassage[]; abstract?: string }) {
  if (passages.length) {
    const [first, ...rest] = passages
    return (
      <>
        <h4>Najbliži odlomci</h4>
        <p className="pis-lens-meta">Izabrani po zajedničkim riječima. Pročitaj podupiru li rečenicu.</p>
        <Passage passage={first} />
        {rest.length > 0 && <details><summary>{rest.length === 1 ? 'Još jedan odlomak' : `Još ${rest.length} odlomka`}</summary>{rest.map((passage) => <Passage key={passage.id} passage={passage} />)}</details>}
      </>
    )
  }
  return (
    <>
      <p>{record ? 'Puni tekst je na ovom uređaju, ali u njemu nije nađen odlomak blizak ovoj rečenici.' : 'Na ovom uređaju nema punog teksta ovog izvora, pa nema ni odlomka.'}</p>
      {abstract?.trim() && <details><summary>Sažetak izvora</summary><p className="pis-lens-meta">Ovo je sažetak, a ne odlomak punog teksta.</p><blockquote>{clipAtWord(abstract, ABSTRACT_CHARS)}</blockquote></details>}
    </>
  )
}

function Passage({ passage }: { passage: LensPassage }) {
  return (
    <figure>
      <blockquote>{passage.text}</blockquote>
      <figcaption>{passage.page}{passage.citedPage ? ', stranica iz citata' : ''}{passage.literal ? '. Navod iz rečenice doslovno stoji u ovom odlomku.' : ''}</figcaption>
    </figure>
  )
}
