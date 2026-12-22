import { captchaFailureMessage, isCaptchaError } from './captcha'
// Potvrda e-maila: jedna poveznica, a ishod ovisi o tome gdje je otvorena. Supabase adresu potvrdi prije nego što
// preusmjeri na /auth/callback; prijava (PKCE) uspije samo u pregledniku u kojem je registracija započeta.

export const EMAIL_NOT_CONFIRMED_CODE = 'email_not_confirmed'
export const EMAIL_NOT_CONFIRMED_MESSAGE = 'E-mail još nije potvrđen. Otvori poveznicu koju smo ti poslali pri registraciji ili zatraži novu.'

const PURPOSE = 'povod'
const CONFIRMATION = 'potvrda'

/** Oznaka povoda razlikuje potvrdu registracije od Google prijave, koja koristi isti callback. */
export function buildConfirmationRedirect(origin, authRedirect) {
  return `${origin}/auth/callback?redirect=${encodeURIComponent(authRedirect)}&${PURPOSE}=${CONFIRMATION}`
}

export function isEmailConfirmation(searchParams) {
  return searchParams.get(PURPOSE) === CONFIRMATION
}

/**
 * Što se stvarno dogodilo kad prijava kroz poveznicu nije uspjela. `code` Supabase izdaje tek nakon provjere poveznice,
 * pa je uz njega e-mail potvrđen iako prijave nema.
 */
export function callbackOutcome({ confirmation, reset, code, errorCode }) {
  if (errorCode === 'otp_expired') return reset ? 'reset_expired' : confirmation ? 'confirmation_used' : 'auth_callback_failed'
  if (errorCode) return 'auth_callback_failed'
  if (code && reset) return 'reset_elsewhere'
  if (code && confirmation) return 'confirmed_elsewhere'
  // Bez koda i bez greške: tokeni su možda u dijelu adrese koji server ne vidi, pa odlučuje stranica prijave.
  return confirmation ? 'confirmation_unclear' : 'auth_callback_failed'
}

const CONFIRMED = { tone: 'ok', text: 'E-mail je potvrđen. Prijavi se svojom lozinkom.' }
const FAILED = { tone: 'error', text: 'Prijava nije uspjela. Pokušaj ponovno.' }

/** Poruka na stranici prijave; `hash` se samo čita. */
export function callbackNotice(params, hash = '') {
  if (params.get('odjava') === '1') return { tone: 'ok', text: 'Odjavljen si.' }
  switch (params.get('error')) {
    case null: return null
    case 'confirmed_elsewhere': return CONFIRMED
    case 'confirmation_unclear': return /[#&]access_token=/.test(hash) ? CONFIRMED : FAILED
    case 'confirmation_used': return { tone: 'error', text: 'Poveznica je istekla ili je već iskorištena. Ako si je već otvorio, e-mail je potvrđen i možeš se prijaviti. Ako nisi, prijavi se pa ćemo ti ponuditi novu.' }
    case 'reset_elsewhere': return { tone: 'error', reset: true, text: 'Poveznicu za novu lozinku otvori u istom pregledniku u kojem si je zatražio. Ovdje možeš zatražiti novu.' }
    case 'reset_expired': return { tone: 'error', reset: true, text: 'Poveznica za novu lozinku je istekla ili je već iskorištena.' }
    default: return FAILED
  }
}

/** Ponovno slanje potvrde. Vraća poruku kad nije uspjelo, inače null. */
export async function resendConfirmation(supabase, { email, origin, redirect, captchaToken, captchaReason }) {
  const { error } = await supabase.auth.resend({ type: 'signup', email, options: { emailRedirectTo: buildConfirmationRedirect(origin, redirect), ...(captchaToken ? { captchaToken } : {}) } })
  if (!error) return null
  if (isCaptchaError(error)) return captchaFailureMessage(captchaReason)
  return error.status === 429 ? 'Poveznica je upravo poslana. Pričekaj minutu pa pokušaj ponovno.' : 'Slanje trenutno nije uspjelo. Pokušaj ponovno.'
}
