// Adresa Lekte za poveznice iz Katedre (predaja projekta, tehnicka provjera). Zadano produkcijska
// Lekta; staging (docs/release/STAGING.md) je mijenja javnom varijablom NEXT_PUBLIC_LEKTA_URL.
// Vrijednost se upisuje u buildu (doslovni `process.env.NEXT_PUBLIC_LEKTA_URL`), pa vrijedi i u pregledniku.

export const LEKTA_PRODUCTION_ORIGIN = 'https://lektahr.netlify.app'

/**
 * Samo ishodiste (shema, host, port) valjane https adrese, ili http na lokalnom racunalu. Sve drugo
 * (prazno, neispravno, druga shema) daje produkcijsku Lektu: poveznica nikad ne vodi na `javascript:`
 * ni na nesigurnu adresu, a ishodiste ne moze nositi navodnike ni putanju u HTML.
 */
export function resolveLektaOrigin(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return LEKTA_PRODUCTION_ORIGIN
  let url: URL
  try { url = new URL(value.trim()) } catch { return LEKTA_PRODUCTION_ORIGIN }
  if (url.username || url.password) return LEKTA_PRODUCTION_ORIGIN
  // WHATWG URL u hostu propusta npr. navodnike; ishodiste ide u href (i u innerHTML), pa samo DNS znakovi.
  if (!/^[a-z0-9.-]+$/i.test(url.hostname)) return LEKTA_PRODUCTION_ORIGIN
  if (url.protocol === 'https:') return url.origin
  if (url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')) return url.origin
  return LEKTA_PRODUCTION_ORIGIN
}

/** Ishodiste Lekte za ovaj build. */
export function lektaOrigin(): string {
  return resolveLektaOrigin(process.env.NEXT_PUBLIC_LEKTA_URL)
}
