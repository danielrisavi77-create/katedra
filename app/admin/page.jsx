'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'

import { ThemeToggle } from '../theme-toggle'
import '../katedra-scoped.css'
import '../admin.css'

const numberFormat = new Intl.NumberFormat('hr-HR')

const RUN_STATUS_LABELS = {
  pending: 'Na čekanju',
  running: 'U tijeku',
  retrying: 'Ponovni pokušaj',
  paused: 'Pauzirano',
  cancelled: 'Otkazano',
  verified: 'Provjereno',
  completed: 'Dovršeno',
  blocked: 'Zaustavljeno',
  needs_revision: 'Treba doradu',
  failed: 'Neuspjelo',
}

const RUN_MODE_LABELS = {
  guided: 'Vođeni tijek',
  autonomous: 'Samostalni tijek',
}

const ACCESS_REASON_LABELS = {
  allowlisted_confirmed_email: 'Pristup potvrđen',
}

const BILLING_CONTRACT_LABELS = {
  not_configured: 'Naplata nije postavljena',
}

export function runStatusLabel(status) {
  if (!status) return 'Nepoznato'
  return RUN_STATUS_LABELS[status] || String(status)
}

export function runModeLabel(mode) {
  if (!mode) return 'Tijek izrade'
  return RUN_MODE_LABELS[mode] || String(mode)
}

export default function AdminPage() {
  const [overview, setOverview] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    fetch('/api/admin/overview', { cache: 'no-store' })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}))
        if (!response.ok) {
          const failure = new Error(body.error || 'Pregled nije dostupan.')
          failure.status = response.status
          throw failure
        }
        if (active) setOverview(body)
      })
      .catch((fetchError) => {
        if (!active) return
        const status = fetchError?.status
        if (status === 401) setError({ kind: 'auth', message: fetchError.message })
        else if (status === 403) setError({ kind: 'forbidden', message: fetchError.message })
        else setError({ kind: 'unavailable', message: fetchError?.status ? fetchError.message : '' })
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [attempt])

  const retry = useCallback(() => {
    setOverview(null)
    setError(null)
    setLoading(true)
    setAttempt((value) => value + 1)
  }, [])

  const projects = Array.isArray(overview?.projects) ? overview.projects : []
  const runs = Array.isArray(overview?.agentRuns) ? overview.agentRuns : []
  const usage = overview?.usage
  const flags = overview?.featureFlags || {}
  const accessLabel = overview?.admin?.enabled === true ? ACCESS_REASON_LABELS[overview.admin.reason] : null
  const billingLabel = flags.billingContract
    ? (BILLING_CONTRACT_LABELS[flags.billingContract] || `Ugovor naplate: ${flags.billingContract}`)
    : null

  return (
    <div className="katedra-page admin-page">
      <main id="main-content" className="wrap admin-wrap" aria-busy={loading ? 'true' : 'false'}>
        <div className="theme-utility-row">
          <Link href="/racun" className="admin-back-link">← Natrag na račun</Link>
          <ThemeToggle />
        </div>

        <header className="admin-page-header">
          <p className="pis-kicker">Katedra / interni pregled</p>
          <h1>Admin pregled</h1>
          <p className="admin-page-lede">Stanje tvog računa, radova, tijekova izrade i zaštitnih zastavica.</p>
        </header>

        {loading && <p className="admin-loading" role="status">Učitavam pregled…</p>}

        {!loading && error && <AdminError error={error} onRetry={retry} />}

        {!loading && overview && !error && (
          <>
            <section className="panel admin-identity" aria-labelledby="admin-identity-title">
              <div>
                <p className="pis-kicker">Tvoj račun</p>
                <h2 id="admin-identity-title">Operativni pregled</h2>
                <p>{overview.user?.email || 'E-mail nije dostupan'}</p>
              </div>
              {accessLabel && <span className="admin-access-badge">{accessLabel}</span>}
            </section>

            <section className="admin-metric-grid" aria-label="Sažetak">
              <Metric label="Radovi" value={projects.length} />
              <Metric label="Tijekovi izrade" value={runs.length} />
              <Metric label="Zahtjevi mentoru" value={usage?.requests ?? '—'} />
              <Metric label="Obračunata potrošnja" value={usage ? numberFormat.format(usage.charged) : '—'} />
            </section>

            <div className="admin-content-grid">
              <section className="panel" aria-labelledby="admin-projects-title">
                <div className="admin-section-heading">
                  <div><p className="pis-kicker">Tvoji radovi</p><h2 id="admin-projects-title">Radovi</h2></div>
                  <span>{projects.length}</span>
                </div>
                {projects.length === 0
                  ? <p role="status">Još nema radova.</p>
                  : <ul className="admin-list">{projects.map((project) => (
                    <li key={project.project_id}>
                      <div><strong>{project.topic || 'Rad bez naslova'}</strong><small>{project.work_type_canonical || project.work_type || 'Rad'} · {project.deadline || 'Bez roka'}</small></div>
                      <Link href={`/pisi?projectId=${encodeURIComponent(project.project_id)}`}>Otvori</Link>
                    </li>
                  ))}</ul>}
              </section>

              <section className="panel" aria-labelledby="admin-runs-title">
                <div className="admin-section-heading">
                  <div><p className="pis-kicker">Stanje izrade</p><h2 id="admin-runs-title">Tijekovi izrade</h2></div>
                  <span>{runs.length}</span>
                </div>
                {runs.length === 0
                  ? <p role="status">Još nema zabilježenih tijekova izrade.</p>
                  : <ul className="admin-list">{runs.map((run) => (
                    <li key={run.run_id}>
                      <div><strong>{runModeLabel(run.mode)}</strong><small>{run.created_at ? formatDate(run.created_at) : 'Bez datuma'}</small></div>
                      <span data-status={run.status}>{runStatusLabel(run.status)}</span>
                    </li>
                  ))}</ul>}
              </section>
            </div>

            <section className="panel admin-flags" aria-labelledby="admin-flags-title">
              <div className="admin-section-heading">
                <div><p className="pis-kicker">Sigurnost postavki</p><h2 id="admin-flags-title">Zaštitne zastavice</h2></div>
                {billingLabel && <span>{billingLabel}</span>}
              </div>
              <div className="admin-flag-list">
                <Flag label="Zaključavanje rada" enabled={flags.projectLocks} />
                <Flag label="Tijekovi izrade" enabled={flags.agentRuns} />
                <Flag label="Materijali" enabled={flags.materials} />
              </div>
              {Array.isArray(overview.warnings) && overview.warnings.map((warning) => <p key={warning} className="admin-warning" role="status">{warning}</p>)}
            </section>
          </>
        )}
      </main>
    </div>
  )
}

