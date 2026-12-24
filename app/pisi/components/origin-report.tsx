'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import type { AiLedgerSnapshot } from '../../../lib/manuscript/ai-ledger'
import type { MentorTaskV1 } from '../../../lib/manuscript/mentor-feedback'
import type { OriginState } from '../../../lib/manuscript/origin-log'
import { buildOriginReport, formatDay, plural, share, type OriginReport } from '../../../lib/manuscript/origin-report'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'
import type { VersionHistory } from '../../../lib/manuscript/versions-history'
import { FocusTrap } from './focus-trap'
import './origin-report.css'

const TITLE = 'Kako je rad nastajao'

/** Ulaz u izvještaj iz Povijesti. Izvještaj se računa tek na zahtjev i nikamo se ne šalje. */
export function OriginReportLauncher({ manuscript, tasks, readOrigin, versionHistory, aiLedger, log }: {
  manuscript: ManuscriptV1
  tasks: readonly MentorTaskV1[]
  readOrigin: () => OriginState | null
  versionHistory?: VersionHistory
  aiLedger?: AiLedgerSnapshot
  log: ReadonlyArray<{ occurredAt: string; action: string; sectionId: string }>
}) {
  const [report, setReport] = useState<{ value: OriginReport; createdAt: Date } | null>(null)
  const open = () => setReport({
    createdAt: new Date(),
    value: buildOriginReport({
      manuscript, tasks, log, origin: readOrigin(),
      versions: versionHistory?.versions ?? [], versionStatus: versionHistory?.status ?? 'unavailable',
      aiEntries: aiLedger?.entries ?? [], aiStatus: aiLedger?.status ?? 'unavailable', aiIncomplete: Boolean(aiLedger?.gaps?.lost || aiLedger?.gaps?.failedWrites),
    }),
  })
  return (
    <div className="pis-origin-entry">
      <h4>{TITLE}</h4>
      <p>Pregled nastanka rada po danima i udio Katedre. Sam odlučuješ kome ga daješ.</p>
      <button type="button" className="pis-primary-button" disabled={versionHistory?.status === 'loading'} onClick={open}>Otvori izvještaj</button>
      {report && <OriginReportDialog report={report.value} createdAt={report.createdAt} title={manuscript.title} onClose={() => setReport(null)} />}
    </div>
  )
}

