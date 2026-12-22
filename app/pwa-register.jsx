'use client'

import { useEffect } from 'react'

/** Registrira mali worker za dijeljenje (opseg samo /podijeli/). Svako otvaranje provjerava i njegovu novu verziju. */
export default function PwaRegister() {
  useEffect(() => {
    navigator.serviceWorker?.register('/podijeli/sw.js', { updateViaCache: 'none' }).catch(() => {})
  }, [])
  return null
}
