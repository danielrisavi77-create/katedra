'use client'

import { useEffect, useRef, useState } from 'react'

import LegalSummaryModal from '../../legal-summary-modal'
import type { LegacyWorkType } from '../../../lib/manuscript/types'
import { FocusTrap } from './focus-trap'
import { WITHDRAWAL_WAIVER_COPY, WITHDRAWAL_WAIVER_COPY_VERSION } from '../../../lib/stripe/withdrawal-waiver'

const PASS_PACKAGES: Record<LegacyWorkType, { key: string; name: string; price: string }> = {
  s: { key: 'seminarski', name: 'Seminarski Pass', price: '29,90 €' },
  z: { key: 'zavrsni', name: 'Završni Pass', price: '79,90 €' },
  d: { key: 'diplomski', name: 'Diplomski Pass', price: '129,90 €' },
  p: { key: 'specijalisticki', name: 'Specijalistički Pass', price: '200,00 €' },
  r: { key: 'doktorski', name: 'Doktorski Pass', price: '500,00 €' },
}

const PASS_INCLUDES: Record<LegacyWorkType, string[]> = {
  s: ['struktura i izvori', 'pisanje po sekcijama', 'revizija i Lekta handoff'],
  z: ['istraživačko pitanje i metodologija', 'pisanje i mentor review', 'priprema obrane i Lekta handoff'],
  d: ['plan istraživanja i literatura', 'sadržajne revizije', 'priprema obrane i Lekta handoff'],
  p: ['plan istraživanja i literatura', 'sadržajne revizije', 'priprema obrane i Lekta handoff'],
  r: ['plan istraživanja, izvorni doprinos i metodologija', 'sadržajne revizije i rasprava', 'priprema obrane i Lekta handoff'],
}

export function isPassSellable(workType: LegacyWorkType, sellablePasses: readonly string[] = []): boolean {
  return sellablePasses.includes(PASS_PACKAGES[workType].key)
}

type PassDialogProps = {
  open: boolean
  /** Kupnja je otvorena jer AI proračun aktivnog Passa nije dovoljan. */
  topUp?: boolean
  /** Server-validated allowlist (KATEDRA_SELLABLE_PASSES); default empty = nothing purchasable. */
  sellablePasses?: readonly string[]
  projectId: string
  workType: LegacyWorkType
  projectTitle?: string
  institution?: string
  program?: string
  mentor?: string
  deadline?: string
  /** Spremanje rukopisa na račun je uključeno; o tome ovisi opis gdje je tekst. */
  cloudSync?: boolean
  onClose: () => void
  onRedirect?: (url: string) => void
}

export function PassDialog(props: PassDialogProps) {
  if (!props.open) return null
  // Consent belongs to this visible purchase summary, never the next one.
  const contextKey = JSON.stringify([props.projectId, props.workType, props.projectTitle, props.institution, props.program, props.mentor, props.deadline])
  return <OpenPassDialog key={contextKey} {...props} />
}

