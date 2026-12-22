'use client'

import { lazy, Suspense, useEffect, useMemo, useState } from 'react'

import { formatNotes, formatReport, resolveDocumentFormat, SOURCE_LABEL, type DocumentFacts } from '../../lib/academic/document-format'
import { loadDocumentFacts } from '../../lib/academic/profile-hint-client'
import type { LiveSession } from '../../lib/manuscript/live-writing'
import type { ManuscriptV1 } from '../../lib/manuscript/types'
import { plural } from '../pisi/components/live-writing/studio-model'
import { useDocumentFormat } from '../pisi/components/live-writing/use-document-format'
import { lektaUrl } from '../pisi/components/project-drawer'
import { formatDuration, type DemoSummary } from './demo-model'
import { DUCTURA_PANEL, DUCTURA_TODO_OZNAKA, type DucturaPanelTekst } from './ductura-tekst'

// Isti brojač stranica kao završna kartica i "Cijeli rad" u studiju; učitava se tek na završnom zaslonu.
const PageCounter = lazy(() => import('../pisi/components/live-writing/whole-work').then((module) => ({ default: module.PageCounter })))
const numberFormat = new Intl.NumberFormat('hr-HR')

function Metric({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="demo-metric">
      <dt className="demo-label">{label}</dt>
      <dd><span className="demo-metric-value">{value}</span>{note && <span className="demo-metric-note">{note}</span>}</dd>
    </div>
  )
}

type CitationFindings = DemoSummary['citationFindings']

/** Neuspjela AI provjera nikad se ne prikazuje kao dovršena provjera bez nalaza. */
function citationValue(findings: CitationFindings): string {
  if (findings.failedChapters > 0) return 'nije dovršena'
  return findings.checkedChapters ? 'provedena' : 'nije provedena'
}

/** Stanje provjere, ne zadatak: izvore popravlja Katedra, student o njima ovdje ne dobiva naloge. */
function citationNote(findings: CitationFindings): string | undefined {
  if (findings.failedChapters > 0) {
    return `AI provjera nije uspjela u ${findings.failedChapters} pogl.; dovršeno ${findings.checkedChapters} pogl.`
  }
  if (!findings.checkedChapters) return undefined
  return `${findings.checkedChapters} pogl., ${findings.total ? `${findings.total} ${plural(findings.total, 'nalaz', 'nalaza', 'nalaza')}` : 'bez nalaza'}`
}

