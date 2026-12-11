// Deterministički lektor i tipografski linter za hrvatski akademski tekst (val 5 plana dorade pisanja).
// Bez modela, bez mreže, bez stanja: isti ulaz uvijek daje iste nalaze. Ovo je savjetodavni sloj za
// proces pisanja (Katedra); tehničku provjeru dokumenta i dalje radi samo Lekta.

export type FindingSeverity = 'greska' | 'upozorenje' | 'stil'

export interface LanguageFinding {
  ruleId: string
  severity: FindingSeverity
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
  /** Ciljni oblik za ravne i engleske navodnike: `niski` „…“ (zadano) ili `francuski` »…«. */
  quoteStyle?: 'niski' | 'francuski'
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
}
