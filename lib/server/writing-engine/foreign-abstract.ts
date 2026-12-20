// Sažetak na stranom jeziku studija (UNIZD: francuski, njemački ...): zasebna uloga u specifikaciji i zaseban korak
// pisanja. Prije je dobivao ulogu "sazetak" kao i hrvatski sažetak, pa su oba traženja dobivala istu uputu (hrvatski
// sažetak iz poglavlja), a odgovori su se poništavali jer su dijelili isti korak. Prepoznaje se po naslovu (naslov dolazi
// iz profila ili iz plana koji je napisao model, pa se prepoznaje i "Sažetak na francuskom (Résumé)").
import { foldDiacritics } from '../../evidence/text'
import { normalizeSectionTitle } from '../../academic/section-roles'
import { studyLanguages, type StudyLanguage } from '../sources/study-language'

/** Riječ za sažetak na samom jeziku (naslov "Résumé"), svedena na ASCII; jezik se tada zna i bez pridjeva. */
const NATIVE_WORD: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bresume\b/, 'fr'],
  [/\bzusammenfassung\b/, 'de'],
  [/\briassunto\b/, 'it'],
  [/\bresumen\b/, 'es'],
  [/\bresumo\b/, 'pt'],
  [/резюме/, 'ru'],
]

const ENGLISH = /\b(summary|abstract)\b|engl/

/**
 * Jezik sažetka ako je naslov sažetak na stranom (ne hrvatskom ni engleskom) jeziku; inače null. Jezik se prepoznaje po
 * pridjevu u naslovu ("na francuskom", "(francuski)") ili po riječi na samom jeziku ("Résumé").
 */
export function foreignAbstractLanguage(title: string): StudyLanguage | null {
  const norm = normalizeSectionTitle(title || '')
  const folded = foldDiacritics(title || '').toLowerCase()
  if (!/^sazetak\b|^sazetci\b/.test(norm) && !NATIVE_WORD.some(([pattern]) => pattern.test(folded))) return null
  if (ENGLISH.test(norm)) return null
  // Pridjev mora stajati kao oznaka jezika sažetka ("na francuskom", "(francuski)"), ne kao tema ("Sažetak ruskog romana").
  const byAdjective = /\bna\b|\(|jezik/.test(norm) ? studyLanguages(title)[0] : undefined
  if (byAdjective) return byAdjective
  const native = NATIVE_WORD.find(([pattern]) => pattern.test(folded))
  return native ? studyLanguages(LANGUAGE_HINT[native[1]] ?? '')[0] ?? null : null
}

/** Tekst koji studyLanguages prepoznaje za kod jezika (pridjev stoji u jednom izvoru: study-language.ts). */
const LANGUAGE_HINT: Record<string, string> = { fr: 'francuski', de: 'njemački', it: 'talijanski', es: 'španjolski', pt: 'portugalski', ru: 'ruski' }

export const isForeignAbstractTitle = (title: string): boolean => foreignAbstractLanguage(title) !== null
