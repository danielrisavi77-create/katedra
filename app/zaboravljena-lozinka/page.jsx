'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ThemeToggle } from '../theme-toggle'
import { CAPTCHA_FAILED_CODE, captchaFailureMessage } from '@/lib/auth/captcha'
import { AuthCaptcha, useAuthCaptcha } from '../auth-captcha'
import '../katedra-scoped.css'
import '../auth.css'

function formatRetryTime(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''

  return date.toLocaleTimeString('hr-HR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}

function ErrorMessage({ id, error, retryAt }) {
  if (!error) return null
  return (
    <p id={id} role="alert" aria-live="assertive" className="k-form-error">
      {error}
      {retryAt && (
        <>
          <br />
          <span>Najranije pokušaj ponovno u {formatRetryTime(retryAt)} (po lokalnom vremenu).</span>
        </>
      )}
    </p>
  )
}

const RESEND_COOLDOWN_SECONDS = 60
const GENERIC_SEND_ERROR = 'Slanje trenutno nije dostupno. Pokušaj ponovno.'

export default function ZaboravljenaLozinkaPage() {
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [retryAt, setRetryAt] = useState('')
  const [done, setDone] = useState(false)
  const [loading, setLoading] = useState(false)
  const [resent, setResent] = useState(false)
  const [cooldownUntil, setCooldownUntil] = useState(0)
  const [now, setNow] = useState(0)
  const captcha = useAuthCaptcha()
  const cooldown = Math.max(0, Math.ceil((cooldownUntil - now) / 1000))

  // Re-render once a second while the cooldown runs; the interval is cleared
  // when it ends and on unmount.
  const cooldownRunning = cooldown > 0
  useEffect(() => {
    if (!cooldownRunning) return undefined
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [cooldownRunning])

  // Returns true when the reset e-mail was accepted by the server.
  const sendResetLink = async () => {
    setError('')
    setRetryAt('')
    setLoading(true)
    try {
      const { token: captchaToken, reason } = await captcha.getToken()
      if (reason === 'aborted') return false
      const response = await fetch('/api/auth/password-reset', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify({ email, captchaToken }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) {
        if (body.code === CAPTCHA_FAILED_CODE) {
          setError(captchaFailureMessage(reason))
        } else if (response.status === 429) {
          setError(body.error || 'Previše zahtjeva. Pričekaj malo pa pokušaj ponovno.')
          setRetryAt(typeof body.retryAt === 'string' ? body.retryAt : '')
        } else {
          setError(GENERIC_SEND_ERROR)
        }
        return false
      }
      const sentAt = Date.now()
      setNow(sentAt)
      setCooldownUntil(sentAt + RESEND_COOLDOWN_SECONDS * 1000)
      return true
    } catch {
      setError(GENERIC_SEND_ERROR)
      return false
    } finally {
      setLoading(false)
    }
  }

  const submit = async (e) => {
    e.preventDefault()
    setResent(false)
    if (await sendResetLink()) {
      // Adresa se tijekom čekanja mogla promijeniti; potvrda mora navesti onu na koju je zahtjev poslan.
      setEmail(email)
      setDone(true)
    }
  }

  const resend = async () => {
    setResent(false)
    if (await sendResetLink()) setResent(true)
  }

  const editEmail = () => {
    captcha.cancel()
    setDone(false)
    setResent(false)
    setError('')
    setRetryAt('')
  }

  if (done) {
    return (
      <main className="katedra-page" id="main-content">
        <div className="k-auth-simple">
          <div className="theme-page-control"><ThemeToggle /></div>
          <div className="onb-card k-auth-card">
            <div className="logo-badge k-auth-badge" aria-hidden="true">✉️</div>
            <h1 className="k-auth-title">Provjeri e-mail</h1>
            <p className="onb-sub">Ako postoji račun za <b>{email}</b>, poslali smo link za novu lozinku.</p>
            {resent && <p role="status" className="k-auth-status">Ako postoji račun za ovu adresu, poslali smo novi link.</p>}
            <ErrorMessage id="forgot-error" error={error} retryAt={retryAt} />
            <AuthCaptcha slotRef={captcha.slotRef} needsAction={captcha.needsAction} />
            <div className="k-auth-actions">
              <button
                type="button"
                className="k-auth-secondary-btn"
                onClick={resend}
                disabled={loading || cooldown > 0}
                aria-describedby={cooldown > 0 ? 'forgot-cooldown-hint' : undefined}
              >
                {loading ? 'Šaljem…' : 'Pošalji ponovno'}
              </button>
              <button type="button" className="k-auth-secondary-btn" onClick={editEmail}>
                Ispravi adresu
              </button>
            </div>
            {cooldown > 0 && (
              <p id="forgot-cooldown-hint" className="k-auth-hint">Novi link možeš zatražiti za {cooldown} s.</p>
            )}
            <p className="onb-note">
              <Link href="/prijava" className="k-auth-link">← Natrag na prijavu</Link>
            </p>
          </div>
        </div>
      </main>
    )
  }

  return (
    <main className="katedra-page" id="main-content">
      <div className="k-auth-simple">
        <div className="theme-page-control"><ThemeToggle /></div>
        <div className="onb-card k-auth-card">
          <div className="logo-badge k-auth-badge" aria-hidden="true">🔑</div>
          <h1 className="k-auth-title">Zaboravljena lozinka</h1>
          <p className="onb-sub">Upiši e-mail — poslat ćemo ti link za novu lozinku.</p>
          <form onSubmit={submit} className="k-auth-form">
            <div className="fld">
              <label htmlFor="forgot-email">E-mail</label>
              <input
                id="forgot-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? 'forgot-error' : undefined}
              />
            </div>
            <ErrorMessage id="forgot-error" error={error} retryAt={retryAt} />
            <AuthCaptcha slotRef={captcha.slotRef} needsAction={captcha.needsAction} />
            <button type="submit" className="copy-btn k-auth-primary-btn" disabled={loading}>
              {loading ? 'Šaljem…' : 'Pošalji link'}
            </button>
          </form>
          <p className="onb-note">
            <Link href="/prijava" className="k-auth-link">← Natrag na prijavu</Link>
          </p>
        </div>
      </div>
    </main>
  )
}
