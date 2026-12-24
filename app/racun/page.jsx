'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { currentViewer } from '../../lib/manuscript/local-owner'
import { SignOut } from './sign-out'
import { ThemeToggle } from '../theme-toggle'
import BrandMark from '../brand-mark'
import { createCloudSyncClient } from '../../lib/manuscript/cloud-sync'
import { createWithdrawalReference } from '../../lib/security/withdrawal-reference'
import '../katedra-scoped.css'
import '../racun.css'

const WORK_LABELS = { seminarski: 'Seminarski rad', zavrsni: 'Završni rad', diplomski: 'Diplomski rad', specijalisticki: 'Specijalistički rad', doktorski: 'Doktorski rad' }
// Vrsta rada dolazi kao oznaka ugovora (zavrsni, katedra_zavrsni); nepoznatu prikazujemo kako je stigla.
const workLabel = (value) => WORK_LABELS[String(value || '').replace(/^katedra_/, '')] || value
const dateLabel = (value) => {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('hr-HR')
}

function storageText(copies) {
  if (copies > 0) return `Na računu su spremljene zadnje verzije rukopisa (radova: ${copies}). Starije lokalne verzije ostaju na uređaju na kojem su nastale.`
  if (copies === 0) return 'Rukopis i lokalne verzije ostaju na ovom uređaju. Na računu nema spremljenih rukopisa.'
  return 'Rukopis se sprema na uređaju na kojem pišeš. Na račun se sprema samo ako si to uključio.'
}

