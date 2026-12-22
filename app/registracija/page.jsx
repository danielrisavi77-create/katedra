'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { getBrowserStorage, resolvePostAuthRedirect } from '@/lib/auth/post-auth-redirect'
import { signUpErrorMessage } from '@/lib/auth/auth-error-messages'
import { captchaFailureMessage, isCaptchaError } from '@/lib/auth/captcha'
import { AuthCaptcha, useAuthCaptcha } from '../auth-captcha'
import LegalSummaryModal from '../legal-summary-modal'
import { ThemeToggle } from '../theme-toggle'
import BrandMark from '../brand-mark'
import GoogleAuthButton from '../google-auth-button'
import '../katedra-scoped.css'
import '../auth.css'

function resolveRegistrationRedirect() {
  if (typeof window === 'undefined') return '/pisi'
  const params = new URLSearchParams(window.location.search)
  return resolvePostAuthRedirect(params.get('redirect'), getBrowserStorage())
}

function buildEmailRedirect(authRedirect) {
  return `${window.location.origin}/auth/callback?redirect=${encodeURIComponent(authRedirect)}`
}

export default function RegistracijaPage() {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [agree, setAgree] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const [loading, setLoading] = useState(false)
  const captcha = useAuthCaptcha()

  const passwordTooShort = error === 'Lozinka mora imati barem 8 znakova.'

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    if (password.length < 8) { setError('Lozinka mora imati barem 8 znakova.'); return }
    if (!agree) { setError('Za registraciju moraš prihvatiti Uvjete korištenja i Politiku privatnosti.'); return }
    setLoading(true)
    try {
      const { token: captchaToken, reason } = await captcha.getToken()
      if (reason === 'aborted') return
      const authRedirect = resolveRegistrationRedirect()
      const supabase = createClient()
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: buildEmailRedirect(authRedirect), captchaToken },
      })
      if (isCaptchaError(error)) { setError(captchaFailureMessage(reason)); return }
      if (error) { setError(signUpErrorMessage(error)); return }

      // Supabase intentionally obscures whether a confirmed account already exists:
      // repeated signup can return HTTP 200 with a user object but no identities/session.
      // Do not tell the user to wait for a confirmation email that will never be sent.
      if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        setError('Račun s ovom e-mail adresom već postoji. Prijavi se ili zatraži novu lozinku.')
        return
      }

      if (data.session) { router.push(authRedirect); return }
      // Adresa se tijekom čekanja mogla promijeniti; potvrda mora navesti onu na koju je poslan link.
      setEmail(email)
      setDone(true)
    } catch {
      setError('Registracija trenutno nije dostupna.')
    } finally {
      setLoading(false)
    }
  }

  const editEmail = () => setDone(false)

  if (done) {
    return (
      <main className="katedra-page" id="main-content">
        <div className="k-auth-simple">
          <div className="theme-page-control"><ThemeToggle /></div>
          <div className="onb-card k-auth-card">
            <div className="logo-badge k-auth-badge" aria-hidden="true">✉️</div>
            <h1 className="k-auth-title">Provjeri e-mail</h1>
            <p className="onb-sub">Poslali smo ti link za potvrdu na <b>{email}</b>. Klikni ga da dovršiš registraciju.</p>
            <p className="k-auth-hint">Nije stiglo? Provjeri neželjenu poštu ili se registriraj ponovno za par minuta.</p>
            <div className="k-auth-actions">
              <button type="button" className="k-auth-secondary-btn" onClick={editEmail}>
                Ispravi adresu
              </button>
            </div>
            <p className="onb-note">
              Već si potvrdio adresu? <Link href="/prijava" className="k-auth-link">Prijavi se</Link>
            </p>
          </div>
        </div>
      </main>
    )
  }

  const submitDisabled = loading || !agree
  const describedPassword = ['registration-password-hint', passwordTooShort ? 'registration-error' : ''].filter(Boolean).join(' ')

  return (
    <main className="katedra-page" id="main-content">
      <div className="k-auth-simple">
        <div className="theme-page-control"><ThemeToggle /></div>
        <div className="onb-card k-auth-card">
          <BrandMark size="lg" className="k-auth-badge" />
          <h1 className="k-auth-title">Registracija</h1>
          <p className="onb-sub">Napravi Katedra račun i nastavi tamo gdje si stao.</p>
          <p className="onb-project-note">Ako si rad već započeo bez računa, nakon registracije i potvrde e-maila nastavljaš isti projekt, sa svim dosadašnjim koracima.</p>
          <form onSubmit={submit} className="k-auth-form">
            <div className="fld">
              <label htmlFor="registration-email">E-mail</label>
              <input
                id="registration-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                aria-invalid={error && !passwordTooShort ? true : undefined}
                aria-describedby={error && !passwordTooShort ? 'registration-error' : undefined}
              />
            </div>
            <div className="fld">
              <label htmlFor="registration-password">Lozinka</label>
              <input
                id="registration-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="new-password"
                minLength={8}
                aria-invalid={passwordTooShort ? true : undefined}
                aria-describedby={describedPassword}
              />
              <div className="hint" id="registration-password-hint">Barem 8 znakova.</div>
            </div>
            <div className="legal-consent">
              <input
                id="registrationConsent"
                type="checkbox"
                checked={agree}
                onChange={(e) => setAgree(e.target.checked)}
                aria-describedby={!agree ? 'registration-consent-hint' : undefined}
              />
              <span>
                <label htmlFor="registrationConsent">Slažem se s</label>{' '}
                <LegalSummaryModal type="uvjeti" />{' '}
                i{' '}
                <LegalSummaryModal type="privatnost" />.
              </span>
            </div>
            {error && <p id="registration-error" role="alert" aria-live="assertive" className="k-form-error">{error}</p>}
            {!agree && (
              <p id="registration-consent-hint" className="k-auth-hint">
                Gumb postaje aktivan kad označiš da se slažeš s Uvjetima korištenja i Politikom privatnosti.
              </p>
            )}
            <AuthCaptcha slotRef={captcha.slotRef} needsAction={captcha.needsAction} />
            <button
              type="submit"
              className="copy-btn k-auth-primary-btn"
              disabled={submitDisabled}
              aria-describedby={!agree ? 'registration-consent-hint' : undefined}
            >
              {loading ? 'Stvaram račun…' : 'Registriraj se'}
            </button>
            <GoogleAuthButton
              placement="bottom"
              getRedirect={resolveRegistrationRedirect}
              disabled={!agree || loading}
              describedBy={!agree ? 'registration-consent-hint' : undefined}
              onError={setError}
            />
          </form>
          <p className="onb-note">
            Već imaš račun? <Link href="/prijava" className="k-auth-link">Prijavi se</Link>
            <br />
            <Link href="/zaboravljena-lozinka" className="k-auth-link">Zaboravljena lozinka?</Link>
          </p>
        </div>
      </div>
    </main>
  )
}
