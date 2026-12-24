import { createClient } from '@/lib/supabase/server'
import { JSON_BODY_LIMITS, readJsonBody } from '@/lib/http/json-body.js'
import { privateJson } from '@/lib/observability/private-response.js'
import { validateSameOriginRequest } from '@/lib/http/request-origin.js'
import { CAPTCHA_FAILED_CODE, captchaFailureMessage, isCaptchaError, readCaptchaToken } from '@/lib/auth/captcha'
import { EMAIL_NOT_CONFIRMED_CODE, EMAIL_NOT_CONFIRMED_MESSAGE } from '@/lib/auth/email-confirmation'

export async function POST(request) {
  const origin = validateSameOriginRequest(request, { allowMissingOrigin: process.env.NODE_ENV !== 'production' })
  if (!origin.ok) return privateJson({ error: origin.error }, { status: origin.status })
  const parsed = await readJsonBody(request, JSON_BODY_LIMITS.auth)
  if (!parsed.ok) return privateJson({ error: parsed.error }, { status: parsed.status })
  const body = parsed.value

  const email = typeof body?.email === 'string' ? body.email.trim() : ''
  const password = typeof body?.password === 'string' ? body.password : ''
  if (!email || !password) {
    return privateJson({ error: 'Unesi e-mail adresu i lozinku.' }, { status: 400 })
  }
  const captcha = readCaptchaToken(body?.captchaToken)
  if (!captcha.ok) return captchaFailed()

  try {
    const supabase = await createClient()
    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
      ...(captcha.token ? { options: { captchaToken: captcha.token } } : {}),
    })
    if (error) {
      if (isCaptchaError(error)) return captchaFailed()
      // Supabase ovaj razlog vraća tek nakon točne lozinke, pa ne otkriva postoji li tuđi račun.
      if (error.code === 'email_not_confirmed') return privateJson({ error: EMAIL_NOT_CONFIRMED_MESSAGE, code: EMAIL_NOT_CONFIRMED_CODE }, { status: 403 })
      return privateJson({ error: 'Neispravna e-mail adresa ili lozinka.' }, {
        status: 401,
        headers: { 'Cache-Control': 'private, no-store' },
      })
    }

    return privateJson({ ok: true }, {
      headers: { 'Cache-Control': 'private, no-store' },
    })
  } catch {
    return privateJson({ error: 'Prijava trenutno nije dostupna.' }, {
      status: 503,
      headers: { 'Cache-Control': 'private, no-store' },
    })
  }
}

function captchaFailed() {
  return privateJson({ error: captchaFailureMessage(), code: CAPTCHA_FAILED_CODE }, {
    status: 400,
    headers: { 'Cache-Control': 'private, no-store' },
  })
}