export function OriginReportDialog({ report, createdAt, title, onClose }: { report: OriginReport; createdAt: Date; title: string; onClose: () => void }) {
  const [printError, setPrintError] = useState(false)
  const dialogRef = useRef<HTMLDivElement>(null)
  const work = title || 'Rad bez naslova'

  // Ispis skriva ostatak aplikacije, a naslov dokumenta postaje predloženo ime PDF-a.
  useEffect(() => {
    const previous = document.title
    document.title = `${TITLE}, ${work}`
    document.body.dataset.originReport = 'open'
    return () => { document.title = previous; delete document.body.dataset.originReport }
  }, [work])

  const print = () => {
    if (typeof window.print !== 'function') { setPrintError(true); return }
    window.print()
  }
  const { totals, paragraphs } = report

  return createPortal(
    <div className="pis-origin-root">
      <FocusTrap>
        <div
          ref={dialogRef} className="pis-origin" role="dialog" aria-modal="true" aria-labelledby="pis-origin-title" tabIndex={-1}
          onMouseDown={(event) => event.stopPropagation()}
          // Escape zatvara samo izvještaj, ne i Alate ispod njega.
          onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.nativeEvent.stopPropagation(); onClose() } }}
        >
          <div className="pis-origin-toolbar">
            <button type="button" className="pis-primary-button" onClick={print}>Ispiši ili spremi PDF</button>
            <button type="button" className="pis-origin-close" onClick={onClose}>Zatvori</button>
          </div>
          {printError && <p className="pis-origin-toolbar" role="alert">Ovaj preglednik ne podržava ispis. Otvori Katedru u Safariju ili Chromeu.</p>}
          <article className="pis-origin-page">
            <header>
              <h2 id="pis-origin-title">{TITLE}</h2>
              <p className="pis-origin-work">{work}</p>
              <p>Izrađeno {createdAt.toLocaleString('hr-HR', { dateStyle: 'long', timeStyle: 'short' })}</p>
            </header>

            <section className="pis-origin-verdict" data-verdict={report.verdict} aria-label="Udio Katedre">
              <p className="pis-origin-headline">{report.headline}</p>
              <p>Ovo nije dokaz autorstva. Podaci su s uređaja i mogu se promijeniti ili obrisati.</p>
            </section>

            <section aria-labelledby="pis-origin-share">
              <h3 id="pis-origin-share">Tko je napisao sadašnji tekst</h3>
              <table>
                <thead><tr><th scope="col">Podrijetlo</th><th scope="col">Riječi</th><th scope="col">Udio</th></tr></thead>
                <tbody>
                  <tr><th scope="row">Predložila Katedra, prihvaćeno bez izmjene</th><td>{totals.katedra.toLocaleString('hr-HR')}</td><td>{share(totals.katedra, totals.total)}</td></tr>
                  <tr><th scope="row">Student upisao ili prepravio</th><td>{totals.student.toLocaleString('hr-HR')}</td><td>{share(totals.student, totals.total)}</td></tr>
                  <tr><th scope="row">Nije zabilježeno</th><td>{totals.unknown.toLocaleString('hr-HR')}</td><td>{share(totals.unknown, totals.total)}</td></tr>
                </tbody>
              </table>
              {paragraphs.total > 0 && <p>Odlomci: samo Katedrini {paragraphs.katedra}, Katedrini s izmjenama {paragraphs.revised}, samo studentovi {paragraphs.student}, s nezabilježenim dijelom {paragraphs.unknown}.</p>}
              {report.accepted.count > 0 && <p>Prihvaćeno je {plural(report.accepted.count, 'Katedrin prijedlog', 'Katedrina prijedloga', 'Katedrinih prijedloga')}, ukupno {plural(report.accepted.words, 'riječ', 'riječi', 'riječi')}.</p>}
            </section>

            <section aria-labelledby="pis-origin-sections">
              <h3 id="pis-origin-sections">Po poglavljima</h3>
              <table>
                <thead><tr><th scope="col">Poglavlje</th><th scope="col">Katedra</th><th scope="col">Student</th><th scope="col">Nije zabilježeno</th></tr></thead>
                <tbody>{report.sections.map((row) => <tr key={row.id}><th scope="row">{row.title}</th>{row.total ? <><td>{share(row.katedra, row.total)}</td><td>{share(row.student, row.total)}</td><td>{share(row.unknown, row.total)}</td></> : <td colSpan={3}>bez teksta</td>}</tr>)}</tbody>
              </table>
            </section>

            <section aria-labelledby="pis-origin-days">
              <h3 id="pis-origin-days">Po danima</h3>
              <ol className="pis-origin-days">{report.days.map(({ day, items }) => <li key={day}><h4><time dateTime={day}>{formatDay(day)}</time></h4><ul>{items.map((item, index) => <li key={index}>{item}</li>)}</ul></li>)}</ol>
            </section>

            <section aria-labelledby="pis-origin-sources">
              <h3 id="pis-origin-sources">Izvori</h3>
              {report.sources.length ? <ul>{report.sources.map((source) => <li key={source.id}><b>{source.title}</b><span>Podrijetlo: {source.origin}. Dodano: {source.added}</span></li>)}</ul> : <p>Rad nema dodanih izvora.</p>}
            </section>

            <section aria-labelledby="pis-origin-mentor">
              <h3 id="pis-origin-mentor">Primjedbe mentora</h3>
              {report.mentor.length ? <ul>{report.mentor.map((task) => <li key={task.id}><b>{task.text}</b><span>Stanje: {task.status}. Dodano: {task.added}{task.anchor ? `. Provjera: ${task.anchor}` : ''}</span></li>)}</ul> : <p>Nema upisanih primjedbi.</p>}
            </section>

            <section aria-labelledby="pis-origin-gaps">
              <h3 id="pis-origin-gaps">Što nije zabilježeno</h3>
              <ul>{report.gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul>
            </section>

            <section aria-labelledby="pis-origin-method">
              <h3 id="pis-origin-method">Kako se broji</h3>
              <ul>
                <li>Broje se riječi, zajedno s bilješkama i tablicama. Naslovi poglavlja se ne broje.</li>
                <li>Pet istih riječi zaredom kao u Katedrinu prijedlogu računa se kao Katedrin tekst, i kad su zalijepljene ili prepisane.</li>
                <li>Prijedlog koji je student uredio prije prihvaćanja računa se kao Katedrin.</li>
                <li>Zalijepljen, uvezen ili izdiktiran tekst nije zabilježen kao studentov. Umetak do tri riječi računa se kao upisan.</li>
                <li>Za upisani tekst ne znamo je li prepisan s drugog mjesta ili iz drugog AI alata.</li>
              </ul>
            </section>
          </article>
        </div>
      </FocusTrap>
    </div>,
    document.body,
  )
}
