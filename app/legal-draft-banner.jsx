// Zajednička oznaka za pravne tekstove koje vlasnik još nije odobrio.
// Tekst oznake je dio ugovora s testom (app/legal-drafts.test.js): ne mijenjati bez razloga.
export const LEGAL_DRAFT_LABEL = 'NACRT – čeka pravnu provjeru'

export function LegalDraftBanner({ children }) {
  return (
    <div className="panel legal-alert k-warn-banner" role="note">
      <strong>{LEGAL_DRAFT_LABEL}</strong>
      <span>
        {' '}
        Ovaj tekst je radni nacrt, nije pravni savjet i nije ga pregledao odvjetnik. Vrijednosti u
        uglatim zagradama još nisu poznate i moraju se popuniti prije objave.
        {children ? <> {children}</> : null}
      </span>
    </div>
  )
}