export function DemoEndScreen({ summary, session, manuscript, onExportDocx, ductura = DUCTURA_PANEL, loadFacts = loadDocumentFacts }: {
  summary: DemoSummary
  session: LiveSession
  manuscript: ManuscriptV1
  onExportDocx: () => void
  ductura?: DucturaPanelTekst
  loadFacts?: typeof loadDocumentFacts
}) {
  const [facts, setFacts] = useState<DocumentFacts | null>(null)
  useEffect(() => {
    let alive = true
    loadFacts(manuscript.meta.profileId, manuscript.meta.unitId)
      .catch((): DocumentFacts => ({ profileFound: false, packUnavailable: true }))
      .then((loaded) => { if (alive) setFacts(loaded) })
    return () => { alive = false }
  }, [loadFacts, manuscript.meta.profileId, manuscript.meta.unitId])
  const report = useMemo(() => facts ? formatReport(resolveDocumentFormat(facts, { citationStyle: manuscript.meta.citationStyle })) : [], [facts, manuscript.meta.citationStyle])
  const notes = useMemo(() => facts ? formatNotes(facts) : [], [facts])

  const layout = useDocumentFormat(manuscript)
  /** Broj stranica iz istog rasporeda kao u studiju; dok nije izračunat, ne prikazuje se procjena. */
  const [pageCount, setPageCount] = useState<number | null>(null)

  const { finished, sources, citationFindings } = summary
  const showDuctura = ductura.popunjeno && ductura.odlomci.some((text) => text.trim())

  return (
    <section className="demo-end" aria-labelledby="demo-end-title">
      {finished.words > 0 && layout.ready && <div className="lws demo-count" aria-hidden="true"><Suspense fallback={null}><PageCounter session={session} manuscript={manuscript} format={layout} onCount={setPageCount} /></Suspense></div>}
      <h2 id="demo-end-title">{finished.complete ? 'Rad je napisan' : 'Sažetak demonstracije'}</h2>
      <p className="demo-reading demo-end-title">{manuscript.title}</p>

      <dl className="demo-metrics">
        <Metric label="Vrijeme izrade" value={formatDuration(summary.durationMs)} />
        <Metric label="Riječi" value={numberFormat.format(finished.words)} />
        {pageCount !== null && <Metric label="Stranice" value={numberFormat.format(pageCount)} note="cijeli dokument" />}
        <Metric label="Izvori na popisu rada" value={String(sources.total)} note={sources.total ? `identitet potvrđen: ${sources.verified}` : 'popis izvora je prazan'} />
        <Metric label="Provjera citata" value={citationValue(citationFindings)} note={citationNote(citationFindings)} />
        {summary.authorPlaces > 0 && <Metric label="Vlastiti podaci autora" value={String(summary.authorPlaces)} note="mjesta koja zna samo autor" />}
        <Metric label="Završni pregled" value={summary.auditDone ? `${summary.auditFindings} ${plural(summary.auditFindings, 'nalaz', 'nalaza', 'nalaza')}` : 'nije proveden'} note={summary.auditDone ? `ozbiljnih ${finished.auditSerious}` : undefined} />
        <Metric label="Izjava o korištenju AI alata" value={summary.statementWritten ? 'prijedlog napisan' : 'nije napisana'} />
      </dl>
      {finished.undecided > 0 && (
        <p className="demo-hint" role="note">{`Poglavlja koja još čekaju odluku: ${finished.undecided}. U Word ulaze samo poglavlja prihvaćena u radnoj ploči.`}</p>
      )}

      <section className="demo-block" aria-labelledby="demo-spec-title">
        <h3 id="demo-spec-title">Opseg i pravila fakulteta</h3>
        <p>{summary.plannedPages !== null ? `Plan rada: oko ${summary.plannedPages} str. bez literature.${pageCount !== null ? ` Cijeli dokument s naslovnicom, sadržajem i literaturom: ${pageCount} str.` : ''}` : 'Plan rada nije nastao, pa opseg nije uspoređen.'}</p>
        {!facts && <p role="status">Učitavam profil fakulteta.</p>}
        {notes.map((note) => <p key={note} className="demo-hint" role="note">{note}</p>)}
        {report.length > 0 && (
          <table className="demo-table">
            <caption className="demo-label">Izgled dokumenta za Word</caption>
            <thead><tr><th scope="col">Postavka</th><th scope="col">Vrijednost</th><th scope="col">Podrijetlo</th></tr></thead>
            <tbody>
              {report.map((line) => (
                <tr key={line.key} data-source={line.source}>
                  <th scope="row">{line.label}</th>
                  <td>{line.value}</td>
                  <td>{SOURCE_LABEL[line.source]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="demo-hint">Katedra ovim vrijednostima slaže Word. Je li dokument formalno ispravan, provjerava samo Lekta.</p>
      </section>

      <div className="demo-actions">
        <button type="button" className="demo-btn is-primary" onClick={onExportDocx}>Preuzmi Word prema pravilima fakulteta</button>
        <a className="demo-btn" href={lektaUrl(manuscript)} target="_blank" rel="noopener">Provjeri formu u Lekti</a>
      </div>

      <section className="demo-block demo-ductura" aria-labelledby="demo-ductura-title">
        <h3 id="demo-ductura-title">{ductura.naslov}</h3>
        {showDuctura
          ? ductura.odlomci.filter((text) => text.trim()).map((text, index) => <p key={index} className="demo-reading">{text}</p>)
          : <p className="demo-todo" role="note" data-todo="ductura">{DUCTURA_TODO_OZNAKA}</p>}
      </section>
    </section>
  )
}
