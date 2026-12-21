// Zajednicki tipovi determinističkih stilskih provjera (RP5). Bez modela, bez mreže, bez stanja.
// Port provjera iz paketa katedra-pkg (check_ai_style.py, provjeri_zamke_proze.py, check_repetition.py,
// provjeri_stil.py) s njihovim pragovima. Stilske provjere NE zamjenjuju Lektu: ne diraju formu dokumenta.

/**
 * Razina po `prioriteti.md`. SIGNAL je heuristika koja traži pregled i sama ne blokira predaju.
 * HARD je integritet (npr. meta-napomena umjesto fiksnog markera). GATE ovdje ne postoji: to je proceduralni preduvjet.
 */
export type StyleLevel = 'SIGNAL' | 'HARD'

/** Ozbiljnost iz izvorne skripte: greska = "x" (✗), upozorenje = "!" (⚠), info = "i" (ℹ). */
export type StyleSeverity = 'greska' | 'upozorenje' | 'info'

export type StyleDimension =
  | 'kohezija'
  | 'ritam'
  | 'pocetci'
  | 'atribucija'
  | 'fraze'
  | 'ograde'
  | 'zarez-veliko'
  | 'interpunkcija'
  | 'kostur'
  | 'jedinice'
  | 'brojke'
  | 'doseg'
  | 'ponavljanje'
  | 'meta'
  | 'dijalekt'

export interface StyleFinding {
  /** Stabilan strojni identitet provjere (npr. `kohezija-niska`); kljuc `key` razlikuje pojave iste provjere. */
  id: string
  dimension: StyleDimension
  level: StyleLevel
  severity: StyleSeverity
  /** Predmet pojave (npr. pocetak recenice, glagol, vezno sredstvo, poglavlje) kad ih ima vise od jedne. */
  key?: string
  message: string
  advice: string
  measured?: number | string
  threshold?: number | string
  /** Naslov poglavlja kad se nalaz odnosi na jedno poglavlje; izostavljeno za cijeli rad. */
  chapter?: string
  /** Kratak isjecak teksta (do 100 znakova) kad nalaz ima mjesto. */
  excerpt?: string
}

export interface Chapter {
  title: string
  paragraphs: string[]
  /** Neobavezno, usporedno s `paragraphs`: najbliži naslov potpoglavlja ("## ...") iznad odlomka (prazan niz znakova: nema). */
  headings?: string[]
}

/** Dijalekti citiranja koje port zna prepoznati. Ostali (numericki, pravni) preskacu provjere e i f, otvoreno. */
export const AUTHOR_YEAR_STYLES = ['autor-godina', 'apa', 'apa-hr', 'harvard'] as const
export type CitationStyle = (typeof AUTHOR_YEAR_STYLES)[number] | 'ieee' | 'vancouver' | 'legal-footnote'
