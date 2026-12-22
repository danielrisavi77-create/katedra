'use client'

import { useId, useMemo, useRef, useState } from 'react'

import { formatNotes, formatReport, SOURCE_LABEL } from '../../../../lib/academic/document-format'
import { firstAuthorLabel } from '../../../../lib/academic/author-names'
import { getBrowserStorage } from '../../../../lib/manuscript/browser-storage'
import { citedSourceOrder } from '../../../../lib/manuscript/citation-check'
import { isSafeManuscriptHref } from '../../../../lib/manuscript/links'
import { isChapterTask, type LiveSession } from '../../../../lib/manuscript/live-writing'
import { manuscriptBodyText } from '../../../../lib/manuscript/reference-list'
import type { ManuscriptSourceV1, ManuscriptV1 } from '../../../../lib/manuscript/types'
import { readVersionHistory } from '../../../../lib/manuscript/versions-history'
import { FoundSourcesPanel } from '../sources/found-sources-panel'
import { StudioIcon } from './studio-icons'
import { plural, searchChapters, studioRepairs } from './studio-model'
import { PlanCard } from './studio-plan'
import { summarizeFinished, wordCount } from './studio-stats'
import { hasScreenFont, type StudioFormat } from './use-document-format'
import { useModal } from './use-modal'

export type OverviewTab = 'sadrzaj' | 'izvori' | 'provjera' | 'izgled'

export interface WorkOverviewProps {
  session: LiveSession
  manuscript?: ManuscriptV1
  format: StudioFormat
  tab: OverviewTab
  sourceId: string | null
  onTab: (tab: OverviewTab, sourceId?: string | null) => void
  onClose: () => void
  onJump: (taskId: string, match?: string) => void
  onOpenWhole?: () => void
  /** Zašto se cijeli rad još ne može otvoriti; null kad može. */
  wholeBlocked: string | null
  showFoundSources: boolean
  zoom: number
  onZoom: (zoom: number) => void
  notesShown: boolean
  onNotes: (shown: boolean) => void
  lektaHref?: string
  onExportDocx?: () => void
  onPrepareDefense?: () => void
  onAcceptAll?: () => void
  acceptBusy?: boolean
  onRestoreVersion?: (versionId: string) => void
}

const TABS: ReadonlyArray<{ key: OverviewTab; label: string }> = [
  { key: 'sadrzaj', label: 'Sadržaj' }, { key: 'izvori', label: 'Izvori' }, { key: 'provjera', label: 'Provjera' }, { key: 'izgled', label: 'Izgled' },
]
const CHAPTER_STATE = { pending: 'čeka pisanje', running: 'piše se', done: 'napisano', needs_decision: 'čeka tvoju odluku', error: 'zastoj' } as const

