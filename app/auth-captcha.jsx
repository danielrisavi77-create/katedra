'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { requestCaptchaToken, turnstileSiteKey } from '@/lib/auth/captcha'

// Turnstile za obrasce prijave, registracije i reseta lozinke. Bez javnog ključa <AuthCaptcha>
// ne renderira ništa, a getToken odmah završava. Svaki getToken traži novi, jednokratni token.
export function useAuthCaptcha() {
  const slotRef = useRef(null)
  const pending = useRef(null)
  const [needsAction, setNeedsAction] = useState(false)

  const cancel = useCallback(() => pending.current?.abort(), [])
  useEffect(() => cancel, [cancel])

  const getToken = useCallback(() => {
    cancel()
    const controller = new AbortController()
    pending.current = controller
    return requestCaptchaToken({ slot: slotRef.current, signal: controller.signal, onInteraction: setNeedsAction })
  }, [cancel])

  return { getToken, cancel, slotRef, needsAction }
}

export function AuthCaptcha({ slotRef, needsAction }) {
  const wrapper = useRef(null)

  // Gumb je tijekom slanja onemogućen, pa fokus s njega nestaje. Vraća se ispred provjere kako bi
  // sljedeći Tab ušao u nju; fokus iz polja se ne otima.
  useEffect(() => {
    const active = document.activeElement
    if (needsAction && (!active || active === document.body || active.disabled)) wrapper.current?.focus()
  }, [needsAction])

  if (!turnstileSiteKey()) return null
  return (
    <div ref={wrapper} tabIndex={-1} role="group" aria-label="Sigurnosna provjera" className="k-auth-captcha">
      <p role="status" className="k-auth-hint">{needsAction ? 'Dovrši sigurnosnu provjeru u okviru ispod.' : ''}</p>
      <div ref={slotRef} className="k-auth-captcha-slot" />
    </div>
  )
}
