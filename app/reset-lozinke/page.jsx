'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { getBrowserStorage, resolvePostAuthRedirect } from '@/lib/auth/post-auth-redirect'
import { passwordUpdateErrorMessage } from '@/lib/auth/auth-error-messages'
import { ThemeToggle } from '../theme-toggle'
import '../katedra-scoped.css'
import '../auth.css'

const REDIRECT_DELAY_MS = 1500

const EXPIRED_SESSION_CODES = new Set(['session_not_found', 'session_expired', 'refresh_token_not_found', 'bad_jwt'])

function isSessionMissing(error) {
  return error?.name === 'AuthSessionMissingError' || EXPIRED_SESSION_CODES.has(error?.code)
}

// Resolves to 'ready', 'expired' or 'unavailable'. Never throws.
async function loadSessionStatus() {
  try {
    const supabase = createClient()
    const { data, error } = await supabase.auth.getSession()
    if (error && !isSessionMissing(error)) return 'unavailable'
    return data?.session ? 'ready' : 'expired'
  } catch {
    return 'unavailable'
  }
}

function resolveResetRedirect() {
  if (typeof window === 'undefined') return '/pisi'
  const params = new URLSearchParams(window.location.search)
  return resolvePostAuthRedirect(params.get('redirect'), getBrowserStorage())
}

function Shell({ badge, children }) {
  return (
    <main className="katedra-page" id="main-content">
      <div className="k-auth-simple">
        <div className="theme-page-control"><ThemeToggle /></div>
        <div className="onb-card k-auth-card">
          <div className="logo-badge k-auth-badge" aria-hidden="true">{badge}</div>
          {children}
        </div>
      </div>
    </main>
  )
}

export default function ResetLozinkePage() {
  const router = useRouter()
  // checking | ready | expired | unavailable | done
  const [status, setStatus] = useState('checking')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const redirectTimer = useRef(null)

  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    loadSessionStatus().then((next) => { if (mounted.current) setStatus(next) })
    return () => { mounted.current = false }
  }, [])

  const retryCheck = () => {
    setStatus('checking')
    loadSessionStatus().then((next) => { if (mounted.current) setStatus(next) })
  }

  useEffect(() => () => {
    if (redirectTimer.current) clearTimeout(redirectTimer.current)
  }, [])

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    if (password.length < 8) { setError('Lozinka mora imati barem 8 znakova.'); return }
    setLoading(true)
    try {
      const supabase = createClient()
      const { error } = await supabase.auth.updateUser({ password })
      if (error) {
        if (isSessionMissing(error)) { setStatus('expired'); return }
        setError(passwordUpdateErrorMessage(error))
        return
      }
      setStatus('done')
      const destination = resolveResetRedirect()
      redirectTimer.current = setTimeout(() => router.push(destination), REDIRECT_DELAY_MS)
    } catch {
      setError('Promjena trenutno nije dostupna.')
    } finally {
      setLoading(false)
    }
  }

  if (status === 'checking') {
    return (
      <Shell badge="🔑">
        <h1 className="k-auth-title">Nova lozinka</h1>
        <p className="k-auth-loading" role="status">
          <span className="k-auth-spinner" aria-hidden="true" />
          Provjeravam link za novu lozinku…
        </p>
      </Shell>
    )
  }

  if (status === 'expired') {
    return (
      <Shell badge="⏳">
        <h1 className="k-auth-title">Link je istekao</h1>
        <p className="onb-sub">
          Link za novu lozinku više ne vrijedi ili je već iskorišten. Zatraži novi i otvori ga iz najnovijeg e-maila.
        </p>
        <Link href="/zaboravljena-lozinka" className="copy-btn k-auth-primary-btn">Zatraži novi link</Link>
        <p className="onb-note">
          <Link href="/prijava" className="k-auth-link">← Natrag na prijavu</Link>
        </p>
      </Shell>
    )
  }

  if (status === 'unavailable') {
    return (
      <Shell badge="🔑">
        <h1 className="k-auth-title">Nova lozinka</h1>
        <p role="alert" className="k-form-error">Ne mogu provjeriti link za novu lozinku. Provjeri vezu pa pokušaj ponovno.</p>
        <div className="k-auth-actions">
          <button type="button" className="k-auth-secondary-btn" onClick={retryCheck}>Pokušaj ponovno</button>
        </div>
      </Shell>
    )
  }

  if (status === 'done') {
    return (
      <Shell badge="🔑">
        <h1 className="k-auth-title">Lozinka je promijenjena</h1>
        <p role="status" className="onb-sub">Lozinka promijenjena. Preusmjeravam…</p>
      </Shell>
    )
  }

  return (
    <Shell badge="🔑">
      <h1 className="k-auth-title">Nova lozinka</h1>
      <p className="onb-sub">Upiši novu lozinku za svoj račun.</p>
      <form onSubmit={submit} className="k-auth-form">
        <div className="fld">
          <label htmlFor="reset-password">Nova lozinka</label>
          <input
            id="reset-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoComplete="new-password"
            minLength={8}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'reset-password-hint reset-error' : 'reset-password-hint'}
          />
          <div className="hint" id="reset-password-hint">Barem 8 znakova.</div>
        </div>
        {error && <p id="reset-error" role="alert" aria-live="assertive" className="k-form-error">{error}</p>}
        <button type="submit" className="copy-btn k-auth-primary-btn" disabled={loading}>
          {loading ? 'Spremam…' : 'Spremi novu lozinku'}
        </button>
      </form>
    </Shell>
  )
}