export default function RacunPage() {
  const [step, setStep] = useState('idle') // idle | confirm | done
  const [reason, setReason] = useState('')
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [referenceId, setReferenceId] = useState('')
  const [account, setAccount] = useState(null)
  const [accountState, setAccountState] = useState('loading') // loading | ready | unauthorized | error
  const [accountError, setAccountError] = useState('')
  const [accountAttempt, setAccountAttempt] = useState(0)
  const [cloudCopies, setCloudCopies] = useState(null)
  const [cloudWorks, setCloudWorks] = useState([])
  const [deleteStep, setDeleteStep] = useState('idle')
  const [deleteConfirmation, setDeleteConfirmation] = useState('')
  const [deleteError, setDeleteError] = useState('')
  const [deleteLoading, setDeleteLoading] = useState(false)

  useEffect(() => {
    let active = true
    fetch('/api/account')
      .then(async (response) => {
        const data = await response.json().catch(() => ({}))
        if (!response.ok) {
          if (active) {
            if (response.status === 401) setAccountState('unauthorized')
            else {
              setAccountError(data.error || 'Račun trenutno nije dostupan.')
              setAccountState('error')
            }
          }
          return
        }
        if (active) { setAccount(data); setAccountState('ready') }
      })
      .catch(() => {
        if (active) {
          setAccountError('Račun trenutno nije dostupan.')
          setAccountState('error')
        }
      })
    return () => { active = false }
  }, [accountAttempt])

  // Tekst o pohrani ovisi o stvarnom stanju na računu: broj spremljenih radova, null dok se ne zna ili kad popis nije dostupan.
  const accountReady = accountState === 'ready'
  useEffect(() => {
    if (!accountReady) return undefined
    let active = true
    createCloudSyncClient().list()
      .then((items) => { if (active) { setCloudCopies(items.length); setCloudWorks(items) } })
      .catch(() => { if (active) setCloudCopies(null) })
    return () => { active = false }
  }, [accountReady])

  const retryAccount = () => {
    setAccountError('')
    setAccountState('loading')
    setAccountAttempt((n) => n + 1)
  }

  const hasSession = accountState === 'ready' || accountState === 'error'

  const projectRows = Array.isArray(account?.projects) ? account.projects : null
  const passRows = Array.isArray(account?.passes) ? account.passes : null
  const usageSummary = account?.usage && typeof account.usage === 'object' ? account.usage : null

  const submit = async () => {
    setLoading(true)
    setError('')
    try {
      const resp = await fetch('/api/withdrawal', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reason: reason || undefined, referenceId }),
      })
      const data = await resp.json()
      if (!resp.ok) { setError(data.error || 'Zahtjev nije uspio.'); return }
      setResult(data)
      setStep('done')
    } catch {
      setError('Zahtjev trenutno nije dostupan.')
    } finally {
      setLoading(false)
    }
  }

  const requestAccountDeletion = async (event) => {
    event.preventDefault()
    setDeleteLoading(true)
    setDeleteError('')
    try {
      const response = await fetch('/api/account/delete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmation: deleteConfirmation }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok || body?.error) throw new Error(body.error || 'Brisanje računa trenutno nije dostupno.')
      setDeleteStep('done')
    } catch (deleteFetchError) {
      setDeleteError(deleteFetchError.message)
    } finally {
      setDeleteLoading(false)
    }
  }

  return (
    <div className="katedra-page racun-page">
      <main className="wrap" id="main-content">
        <div className="theme-utility-row"><Link href="/pisi" className="racun-back">Natrag na Katedru</Link><ThemeToggle /></div>
        <h1 className="racun-title">Moj račun</h1>

        {accountState === 'unauthorized' && (
          <section className="panel racun-login" aria-labelledby="racun-login-title">
            <BrandMark size="lg" />
            <h2 id="racun-login-title">Prijavi se u svoj račun</h2>
            <p>Račun, projekti i Passovi vide se tek nakon prijave.</p>
            <Link href="/prijava?redirect=/racun" className="copy-btn k-auth-primary-btn racun-login-btn">Prijavi se</Link>
            <p className="racun-login-alt">Nemaš račun? <Link href="/registracija?redirect=/racun" className="racun-link">Registriraj se</Link></p>
          </section>
        )}
        {accountState === 'loading' && <p role="status" aria-busy="true" className="k-muted-sm">Učitavam tvoj račun…</p>}
        {accountState === 'error' && (
          <div className="racun-error" role="alert">
            <p>{accountError} Tvoji podaci nisu izgubljeni.</p>
            <button type="button" className="copy-btn" onClick={retryAccount}>Pokušaj ponovno</button>
          </div>
        )}
        {account && accountState === 'ready' && (
          <section className="panel account-overview" aria-labelledby="account-overview-title">
            <h2 id="account-overview-title">Identitet računa</h2>
            <p className="account-email">{account.user.email || 'E-mail nije dostupan'}</p>
            {account.admin === true && <p className="account-admin-link"><Link href="/admin">Otvori admin pregled</Link></p>}
            {Array.isArray(account.warnings) && account.warnings.length > 0 && (
              <div className="account-data-warnings" role="status">
                {account.warnings.map((warning) => <p key={warning}>{warning}</p>)}
              </div>
            )}
            <section className="account-subsection" aria-labelledby="account-projects-title">
              <h3 id="account-projects-title">Moji projekti</h3>
              {projectRows && projectRows.length > 0 && <ul className="account-project-list">{projectRows.map((project) => <li key={project.project_id}><div className="account-project-copy"><b>{project.topic || 'Rad bez naslova'}</b><small>{workLabel(project.work_type_canonical || project.work_type) || 'Projekt'} · {project.deadline ? `rok ${dateLabel(project.deadline)}` : 'bez roka'}</small></div><Link href={`/pisi?projectId=${encodeURIComponent(project.project_id)}`}>Otvori</Link></li>)}</ul>}
              {projectRows && projectRows.length === 0 && <p role="status" className="racun-empty">Još nemaš nijedan projekt. Kad započneš rad na temi, pojavit će se ovdje.</p>}
              {account.projects === null && <p role="status">Projekti trenutačno nisu dostupni.</p>}
            </section>
            <section className="account-subsection" aria-labelledby="account-passes-title">
              <h3 id="account-passes-title">Pass po projektu</h3>
              {passRows && passRows.length > 0 && <ul className="account-pass-list">{passRows.map((pass, index) => {
                const project = projectRows?.find((candidate) => candidate.project_id === pass.academic_project_id)
                const status = pass.status === 'active' ? 'Aktivan' : pass.status === 'expired' ? 'Istekao' : 'Nije aktivan'
                return <li key={pass.id || `${pass.academic_project_id || 'pass'}-${index}`}><div><b>{project?.topic || 'Projekt bez naziva'}</b><small>{workLabel(pass.work_type || pass.product_id) || 'Pass'}</small></div><span data-status={pass.status}>{status}</span></li>
              })}</ul>}
              {passRows && passRows.length === 0 && <p role="status" className="racun-empty">Još nemaš Pass. Pass kupuješ za pojedini rad, kad ga želiš imati uz sebe do predaje.</p>}
              {account.passes === null && <p role="status">Status Passova trenutačno nije dostupan.</p>}
            </section>
            <section className="account-subsection account-metrics" aria-labelledby="account-metrics-title">
              <h3 id="account-metrics-title">Sažetak korištenja</h3>
              <div className="account-overview-grid">
                <div><b>{projectRows ? projectRows.length : 'nije dostupno'}</b><span>projekata</span></div>
                <div><b>{passRows ? passRows.filter((pass) => pass.status === 'active').length : 'nije dostupno'}</b><span>aktivnih Passova</span></div>
                <div><b>{projectRows ? projectRows.filter((project) => project.lekta_score != null).length : 'nije dostupno'}</b><span>Lekta provjera</span></div>
                <div><b>{usageSummary ? usageSummary.requests : 'nije dostupno'}</b><span>AI zahtjeva</span></div>
              </div>
            </section>
            {usageSummary
              ? <p className="account-usage-note">AI potrošnja: {usageSummary.inputTokens.toLocaleString('hr-HR')} ulaznih i {usageSummary.outputTokens.toLocaleString('hr-HR')} izlaznih tokena. U izvozu su i rukopisi spremljeni na račun; tvoji AI upiti nisu.</p>
              : <p className="account-usage-note" role="status">AI potrošnja trenutačno nije dostupna; broj zahtjeva nije moguće potvrditi.</p>}
            <div className="account-data-actions"><a href="/api/account/export" download>Preuzmi svoje podatke (datoteka)</a><span>Preuzima se datoteka s podacima tvog računa.</span></div>
            {cloudWorks.length > 0 && <ul className="account-project-list" aria-label="Rukopisi spremljeni na račun">{cloudWorks.map((work) => <li key={work.projectKey}><div className="account-project-copy"><b>{work.title || 'Rad bez naslova'}</b></div><a href={`/api/account/export?rukopis=${encodeURIComponent(work.projectKey)}`} download>Preuzmi rukopis</a></li>)}</ul>}
          </section>
        )}

        {hasSession && (account?.user?.id || currentViewer(null)) && <SignOut userId={account?.user?.id || currentViewer(null)} />}

        <section className={`panel account-privacy${accountState === 'unauthorized' ? ' is-secondary' : ''}`} aria-labelledby="account-privacy-title">
          <h2 id="account-privacy-title">Ti odlučuješ što ostaje.</h2>
          <p data-cloud-copies={cloudCopies ?? 'nepoznato'}>{storageText(cloudCopies)} Preuzeta datoteka s podacima računa sadrži i rukopise spremljene na račun, a ne one koji su samo na tvom uređaju.</p>
          <p className="account-availability-note" role="status">Račun se briše tek kad sustav potvrdi tvoj zahtjev. Dok potvrde nema, Katedra neće javiti da je brisanje uspjelo.</p>
          <p><Link href="/privatnost">Pročitaj pravila privatnosti</Link></p>
          {hasSession ? (
            <>
              {deleteStep === 'idle' && <button type="button" className="copy-btn" onClick={() => setDeleteStep('confirm')}>Zatraži brisanje računa</button>}
              {deleteStep === 'confirm' && (
                <form onSubmit={requestAccountDeletion} className="account-delete-form">
                  <label htmlFor="account-delete-confirmation">Upiši OBRIŠI RAČUN za potvrdu</label>
                  <input id="account-delete-confirmation" value={deleteConfirmation} onChange={(event) => setDeleteConfirmation(event.target.value)} autoComplete="off" aria-invalid={deleteError ? 'true' : undefined} aria-describedby={deleteError ? 'account-delete-error account-delete-hint' : 'account-delete-hint'} />
                  <p id="account-delete-hint" className="k-muted-sm">Gumb se otključava kad točno upišeš OBRIŠI RAČUN.</p>
                  {deleteError && <p id="account-delete-error" role="alert" className="k-form-error">{deleteError}</p>}
                  <div><button type="submit" className="copy-btn" disabled={deleteLoading || deleteConfirmation !== 'OBRIŠI RAČUN'}>{deleteLoading ? 'Šaljem…' : 'Potvrdi zahtjev'}</button><button type="button" className="onb-back" onClick={() => { setDeleteStep('idle'); setDeleteConfirmation(''); setDeleteError('') }} disabled={deleteLoading}>Odustani</button></div>
                </form>
              )}
              {deleteStep === 'done' && <p role="status">Zahtjev za brisanje je zaprimljen.</p>}
            </>
          ) : (
            <div className="account-auth-prompt">
              {accountState === 'loading' && <p role="status">Provjeravam prijavu…</p>}
              {accountState === 'unauthorized' && <p>Za upravljanje računom, izvoz podataka ili zakonske zahtjeve prvo se prijavi.</p>}
            </div>
          )}
        </section>

        {hasSession && <section className="panel racun-withdrawal" aria-labelledby="withdrawal-title">
          <h3 id="withdrawal-title">Jednostrani raskid ugovora</h3>
          <p className="racun-muted">
            Imaš pravo, bez navođenja razloga, jednostrano raskinuti ugovor u roku od 14 dana od
            kupnje (ili ranije ako si pri kupnji potvrdio/la gubitak tog prava zbog trenutnog
            početka usluge — v. <Link href="/uvjeti" className="racun-link">Uvjete
            korištenja §5</Link>). Za otkazivanje buduće naplate v. <Link href="/otkazi-pretplatu" className="racun-link">Otkaži pretplatu</Link>. Klikom ispod šalješ zahtjev — automatski dobivaš potvrdu na
            e-mail s vremenom primitka.
          </p>

          {step === 'idle' && (
            <button type="button" className="copy-btn" onClick={() => { setReferenceId(createWithdrawalReference()); setStep('confirm') }}>
              Jednostrani raskid ugovora
            </button>
          )}

          {step === 'confirm' && (
            <form className="racun-withdrawal-form" onSubmit={(event) => { event.preventDefault(); void submit() }}>
              <label htmlFor="withdrawal-reason" className="racun-label">
                Razlog (neobavezno — ne moraš ga navesti)
              </label>
              <textarea
                id="withdrawal-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={3}
                className="racun-textarea"
                aria-invalid={error ? 'true' : undefined}
                aria-describedby={error ? 'withdrawal-error' : undefined}
              />
              {error && <p id="withdrawal-error" role="alert" aria-live="assertive" className="k-form-error">{error}</p>}
              <div className="racun-actions">
                <button type="submit" className="copy-btn" disabled={loading} aria-busy={loading}>
                  {loading ? 'Šaljem…' : 'Da, raskini ugovor'}
                </button>
                <button type="button" className="onb-back" onClick={() => { setReferenceId(''); setStep('idle') }} disabled={loading}>Odustani</button>
              </div>
            </form>
          )}

          {step === 'done' && result && (
            <div className="racun-withdrawal-form" role="status" aria-live="polite">
              <p className="racun-ok">Zahtjev zaprimljen.</p>
              <p className="racun-muted">
                Vrijeme primitka: {new Date(result.requestedAt).toLocaleString('hr-HR')}<br />
                Broj zahtjeva: {result.requestId}<br />
                {result.emailSent
                  ? 'Potvrda je poslana na tvoj e-mail.'
                  : 'Napomena: automatska e-mail potvrda trenutno nije dostupna — spremi ovu stranicu ili broj zahtjeva kao dokaz primitka.'}
              </p>
            </div>
          )}
        </section>}
      </main>
    </div>
  )
}
