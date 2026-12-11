'use client'

import { useEffect, useMemo, useState } from 'react'

import { formatNotes, formatReport, resolveDocumentFormat, SOURCE_LABEL, type DocumentFacts } from '../../lib/academic/document-format'
import { loadDocumentFacts } from '../../lib/academic/profile-hint-client'
import type { ManuscriptV1 } from '../../lib/manuscript/types'
import { lektaUrl } from '../pisi/components/project-drawer'
import { formatDuration, type DemoSummary } from './demo-model'
import { DUCTURA_PANEL, DUCTURA_TODO_OZNAKA, type DucturaPanelTekst } from './ductura-tekst'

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
  return findings.checkedChapters ? `${findings.total} za provjeru` : 'nije provedena'
}

function citationNote(findings: CitationFindings): string | undefined {
  const serious = findings.kriticno + findings.vazno
  if (findings.failedChapters > 0) {
    return `AI provjera nije uspjela u ${findings.failedChapters} pogl.; dovršeno ${findings.checkedChapters} pogl., lokalnih nalaza ${findings.total}, ozbiljnih ${serious}`
  }
  return findings.checkedChapters ? `${findings.checkedChapters} pogl., ozbiljnih ${serious}` : undefined
}

export function DemoEndScreen({ summary, manuscript, onExportDocx, ductura = DUCTURA_PANEL, loadFacts = loadDocumentFacts }: {
  summary: DemoSummary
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

  const { finished, sources, citationFindings } = summary
  const showDuctura = ductura.popunjeno && ductura.odlomci.some((text) => text.trim())

  return (
    <section className="demo-end" aria-labelledby="demo-end-title">
      <p className="demo-label">Demonstracija</p>
      <h2 id="demo-end-title">{finished.complete ? 'Rad je napisan' : 'Sažetak demonstracije'}</h2>
      <p className="demo-reading demo-end-title">{manuscript.title}</p>

      <dl className="demo-metrics">
        <Metric label="Vrijeme izrade" value={formatDuration(summary.durationMs)} />
        <Metric label="Riječi" value={numberFormat.format(finished.words)} note={finished.pages ? `oko ${finished.pages} str.` : undefined} />
        <Metric label="Izvori na popisu rada" value={String(sources.total)} note={sources.total ? `provjereno ${sources.verified}, neprovjereno ${sources.unverified}` : 'popis izvora je prazan'} />
        <Metric label="Provjera citata" value={citationValue(citationFindings)} note={citationNote(citationFindings)} />
        <Metric label="Mjesta za autora" value={String(finished.needsYou)} note={finished.needsYou ? `oznake ${finished.markers}, stranice za provjeru ${finished.pageChecks}` : undefined} />
        <Metric label="Završni pregled" value={summary.auditDone ? `${summary.auditFindings} nalaza` : 'nije proveden'} note={summary.auditDone ? `ozbiljnih ${finished.auditSerious}` : undefined} />
        <Metric label="Izjava o korištenju AI alata" value={summary.statementWritten ? 'prijedlog napisan' : 'nije napisana'} />
      </dl>
      {finished.undecided > 0 && (
        <p className="demo-hint" role="note">{`Poglavlja koja još čekaju odluku: ${finished.undecided}. U Word ulaze samo poglavlja prihvaćena u radnoj ploči.`}</p>
      )}

      <section className="demo-block" aria-labelledby="demo-spec-title">
        <h3 id="demo-spec-title" className="demo-label">Opseg i pravila fakulteta</h3>
        <p>{summary.plannedPages !== null ? `Plan rada: oko ${summary.plannedPages} str. bez literature. Napisano: oko ${finished.pages} str.` : 'Plan rada nije nastao, pa opseg nije uspoređen.'}</p>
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
        <h3 id="demo-ductura-title" className="demo-label">{ductura.naslov}</h3>
        {showDuctura
          ? ductura.odlomci.filter((text) => text.trim()).map((text, index) => <p key={index} className="demo-reading">{text}</p>)
          : <p className="demo-todo" role="note" data-todo="ductura">{DUCTURA_TODO_OZNAKA}</p>}
      </section>
    </section>
  )
}
