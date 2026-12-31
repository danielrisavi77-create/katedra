// Naslov dokumenta izveden iz imena datoteke ("SR 2024 03 EN (Europski revizorski sud)"): web pretraga ga daje kad PDF nema naslov u
// rezultatu. Takav naslov ne stoji u tekstu dokumenta, pa pripadnost potvrđuje sama adresa.
import { foldDiacritics } from './text'

const words = (text: string) => foldDiacritics(text).split(/[^a-z0-9]+/).filter(Boolean)

/** Sve riječi naslova (bez ustanove u zagradi) stoje u imenu datoteke te adrese. */
export function isFileNameTitle(title: string, url: string | null | undefined): boolean {
  if (!url) return false
  let name: string
  try { name = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '') } catch { return false }
  // Ime datoteke, ne stranica s čitljivom adresom: takva stranica nosi vlastiti naslov.
  if (!/\.pdf$/i.test(name)) return false
  const own = words(title.replace(/\([^()]*\)\s*$/, '').replace(/%20/g, ' '))
  const file = new Set(words(name.replace(/\.pdf$/i, '')))
  return own.length >= 2 && own.every((word) => file.has(word))
}