function OpenPassDialog({
  open,
  topUp = false,
  projectId,
  workType,
  sellablePasses = [],
  projectTitle = 'Rad bez naslova',
  institution,
  program,
  mentor,
  deadline,
  cloudSync = false,
  onClose,
  onRedirect = (url) => window.location.assign(url),
}: PassDialogProps) {
  const [consent, setConsent] = useState(false)
  const [lockConsent, setLockConsent] = useState(false)
  const [waiverConsent, setWaiverConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const requestRef = useRef<AbortController | null>(null)
  useEffect(() => () => { requestRef.current?.abort() }, [])
  const pkg = PASS_PACKAGES[workType]
  const sellable = isPassSellable(workType, sellablePasses)

  if (!open) return null

  const checkout = async () => {
    if (!sellable || !consent || !lockConsent || !waiverConsent || busy) return
    setBusy(true)
    setError('')
    const controller = new AbortController()
    requestRef.current = controller
    try {
      const response = await fetch('/api/checkout', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ package: pkg.key, projectId, topic: projectTitle, lockConfirmation: true, withdrawalWaiver: true, withdrawalWaiverVersion: WITHDRAWAL_WAIVER_COPY_VERSION }),
      })
      const body = await response.json().catch(() => ({}))
      if (controller.signal.aborted) return
      if (!response.ok || typeof body.url !== 'string') throw new Error(body.error || 'Plaćanje trenutačno nije dostupno.')
      onRedirect(body.url)
    } catch (checkoutError) {
      if (controller.signal.aborted) return
      setError(checkoutError instanceof Error ? checkoutError.message : 'Plaćanje trenutačno nije dostupno.')
      setBusy(false)
    }
  }

  return (
    <div className="pis-pass-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
      <FocusTrap onEscape={() => { if (!busy) onClose() }}>
      <div className="pis-pass-dialog" role="dialog" aria-modal="true" aria-labelledby="pis-pass-title" aria-describedby="pis-pass-description" tabIndex={-1}>
        <button type="button" className="pis-pass-close" aria-label="Zatvori" onClick={onClose} disabled={busy}>×</button>
        <p className="pis-kicker">Project Pass</p>
        <h2 id="pis-pass-title">{pkg.name} za ovaj projekt</h2>
        {topUp && sellable && <p className="pis-pass-copy">AI proračun tvog Passa nije dovoljan za ovaj zahtjev. Kad je potrošen, novi Pass dodaje istom projektu još jedan proračun. Dok ga još ima, plaćanje se ne otvara. Ako se dio proračuna oslobodi dok plaćaš, novac se automatski vraća.</p>}
        <table className="pis-pass-invoice" aria-label="Narudžba">
          <tbody>
            <tr className="pis-pass-invoice-product">
              <td><b>{pkg.name}</b><span>za ovaj konkretan akademski projekt</span></td>
              <td>jednokratno</td>
            </tr>
            {PASS_INCLUDES[workType].map((item) => <tr key={item} className="pis-pass-invoice-included"><td>{item}</td><td>uključeno</td></tr>)}
            <tr className="pis-pass-invoice-total"><th scope="row">Ukupno</th><td><strong>{sellable ? pkg.price : 'Uskoro'}</strong></td></tr>
          </tbody>
        </table>
        <p id="pis-pass-description" className="pis-pass-copy">Pass otključava Katedrina uređivanja za ovaj rukopis. {cloudSync ? 'Rukopis je spremljen u lokalnoj pohrani ovog preglednika, a zadnja verzija i na tvom računu jer je spremanje na račun uključeno. Uz to na poslužitelj' : 'Rukopis je spremljen u lokalnoj pohrani ovog preglednika i ne sinkronizira se s računom. Na poslužitelj'} i AI dobavljača odlazi samo ono što pošalješ AI pisanju ili učitaš kao materijal, a privremene kopije se brišu najkasnije nakon 72 sata. Stripe obrađuje plaćanje.</p>
        <div className="pis-pass-summary" aria-label="Sažetak projekta">
          <div><span>Projekt</span><b>{projectTitle}</b></div>
          <div><span>Fakultet / smjer</span><b>{[institution, program].filter(Boolean).join(' · ') || 'Nije uneseno'}</b></div>
          <div><span>Mentor / rok</span><b>{[mentor, deadline].filter(Boolean).join(' · ') || 'Nije uneseno'}</b></div>
        </div>
        <div className="pis-pass-warning" role="note">
          <strong>VAŽNO</strong>
          <p>Ovaj Pass vrijedi samo za ovaj projekt i potvrđenu temu. Tema se nakon naplate ne može promijeniti. Za drugi rad potreban je novi projekt i novi Pass.</p>
          <p>Tema ovog projekta bit će zaključana nakon naplate.</p>
        </div>
        {!sellable && <p className="pis-pass-footnote" role="status">Ovaj Pass uskoro stiže i trenutačno se ne prodaje.</p>}
        {sellable && <>
        <label className="pis-pass-consent">
          <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
          <span>Prihvaćam <LegalSummaryModal type="uvjeti" triggerLabel="Uvjete korištenja" /> i <LegalSummaryModal type="privatnost" triggerLabel="Politiku privatnosti" />.</span>
        </label>
        <label className="pis-pass-consent pis-pass-lock-consent">
          <input type="checkbox" checked={lockConsent} onChange={(event) => setLockConsent(event.target.checked)} />
          <span>Potvrđujem da su podaci točni i razumijem da se nakon naplate tema ne može promijeniti.</span>
        </label>
        <label className="pis-pass-consent pis-pass-lock-consent">
          <input type="checkbox" checked={waiverConsent} onChange={(event) => setWaiverConsent(event.target.checked)} />
          <span>{WITHDRAWAL_WAIVER_COPY} <a href="/uvjeti#s5" target="_blank" rel="noopener">Pravo na odustajanje (Uvjeti, §5)</a></span>
        </label>
        {sellable && (!consent || !lockConsent || !waiverConsent) && !busy && <p id="pis-pass-submit-hint" className="pis-pass-footnote">Za nastavak potvrdi sva tri polja iznad.</p>}
        </>}
        {error && <p className="pis-pass-error" role="alert">{error}</p>}
        {sellable && <button type="button" className="pis-pass-submit" disabled={!consent || !lockConsent || !waiverConsent || busy} aria-describedby={(!consent || !lockConsent || !waiverConsent) && !busy ? 'pis-pass-submit-hint' : undefined} onClick={() => void checkout()}>
          {busy ? 'Otvaram Stripe…' : 'Nastavi na sigurno plaćanje'}
        </button>}
        <small className="pis-pass-footnote">Jednokratno plaćanje. Katedra ne vidi podatke tvoje kartice.</small>
      </div>
      </FocusTrap>
    </div>
  )
}
