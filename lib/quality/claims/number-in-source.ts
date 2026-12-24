// Port `rad-audit/scripts/check_tvrdnja_izvor.py` (faza D2): brojka u rečenici mora postojati u izvoru koji
// ta rečenica citira, ne bilo gdje. `cross_check.py` traži brojku po svim izvorima zajedno pa propušta
// najopasniji oblik pogreške: brojka koja postoji, ali u drugom izvoru od onoga kojemu je pripisana.
// Veza se zato gleda usmjereno, s tri ishoda:
//   potvrđeno          brojka je u građi citiranog izvora;
//   krivi izvor        brojke nema u građi citiranog izvora, ali je ima u građi drugog izvora rada;
//   nije nađeno        brojke nema ni u jednoj prikazanoj građi.
// Granice se broje, ne prešućuju: rečenica bez citata i citirani izvor bez građe su nepokriveno, ne nalaz.
//
// Građa izvora u Katedri je izvadak sažetka iz registra i odlomci punog teksta (lib/evidence), ne cijela
// datoteka kao u paketu. Zato ishod nosi i je li citirani izvor imao odlomke punog teksta: brojka koje nema u
// samom sažetku slabiji je nalaz od brojke koje nema ni u pročitanim odlomcima.
//
// Svjesna odstupanja od Pythona (oba smanjuju lažne nalaze, nijedno ne skriva pravi):
// - usporedba po brojčanim tokenima, ne po podnizu teksta bez razmaka (u Pythonu "12" nalazi "2012" i "120");
//   decimalni zarez i točka i razmak tisućica su isti broj ("62,1" = "62.1", "4 000" = "4.000" = "4000");
//   zaokružena cijela brojka iz teksta ("62 %") odgovara decimalnoj u izvoru ("62,1 %");
// - redni broj ("21. stoljeće") i oznaka poglavlja ("2.1": hrvatski decimalni znak je zarez) nisu podatak, kao ni lokator u citatu (citat se iz rečenice skida prije
//   traženja brojki: to radi pozivatelj, lib/manuscript/citation-check.ts).
// Čisto i bez uvoza: dijele ga preglednik (lokalna provjera citata) i server.

/** Brojke koje nose tvrdnju: grupe tisućica, decimalni broj ili cijeli broj (`BROJ` iz paketa). */
const CLAIM_NUMBER = /(?<![\p{L}\p{N}_.,/])(\d{1,3}(?:[ .]\d{3}(?!\d))+|\d+(?:[,.]\d+)?)(?![\p{L}\p{N}_])/gu
/** Brojevi u građi izvora: isti oblik, bez ograde ispred (izvor ne prolazi isti pretpostupak). */
const SOURCE_NUMBER = /\d{1,3}(?:[ ,.]\d{3}(?!\d))+(?:[.,]\d+)?|\d+(?:[,.]\d+)?/g
const YEAR = /^(?:19|20)\d\d$/

export type NumberVerdict = 'potvrdeno' | 'krivi_izvor' | 'nije_nadeno'

/** Rečenica s citiranim izvorima (id-ovi izvora rada) i tekstom za brojke (rečenica bez citata i oznaka). */
export interface CitedSentence {
  sentence: string
  claimText: string
  cited: readonly string[]
}

export interface SourceMaterial {
  /** Izvadak sažetka i odlomci, spojeni. */
  text: string
  /** Ima li izvor odlomke punog teksta (ne samo sažetak). */
  fullText: boolean
}

export interface NumberFinding {
  verdict: Exclude<NumberVerdict, 'potvrdeno'>
  number: string
  sentence: string
  /** Citirani izvori koji imaju građu (u njima se brojka tražila). */
  cited: string[]
  /** Samo za krivi izvor: izvori rada u čijoj građi brojka stoji. */
  foundIn: string[]
  /** Ima li barem jedan citirani izvor odlomke punog teksta. */
  citedFullText: boolean
}

export interface NumberInSourceResult {
  confirmed: number
  findings: NumberFinding[]
  uncovered: {
    /** Rečenice bez citata (lokalna provjera ih vodi kao brojka_bez_izvora). */
    sentencesWithoutCitation: number
    /** Citirani izvori bez prikazane građe (bez sažetka i odlomaka): brojka iz njih nije provjerena. */
    citedWithoutMaterial: string[]
  }
}

/** Kanonski oblik broja: samo znamenke ("62,1" i "62.1" daju "621"). */
function digits(value: string): string {
  return value.replace(/\D/g, '')
}

/** Cijeli dio broja kad ima decimalni dio ("62,1" daje "62"); grupe tisućica nemaju cijeli dio. */
function integerPart(value: string): string | null {
  const match = value.match(/^(\d+)[.,](\d{1,2})$/) ?? value.match(/^(\d+)[.,](\d{4,})$/)
  return match ? match[1] : null
}

/**
 * Brojke koje nose tvrdnju u tekstu rečenice (`_brojke` iz paketa): jednoznamenkaste i godine se preskaču,
 * a i redni broj iza kojega slijedi riječ malim slovom ("21. stoljeće").
 */
export function claimNumbers(claimText: string): string[] {
  const out: string[] = []
  for (const match of claimText.matchAll(CLAIM_NUMBER)) {
    const raw = match[1]
    if (digits(raw).length < 2) continue
    if (YEAR.test(raw)) continue
    // Hrvatski decimalni znak je zarez, pa "2.1" i "3.2" u tekstu rada nisu podatak nego oznaka poglavlja
    // ("u potpoglavlju 2.1"); nalaz iz benchmarka fpzg-populizam-2024 (poglavlje 2, RUČNO PROVJERI).
    if (/^\d+\.\d{1,2}$/.test(raw)) continue
    const after = claimText.slice((match.index ?? 0) + match[0].length)
    if (/^\.\s+\p{Ll}/u.test(after)) continue
    out.push(raw)
  }
  return out
}

