'use client'

import { ThemeToggle } from '../../theme-toggle'
import type { CompletionScan } from '../../../lib/project/completion-scan'
import { buildProjectAuthRedirect } from '../../../lib/auth/project-redirect'
import { useMobileLayout } from '../../../lib/hooks/use-mobile-layout'
import { WORDS_PER_PAGE } from '../../../lib/manuscript/autopilot'

export type FreePlanOutlineItem = { id: string; title: string; targetWords?: number }

type FreeProjectPlanProps = {
  projectId: string
  title: string
  scan: CompletionScan
  authenticated?: boolean
  onContinue: () => void
  /** Mobilni zaslon "Plan": sadržaj rada iz rukopisa. Bez njega (ili bez onWrite) vrijedi stolni prikaz. */
  outline?: FreePlanOutlineItem[]
  workTypeLabel?: string
  institution?: string
  citationStyle?: string
  /** Glavna radnja mobilnog zaslona: otvara Pass ili pisanje. Odluku o plaćanju donosi roditelj. */
  onWrite?: () => void
}

function pagesLabel(words?: number): string {
  if (!words || words <= 0) return ''
  const pages = Math.max(1, Math.round(words / WORDS_PER_PAGE))
  return `${pages} str.`
}

export function FreeProjectPlan(props: FreeProjectPlanProps) {
  const mobile = useMobileLayout()
  if (mobile && props.onWrite && props.outline) return <MobilePlan {...props} outline={props.outline} onWrite={props.onWrite} />
  return <DesktopPlan {...props} />
}

function DesktopPlan({ projectId, title, scan, authenticated = false, onContinue }: FreeProjectPlanProps) {
  const registrationRedirect = buildProjectAuthRedirect(projectId)
  return (
    <main id="main-content" className="pis-onboarding pis-free-plan" aria-labelledby="free-plan-title">
      <div className="pis-onboarding-brand">
        <span className="pis-onboarding-brand-name"><span className="pis-brand-mark" aria-hidden="true">K</span><span>Katedra</span></span>
        <ThemeToggle />
      </div>
      <section className="pis-onboarding-step">
        <h1 id="free-plan-title">Znaš gdje si. Evo što slijedi.</h1>
        <p className="pis-onboarding-lead">{title ? `Za rad "${title}"` : 'Za tvoj projekt'} izdvojili smo ono što već imaš i tri najkorisnija sljedeća koraka.</p>

        {scan.strengths.length > 0 && (
          <section className="pis-scan-section" aria-labelledby="scan-strengths-title">
            <h2 id="scan-strengths-title">Već imaš</h2>
            <ul>{scan.strengths.map((item) => <li key={item}>{item}</li>)}</ul>
          </section>
        )}

        {scan.missing.length > 0 && (
          <section className="pis-scan-section" aria-labelledby="scan-missing-title">
            <h2 id="scan-missing-title">Nedostaje</h2>
            <ul>{scan.missing.map((item) => <li key={item}>{item}</li>)}</ul>
          </section>
        )}

        <section className="pis-scan-section" aria-labelledby="scan-next-title">
          <h2 id="scan-next-title">Sljedeća tri koraka</h2>
          <ol>{scan.nextActions.map((item) => <li key={item}>{item}</li>)}</ol>
        </section>

        <p className="pis-catalog-note">Ovo je besplatni projektni plan. Katedra ne generira puni rad bez aktivnog opsega i korisničke odluke.</p>
        <div className="pis-onboarding-actions">
          {!authenticated && <a className="pis-text-button" href={`/registracija?redirect=${encodeURIComponent(registrationRedirect)}`}>Spremi plan na račun</a>}
          <button type="button" className="pis-primary-button" data-primary-action="true" onClick={onContinue}>Nastavi u projektu</button>
        </div>
      </section>
    </main>
  )
}

/** Mobilni "Plan": naslov, sadržaj s točkastim vodilicama i jedna glavna radnja. Scan i granica proizvoda ostaju. */
function MobilePlan({ projectId, title, scan, authenticated = false, onContinue, outline, workTypeLabel, institution, citationStyle, onWrite }: FreeProjectPlanProps & { outline: FreePlanOutlineItem[]; onWrite: () => void }) {
  const registrationRedirect = buildProjectAuthRedirect(projectId)
  const totalWords = outline.reduce((sum, item) => sum + (item.targetWords || 0), 0)
  const totalPages = totalWords > 0 ? Math.max(1, Math.round(totalWords / WORDS_PER_PAGE)) : 0
  const kicker = ['Plan', workTypeLabel, institution].filter(Boolean).join(' · ')
  return (
    <main id="main-content" className="pis-mp" aria-labelledby="free-plan-title">
      <div className="pis-mp-top">
        <span className="pis-mp-label">Korak 2 od 2</span>
        {!authenticated && <a className="pis-mp-label pis-mp-save" href={`/registracija?redirect=${encodeURIComponent(registrationRedirect)}`}>Spremi plan na račun</a>}
      </div>
      <div className="pis-ms-rule" aria-hidden="true" />

      <p className="pis-mp-label pis-mp-rise">{kicker}</p>
      <h1 id="free-plan-title" className="pis-mp-title pis-mp-rise">{title || 'Rad bez naslova'}</h1>

      <section aria-labelledby="pis-mp-toc" className="pis-mp-rise" style={{ animationDelay: '.14s' }}>
        <h2 id="pis-mp-toc" className="k-visually-hidden">Sadržaj rada</h2>
        <ol className="pis-mp-toc">
          {outline.map((item, index) => (
            <li key={item.id} style={{ animationDelay: `${(0.2 + index * 0.05).toFixed(2)}s` }}>
              <span className="pis-mp-n">{index + 1}</span>
              <span className="pis-mp-chapter">{item.title}</span>
              <span className="pis-mp-leader" aria-hidden="true" />
              <span className="pis-mp-pages">{pagesLabel(item.targetWords)}</span>
            </li>
          ))}
        </ol>
        {(totalPages > 0 || citationStyle) && (
          <p className="pis-mp-total">{[totalPages > 0 ? `Oko ${totalPages} stranica` : '', citationStyle ? `citiranje ${citationStyle}` : ''].filter(Boolean).join(' · ')}</p>
        )}
      </section>

      <section className="pis-mp-scan" aria-label="Completion Scan">
        {scan.missing.length > 0 && <>
          <h2 className="pis-mp-label">Nedostaje</h2>
          <ul>{scan.missing.map((item) => <li key={item}>{item}</li>)}</ul>
        </>}
        <h2 className="pis-mp-label">Sljedeća tri koraka</h2>
        <ol>{scan.nextActions.map((item) => <li key={item}>{item}</li>)}</ol>
        <p className="pis-mp-note">Ovo je besplatni projektni plan. Katedra ne piše cijeli rad bez aktivnog Passa i tvoje odluke.</p>
      </section>

      <div className="pis-mp-foot">
        <button type="button" className="pis-mp-btn" data-primary-action="true" onClick={onWrite}>Napiši cijeli rad <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6" /></svg></button>
        <button type="button" className="pis-m-link" onClick={onContinue}>Nastavi u projektu</button>
      </div>
    </main>
  )
}
