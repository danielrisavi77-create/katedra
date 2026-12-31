// Samostalni popravak izvora nakon provjere citata (odluka vlasnika 2026-12-22): Katedra sama potvrdi stranicu, nađe bolji
// odlomak ili izvor, a tvrdnju bez potpore suzi. Zapis svakog popravka ide studentu pod "Popravljeno bez tebe".
// Sadržajna provjera i izmjena teksta: ne tvrdi ništa o ispravnosti oblika citata i ne zatvara nijedan Lektin nalaz.
import type { CitationFinding, CitationProblem } from '../citation-check'
import type { ManuscriptSourceV1 } from '../types'
import type { EvidenceSourceRecord } from '../../evidence/types'

/** Granice po poglavlju i po radu. `calls` broji svaki poziv modela (popravak, probir, ponovna provjera). */
export const REPAIR_LIMITS = {
  callsPerChapter: 7,
  callsPerWork: 30,
  searchesPerChapter: 1,
  searchesPerWork: 4,
  itemsPerCall: 5,
  batchesPerChapter: 5,
  passagesPerItem: 6,
  passageChars: 700,
  /** Sažetak je često sva građa izvora, pa smije biti dulji od odlomka; dulji daje nalaze i zaključak. */
  abstractChars: 1_500,
  sentenceChars: 1_200,
  /** Novi izvori iz jedne pretrage koji idu na čitanje punog teksta. */
  newSourcesPerSearch: 3,
} as const

/**
 * Smije li popravak mijenjati tvrdnju ili dodati citat (sužavanje, drugi izvor). Uključeno 2026-12-31, nakon mjerenja na
 * osam probnih radova; cijela rečenica se nikad ne uklanja. Potvrda stranice i odlomak rade i kad je isključeno, kao i citat
 * dodan rečenici koja ostaje ista (`citat_dodan`): provjera je uz nalaz navela izvor koji tvrdnju nosi (supportKey), popravak je
 * neovisno odabrao odlomak istog izvora, a ponovljena provjera nema prigovora.
 */
export const REPAIR_TEXT_CHANGES = true

/** Smije li popravak sam potražiti i dodati izvor kojeg u radu nema. Isključeno: mjerenje 2026-12-31 taj put nije obuhvatilo. */
export const REPAIR_SEARCH = false

/** 'uklonjeno' stoji samo u ranijim zapisima (vraćanje staroga): Katedra rečenice više ne uklanja. */
export type RepairAction = 'stranica_potvrdena' | 'stranica_ispravljena' | 'stranica_uklonjena' | 'odlomak' | 'drugi_izvor' | 'citat_dodan' | 'novi_izvor' | 'ublazeno' | 'uklonjeno'

export interface SourceRepair {
  id: string
  action: RepairAction
  problem: CitationProblem
  /** Rečenica prije i poslije; `after` je prazan kad je rečenica uklonjena, a jednak `before` kad je potvrda nađena bez izmjene. */
  before: string
  after: string
  reason: string
  /** Izvor i odlomak na kojem popravak počiva; bez njega samo kod uklanjanja. */
  source?: { id: string; title: string; page?: string; passage?: string }
  /** Je li odluku predložio model (uvijek uz ponovljenu provjeru); inače ju je donio kod iz dohvaćenog teksta. */
  model: boolean
  /** Samo uklonjena rečenica: susjed uz koji se vraća na isto mjesto. */
  beside?: { sentence: string; at: 'iza' | 'ispred' }
  /** Student je vratio staro; Katedra to mjesto više ne popravlja sama. */
  undone?: true
}

export interface OpenPlace { quote: string; problem: CitationProblem; why: string }
/** Redak uz poglavlje dok popravak traje; po njemu radni stol zna da provjera citata još radi. */
export const REPAIR_ACTIVITY = 'Popravljam izvore…'

export type RepairStop = 'granica' | 'proracun' | 'greska' | 'prekid'

/** Zapis popravaka jednog poglavlja; ulazi u sljedeći prolaz da se ista rečenica ne plaća i ne mijenja dvaput. */
export interface SourceRepairLog {
  repairs: SourceRepair[]
  open: OpenPlace[]
  calls: number
  searches: number
  stoppedBy?: RepairStop
}

export interface RepairStyle { key: string; pages: 'svaki' | 'navod'; footnotes: boolean; numeric: boolean }
export interface NewSource { source: ManuscriptSourceV1; /** Pročitani puni tekst; bez njega izvor nosi samo sažetak. */ record?: EvidenceSourceRecord }

/** Potrošnja po radu; dijele je sva poglavlja, pa granica vrijedi za cijeli rad. */
export interface RepairBudget { calls: number; searches: number }

export interface RepairUpdate { text: string; log: SourceRepairLog; findings: CitationFinding[]; uncitedSources: string[]; newSources: NewSource[] }
