import type { RequestedLength } from '../academic/requested-length'
import type { StudentDataV1 } from '../empirical/data/student-data'
import type { DisplayStyleV1 } from './palette'
import type { AuthorStyle } from '../quality/style/author-style'
import type { ManuscriptSourceScreeningV1 } from './source-verdict'

// s seminarski, z zavrsni, d diplomski, p specijalisticki, r doktorski
export type LegacyWorkType = 's' | 'z' | 'd' | 'p' | 'r'

export type TiptapNode = {
  type?: string
  text?: string
  attrs?: Record<string, unknown>
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>
  content?: TiptapNode[]
}

export type ManuscriptSectionKind = 'frontmatter' | 'chapter' | 'conclusion' | 'references'
export type ManuscriptSectionStatus = 'empty' | 'draft' | 'review' | 'approved'

export interface ManuscriptSectionV1 {
  id: string
  title: string
  kind: ManuscriptSectionKind
  order: number
  status: ManuscriptSectionStatus
  targetWords?: number
  content: TiptapNode
  updatedAt: string
}

/** Tko je izvor unio: bibliografski registar (otkrivanje izvora) ili student (ručno, datoteka). */
export type ManuscriptSourceOrigin = 'registry' | 'student'

export interface ManuscriptSourceV1 {
  /** Potpis javnih metapodataka i sažetka iz pretrage. */
  sourceProof?: string
  id: string
  title: string
  /** "Prezime, Ime; Prezime, Ime" (registar) ili studentov zapis. */
  authors?: string
  year?: string
  urlOrDoi?: string
  notes?: string
  /** Časopis, zbornik ili nakladnik. */
  venue?: string
  /** Vrsta izvora (SourceType iz otkrivanja: article, book, chapter, ...). */
  type?: string
  /** Sažetak iz registra; model smije tvrditi o izvoru samo ono što piše u sažetku ili odlomcima. */
  abstract?: string
  /** Prva stranica članka iz registra (Crossref `page`, OpenAlex `biblio.first_page`); FPZG stranica tvrdnje iz sažetka. */
  firstPage?: string
  /** Svezak, broj i stranice (raspon ili broj članka) iz registra, za popis literature. */
  volume?: string
  issue?: string
  pages?: string
  /** Mjesto izdavanja, kad ga registar navodi. */
  place?: string
  /** Urednici i nakladnik knjige u kojoj poglavlje stoji ("Prezime, Ime; …"); kod knjige je nakladnik `venue`. */
  bookEditors?: string
  publisher?: string
  /** Kad je izvor dohvaćen iz registra (ISO); datum pristupa mrežnom izvoru u popisu literature. */
  retrievedAt?: string
  /** Porijeklo zapisa; bez njega se izvor smatra studentovim (nikad "provjerenim"). */
  origin?: ManuscriptSourceOrigin
  /** Identitet izvora potvrđen (prikaz u sučelju); ne govori tko ga je potvrdio. */
  verified: boolean
  /**
   * Presuda probira relevantnosti za temu rada (potpisuje server, lib/manuscript/source-verdict.ts). Bez nje izvor je
   * neprovjeren i Katedra ga ne koristi; stari rukopisi je nemaju i ostaju valjani.
   */
  screening?: ManuscriptSourceScreeningV1
}

export interface ManuscriptMetaV1 {
  institution?: string
  program?: string
  mentor?: string
  citationStyle?: string
  deadline?: string
  unitId?: string
  profileId?: string
  /** Vrsta istraživanja koju je student potvrdio uz plan (empirijski ili teorijski); zadana vrijednost ima prednost pred procjenom. */
  researchKind?: 'empirijski' | 'teorijski'
  /** Opseg koji traži mentor ili fakultet (neobavezno); tvrdo pravilo profila ima prednost (lib/academic/requested-length.ts). */
  requestedLength?: RequestedLength
  /** Mjere studentova ranijeg teksta (samo brojke, bez teksta); pisac slijedi njegove navike (lib/quality/style/author-style.ts). */
  authorStyle?: AuthorStyle
  currentState?: 'no_topic' | 'topic' | 'outline' | 'draft' | 'review' | 'almost_done'
  materials?: string[]
  /** Boje i izgled prikaza (palette.ts); radovi bez polja zadržavaju dosadašnji sivi izgled. */
  displayStyle?: DisplayStyleV1
  /** Odgovor na "Imaš li podatke?" i zbirni rezultati koje je izračunao kod; sirovi redci se nikad ne spremaju. */
  studentData?: StudentDataV1
}

export interface ManuscriptV1 {
  schemaVersion: 1
  projectId: string
  title: string
  workType: LegacyWorkType
  activeSectionId: string
  sections: ManuscriptSectionV1[]
  sources: ManuscriptSourceV1[]
  meta: ManuscriptMetaV1
  createdAt: string
  updatedAt: string
}

export type AiProposalStatus = 'streaming' | 'ready' | 'accepted' | 'rejected' | 'stale'

export interface AiProposalV1 {
  id: string
  sectionId: string
  action: string
  baseRevision: string
  selectedFrom?: number
  selectedTo?: number
  proposedText: string
  status: AiProposalStatus
  createdAt: string
}

export interface ManuscriptSnapshotV1 {
  id: string
  projectId: string
  reason: string
  createdAt: string
  /** Kad je kopija spremljena (createdAt je vrijeme zadnje izmjene rukopisa); starije kopije ga nemaju. */
  savedAt?: string
  /** Povremena verzija tijekom pisanja; ima vlastitu granicu. */
  auto?: boolean
  /** Verzija koju je student sam spremio; ima vlastitu granicu. Bez oznake je sigurnosna kopija prije zamjene teksta. */
  manual?: boolean
  /** Vraćena iz preuzete datoteke: ne ulazi u granicu broja, pa je sljedeća verzija ne istiskuje, ni ona vlastite. */
  imported?: boolean
  /** Zapis kartice pri zatvaranju (storage.ts `leave`): otisak verzije na koju se nadovezuje; null kad je nije bilo. */
  leaving?: { base: string | null }
  manuscript: ManuscriptV1
}
