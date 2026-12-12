// Deterministički lektor i tipografski linter za hrvatski akademski tekst (val 5 plana dorade pisanja).
// Bez modela, bez mreže, bez stanja: isti ulaz uvijek daje iste nalaze. Ovo je savjetodavni sloj za
// proces pisanja (Katedra); tehničku provjeru dokumenta i dalje radi samo Lekta.

export type FindingSeverity = 'greska' | 'upozorenje' | 'stil'

/**
 * Razina po `prioriteti.md` paketa katedra-pkg: SIGNAL je heuristika koja traži pregled i sama ne blokira predaju,
 * HARD je integritet. Pravila lektora su savjetodavni sloj pisanja i uvijek su SIGNAL; HARD nosi samo `lib/quality/style`.
 */
export type FindingLevel = 'SIGNAL' | 'HARD'

export interface LanguageFinding {
  ruleId: string
  severity: FindingSeverity
  level: FindingLevel
  /** UTF-16 pomak početka u ulaznom tekstu. */
  start: number
  /** UTF-16 pomak kraja (isključivo). */
  end: number
  /** Točno `text.slice(start, end)`. */
  quote: string
  /** Poruka na hrvatskom. */
  message: string
  /** Sigurna deterministička zamjena za [start, end) ili null kad nalaz samo upozorava. */
  fix: string | null
}

/** `standard`: hrvatski standard. `tolerant`: bez leksičkih pravila (srbizmi, kalkovi), za tekst s namjerno regionalnim izrazima. */
export type CroatianDialect = 'standard' | 'tolerant'

export interface LinterProfile {
  /** Ruleovi koje treba isključiti (npr. kućni stil fakulteta). */
  disabledRules?: string[]
  /** `razmak` (zadano): 12 % uz nerazdvojni razmak. `bez`: kućni stil 12% se ne dira. */
  percentSpacing?: 'razmak' | 'bez'
  /**
   * Umetnute crtice (broj) u ostatku rada izvan ovog teksta. Kućni stil FPZG-a dopušta najviše dvije umetnute crtice
   * u cijelom radu (`glas_fpzg.md` §7), pa se pravilo `crtica-umetnuta` broji nad cijelim radom, ne nad jednim poglavljem.
   */
  asideDashesElsewhere?: number
}

export interface LintOptions {
  dialect?: CroatianDialect
  profile?: LinterProfile
}

export interface LintReport {
  total: number
  words: number
  bySeverity: Record<FindingSeverity, number>
  byRule: Record<string, number>
  /** Koliko nalaza ima sigurnu automatsku zamjenu. */
  safeFixable: number
  /** Umetnute crtice u tekstu (en ili duga crtica s razmacima, spojnica kao umetak), bez oznaka i raspona. */
  asideDashes: number
}
