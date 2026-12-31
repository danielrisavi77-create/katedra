/**
 * Spajanje popisa izvora rada: postojeći zapis ima prednost, a dolazni (npr. izvori iz registara
 * koje je autopilot dodao) ulazi samo ako ga nema po id-u ni po DOI-ju. Čisto, bez I/O.
 */
import { trimDoi } from '../academic/doi'
import type { ManuscriptSourceV1, ManuscriptV1 } from './types'

export function sourceDoi(source: Pick<ManuscriptSourceV1, 'id' | 'urlOrDoi'>): string | null {
  const match = /(10\.\d{4,9}\/[^\s"<>]+)/i.exec(source.urlOrDoi ?? '') ?? /^doi:(10\.\d{4,9}\/\S+)$/i.exec(source.id)
  return match ? trimDoi(match[1]).toLowerCase() : null
}

export function mergeSourceLists(current: readonly ManuscriptSourceV1[], incoming: readonly ManuscriptSourceV1[]): ManuscriptSourceV1[] {
  const ids = new Set(current.map((source) => source.id))
  const dois = new Set(current.map(sourceDoi).filter((doi): doi is string => Boolean(doi)))
  const out = [...current]
  for (const source of incoming) {
    const doi = sourceDoi(source)
    if (ids.has(source.id) || (doi && dois.has(doi))) continue
    ids.add(source.id)
    if (doi) dois.add(doi)
    out.push(source)
  }
  return out
}

/**
 * Rukopis nakon primjene plana: struktura iz plana, a naslov i podaci rada iz najnovijeg stanja.
 * Izvori se spajaju (ne zamjenjuju): izvori dodani u međuvremenu ostaju, a izvori koje rukopis plana
 * nosi a nisu bili u `baseline` (npr. iz registara) ulaze bez duplikata po id-u ili DOI-ju. Izvor koji
 * je bio u `baseline` a student ga je u međuvremenu uklonio ne vraća se.
 */
export function withAppliedPlan(latest: ManuscriptV1, next: ManuscriptV1, baseline?: Pick<ManuscriptV1, 'sources'>): ManuscriptV1 {
  const known = new Set((baseline?.sources ?? []).map((source) => source.id))
  const incoming = next.sources.filter((source) => !known.has(source.id))
  return { ...next, title: latest.title, meta: latest.meta, sources: mergeSourceLists(latest.sources, incoming) }
}