function AdminError({ error, onRetry }) {
  if (error.kind === 'auth') {
    return (
      <div className="panel admin-error" role="alert">
        <h2>Prijavi se</h2>
        <p>Za ovaj pregled potrebna je prijava.</p>
        <Link href="/prijava">Prijava</Link>
      </div>
    )
  }
  if (error.kind === 'forbidden') {
    return (
      <div className="panel admin-error" role="alert">
        <h2>Nemaš pristup ovom pregledu</h2>
        <p>{error.message || 'Admin pristup nije dopušten.'}</p>
        <Link href="/pisi">Natrag na Katedru</Link>
      </div>
    )
  }
  return (
    <div className="panel admin-error" role="alert">
      <h2>Pregled trenutno nije dostupan</h2>
      <p>{error.message || 'Veza s poslužiteljem nije uspjela. Provjeri internetsku vezu i pokušaj ponovno.'}</p>
      <div className="admin-error-actions">
        <button type="button" className="admin-retry" onClick={onRetry}>Pokušaj ponovno</button>
        <Link href="/pisi">Natrag na Katedru</Link>
      </div>
    </div>
  )
}

function formatDate(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Bez datuma'
  return date.toLocaleDateString('hr-HR')
}

function Metric({ label, value }) {
  return <div className="admin-metric"><span>{label}</span><strong>{value}</strong></div>
}

function Flag({ label, enabled }) {
  return <div className="admin-flag"><span>{label}</span><strong data-state={enabled ? 'on' : 'off'}>{enabled ? 'Uključeno' : 'Isključeno'}</strong></div>
}
