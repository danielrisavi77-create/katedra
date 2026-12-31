// Dokazi na razini stranice (doktrina pisanje_dokazi.md 2.1).
// pageLabel je TISKANA oznaka stranice; null znaci da izvor nema paginaciju (tada vrijedi samo broj odlomka).
import type { DocumentPart } from './document-parts'

export type PageKind = 'printed' | 'physical' | 'none'

export interface EvidencePassage {
  id: string
  sourceId: string
  /** Tiskana oznaka (PDF page label) ili fizicki redni broj kad PDF nema oznaka; null za txt/md/docx. */
  pageLabel: string | null
  pageKind: PageKind
  /** Redni broj odlomka unutar stranice (txt/md/docx: unutar izvora), od 1. */
  passage: number
  text: string
  /** Dio dokumenta po naslovima izvora (lib/evidence/document-parts); dodaje ga odabir građe, zapis ga ne nosi. */
  part?: DocumentPart
  /**
   * Samo odlomak web stranice: naslov odjeljka u kojem stoji (lokator), ili null kad ga stranica nema. Polje postoji samo za web
   * stranicu, pa se po njemu zna da stranica (str.) ne nedostaje, nego je izvor nema.
   */
  webSection?: string | null
  /** Pomaci u normaliziranom tekstu cijelog izvora (odlomci spojeni s "\n\n"). */
  charStart: number
  charEnd: number
}

export interface EvidenceHints {
  title?: string
  authors?: string
  year?: string
  doi?: string
}

export interface EvidenceSourceRecord {
  materialProofs?: Record<string, string>
  sourceId: string
  fileName: string
  pageCount: number
  pageKind: PageKind
  hints: EvidenceHints
  passages: EvidencePassage[]
  textChars: number
  ingestedAt: string
  /** Samo web stranica: konačna adresa i trenutak čitanja (datum pristupa). Izvorni HTML se ne čuva. */
  web?: { url: string; title: string | null; accessedAt: string }
}

export type EvidenceRelation = 'supports' | 'contextualizes' | 'contradicts'

export const EVIDENCE_LIMITS = {
  maxPages: 300,
  maxTextChars: 2_000_000,
  maxSources: 20,
  maxFileBytes: 50 * 1024 * 1024,
} as const

export type IngestErrorCode = 'too_many_pages' | 'too_much_text' | 'unsupported' | 'unreadable' | 'empty' | 'too_large'

export class EvidenceIngestError extends Error {
  code: IngestErrorCode
  constructor(code: IngestErrorCode, message: string) {
    super(message)
    this.name = 'EvidenceIngestError'
    this.code = code
  }
}
