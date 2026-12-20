'use client'

import type { LiveSession } from '../../../../lib/manuscript/live-writing'
import type { ManuscriptV1 } from '../../../../lib/manuscript/types'
import { summarizeFinished } from './studio-stats'
import { AuditCard } from './live-writing-studio'

function plural(count: number, one: string, few: string, many: string): string {
  const mod10 = count % 10
  const mod100 = count % 100
  return count === 1 ? one : mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14) ? few : many
}

export interface MobileFinishedProps {
  session: LiveSession
  manuscript: ManuscriptV1
  title: string
  onBack: () => void
  onShow: (taskId: string) => void
  lektaHref?: string
  onExportDocx?: () => void
  onPrepareDefense?: () => void
  onAcceptAll?: () => void
  acceptBusy?: boolean
}

/** Zaslon "Gotovo": brojke iz sesije i rukopisa, popis "Prije predaje" iz otvorenih oznaka i nalaza, izvoz i Lekta. */
export function MobileFinished({ session, manuscript, title, onBack, onShow, lektaHref, onExportDocx, onPrepareDefense, onAcceptAll, acceptBusy }: MobileFinishedProps) {
  const summary = summarizeFinished(session, manuscript)
  const workLabel = manuscript.workType === 's' ? 'Seminarski rad' : manuscript.workType === 'd' ? 'Diplomski rad' : manuscript.workType === 'p' ? 'Specijalistički rad' : manuscript.workType === 'r' ? 'Doktorski rad' : 'Završni rad'
  const first = summary.chaptersWithMarkers[0]
  const heading = summary.complete ? <>Rad je <em>napisan.</em></> : summary.words > 0 ? <>Rad je <em>u nastajanju.</em></> : <>Rad još <em>nije napisan.</em></>
  return (
    <main className="pis-mf" aria-labelledby="pis-mf-title">
      <div className="pis-mf-top">
        <button type="button" className="pis-ms-back pis-mf-back" aria-label="Natrag na rad" onClick={onBack}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" aria-hidden="true"><path d="M20 12H5M11 6l-6 6 6 6" /></svg></button>
        <span className="pis-mf-label">{[workLabel, manuscript.meta.institution].filter(Boolean).join(' · ')}</span>
      </div>
      <div className="pis-ms-rule" aria-hidden="true" />

      <h1 id="pis-mf-title" className="pis-mf-title pis-mf-rise">{heading}</h1>
      <p className="pis-mf-sub pis-mf-rise">{title}</p>

      <table className="pis-mf-stats pis-mf-rise">
        <tbody>
          <tr><th scope="row">Stranica (procjena)</th><td>{summary.pages || '–'}</td></tr>
          <tr><th scope="row">Izvora na popisu</th><td>{summary.sources}</td></tr>
          <tr className={summary.needsYou > 0 ? 'is-attention' : undefined}><th scope="row">Mjesta koja trebaju tebe</th><td>{summary.needsYou}</td></tr>
        </tbody>
      </table>

      <h2 className="pis-mf-label pis-mf-rise" style={{ marginTop: 26 }}>Prije predaje</h2>
      <ol className="pis-mf-list pis-mf-rise">
        {summary.undecided > 0 && (
          <li>
            {summary.undecided === 1 ? 'Jedno poglavlje čeka tvoju odluku' : `${summary.undecided} ${plural(summary.undecided, 'poglavlje čeka', 'poglavlja čekaju', 'poglavlja čeka')} tvoju odluku`}. Prihvaćeno ulazi u rukopis i u Word.
            {onAcceptAll && summary.undecided > 1 && <> <button type="button" disabled={acceptBusy} onClick={onAcceptAll}>Prihvati sve</button></>}
          </li>
        )}
        {summary.markers > 0 && first && <li>Dodaj izvor ili ublaži {summary.markers} {plural(summary.markers, 'tvrdnju', 'tvrdnje', 'tvrdnji')}. <button type="button" onClick={() => onShow(first.taskId)}>Pokaži</button></li>}
        {summary.pageChecks > 0 && <li>Potvrdi stranicu u izvoru za {summary.pageChecks} {plural(summary.pageChecks, 'citat', 'citata', 'citata')}.</li>}
        {summary.auditSerious > 0 && <li>Pročitaj {summary.auditSerious} {plural(summary.auditSerious, 'važan nalaz', 'važna nalaza', 'važnih nalaza')} završnog pregleda.</li>}
        {summary.minutes > 0 && <li>Pročitaj rad jednom do kraja, oko {summary.minutes} minuta.</li>}
        {summary.words === 0 && <li>Pričekaj da se napiše bar jedno poglavlje.</li>}
      </ol>

      <AuditCard session={session} lektaHref={lektaHref} />

      <div className="pis-mf-foot">
        {onExportDocx && <button type="button" className="pis-mf-btn" onClick={onExportDocx}>Preuzmi Word (.docx) <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" aria-hidden="true"><path d="M12 4v13M6 11l6 6 6-6M5 21h14" /></svg></button>}
        {summary.undecided > 0 && onExportDocx && <p className="pis-mf-note">U Word ulazi samo ono što je prihvaćeno u rukopis.</p>}
        <div className="pis-mf-links">
          {lektaHref ? <a href={lektaHref} target="_blank" rel="noopener">Provjeri formu</a> : null}
          {onPrepareDefense && manuscript.workType !== 's' ? <button type="button" onClick={onPrepareDefense}>Pripremi obranu</button> : null}
        </div>
        <p className="pis-mf-note">Formu dokumenta (margine, fontove, polja, popis literature) provjerava Lekta, ne Katedra.</p>
      </div>
    </main>
  )
}
