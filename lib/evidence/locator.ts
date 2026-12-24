// Lokator odlomka izvora. Odvojeno od select.ts, čija uputa modelu ne smije u preglednički paket.
import type { EvidencePassage } from './types'

export function evidenceLocator(p: Pick<EvidencePassage, 'sourceId' | 'pageLabel' | 'pageKind' | 'passage'>): string {
  const where = p.pageLabel === null ? `odl. ${p.passage}` : `str. ${p.pageLabel}${p.pageKind === 'physical' ? ' (fizicka)' : ''}`
  return `src:${p.sourceId} ${where}`
}
