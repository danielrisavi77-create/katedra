'use client'

import { Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { getBrowserStorage, resolvePostAuthRedirect } from '@/lib/auth/post-auth-redirect'
import { ThemeToggle } from '../theme-toggle'
import { CAPTCHA_FAILED_CODE, captchaFailureMessage } from '@/lib/auth/captcha'
import { callbackNotice, resendConfirmation, EMAIL_NOT_CONFIRMED_CODE } from '@/lib/auth/email-confirmation'
import { createClient } from '@/lib/supabase/client'
import { AuthCaptcha, useAuthCaptcha } from '../auth-captcha'
import BrandMark from '../brand-mark'
import GoogleAuthButton from '../google-auth-button'
import '../katedra-scoped.css'
import '../auth.css'


function PrijavaForm() {
  const params = useSearchParams()
  const [redirect] = useState(() => resolvePostAuthRedirect(params.get('redirect'), getBrowserStorage()))
  // Ishod poveznice iz e-maila (ili odjave). Tokeni iz adrese se odmah uklanjaju, čitaju se samo za poruku.
  const [notice, setNotice] = useState(() => callbackNotice(params, typeof window === 'undefined' ? '' : window.location.hash))
  useEffect(() => { if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search) }, [])

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [unconfirmed, setUnconfirmed] = useState('')
  const [resending, setResending] = useState(false)
  const [loading, setLoading] = useState(false)
  const captcha = useAuthCaptcha()

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    setNotice(null)
    setUnconfirmed('')
    setLoading(true)
    try {
      const { token: captchaToken, reason } = await captcha.getToken()
      if (reason === 'aborted') return
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify({ email, password, captchaToken }),
      })
      const body = await response.json().catch(() => ({}))
      if (body.code === CAPTCHA_FAILED_CODE) { setError(captchaFailureMessage(reason)); return }
      if (body.code === EMAIL_NOT_CONFIRMED_CODE) setUnconfirmed(email)
      if (!response.ok) { setError(body.error || 'Prijava trenutno nije dostupna.'); return }
      window.location.assign(redirect)
    } catch {
      setError('Prijava trenutno nije dostupna.')
    } finally {
      setLoading(false)
    }
  }

  const resend = async () => {
    setResending(true)
    try {
      const { token: captchaToken, reason } = await captcha.getToken()
      if (reason === 'aborted') return
      const problem = await resendConfirmation(createClient(), { email: unconfirmed, origin: window.location.origin, redirect, captchaToken, captchaReason: reason })
      if (problem) { setError(problem); return }
      setError('')
      setUnconfirmed('')
      setNotice({ tone: 'ok', text: `Poslali smo novu poveznicu na ${unconfirmed}. Otvori je pa se prijavi.` })
    } catch {
      setError('Slanje trenutno nije uspjelo. Pokušaj ponovno.')
    } finally {
      setResending(false)
    }
  }

  return (
    <div className="katedra-page auth-page">
      <div className="auth-shell">
        <header className="auth-header">
          <Link href="/" className="auth-brand">
            <BrandMark size="lg" />
            <div>
              <strong className="auth-brand-title">Katedra</strong>
              <span className="auth-brand-subtitle">Od teme do obrane</span>
            </div>
          </Link>
          <div className="auth-header-actions"><ThemeToggle /><Link href="/" className="auth-header-link">Početna</Link></div>
        </header>

        <main id="main-content" className="auth-layout">
          <section className="auth-intro">
            <h1>Vrati se svom radu.</h1>
            <p className="auth-intro-copy">
              Otvori svoj projekt i nastavi tamo gdje si stao.
            </p>
          </section>

          <section className="auth-card">
            <div className="auth-card-head">
              <h2>Prijava</h2>
            </div>
            {notice && (
              <p role={notice.tone === 'ok' ? 'status' : 'alert'} className={notice.tone === 'ok' ? 'k-auth-hint k-auth-notice' : 'k-form-error'}>
                {notice.text}
                {notice.reset && <>{' '}<Link href="/zaboravljena-lozinka" className="k-auth-link">Zatraži novu poveznicu</Link>.</>}
              </p>
            )}
            <GoogleAuthButton placement="top" clickwrap getRedirect={() => redirect} onError={setError} />
            <form onSubmit={submit} className="auth-form">
          <div className="fld">
            <label htmlFor="login-email">E-mail</label>
            <input id="login-email" type="email" aria-invalid={error ? true : undefined} aria-describedby={error ? 'login-error' : undefined} value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
          </div>
          <div className="fld">
            <label htmlFor="login-password">Lozinka</label>
            <input id="login-password" type="password" aria-invalid={error ? true : undefined} aria-describedby={error ? 'login-error' : undefined} value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
          </div>
          {error && (
            <p id="login-error" role="alert" aria-live="assertive" className="k-form-error">
              {error}
            </p>
          )}
          {unconfirmed && <button type="button" className="k-auth-secondary-btn" onClick={() => void resend()} disabled={resending}>{resending ? 'Šaljem…' : 'Pošalji poveznicu ponovno'}</button>}
          <AuthCaptcha slotRef={captcha.slotRef} needsAction={captcha.needsAction} />
          <button type="submit" className="copy-btn k-auth-primary-btn" disabled={loading}>
            {loading ? 'Prijavljujem…' : 'Prijavi se'}
          </button>
        </form>
            <div className="auth-links">
              <span>Nemaš račun?</span> <Link href="/registracija">Registriraj se</Link>
              <Link href="/zaboravljena-lozinka">Zaboravljena lozinka?</Link>
            </div>
          </section>
        </main>

        <footer className="auth-footer">
          <span>Katedra · od teme do obrane</span>
          <span><Link href="/privatnost">Privatnost</Link> · <Link href="/uvjeti">Uvjeti korištenja</Link></span>
        </footer>
      </div>
    </div>
  )
}

function PrijavaLoading() {
  return (
    <main id="main-content" className="katedra-page">
      <div className="k-auth-simple">
        <div className="onb-card k-auth-card">
          <BrandMark size="lg" className="k-auth-badge" />
          <h1 className="k-auth-title">Prijava</h1>
          <p className="k-auth-loading" role="status">
            <span className="k-auth-spinner" aria-hidden="true" />
            Učitavam prijavu…
          </p>
        </div>
      </div>
    </main>
  )
}

export default function PrijavaPage() {
  return (
    <Suspense fallback={<PrijavaLoading />}>
      <PrijavaForm />
    </Suspense>
  )
}
