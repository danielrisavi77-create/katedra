/**
 * Tipovi empirijskog modula (WP-A1, docs/product/EMPIRIJSKI_MODUL.md, odjeljci 3, 4.8 i 5).
 * Modul je iza zastavice KATEDRA_EMPIRICAL_MODULE (lib/empirical/flag.ts) i još nije spojen na autopilot.
 * Datoteka nosi samo podatke i tipove; statistiku računa lib/empirical/stats (WP-S1, WP-S2).
 */

import type { DisciplineId } from '../academic/disciplines'
import type { SourcePolicyId } from './source-policy'

export type { DisciplineId } from '../academic/disciplines'
export type { SourcePolicyId } from './source-policy'

/** Dizajni iz odjeljka 3. D7 je kasniji val i nije u opsegu modula. */
export type EmpiricalDesignId = 'D1' | 'D2' | 'D3' | 'D4' | 'D5' | 'D6' | 'D7'

export interface EmpiricalDesign {
  id: EmpiricalDesignId
  label: string
  /** U opsegu prvih valova; dizajn izvan opsega adapter ne smije ponuditi. */
  inScope: boolean
}

export const EMPIRICAL_DESIGNS: Readonly<Record<EmpiricalDesignId, EmpiricalDesign>> = {
  D1: { id: 'D1', label: 'Analiza sadržaja javnih tekstova', inScope: true },
  D2: { id: 'D2', label: 'Sekundarna analiza skupova podataka', inScope: true },
  D3: { id: 'D3', label: 'Komparativna i dokumentna analiza', inScope: true },
  D4: { id: 'D4', label: 'Podaci o događajima', inScope: true },
  D5: { id: 'D5', label: 'Sustavni pregled i metaanaliza', inScope: true },
  D6: { id: 'D6', label: 'Korpusna analiza', inScope: true },
  D7: { id: 'D7', label: 'Izračun i simulacija nad javnim skupovima', inScope: false },
}

/**
 * Metode statističke jezgre po paketima iz odjeljka 13. `wave` kaže u kojem valu metoda nastaje;
 * adapter smije navesti metodu iz kasnijeg vala, ali sučelje nudi samo implementirane (odlučuje
 * kasniji paket kad spaja jezgru). Model nikad ne računa nijednu od njih.
 */
export const STAT_METHODS = {
  // WP-S1: deskriptiva i testovi
  frequencies: { wave: 1, label: 'Frekvencije i udjeli' },
  descriptives: { wave: 1, label: 'Sredine i raspršenja' },
  contingency_table: { wave: 1, label: 'Tablica kontingencije' },
  chi2_independence: { wave: 1, label: 'Hi-kvadrat test nezavisnosti' },
  cramers_v: { wave: 1, label: 'Cramérov V' },
  welch_t: { wave: 1, label: 'Welchov t-test' },
  student_t: { wave: 1, label: 'Studentov t-test' },
  mann_whitney: { wave: 1, label: 'Mann-Whitneyjev test' },
  pearson: { wave: 1, label: 'Pearsonova korelacija' },
  spearman: { wave: 1, label: 'Spearmanova korelacija' },
  one_way_anova: { wave: 1, label: 'Jednosmjerna analiza varijance (ANOVA)' },
  levene: { wave: 1, label: 'Leveneov test jednakosti varijanci (Brown-Forsythe)' },
  kruskal_wallis: { wave: 1, label: 'Kruskal-Wallisov test' },
  paired_t: { wave: 1, label: 't-test za zavisne uzorke' },
  cronbach_alpha: { wave: 1, label: 'Cronbachova alfa' },
  rate_index: { wave: 1, label: 'Stope i indeksi s deklariranom osnovicom' },
  cagr: { wave: 1, label: 'Prosječna godišnja stopa rasta (CAGR)' },
  // WP-S2: pouzdanost kodiranja (nova metoda u Katedri)
  krippendorff_alpha: { wave: 1, label: 'Krippendorffova alfa' },
  cohen_kappa: { wave: 1, label: 'Cohenova kapa' },
  percent_agreement: { wave: 1, label: 'Postotak slaganja' },
  // WP-S3 i L1: regresija i vremenske serije
  ols_hc1: { wave: 2, label: 'OLS s robusnim pogreškama (HC1)' },
  logistic: { wave: 2, label: 'Logistička regresija' },
  survey_weights: { wave: 2, label: 'Težine ankete' },
  panel_fe: { wave: 2, label: 'Panel s fiksnim efektima (zaseban korak)' },
  event_series: { wave: 3, label: 'Vremenske serije događaja' },
  // WP-M1: metaanaliza (nova metoda u Katedri)
  effect_size: { wave: 4, label: 'Standardizirane razlike, omjer izgleda i rizika' },
  dersimonian_laird: { wave: 4, label: 'DerSimonian-Laird nasumični efekti' },
  heterogeneity_i2: { wave: 4, label: 'I2 i tau2' },
  // WP-K2: korpusna analiza
  frequency_per_million: { wave: 4, label: 'Frekvencija na milijun' },
  dispersion: { wave: 4, label: 'Disperzija' },
  concordance: { wave: 4, label: 'Konkordance' },
  collocation: { wave: 4, label: 'Kolokacije (MI, log-likelihood)' },
  keyness_ll: { wave: 4, label: 'Ključnost (log-likelihood)' },
} as const satisfies Record<string, { wave: 1 | 2 | 3 | 4; label: string }>

