// Signal otvorenog pristupa iz metapodataka koje registar vec vraca (bez dodatnog dohvata): sluzi samo za redoslijed medu
// jednako relevantnim izvorima i za brojku u biljesci. Ne dokazuje da se puni tekst moze procitati (to je dohvat, fulltext.ts).
import type { SourceCandidate } from './types'

type Addresses = Pick<SourceCandidate, 'oaPdfUrl'> & Partial<Pick<SourceCandidate, 'doi' | 'url' | 'webPdfUrl' | 'readLink'>>
type OpenFields = Addresses & Pick<SourceCandidate, 'provider'> & { openAccess?: boolean }

// Adrese koje automatski dohvat odbijaju: Dabar (repozitorij./repository. ustanova, i urn.nsk.hr koji na njih preusmjerava) trazi
// potvrdu da posjetitelj nije robot (HTTP 418), a robots.txt CroRIS-a zabranjuje sve. To se ne zaobilazi: izvor dodaje student.
const BLOCKED_HOST = /^(?:urn\.nsk\.hr|(?:www\.)?croris\.hr|(?:repozitorij|repository)\.[a-z0-9.-]+\.hr)$/
const blockedHost = (address: string): boolean => {
  try { return BLOCKED_HOST.test(new URL(address).hostname) } catch { return false }
}

/** Bez DOI-ja (po kojem registri znaju drugu kopiju) i sve poznate adrese odbijaju automatski dohvat. */
export function onlyBlockedCopy(candidate: Addresses): boolean {
  if (candidate.doi) return false
  const addresses = [candidate.url, candidate.oaPdfUrl, candidate.webPdfUrl, candidate.readLink?.url].filter((a): a is string => Boolean(a))
  return addresses.length > 0 && addresses.every(blockedHost)
}

/** Registar javlja otvorenu kopiju: izravni PDF ili oznaka otvorenog pristupa (OpenAlex is_oa). */
export function registryOpen(candidate: Addresses & { openAccess?: boolean }): boolean {
  if (onlyBlockedCopy(candidate)) return false
  return Boolean(candidate.oaPdfUrl) || candidate.openAccess === true
}

/** Hrcak i sluzbeni pravni tekstovi (EUR-Lex, Narodne novine) su otvoreni po definiciji izvora. */
const OPEN_BY_NATURE = new Set(['hrcak', 'eurlex', 'narodne-novine'])

/** Zakonito dostupan puni tekst je vjerojatan: otvorena kopija u registru, Hrcak ili sluzbeni pravni tekst. */
export function hasOpenCopy(candidate: OpenFields): boolean {
  return registryOpen(candidate) || candidate.provider.some((p) => OPEN_BY_NATURE.has(p))
}

export function countOpenCopies(candidates: ReadonlyArray<OpenFields>): number {
  return candidates.filter(hasOpenCopy).length
}