/** Pregled rada: sadržaj s traženjem, izvori, provjera s verzijama i izgled iz profila fakulteta. */
export function WorkOverview(props: WorkOverviewProps) {
  const { tab, manuscript, onClose } = props
  const rootRef = useRef<HTMLDivElement>(null)
  const id = useId()
  useModal(rootRef, onClose)
  const tabs = manuscript ? TABS : TABS.filter((item) => item.key === 'sadrzaj' || item.key === 'provjera')
  const move = (delta: number) => {
    const next = tabs[(tabs.findIndex((item) => item.key === tab) + delta + tabs.length) % tabs.length]
    props.onTab(next.key)
    rootRef.current?.querySelector<HTMLElement>(`[data-tab="${next.key}"]`)?.focus()
  }
  return (
    <div className="lws-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div ref={rootRef} className="lws-sheet-dialog" role="dialog" aria-modal="true" aria-label="Pregled rada" tabIndex={-1}>
        <div className="lws-tabs">
          <div role="tablist" aria-label="Pregled rada" onKeyDown={(event) => { if (event.key === 'ArrowRight') move(1); if (event.key === 'ArrowLeft') move(-1) }}>
            {tabs.map((item) => <button key={item.key} type="button" role="tab" data-tab={item.key} id={`${id}-${item.key}`} aria-controls={`${id}-panel`} aria-selected={tab === item.key} tabIndex={tab === item.key ? 0 : -1} onClick={() => props.onTab(item.key)}>{item.label}</button>)}
          </div>
          <button type="button" className="lws-round" aria-label="Zatvori pregled" onClick={onClose}><StudioIcon name="close" /></button>
        </div>
        <div className="lws-tab-panel" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`} key={tab}>
          {tab === 'sadrzaj' && <Contents {...props} />}
          {tab === 'izvori' && manuscript && <Sources {...props} manuscript={manuscript} />}
          {tab === 'provjera' && <Review {...props} />}
          {tab === 'izgled' && manuscript && <Look {...props} />}
        </div>
      </div>
    </div>
  )
}

function Contents({ session, manuscript, onJump, onOpenWhole, wholeBlocked }: WorkOverviewProps) {
  const [query, setQuery] = useState('')
  const chapters = session.tasks.filter(isChapterTask)
  const hits = useMemo(() => searchChapters(session, query), [session, query])
  const searching = query.trim().length >= 2
  const plan = session.plan?.plan
  return (
    <>
      {onOpenWhole && <button type="button" className="lws-btn is-primary is-wide" disabled={wholeBlocked !== null} onClick={onOpenWhole}>{wholeBlocked ?? 'Otvori cijeli rad'}</button>}
      <input type="search" className="lws-search" aria-label="Traži u radu" placeholder="Traži u radu" value={query} onChange={(event) => setQuery(event.target.value)} />
      {searching ? (
        hits.length ? <ul className="lws-rows" aria-label="Rezultati traženja">{hits.map((hit, index) => (
          <li key={`${hit.taskId}-${hit.paragraph}-${index}`}><button type="button" className="lws-row" onClick={() => onJump(hit.taskId, hit.match)}><span>{hit.before}<mark>{hit.match}</mark>{hit.after}<small>{session.chapters[hit.taskId]?.title}</small></span></button></li>
        ))}</ul> : <p className="lws-meta" role="status">Nema rezultata u napisanom tekstu.</p>
      ) : (
        <ul className="lws-rows" aria-label="Poglavlja rada">
          {chapters.map((task) => {
            const chapter = session.chapters[task.id]
            const state = chapter?.decision === 'accepted' ? 'u rukopisu' : chapter?.decision === 'rejected' ? 'odbačeno' : CHAPTER_STATE[task.status]
            const words = chapter?.text ? wordCount(chapter.text) : 0
            const reachable = Boolean(chapter?.text) || task.status === 'running' || task.status === 'error'
            return <li key={task.id} data-status={task.status}><button type="button" className="lws-row" disabled={!reachable} onClick={() => onJump(task.id)}><span><strong>{task.title}</strong><small>{state}{words ? `, ${words} riječi` : ''}</small></span>{reachable && <StudioIcon name="next" />}</button></li>
          })}
          {!chapters.length && <li><p className="lws-meta">Poglavlja se pojavljuju ovdje kad je plan gotov.</p></li>}
        </ul>
      )}
      {session.assumptions && session.assumptions.length > 0 && (
        <details className="lws-more"><summary>Pretpostavke s kojima se piše</summary><ul>{session.assumptions.map((item) => <li key={item}>{item}</li>)}</ul></details>
      )}
      {plan?.approval && <details className="lws-more"><summary>Odobreni plan</summary><PlanCard plan={plan} sources={manuscript?.sources} streaming={false} canRevise={false} compact={false} workType={manuscript?.workType} awaiting={false} /></details>}
    </>
  )
}

const who = (source: ManuscriptSourceV1) => {
  const people = (source.authors ?? '').split(';').map((item) => firstAuthorLabel(item.trim())).filter(Boolean)
  const names = people.length > 2 ? `${people[0]} i sur.` : people.join(' i ')
  return [names || source.title, source.year].filter(Boolean).join(', ')
}

function sourceHref(source: ManuscriptSourceV1): string | null {
  const value = source.urlOrDoi?.trim()
  if (!value) return null
  const href = /^10\.\d{4,}\//.test(value) ? `https://doi.org/${value}` : value
  return /^https?:/i.test(href) && isSafeManuscriptHref(href) ? href : null
}

function Sources({ session, manuscript, sourceId, onTab, onJump, showFoundSources }: WorkOverviewProps & { manuscript: ManuscriptV1 }) {
  const { sources } = manuscript
  const usage = useMemo(() => {
    const map = new Map<string, Array<{ taskId: string; title: string }>>()
    for (const task of session.tasks.filter(isChapterTask)) {
      const chapter = session.chapters[task.id]
      if (!chapter?.text || chapter.decision === 'rejected') continue
      for (const index of citedSourceOrder(chapter.text, sources)) map.set(sources[index].id, [...(map.get(sources[index].id) ?? []), { taskId: task.id, title: chapter.title }])
    }
    return map
  }, [session, sources])
  const inManuscript = useMemo(() => new Set(citedSourceOrder(manuscriptBodyText(manuscript), sources).map((index) => sources[index].id)), [manuscript, sources])
  const selected = sources.find((source) => source.id === sourceId)
  if (selected) {
    const href = sourceHref(selected)
    const used = usage.get(selected.id) ?? []
    return (
      <>
        <button type="button" className="lws-btn is-quiet lws-back" onClick={() => onTab('izvori', null)}><StudioIcon name="back" /> Svi izvori</button>
        <h3>{selected.title}</h3>
        <p className="lws-meta">{[selected.authors, selected.year, selected.venue].filter(Boolean).join(' · ')}</p>
        {selected.abstract ? <blockquote className="lws-quote">{selected.abstract}</blockquote> : <p className="lws-meta">Za ovaj izvor nema sažetka u projektu.</p>}
        {selected.abstract && <p className="lws-meta">Sažetak iz registra, ne odlomak iz punog teksta. Tvrdnju i stranicu provjeri u samom izvoru.</p>}
        {selected.notes && <p>{selected.notes}</p>}
        {used.length > 0 && <><h4>Citiran u</h4><ul className="lws-rows">{used.map((item) => <li key={item.taskId}><button type="button" className="lws-row" onClick={() => onJump(item.taskId)}><span><strong>{item.title}</strong></span><StudioIcon name="next" /></button></li>)}</ul></>}
        {href && <a className="lws-btn is-wide" href={href} target="_blank" rel="noopener noreferrer">Otvori izvor</a>}
      </>
    )
  }
  return (
    <>
      {sources.length ? <ul className="lws-rows" aria-label="Izvori rada">{sources.map((source) => {
        const used = usage.has(source.id) || inManuscript.has(source.id)
        return <li key={source.id}><button type="button" className="lws-row" onClick={() => onTab('izvori', source.id)}><span><strong>{who(source)}</strong><small>{source.title}</small><small>{used ? 'citiran u radu' : 'nije citiran'}{source.abstract ? ', ima sažetak' : ''}</small></span><StudioIcon name="next" /></button></li>
      })}</ul> : <p className="lws-meta">U projektu još nema izvora.</p>}
      {showFoundSources && <FoundSourcesPanel manuscript={manuscript} variant="studio" />}
    </>
  )
}

function Review({ session, manuscript, onJump, lektaHref, onExportDocx, onPrepareDefense, onAcceptAll, acceptBusy, onRestoreVersion }: WorkOverviewProps) {
  const repairs = studioRepairs(session)
  const summary = manuscript ? summarizeFinished(session, manuscript) : null
  const history = useMemo(() => manuscript ? readVersionHistory(getBrowserStorage(), manuscript.projectId) : null, [manuscript])
  const versions = [...(history?.versions ?? [])].reverse()
  const [confirming, setConfirming] = useState<string | null>(null)
  const checks = session.tasks.filter(isChapterTask).filter((task) => (session.chapters[task.id]?.citations?.counts.total ?? 0) > 0 && session.chapters[task.id]?.decision !== 'rejected')
  const first = summary?.chaptersWithMarkers[0]
  const nothing = !repairs.length && !checks.length && !session.audit && (!summary || summary.words === 0)
  return (
    <>
      {nothing && <p className="lws-meta">Provjera počinje čim se napiše prvo poglavlje.</p>}
      {repairs.length > 0 && (
        <section aria-label="Popravljeno bez tebe">
          <h3>Popravljeno bez tebe</h3>
          <ul className="lws-rows">{repairs.map((repair) => <li key={repair.id}><div className="lws-row"><span><strong>{repair.title}</strong><small>{repair.detail}</small></span>{repair.taskId && <button type="button" className="lws-btn" onClick={() => onJump(repair.taskId as string)}>Pokaži</button>}</div></li>)}</ul>
        </section>
      )}
      {summary && summary.words > 0 && (
        <section aria-label="Prije predaje">
          <h3>Prije predaje</h3>
          <ol className="lws-todo">
            {summary.undecided > 0 && <li>{summary.undecided} {plural(summary.undecided, 'poglavlje čeka', 'poglavlja čekaju', 'poglavlja čeka')} tvoju odluku. Prihvaćeno ulazi u rukopis i u Word.{onAcceptAll && summary.undecided > 1 && <> <button type="button" className="lws-btn" disabled={acceptBusy} onClick={onAcceptAll}>Prihvati sve</button></>}</li>}
            {summary.markers > 0 && first && <li>Dodaj izvor ili ublaži {summary.markers} {plural(summary.markers, 'tvrdnju', 'tvrdnje', 'tvrdnji')}. <button type="button" className="lws-btn" onClick={() => onJump(first.taskId)}>Pokaži</button></li>}
            {summary.pageChecks > 0 && <li>Potvrdi stranicu u izvoru za {summary.pageChecks} {plural(summary.pageChecks, 'citat', 'citata', 'citata')}.</li>}
            {summary.auditSerious > 0 && <li>Pročitaj {summary.auditSerious} {plural(summary.auditSerious, 'važan nalaz', 'važna nalaza', 'važnih nalaza')} završnog pregleda. <button type="button" className="lws-btn" onClick={() => onJump('audit')}>Pokaži</button></li>}
            <li>Pročitaj rad jednom do kraja, oko {summary.minutes} minuta.</li>
          </ol>
        </section>
      )}
      {checks.length > 0 && (
        <section aria-label="Nalazi provjere citata">
          <h3>Citati</h3>
          <ul className="lws-rows">{checks.map((task) => { const total = session.chapters[task.id].citations?.counts.total ?? 0; return <li key={task.id}><button type="button" className="lws-row" onClick={() => onJump(task.id)}><span><strong>{task.title}</strong><small>{total} {plural(total, 'mjesto za provjeru', 'mjesta za provjeru', 'mjesta za provjeru')}</small></span><StudioIcon name="next" /></button></li> })}</ul>
        </section>
      )}
      {manuscript && (
        <section aria-label="Verzije">
          <h3>Verzije</h3>
          {versions.length ? <ul className="lws-rows">{versions.map((version) => (
            <li key={version.id}><div className="lws-row"><span><strong>{version.label}</strong><small>{new Date(version.createdAt).toLocaleString('hr-HR')}, {version.wordCount} riječi</small></span>
              {onRestoreVersion && (confirming === version.id
                ? <span className="lws-confirm" role="group" aria-label={`Vratiti verziju: ${version.label}?`}><button type="button" className="lws-btn is-primary" onClick={() => { setConfirming(null); onRestoreVersion(version.id) }}>Potvrdi</button><button type="button" className="lws-btn" onClick={() => setConfirming(null)}>Odustani</button></span>
                : <button type="button" className="lws-btn" aria-label={`Vrati verziju: ${version.label}`} onClick={() => setConfirming(version.id)}>Vrati</button>)}
            </div></li>
          ))}</ul> : <p className="lws-meta">{history?.status === 'available' ? 'Još nema spremljenih verzija rukopisa.' : 'Povijest verzija na ovom uređaju nije dostupna.'}</p>}
          <p className="lws-meta">Verzije čuvaju prihvaćeni rukopis na ovom uređaju. Prije vraćanja sprema se i trenutni tekst.</p>
        </section>
      )}
      <div className="lws-actions">
        {onExportDocx && <button type="button" className="lws-btn is-primary" onClick={onExportDocx}>Preuzmi Word</button>}
        {lektaHref && <a className="lws-btn" href={lektaHref} target="_blank" rel="noopener">Provjeri formu</a>}
        {onPrepareDefense && manuscript?.workType !== 's' && <button type="button" className="lws-btn" onClick={onPrepareDefense}>Pripremi obranu</button>}
      </div>
      <p className="lws-meta">Formu dokumenta (margine, fontove, polja, popis literature) provjerava Lekta, ne Katedra.</p>
    </>
  )
}

const LOOK_KEYS = ['font', 'size', 'lineSpacing', 'marginsCm', 'justified', 'pageNumbers', 'footnoteSize', 'citation'] as const

function Look({ format, zoom, onZoom, notesShown, onNotes }: WorkOverviewProps) {
  const report = formatReport(format.format).filter((line) => (LOOK_KEYS as readonly string[]).includes(line.key))
  const missing = format.ready && !format.facts.profileFound
  return (
    <>
      <h3>Izgled prema fakultetu</h3>
      {!format.ready ? <p role="status" className="lws-meta">Učitavam profil fakulteta.</p> : formatNotes(format.facts).map((note) => <p key={note} className={missing ? 'lws-note is-warning' : 'lws-meta'} role="note">{note}{missing ? ' Odaberi fakultet u podacima o radu da rad dobije njegov font, prored i margine.' : ''}</p>)}
      <dl className="lws-look">{report.map((line) => <div key={line.key}><dt>{line.label}</dt><dd>{line.value}<small data-source={line.source}>{SOURCE_LABEL[line.source]}</small></dd></div>)}</dl>
      {!hasScreenFont(format.format.font.value) && <p className="lws-meta">Ako uređaj nema font {format.format.font.value}, na zaslonu se vidi sličan. Word datoteka nosi točan naziv fonta.</p>}
      <div className="lws-option"><span>Veličina teksta na zaslonu</span><button type="button" className="lws-btn" aria-label="Manji tekst" disabled={zoom <= 0.85} onClick={() => onZoom(Math.max(0.85, Math.round((zoom - 0.1) * 100) / 100))}>A−</button><button type="button" className="lws-btn" aria-label="Veći tekst" disabled={zoom >= 1.6} onClick={() => onZoom(Math.min(1.6, Math.round((zoom + 0.1) * 100) / 100))}>A+</button></div>
      <div className="lws-option"><span>Bilješke agenata u tekstu</span><button type="button" className="lws-btn" aria-pressed={notesShown} onClick={() => onNotes(!notesShown)}>{notesShown ? 'Sakrij' : 'Prikaži'}</button></div>
    </>
  )
}