export type StatMethodId = keyof typeof STAT_METHODS

export const STAT_METHOD_IDS = Object.keys(STAT_METHODS) as StatMethodId[]

/** Adapter struke je podatak, ne grana koda (odjeljak 4.8). */
export interface EmpiricalAdapter {
  discipline: DisciplineId
  /** Dizajni koje struka nudi, redom prioriteta. */
  designs: readonly EmpiricalDesignId[]
  /** Id-ovi izvora iz registra politika izvora koje struka predlaže; izvor izvan registra ne postoji. */
  sources: readonly SourcePolicyId[]
  /** Metode iz statističke jezgre koje struka smije ponuditi. */
  methods: readonly StatMethodId[]
  /** Zadane postavke metoda (npr. Welch, alfa 0,05); svaka ide u `decisions` knjige izračuna. */
  defaults: { alpha: number; twoSided: boolean; tTest: 'welch_t' | 'student_t' }
  /** Što ostaje samo studentu; prikazuje se u F0 i u metodologiji. */
  studentOnly: readonly string[]
  /** Dodatna pravila iskrenosti. */
  honesty: readonly string[]
}

/** Vrsta istraživanja u F0 (odjeljak 2). */
export type EmpiricalResearchKind = 'public_data' | 'student_data' | 'theoretical'

/**
 * Skup podataka statističkog konektora u urednom (tidy) obliku: jedan redak po opažanju (WP-C1,
 * lib/server/empirical/connectors). Vrijednost `null` znači da izvor nema vrijednost ("nije dostupno");
 * konektor nikad ne procjenjuje ni ne popunjava praznine. Licenca, uvjeti i navod dolaze iz retka
 * registra politika izvora, nikad iz odgovora izvora.
 */
export interface TidyObservation {
  /** Kod teritorija iz izvora (npr. "HR", "HRV"); null kad skup nema teritorijalnu dimenziju. */
  geo: string | null
  geoLabel: string | null
  /** Razdoblje kako ga izvor zapisuje (npr. "2023", "2023-Q1", "2023-01"). */
  time: string
  /** Kod jedinice iz izvora; null kad izvor jedinicu ne daje kao kod. */
  unit: string | null
  /** Naziv jedinice iz izvora (dimenzija ili metapodatak pokazatelja); null kad ga izvor ne daje. */
  unitLabel: string | null
  value: number | null
  /** Oznaka statusa opažanja iz izvora (npr. Eurostat "p" privremeno, "e" procjena izvora). */
  status: string | null
  /** Ostale dimenzije opažanja: kod dimenzije na kod vrijednosti. */
  dimensions: Readonly<Record<string, string>>
}

export interface TidyDatasetQuery {
  /** Izričito tražene dimenzije i vrijednosti, kako ih je zadao zahtjev. */
  dimensions: Readonly<Record<string, readonly string[]>>
  timeFrom: string | null
  timeTo: string | null
}

export interface TidyDataset {
  schemaVersion: 1
  sourcePolicyId: SourcePolicyId
  datasetCode: string
  title: string
  query: TidyDatasetQuery
  /** Nazivi dimenzija iz izvora (kod na naziv). */
  dimensionLabels: Readonly<Record<string, string>>
  observations: readonly TidyObservation[]
  /** Navod izvora iz retka registra s kodom skupa i datumom preuzimanja. */
  citation: string
  /** Licenca iz retka registra. */
  licence: string
  /** Uvjeti iz retka registra koje rad mora poštovati. */
  conditions: readonly string[]
  /** Datum provjere uvjeta retka registra koji je vrijedio pri dohvatu. */
  policyVerifiedAt: string
  /** ISO 8601, UTC: vrijeme zadnjeg odgovora iz kojeg je skup nastao. */
  retrievedAt: string
  /** itemId zapisa podrijetla svih odgovora iz kojih je skup nastao. */
  provenanceItemIds: readonly string[]
  /** Napomene izvora koje utječu na uporabu (npr. institucije izvan Eurostata, množitelj jedinice). */
  notes: readonly string[]
}

export interface DatasetSearchHit {
  sourcePolicyId: SourcePolicyId
  code: string
  title: string
  /** Zadnje ažuriranje podataka kako ga izvor navodi; null kad ga izvor ne navodi. */
  updated: string | null
}

export interface DatasetDimensionInfo {
  id: string
  label: string | null
  /** Redoslijed u ključu serije (SDMX), kad ga izvor daje. */
  position: number | null
}

export interface DatasetMetadata {
  sourcePolicyId: SourcePolicyId
  code: string
  title: string
  description: string | null
  updated: string | null
  /** DOI skupa kad ga izvor objavljuje (npr. Eurostat 10.2908/...). */
  doi: string | null
  /** Dimenzije kad ih izvor daje u metapodacima; prazno znači da se vide tek u odgovoru serije. */
  dimensions: readonly DatasetDimensionInfo[]
  /** Licenca kako je navodi sam izvor uz skup (npr. Svjetska banka po seriji); licenca rada je uvijek iz registra. */
  sourceLicence: string | null
  notes: readonly string[]
}
