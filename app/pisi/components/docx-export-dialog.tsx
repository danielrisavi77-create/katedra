'use client'

import { useEffect, useMemo, useState } from 'react'

import { FocusTrap } from './focus-trap'
import { lektaUrl } from './project-drawer'
import { markUserChangesRecheckRequired } from '../../../lib/academic-suite/reconciliation'
import { cityFromInstitution, formatNotes, formatReport, resolveDocumentFormat, SOURCE_LABEL, type DocumentFacts } from '../../../lib/academic/document-format'
import { loadDocumentFacts } from '../../../lib/academic/profile-hint-client'
import { exportManuscriptDocx } from '../../../lib/manuscript/export-docx'
import { getBrowserStorage } from '../../../lib/manuscript/browser-storage'
import { rememberExport } from '../../../lib/manuscript/word-return'
import { citedReferenceList, manuscriptBodyText, referenceNotes } from '../../../lib/manuscript/reference-list'
import { LEGACY_COLORS, paletteName } from '../../../lib/manuscript/palette'
import { displayReferenceNotes, manuscriptDisplays, missingDisplayNotes } from '../../../lib/manuscript/displays'
import { abbreviationReport, consistencyNotes } from '../../../lib/manuscript/consistency'
import { openMarkNotes } from '../../../lib/manuscript/open-marks'
import { empiricalNotes } from '../../../lib/empirical/text-numbers'
import { termVariants } from '../../../lib/quality/field/check'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'

type Phase =
  | { kind: 'loading' }
  | { kind: 'ready' }
  | { kind: 'busy' }
  | { kind: 'done'; filename: string; pageNumberingFallback?: boolean; chartsAsTables?: number; diagramsAsTables?: number; figuresMissing?: number }
  | { kind: 'error' }

