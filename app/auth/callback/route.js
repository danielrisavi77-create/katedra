// app/auth/callback/route.js
// Obrađuje magic-link/email-potvrda/reset-lozinke redirect (PKCE code exchange).

import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import { callbackOutcome, isEmailConfirmation } from '@/lib/auth/email-confirmation'
import { getSafeInternalRedirect } from '@/lib/auth/redirect'

function privateRedirect(url) {
  const response = NextResponse.redirect(url)
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}

export async function GET(request) {
  const { searchParams, origin } = new URL(request.url)
  const code = searchParams.get('code')
  const oauthError = searchParams.get('error_description') || searchParams.get('error')
  const redirect = getSafeInternalRedirect(searchParams.get('redirect'))
  const failure = () => {
    const outcome = callbackOutcome({ confirmation: isEmailConfirmation(searchParams), reset: redirect.startsWith('/reset-lozinke'), code: Boolean(code), errorCode: searchParams.get('error_code') })
    // Nakon prijave student nastavlja ondje kamo je krenuo; redirect je već provjeren.
    return privateRedirect(`${origin}/prijava?error=${outcome}${outcome === 'auth_callback_failed' ? '' : `&redirect=${encodeURIComponent(redirect)}`}`)
  }

  if (oauthError) {
    return failure()
  }

  try {
    if (code) {
      const cookieStore = await cookies()
      const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
        {
          cookies: {
            getAll() { return cookieStore.getAll() },
            setAll(cookiesToSet) {
              cookiesToSet.forEach(({ name, value, options }) =>
                cookieStore.set(name, value, options)
              )
            },
          },
        }
      )

      const { error } = await supabase.auth.exchangeCodeForSession(code)
      if (!error) {
        // Keep auth recovery and email-confirmation links inside the Katedra
        // app that handled the callback. A shared NEXT_PUBLIC_APP_URL can point
        // at Lekta in a cross-repo setup and must not control this redirect.
        return privateRedirect(`${origin}${redirect}`)
      }
    }
  } catch {
    // Callback errors can contain provider details or credentials. Return the
    // same bounded failure as a rejected code without reflecting those details.
  }

  return failure()
}
