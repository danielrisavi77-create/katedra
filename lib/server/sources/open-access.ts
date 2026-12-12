// Signal otvorenog pristupa iz metapodataka koje registar vec vraca (bez dodatnog dohvata): sluzi samo za redoslijed medu
// jednako relevantnim izvorima i za brojku u biljesci. Ne dokazuje da se puni tekst moze procitati (to je dohvat, fulltext.ts).
import type { SourceCandidate } from './types'

type OpenFields = Pick<SourceCandidate, 'oaPdfUrl' | 'provider'> & { openAccess?: boolean }

/** Registar javlja otvorenu kopiju: izravni PDF ili oznaka otvorenog pristupa (OpenAlex is_oa). */
export function registryOpen(candidate: Pick<SourceCandidate, 'oaPdfUrl'> & { openAccess?: boolean }): boolean {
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
