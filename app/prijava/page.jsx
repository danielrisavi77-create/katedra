'use client'

import { Suspense, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { getBrowserStorage, resolvePostAuthRedirect } from '@/lib/auth/post-auth-redirect'
import { ThemeToggle } from '../theme-toggle'
import { CAPTCHA_FAILED_CODE, captchaFailureMessage } from '@/lib/auth/captcha'
import { AuthCaptcha, useAuthCaptcha } from '../auth-captcha'
import BrandMark from '../brand-mark'
import GoogleAuthButton from '../google-auth-button'
import '../katedra-scoped.css'
import '../auth.css'

const CALLBACK_ERROR = 'Prijava nije uspjela — pokušaj ponovno.'

function PrijavaForm() {
  const params = useSearchParams()
  const [redirect] = useState(() => resolvePostAuthRedirect(params.get('redirect'), getBrowserStorage()))
  const callbackError = params.get('error')

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState(callbackError ? CALLBACK_ERROR : '')
  const [loading, setLoading] = useState(false)
  const captcha = useAuthCaptcha()

  const submit = async (e) => {
    e.preventDefault()
    setError('')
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
      if (!response.ok) { setError(body.error || 'Prijava trenutno nije dostupna.'); return }
      window.location.assign(redirect)
    } catch {
      setError('Prijava trenutno nije dostupna.')
    } finally {
      setLoading(false)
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
          <div className="auth-header-actions"><ThemeToggle /><Link href="/" className="auth-header-link">← Početna</Link></div>
        </header>

        <main id="main-content" className="auth-layout">
          <section className="auth-intro">
            <p className="auth-kicker">Dobro došao natrag</p>
            <h1>Vrati se svom radu.</h1>
            <p className="auth-intro-copy">
              Otvori svoj projekt i nastavi tamo gdje si stao. Tvoje faze, bilješke i sljedeći korak čekaju na istom mjestu.
            </p>
            <div className="auth-note">
              <span className="auth-note-mark">K</span>
              <p><b>Jedan rad, jedan tok.</b><br />Katedra čuva fokus na onome što trebaš napraviti dalje.</p>
            </div>
          </section>

          <section className="auth-card">
            <div className="auth-card-head">
              <p className="auth-kicker">Pristup računu</p>
              <h2>Prijava</h2>
              <p>Prijavi se na svoj Katedra račun.</p>
            </div>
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
              {error === CALLBACK_ERROR && (
                <>
                  {' '}Ako si otvorio link za novu lozinku, možda je istekao —{' '}
                  <Link href="/zaboravljena-lozinka" className="k-auth-link">zatraži novi link</Link>.
                </>
              )}
            </p>
          )}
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