/** Skup kanonskih oblika brojeva u građi izvora (cijeli broj i, za decimalni, i njegov cijeli dio). */
export function materialNumbers(text: string): { exact: Set<string>; integers: Set<string> } {
  const exact = new Set<string>()
  const integers = new Set<string>()
  for (const match of text.matchAll(SOURCE_NUMBER)) {
    exact.add(digits(match[0]))
    const whole = integerPart(match[0])
    if (whole) integers.add(whole)
  }
  // Engleski zapis bez nule: "-.75" je 0,75.
  for (const match of text.matchAll(/(?<![\d.])\.(\d{1,4})(?!\d)/g)) exact.add(`0${match[1]}`)
  for (const value of spelledNumbers(text)) exact.add(value)
  return { exact, integers }
}

const UNITS: Readonly<Record<string, number>> = Object.fromEntries('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ').map((word, index) => [word, index]))
const TENS: Readonly<Record<string, number>> = Object.fromEntries('twenty thirty forty fifty sixty seventy eighty ninety'.split(' ').map((word, index) => [word, (index + 2) * 10]))
const SPELLED = new RegExp(`\\b(?:${[...Object.keys(UNITS), ...Object.keys(TENS)].join('|')}|a(?= hundred| thousand))(?:[ -](?:and[ -])?(?:${[...Object.keys(UNITS), ...Object.keys(TENS)].join('|')}|hundred|thousand))*\\b`, 'gi')
/** Brojevi napisani engleskim riječima ("One hundred and seventy" je 170); od deset naviše, jer se manji ne provjeravaju. */
export function spelledNumbers(text: string): string[] {
  return [...text.matchAll(SPELLED)].flatMap((match) => {
    let total = 0
    let part = 0
    for (const word of match[0].toLowerCase().split(/[ -]/)) {
      if (word === 'thousand') { total += (part || 1) * 1_000; part = 0 } else if (word === 'hundred') part = (part || 1) * 100
      else if (word === 'a' || word === 'and') continue
      else part += UNITS[word] ?? TENS[word]
    }
    const value = total + part
    return value >= 10 ? [String(value)] : []
  })
}

function inMaterial(number: string, numbers: { exact: Set<string>; integers: Set<string> }): boolean {
  const canonical = digits(number)
  if (numbers.exact.has(canonical)) return true
  // Zaokružena cijela brojka iz teksta odgovara decimalnoj iz izvora; obrnuto ne vrijedi.
  return /^\d+$/.test(number) && numbers.integers.has(canonical)
}

/**
 * Provjera brojki usmjereno po citatu (`provjeri` iz paketa). `materials` su građa izvora rada po id-u;
 * izvor bez unosa ili s praznom građom je nepokriven, ne nalaz.
 */
export function checkNumbersInSources(sentences: readonly CitedSentence[], materials: ReadonlyMap<string, SourceMaterial>): NumberInSourceResult {
  const numbers = new Map<string, { exact: Set<string>; integers: Set<string> }>()
  for (const [id, material] of materials) if (material.text.trim()) numbers.set(id, materialNumbers(material.text))
  const result: NumberInSourceResult = { confirmed: 0, findings: [], uncovered: { sentencesWithoutCitation: 0, citedWithoutMaterial: [] } }
  const withoutMaterial = new Set<string>()
  for (const item of sentences) {
    const cited = Array.from(new Set(item.cited))
    if (!cited.length) { result.uncovered.sentencesWithoutCitation += 1; continue }
    const found = claimNumbers(item.claimText)
    if (!found.length) continue
    const available = cited.filter((id) => numbers.has(id))
    for (const id of cited) if (!numbers.has(id)) withoutMaterial.add(id)
    if (!available.length) continue
    const citedFullText = available.some((id) => materials.get(id)?.fullText === true)
    for (const number of found) {
      if (available.some((id) => inMaterial(number, numbers.get(id) as { exact: Set<string>; integers: Set<string> }))) { result.confirmed += 1; continue }
      const elsewhere = Array.from(numbers.keys()).filter((id) => !available.includes(id) && inMaterial(number, numbers.get(id) as { exact: Set<string>; integers: Set<string> }))
      result.findings.push({ verdict: elsewhere.length ? 'krivi_izvor' : 'nije_nadeno', number, sentence: item.sentence, cited: available, foundIn: elsewhere, citedFullText })
    }
  }
  result.uncovered.citedWithoutMaterial = Array.from(withoutMaterial).sort()
  return result
}

/** Registarski sažetak kao čisti tekst (JATS i HTML oznake van). */
function plainAbstract(text: string | undefined): string {
  return (text ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Građa izvora rada po id-u: sažetak iz registra i odlomci punog teksta (kad ih ima). */
export function sourceMaterials(sources: ReadonlyArray<{ id: string; abstract?: string }>, passages: ReadonlyArray<{ sourceId: string; text: string }> = []): Map<string, SourceMaterial> {
  const out = new Map<string, SourceMaterial>()
  for (const source of sources) {
    const abstract = plainAbstract(source.abstract)
    if (!out.has(source.id)) out.set(source.id, { text: abstract, fullText: false })
  }
  for (const passage of passages) {
    const entry = out.get(passage.sourceId)
    if (!entry) continue
    out.set(passage.sourceId, { text: [entry.text, passage.text].filter(Boolean).join('\n'), fullText: true })
  }
  return out
}
