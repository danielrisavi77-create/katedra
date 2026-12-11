'use client'

import { useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { isGoogleAuthEnabled, startGoogleSignIn } from '@/lib/auth/google-auth'

function GoogleLogo() {
  return (
    <svg className="k-google-logo" width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z" />
      <path fill="#FBBC05" d="M10.5 28.7a14.5 14.5 0 0 1 0-9.4l-7.9-6.1a24 24 0 0 0 0 21.6l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
    </svg>
  )
}

// Prikazuje se samo kad je NEXT_PUBLIC_KATEDRA_GOOGLE_AUTH_ENABLED === 'true'.
// placement: 'top' (prijava, iznad forme) ili 'bottom' (registracija, ispod gumba).
// `disabled` služi za registraciju: bez prihvaćenih uvjeta nema ni Google registracije.
// `clickwrap`: na prijavi Google može stvoriti novi račun, pa se uz gumb prikazuje da nastavak znači prihvaćanje uvjeta.
export default function GoogleAuthButton({ placement = 'top', getRedirect, disabled = false, describedBy, onError, clickwrap = false }) {
  const [loading, setLoading] = useState(false)
  if (!isGoogleAuthEnabled()) return null

  const start = async () => {
    onError?.('')
    setLoading(true)
    try {
      const { error } = await startGoogleSignIn(createClient(), {
        origin: window.location.origin,
        authRedirect: getRedirect(),
      })
      if (error) { onError?.('Prijava Googleom trenutno nije dostupna.'); setLoading(false) }
    } catch {
      onError?.('Prijava Googleom trenutno nije dostupna.')
      setLoading(false)
    }
  }

  const button = (
    <button type="button" className="k-auth-google-btn" onClick={start} disabled={disabled || loading} aria-describedby={[describedBy, clickwrap ? 'google-auth-clickwrap' : ''].filter(Boolean).join(' ') || undefined}>
      <GoogleLogo />
      <span>{loading ? 'Otvaram Google…' : 'Nastavi s Googleom'}</span>
    </button>
  )
  const notice = clickwrap ? (
    <p id="google-auth-clickwrap" className="k-auth-hint k-auth-google-clickwrap">
      Ako još nemaš račun, nastavkom s Googleom stvaraš ga i prihvaćaš <Link href="/uvjeti">Uvjete korištenja</Link> i <Link href="/privatnost">Politiku privatnosti</Link>.
    </p>
  ) : null
  const divider = <div className="k-auth-divider" role="separator"><span>{placement === 'top' ? 'ili e-mailom' : 'ili'}</span></div>

  return (
    <div className={`k-auth-google k-auth-google--${placement}`}>
      {placement === 'top' ? <>{button}{notice}{divider}</> : <>{divider}{button}{notice}</>}
    </div>
  )
}
