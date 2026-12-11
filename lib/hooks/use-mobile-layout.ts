'use client'

import { useSyncExternalStore } from 'react'

/** Ispod ove širine (px) vrijedi mobilni put studenta. Mora odgovarati @media (max-width: 819px) u CSS-u. */
export const MOBILE_LAYOUT_MAX_WIDTH = 819
const QUERY = `(max-width: ${MOBILE_LAYOUT_MAX_WIDTH}px)`

function subscribe(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
  const query = window.matchMedia(QUERY)
  query.addEventListener?.('change', onChange)
  return () => query.removeEventListener?.('change', onChange)
}

function snapshot(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia(QUERY).matches
}

/** Poslužitelj i prvi iscrtaj uvijek vraćaju false (stolno sučelje); klijent se uskladi odmah nakon hidracije. */
export function useMobileLayout(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false)
}