export function DocxExportDialog({
  manuscript,
  onClose,
  loadFacts = loadDocumentFacts,
  exportDocx = exportManuscriptDocx,
  now = () => new Date(),
}: {
  manuscript: ManuscriptV1
  onClose: () => void
  loadFacts?: typeof loadDocumentFacts
  exportDocx?: typeof exportManuscriptDocx
  now?: () => Date
}) {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' })
  const [facts, setFacts] = useState<DocumentFacts>({ profileFound: false })
  const [author, setAuthor] = useState('')
  const [mentor, setMentor] = useState(manuscript.meta.mentor || '')
  const [city, setCity] = useState('')
  const [year, setYear] = useState(String(now().getFullYear()))

  useEffect(() => {
    let alive = true
    loadFacts(manuscript.meta.profileId, manuscript.meta.unitId)
      .catch((): DocumentFacts => ({ profileFound: false, packUnavailable: true }))
      .then((loaded) => {
        if (!alive) return
        setFacts(loaded)
        setCity((current) => current || cityFromInstitution(loaded.institution) || '')
        setPhase({ kind: 'ready' })
      })
    return () => { alive = false }
  }, [loadFacts, manuscript.meta.profileId, manuscript.meta.unitId])

  const format = useMemo(() => resolveDocumentFormat(facts, manuscript.meta), [facts, manuscript.meta])
  const report = useMemo(() => formatReport(format), [format])
  const notes = useMemo(() => formatNotes(facts), [facts])
  const referenceNote = useMemo(() => referenceNotes(citedReferenceList(manuscriptBodyText(manuscript), manuscript.sources, format.citation.value.key)), [manuscript, format])
  const hasColored = useMemo(() => manuscriptDisplays(manuscript).some((item) => item.kind !== 'slika'), [manuscript])
  const displayNote = useMemo(() => [...missingDisplayNotes(manuscript), ...displayReferenceNotes(manuscript)], [manuscript])
  const markNote = useMemo(() => openMarkNotes(manuscript), [manuscript])
  const abbreviations = useMemo(() => abbreviationReport(manuscript).defined, [manuscript])
  const consistencyNote = useMemo(() => consistencyNotes(manuscript), [manuscript])
  const empiricalNote = useMemo(() => empiricalNotes(manuscript), [manuscript])
  const [withAbbreviations, setWithAbbreviations] = useState(true)
  const termNote = useMemo(() => {
    const variants = termVariants(manuscriptBodyText(manuscript)).slice(0, 5)
    return variants.length ? [`Isti pojam u više oblika: ${variants.map((item) => item.forms.map((form) => `"${form}"`).join(' / ')).join('; ')}. Odaberi jedan oblik i drži ga se u cijelom radu.`] : []
  }, [manuscript])
  const fallbackCount = report.filter((line) => line.source === 'zadano').length

  const download = async () => {
    setPhase({ kind: 'busy' })
    try {
      const result = await exportDocx(manuscript, format, {
        institution: facts.institution,
        unitName: facts.unitName || manuscript.meta.institution,
        program: manuscript.meta.program,
        author: author.trim() || undefined,
        mentor: mentor.trim() || undefined,
        city: city.trim() || undefined,
        year: year.trim(),
      }, { abbreviations: withAbbreviations ? abbreviations : [] })
      rememberExport(getBrowserStorage(), manuscript, { style: format.citation.value.key, accessDate: format.accessDate.value, language: format.language })
      setPhase({ kind: 'done', filename: result.filename, pageNumberingFallback: result.pageNumberingFallback, chartsAsTables: result.chartsAsTables, diagramsAsTables: result.diagramsAsTables, figuresMissing: result.figuresMissing })
    } catch {
      setPhase({ kind: 'error' })
    }
  }

  return (
    <div className="legal-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <FocusTrap onEscape={onClose}>
        <div className="legal-modal pis-export-dialog" role="dialog" aria-modal="true" aria-labelledby="pis-export-title" tabIndex={-1}>
          {phase.kind === 'done' ? (
            <>
              <h2 id="pis-export-title">Word je preuzet.</h2>
              <p>Datoteka <b>{phase.filename}</b> spremljena je na tvoj uređaj.</p>
              {phase.chartsAsTables ? <p className="pis-import-note" role="note" data-charts-as-tables>{`Preglednik nije uspio iscrtati ${phase.chartsAsTables === 1 ? 'jedan grafikon' : `${phase.chartsAsTables} grafikona`}, pa je u Wordu tablica istih podataka. Pokušaj ponovno u drugom pregledniku.`}</p> : null}
              {phase.diagramsAsTables ? <p className="pis-import-note" role="note" data-diagrams-as-tables>{`Preglednik nije uspio iscrtati ${phase.diagramsAsTables === 1 ? 'jedan dijagram' : `dijagrame (${phase.diagramsAsTables})`}, pa je u Wordu tablica istih podataka. Pokušaj ponovno u drugom pregledniku.`}</p> : null}
              {phase.figuresMissing ? <p className="pis-import-note" role="note" data-figures-missing>{`${phase.figuresMissing === 1 ? 'Jedna slika nije' : `${phase.figuresMissing} slika nije`} na ovom uređaju, pa u Wordu stoji natpis s napomenom. Slike ostaju na uređaju na kojem su dodane.`}</p> : null}
              {phase.pageNumberingFallback && <p className="pis-import-note" role="note" data-page-numbering-fallback>Profil traži brojeve stranica od Uvoda, ali rad nema dio naslovljen Uvod. Stranice su zato numerirane redom od prve stranice iza naslovnice.</p>}
              <p>Pri otvaranju Word pita smije li ažurirati polja. Odaberi Da: tako se popune sadržaj, popisi i brojevi stranica.</p>
              <div className="pis-export-next">
                <p><b>Sljedeći korak: provjera u Lekti.</b> Katedra je dokument samo složila. Je li formalno ispravan (margine, fontovi, polja, citati i popis literature), provjerava samo Lekta. Učitaj preuzetu datoteku u Lekti; nalazi se vraćaju u ovaj projekt.</p>
                <a className="pis-primary-button" href={lektaUrl(manuscript)} target="_blank" rel="noopener" onClick={() => { markUserChangesRecheckRequired() }}>Provjeri u Lekti</a>
              </div>
              <div className="pis-import-actions">
                <button type="button" className="pis-text-button" onClick={onClose}>Zatvori</button>
              </div>
            </>
          ) : (
            <>
              <h2 id="pis-export-title">Word prema pravilima fakulteta</h2>
              <p>Katedra slaže dokument prema podacima Lekta profila: naslovnica, sadržaj, numeracija naslova, brojevi stranica i popisi tablica i slika kad ih rad ima. Ne provjerava je li dokument formalno ispravan; to radi samo Lekta.</p>
              {phase.kind === 'loading' ? <p role="status">Učitavam profil fakulteta.</p> : (
                <>
                  {notes.map((note) => <p key={note} className="pis-import-note" role="note">{note}</p>)}
                  {markNote.map((note) => <p key={note} className="pis-import-note" role="note" data-open-marks>{note}</p>)}
                  {referenceNote.map((note) => <p key={note} className="pis-import-note" role="note" data-reference-note>{note}</p>)}
                  {hasColored && <p className="pis-import-note" role="note" data-display-colors>{format.displayRule ? format.displayRule.text : `Boje prikaza: ${paletteName(manuscript.meta.displayStyle?.colors ?? LEGACY_COLORS)}. Lekta profil tvog fakulteta o bojama ne kaže ništa; ako upute traže crno-bijelo, promijeni ih gumbom Boje u uređivaču.`}</p>}
                  {displayNote.map((note) => <p key={note} className="pis-import-note" role="note" data-display-note>{note}</p>)}
                  {termNote.map((note) => <p key={note} className="pis-import-note" role="note" data-term-note>{note}</p>)}
                  {consistencyNote.map((note) => <p key={note} className="pis-import-note" role="note" data-consistency-note>{note}</p>)}
                  {empiricalNote.map((note) => <p key={note} className="pis-import-note" role="note" data-empirical-note>{note}</p>)}
                  {abbreviations.length > 0 && (
                    <label className="pis-export-option"><input type="checkbox" checked={withAbbreviations} onChange={(event) => setWithAbbreviations(event.target.checked)} /> {`Dodaj popis kratica (${abbreviations.length}: ${abbreviations.slice(0, 4).map((item) => item.abbreviation).join(', ')}${abbreviations.length > 4 ? ', ...' : ''})`}</label>
                  )}
                  <table className="pis-export-values">
                    <caption>Izgled dokumenta</caption>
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
                  {fallbackCount > 0 && <p className="pis-import-note" role="note">{`Vrijednosti označene "zadano, provjeri s mentorom" (${fallbackCount}) nema u Lekta profilu tvog fakulteta. Provjeri ih u uputama fakulteta ili s mentorom.`}</p>}
                  <fieldset className="pis-meta-form pis-export-title-page">
                    <legend>Naslovnica</legend>
                    <label>Ime i prezime<input value={author} onChange={(event) => setAuthor(event.target.value)} autoComplete="name" /></label>
                    <label>Mentor<input value={mentor} onChange={(event) => setMentor(event.target.value)} /></label>
                    <label>Mjesto<input value={city} onChange={(event) => setCity(event.target.value)} /></label>
                    <label>Godina<input value={year} inputMode="numeric" onChange={(event) => setYear(event.target.value)} /></label>
                  </fieldset>
                  {format.titlePage.value.mentorRequired && !mentor.trim() && <p className="pis-import-note" role="note" data-mentor-required>Profil fakulteta traži ime mentora na naslovnici. Upiši ga prije preuzimanja.</p>}
                  <p className="pis-import-note">Podaci za naslovnicu ostaju samo u ovom dokumentu; Katedra ih ne sprema.</p>
                </>
              )}
              {phase.kind === 'error' && <p role="alert">Izvoz nije uspio. Rukopis je ostao spremljen; pokušaj ponovno.</p>}
              <div className="pis-import-actions">
                <button type="button" className="pis-primary-button" disabled={phase.kind === 'loading' || phase.kind === 'busy'} onClick={() => void download()}>{phase.kind === 'busy' ? 'Slažem dokument' : 'Preuzmi Word'}</button>
                <button type="button" className="pis-text-button" onClick={onClose}>Odustani</button>
              </div>
            </>
          )}
        </div>
      </FocusTrap>
    </div>
  )
}
