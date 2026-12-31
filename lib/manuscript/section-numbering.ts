import { sectionRole, normalizeSectionTitle } from '../academic/section-roles'
import type { ManuscriptV1 } from './types'

/** Dobiva li sekcija broj naslova (1., 2. ...). Bez ovisnosti o paketu docx, pa je smije uvesti i server engine. */
export function isNumberedSection(section: { title: string; kind: ManuscriptV1['sections'][number]['kind'] }): boolean {
  if (section.kind === 'references') return false
  const role = sectionRole(section.title, section.kind)
  if (role === 'sazetak' || role === 'summary' || role === 'sazetak_strani' || role === 'literatura' || role === 'prilozi') return false
  return !/^(kljucne rijeci|keywords|izjava|popis |zahval|posveta|zivotopis|predgovor|biografija|list of |declaration|acknowledg|preface|dedication|biography)/.test(normalizeSectionTitle(section.title))
}
