// Provjera da poglavlje rabi iste brojke koje je izračunao kod: brojka o podacima mora biti zapis knjige izračuna, a
// oznaka [PODATAK: ...] ne smije stajati ondje gdje podatak postoji. Isti modul zovu server i preglednik.
import type { SectionRole } from '../../academic/section-roles'
import { foldName, isInflectedName } from '../../academic/name-fold'
import { parseNumber } from '../../manuscript/charts'
import { citationsIn } from '../../quality/style/citation-refs'
import { sentences } from '../../quality/style/text'
import { instrumentText, studentResults, type StudentDataV1, type StudentResults } from './student-data'

export interface DataFinding {
  id: 'istrazivanje-nije-provedeno' | 'brojka-izvan-podataka' | 'opis-sudionika' | 'tuda-brojka-bez-citata' | 'podatak-postoji' | 'prikaz-dvaput'
  level: 'HARD' | 'SIGNAL'
  message: string
  advice: string
  excerpt: string
}

/** Dijelovi koji govore o vlastitim podacima; teorija i pregled literature nose tuđe brojke uz citat. */
const CHECKED: ReadonlySet<SectionRole> = new Set<SectionRole>(['metodologija', 'rezultati', 'analiza', 'rasprava', 'zakljucak', 'sazetak'])
const STRICT: ReadonlySet<SectionRole> = new Set<SectionRole>(['rezultati', 'analiza', 'zakljucak', 'sazetak'])

const NUMBER = /(?<![\p{L}\d.,/:])([-−]?\d{1,3}(?:\.\d{3})+(?:,\d+)?|[-−]?\d+(?:,\d+)?)(\s?%|\s+posto(?!\p{L}))?(?![\p{L}\d%]|[.,]\d)/gu
/** Simbol statistike neposredno ispred brojke: "M = ", "t(45,32) = ", "p < ". */
const SYMBOL_BEFORE = /(?<!\p{L})(?:N|n|M|SD|SE|Mdn|C|t|F|p|r|rho|ρ|U|H|b|β|d|dz|V|R²|R2|χ²|χ2|η²|ε²|α|alfa|df)\s*(?:\([^)]*\))?\s*[=<>≈]\s*$/u
const DF_BEFORE = /(?<!\p{L})(?:t|F|r|H|χ²|χ2)\s*\((?:\d+(?:,\d+)?[;,]\s*)?$/u
const INTERVAL_BEFORE = /\[(?:[-−]?\d+(?:,\d+)?\s*[;,]\s*)?$/u
const PEOPLE = '(?:ispitani[kc]|sudioni[kc]|studen(?:at|t)|učeni[kc]|osob[aeu]|pacijen(?:at|t)|bolesni[kc]|medicinsk|građan|zaposleni|anketiran|mjerenj|uzor[ak]|žena|muškar)'
const PEOPLE_AFTER = new RegExp(`^\\s+${PEOPLE}`, 'iu')
/** Konstante metode, ne rezultat: razina značajnosti i pouzdanosti, prag, najniži prihvatljiv koeficijent. */
const CONSTANT_BEFORE = /(?:razin\p{L}*|prag\p{L}*|granic\p{L}*|kriterij\p{L}*|značajnost\p{L}*|pouzdanost\p{L}*|najmanje|barem|iznad|ispod|rizik\p{L}*)[^.;]{0,40}$/iu
const LEVEL_AFTER = /^\s*(?:-?tn\p{L}*\s+|-?\s?postotn\p{L}*\s+)?(?:interval|IP\b|CI\b|razin|pouzdanost)/iu
/** "95-postotni", "27-postotni udio": postotak napisan pridjevom. */
const PERCENT_ADJECTIVE = /^-\s?postotn/iu
const P_CONSTANT = new Set(['0,05', '0,01', '0,001', '0,10', '0,1'])

/** Zagrada s ključem izvora ("[@horvat2020-a1b2c, str. 12]") i brojčani citat ("[3]", "[12, str. 45]"); interval "[0,10; 2,30]" nije citat. */
const KEY_CITATION = /\[\s*@[^\]\n]*(?:\[PROVJERI STR\.\][^\]\n]*)?\]/gu
const NUMERIC_CITATION = /(?<!(?:IP|CI|pouzdanosti)\s?)\[\d{1,3}(?:(?:,\s|\s?[-–]\s?)\d{1,3})*(?:,\s*(?:str|p|pp)\.\s*\d+(?:\s?[-–]\s?\d+)?)?\]/gu
/** Oznaka bez znamenki i točke: ključ, godina i stranica ne mogu postati brojka ni prelomiti rečenicu. */
const CITED = '\u2045citat\u2046'
const withCitations = (text: string): string => text.replace(KEY_CITATION, CITED).replace(NUMERIC_CITATION, CITED).replace(new RegExp(`([.!?])(\\s*${CITED})`, 'gu'), '$2$1')
/** Rečenica s citatom, ključem ili fusnotom pripisuje brojke literaturi. */
const attributed = (sentence: string): boolean => sentence.includes(CITED) || citationsIn(sentence).length > 0 || /\^\[|\[TREBA IZVOR\]/.test(sentence)

interface Allowed { values: number[]; shares: number[] }

function allowedNumbers(results: StudentResults): Allowed {
  const values: number[] = [results.n, ...results.variables.flatMap((item) => [item.valid, item.missing])]
  const shares: number[] = []
  // Varijabla koju je student sam zadao u postocima: i njezina se sredina smije reći kao postotak.
  const inPercent = results.variables.some((item) => item.unit?.includes('%'))
  for (const entry of results.ledger) {
    values.push(entry.value, entry.n, ...(entry.ci ?? []))
    if (entry.unit === '%') shares.push(entry.value)
    // R-kvadrat i eta-kvadrat se smiju reći i kao postotak objašnjene varijance.
    if (/\.(?:r2|r2adj|eta2|eps2)$/.test(entry.id)) shares.push(entry.value * 100)
  }
  // Udio valjanih odgovora po varijabli (npr. 95 % odgovorilo na pitanje).
  for (const item of results.variables) if (results.n) shares.push((item.valid / results.n) * 100, (item.missing / results.n) * 100)
  return { values, shares: inPercent ? [...shares, ...values] : shares }
}

/** Jednaka vrijednost ili njezino zaokruženje na decimale iz teksta; predznak razlike tekst smije reći riječima. */
function known(raw: string, percent: boolean, allowed: Allowed): boolean {
  const value = parseNumber(raw)
  if (value === null) return true
  const factor = 10 ** (/,(\d+)$/.exec(raw)?.[1].length ?? 0)
  const hit = (candidate: number) => Math.abs(Math.abs(candidate) * factor - Math.abs(value) * factor) <= 0.5 + 1e-6
  // Postotak se uspoređuje samo s postocima: "42 %" nije potvrđeno zato što su 42 ispitanika.
  return (percent ? allowed.shares : allowed.values).some(hit)
}

/** Za provjeru citata: brojka iz izračuna nad studentovim podacima ne traži izvor. */
export function studentNumberTest(results: StudentResults): (raw: string, percent: boolean) => boolean {
  const allowed = allowedNumbers(results)
  return (raw, percent) => known(raw, percent, allowed)
}

/** Isto iz rukopisa, u obliku koji prima scanChapterCitations. */
export function ownNumbers(manuscript: { meta?: { studentData?: StudentDataV1 } }): { ownNumber?: (raw: string, percent: boolean) => boolean } {
  const results = studentResults(manuscript.meta)
  return results ? { ownNumber: studentNumberTest(results) } : {}
}

interface Claim { raw: string; percent: boolean; symbol: boolean; at: number }
function claimsIn(sentence: string, role: SectionRole): Claim[] {
  const out: Claim[] = []
  for (const match of sentence.matchAll(NUMBER)) {
    const raw = match[1]
    const before = sentence.slice(0, match.index)
    const after = sentence.slice((match.index ?? 0) + match[0].length)
    const percent = Boolean(match[2]) || PERCENT_ADJECTIVE.test(after)
    const symbol = SYMBOL_BEFORE.test(before)
    if (P_CONSTANT.has(raw) && /(?<!\p{L})(?:p|α|alfa)\s*[<>=≤≥]\s*$/u.test(before)) continue
    if (!symbol && (CONSTANT_BEFORE.test(before) || (percent && LEVEL_AFTER.test(after)))) continue
    if (/(?:tablic\p{L}*|grafikon\p{L}*|slik\p{L}*|poglavlj\p{L}*|hipotez\p{L}*|prilo[gz]\p{L}*|čl\.|str\.|t\.)\s*$/iu.test(before)) continue
    const integer = /^[-−]?\d+$/.test(raw)
    if (integer && !percent && !symbol && Number(raw) >= 1800 && Number(raw) <= 2100) continue
    // Redni broj i datum ("3. razred", "12. 5. 2026.") nisu rezultat.
    if (integer && !percent && !symbol && /^\.(?:\s+(?:\p{Ll}|\d)|$)/u.test(after) && !/^\.$/.test(after.trim())) continue
    const data = percent || raw.includes(',') || symbol || DF_BEFORE.test(before) || INTERVAL_BEFORE.test(before) || PEOPLE_AFTER.test(after) || (role === 'rezultati' && integer && Math.abs(Number(raw)) >= 10)
    if (data) out.push({ raw, percent, symbol, at: match.index ?? 0 })
  }
  return out
}

/** Riječi iza kojih brojka pripada ovom istraživanju, a ne autoru spomenutom u istoj rečenici. */
const OWN_NUMBER = /(?<!\p{L})(?:ovdje|naš\p{L}*|vlastit\p{L}*|dobiven\p{L}*|u\s+ov(?:om|ome)\s+(?:rad|istraživanj|uzork)\p{L}*|ov(?:o|og|oga)\s+istraživanj\p{L}*)(?!\p{L})/giu
const NOT_SURNAMES = new Set(['i', 'te', 'and', 'et', 'al', 'sur', 'suradnici', 'van', 'von', 'de'])

/** Prezimena autora koje odlomak citira: iz zagrade ili narativnog citata, iz ključa i, uz brojčani citat, s popisa izvora. */
function citedSurnames(paragraph: string, authors: readonly string[]): string[] {
  const names = new Set<string>()
  for (const ref of citationsIn(paragraph)) for (const word of (ref.raw.match(/\p{Lu}[\p{L}'’-]{2,}/gu) ?? [])) names.add(foldName(word))
  for (const match of paragraph.matchAll(/@([a-z]+)\d{0,4}-/gi)) if (match[1].length > 2) names.add(match[1].toLowerCase())
  // Brojčani citat ili fusnota ne nosi prezime u tekstu: vrijede prezimena s popisa, ali samo ako odlomak doista citira.
  if (/\[\d{1,3}(?:[,\s–;-]+\d{1,3})*\]|\(\d{1,3}(?:[,\s–;-]+\d{1,3})*\)|\^\[|\[@/.test(paragraph)) for (const name of authors) if (name.length > 2) names.add(foldName(name))
  return [...names].filter((name) => !NOT_SURNAMES.has(name))
}

/**
 * Brojka pripisana autoru: rečenica ga imenuje bez godine ("koju su dobili Galić i Matešić (r = -0,203)"), a citat stoji
 * drugdje u istom odlomku. Brojka bliža riječi "ovdje" ili "u ovom istraživanju" i dalje je studentova.
 */
function foreignNumbers(sentence: string, surnames: readonly string[]): (claim: Claim) => boolean {
  const names = [...sentence.matchAll(/\p{Lu}[\p{L}'’-]{2,}/gu)].filter((match) => { const word = foldName(match[0]); return surnames.some((name) => word === name || isInflectedName(word, name)) }).map((match) => match.index ?? 0)
  if (!names.length) return () => false
  const own = [...sentence.matchAll(OWN_NUMBER)].map((match) => match.index ?? 0)
  const nearest = (at: number, places: readonly number[]) => Math.min(Number.POSITIVE_INFINITY, ...places.map((place) => Math.abs(place - at)))
  return (claim) => nearest(claim.at, names) < nearest(claim.at, own)
}

const clip = (text: string) => { const value = text.replace(/\s+/g, ' ').trim(); return value.length <= 160 ? value : `${value.slice(0, 159)}…` }

/** Riječi oznake koje traže veličinu uzorka; "vraćenih" i "podijeljenih" upitnika kod ne zna. */
const SAMPLE_MARKER = /broj\p{L}*\s+(?:ispitani|sudioni|upotrebljiv|valjan|mjerenj|opažanj)|veličin\p{L}*\s+uzork|^N$/iu
/** Podatak o ljestvici koji je student upisao za svaku ljestvicu rada, a oznaka ga i dalje traži. */
function instrumentKnown(wanted: string, results: StudentResults): string {
  const scales = results.variables.filter((item) => item.kind === 'ljestvica')
  if (!scales.length) return ''
  const example = /(?:primjer|tekst|doslov)\p{L}*[^\]]*(?:čestic|tvrdnj|pitanj)/iu.test(wanted)
  const origin = /(?:autor|naziv|izvorn|podrijetl|godin)\p{L}*[^\]]*(?:ljestvic|upitnik|instrument|skal)/iu.test(wanted)
  if (!example && !origin) return ''
  const has = (item: StudentResults['variables'][number]) => (example ? Boolean(item.instrument?.example) : Boolean(item.instrument?.author || item.instrument?.name))
  return scales.every(has) ? scales.map((item) => `${item.label}: ${instrumentText(item.instrument)}`).join('; ') : ''
}

const STAT_MARKER = /prosje|aritmeti|sredin|standardn|medijan|udio|udjel|posto|korelacij|p-vrijednost|frekvencij/iu

export function studentDataFindings(input: { text: string; role: SectionRole; results: StudentResults; /** Prezimena autora s popisa izvora. */ authors?: readonly string[] }): DataFinding[] {
  const { role, results } = input
  if (!CHECKED.has(role)) return []
  const allowed = allowedNumbers(results)
  const out: DataFinding[] = []
  const text = input.text.replace(/\r\n?/g, '\n')
  const strict = STRICT.has(role)

  for (const marker of text.matchAll(/\[PODATAK:\s*([^\]\n]*)\]/g)) {
    const wanted = marker[1].trim()
    const folded = wanted.toLocaleLowerCase('hr')
    const variable = STAT_MARKER.test(wanted) ? results.variables.find((item) => folded.includes(item.label.toLocaleLowerCase('hr'))) : undefined
    const sample = SAMPLE_MARKER.test(wanted)
    const instrument = instrumentKnown(wanted, results)
    if (instrument) {
      out.push({ id: 'podatak-postoji', level: 'HARD', excerpt: clip(marker[0]), message: `oznaka "${clip(marker[0])}" stoji ondje gdje je student upisao podatak o ljestvici`, advice: `Upiši podatak iz popisa varijabli: ${instrument}.` })
      continue
    }
    if (!sample && !variable) continue
    out.push({
      id: 'podatak-postoji', level: 'HARD', excerpt: clip(marker[0]),
      message: `oznaka "${clip(marker[0])}" stoji ondje gdje podatak postoji${sample ? ` (N = ${results.n})` : ` (varijabla "${variable?.label}")`}`,
      advice: 'Upiši vrijednost iz popisa provjerenih rezultata umjesto oznake.',
    })
  }

  // Opis sudionika bez broja po spolu (ili drugom obilježju skupine) mentor vraća, a program te brojeve ima.
  if (role === 'metodologija' && /(?:sudioni|ispitani)\p{L}*/iu.test(text)) {
    const missing = results.variables.filter((item) => item.kind === 'kategorija' && /^(?:spol|rod)(?!\p{L})/iu.test(item.label)).filter((item) => {
      const counts = results.analyses.find((analysis) => analysis.title === `Raspodjela: ${item.label}`)?.items.filter((entry) => entry.label.endsWith(': n')).map((entry) => results.ledger.find((row) => row.id === entry.ledgerId)?.display ?? '') ?? []
      return counts.length > 0 && !counts.some((value) => new RegExp(`(?<![\\d.,])${value.replace('.', '\\.')}(?![\\d]|[.,]\\d)`).test(text))
    })
    for (const item of missing) out.push({ id: 'opis-sudionika', level: 'SIGNAL', excerpt: '', message: `opis sudionika ne navodi brojeve prema obilježju "${item.label}"`, advice: 'Uz broj sudionika navedi i raspodjelu po spolu iz popisa provjerenih rezultata (n i postotak).' })
  }

  const captions = new Map<string, number>()
  const prose: string[] = []
  let header = true
  for (const line of text.split('\n')) {
    const row = line.trim()
    const caption = /^(?:Tablica|Grafikon \((?:stupci|linija)\)):\s*(.+)$/.exec(row)
    if (caption) { captions.set(row, (captions.get(row) ?? 0) + 1); header = true; continue }
    if (/^(?:Izvor|Boje):/.test(row)) continue
    if (row.startsWith('|')) {
      const cells = row.replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim())
      if (header || cells.every((cell) => /^:?-{2,}:?$/.test(cell))) { header = false; continue }
      if (!strict) continue
      const wrong = cells.slice(1).filter((cell) => /^[-−<]?\s?\d[\d.,]*(?:\s?%)?\*{0,3}$/.test(cell) && !(cell.startsWith('<') && cell.replace(/\s/g, '') === '<0,001') && !known(cell.replace(/[%<\s*]/g, ''), cell.includes('%'), allowed))
      if (wrong.length) out.push({ id: 'brojka-izvan-podataka', level: 'HARD', excerpt: clip(row), message: `tablica ili grafikon ima vrijednost ${wrong.slice(0, 4).join(', ')} koje nema među izračunatim rezultatima`, advice: 'Prepiši prikaz točno iz popisa provjerenih rezultata.' })
      continue
    }
    header = true
    if (row && !/^#{1,6}\s/.test(row)) prose.push(line)
  }
  for (const [caption, times] of captions) if (times > 1) out.push({ id: 'prikaz-dvaput', level: 'SIGNAL', excerpt: clip(caption), message: `isti prikaz stoji ${times} puta`, advice: 'Ostavi ga jednom, a drugi put ga samo pozovi u tekstu.' })

  const checked = prose.flatMap((paragraph) => {
    const surnames = citedSurnames(paragraph, input.authors ?? [])
    return sentences(withCitations(paragraph).replace(/\[PODATAK:[^\]\n]*\]/g, ' ')).map((sentence) => ({ sentence, surnames }))
  })
  for (const { sentence, surnames } of checked) {
    if (attributed(sentence)) continue
    const foreign = foreignNumbers(sentence, surnames)
    const unknown = claimsIn(sentence, role).filter((claim) => !known(claim.raw, claim.percent, allowed))
    const wrong = unknown.filter((claim) => !foreign(claim))
    // Brojka drugog autora bez citata u istoj rečenici ne ruši poglavlje, ali čitatelj ne zna odakle je.
    if (unknown.length > wrong.length) out.push({ id: 'tuda-brojka-bez-citata', level: 'SIGNAL', excerpt: clip(sentence), message: `brojka ${unknown.filter(foreign).slice(0, 4).map((claim) => `"${claim.raw}${claim.percent ? ' %' : ''}"`).join(', ')} pripisana je autoru bez citata u istoj rečenici`, advice: 'Dodaj citat uz brojku i usporedi je s izvorom.' })
    if (!wrong.length) continue
    out.push({
      id: 'brojka-izvan-podataka', level: strict || wrong.some((claim) => claim.symbol) ? 'HARD' : 'SIGNAL', excerpt: clip(sentence),
      message: `brojka ${wrong.slice(0, 4).map((claim) => `"${claim.raw}${claim.percent ? ' %' : ''}"`).join(', ')} nije među izračunatim rezultatima`,
      advice: 'Upiši vrijednost iz popisa provjerenih rezultata; ako je nema, stavi [PODATAK: opis] ili rečenicu bez brojke. Brojku iz literature prati citat.',
    })
  }
  return out
}

/** Tvrdnja da je vlastito istraživanje, mjerenje ili izrada provedena, da je netko sudjelovao ili da rezultati nešto pokazuju. */
const CONDUCTED: readonly RegExp[] = [
  /(?:istraživanj|anket|intervju|ispitivanj|mjerenj|eksperiment|pokus|testiranj)\p{L}*\s+(?:\p{L}+\s+){0,3}?(?:je|su)\s+(?:\p{L}+\s+){0,2}?(?:proveden|obavljen|izveden)\p{L}*/iu,
  /(?:proveden|obavljen|izveden)\p{L}*\s+(?:je|su)\s+(?:\p{L}+\s+){0,3}?(?:istraživanj|anket|intervju|ispitivanj|mjerenj|eksperiment|pokus|testiranj)/iu,
  /(?:sudjelova(?:l[oai]|o)|anketiran[oaie]?|ispitan[oaie]?)\s+(?:je|su)?\s*(?:\p{L}+\s+){0,2}?\d+/iu, /(?:je|su)\s+sudjelova(?:l[oai]|o)\s+(?:\p{L}+\s+){0,2}?\d+/iu, /\d+\s+(?:ispitani|sudioni)\p{L}*\s+(?:je|su)\s+(?:sudjelova|ispuni|odgovori)/iu,
  /(?<!\p{L})[Nn]\s*=\s*\d+/u,
  /(?:podaci|upitnici|odgovori|uzorci)\s+su\s+(?:\p{L}+\s+){0,2}?(?:prikupljen|obrađen|analiziran|statistički)/iu,
  /(?:izmjeren|izrađen|implementiran|ispitan)\p{L}*\s+(?:je|su)(?!\p{L})|(?<!\p{L})(?:je|su)\s+(?:\p{L}+\s+){0,2}?(?:izmjeren|implementiran)\p{L}*/iu,
  /(?:rezultati|nalazi)\s+(?:ovog|ovoga|našeg|provedenog|vlastitog)\s+(?:\p{L}+\s+)?(?:istraživanja|rada|mjerenja|ispitivanja)?\s*(?:pokazuju|pokazali|potvrđuju|potvrdili|upućuju)/iu,
]
/** "Za n = 3 vrijedi" i "najmanji n je n = 37" su formula. "(n = 45)" i svaka rečenica s ljudima ili istraživanjem ostaju uzorak. */
const FORMULA_N = /(?<!\p{L})(?:[Zz]a|je)\s+n\s*=\s*\d+/gu
const SAMPLED = new RegExp(PEOPLE, 'iu')
const conducted = (sentence: string): boolean => {
  const text = SAMPLED.test(sentence) || RESEARCH.test(sentence) ? sentence : sentence.replace(FORMULA_N, ' ')
  return CONDUCTED.some((pattern) => pattern.test(text))
}
/** Rečenica izričito govori o ovom radu, a ne o tuđem istraživanju prepričanom u prethodnoj rečenici. */
const OWN_WORK = /(?:ov(?:o|og|oga|om|ome|aj|im)|naš\p{L}*|vlastit\p{L}*)\s+(?:\p{L}+\s+)?(?:istraživanj|rad|anket|mjerenj|ispitivanj|uzor)/iu
/** "Sudjelovalo je 3.000 brigadira" i "izrađen je projekt nasipa" izvan metode i rezultata nisu studentovo istraživanje. */
const RESEARCH = /istraživanj|anket|intervju|ispitivanj|mjerenj|izmjeren|eksperiment|pokus|testiranj|upitni|ispitani|sudioni|uzor(?:ak|k)|podac|prototip|simulacij|aplikacij|\(N\s*=/iu
/** Tuđa istraživanja prepričana bez citata u istoj rečenici ("U tim istraživanjima", "Većina istraživanja o ..."). */
const OTHERS = /(?<!\p{L})(?:tim|tih|tom|tog|toga|njihov\p{L}*|njegov\p{L}*|drug\p{L}*|ranij\p{L}*|prijašnj\p{L}*|dosadašnj\p{L}*|brojn\p{L}*|mnog\p{L}*|većin\p{L}*)\s+(?:\p{L}+\s+)?(?:istraživanj|ispitivanj|mjerenj|eksperiment)/iu
/** Plan, uvjet, nijekanje i pretraga literature nisu tvrdnja da je istraživanje provedeno. */
const NOT_A_CLAIM = /(?<!\p{L})(?:nije|nisu|nema|bez|će|ćemo|bi|planira\p{L}*|predviđen\p{L}*|namjerava\p{L}*|ako|kad)(?!\p{L})|literatur|bibliograf|baz\p{L}*\s+podataka|pretraživanj/iu

/**
 * Rad u kojem je student rekao da podataka nema (ili ih tek prikuplja) ne smije opisivati provedeno istraživanje, uzorak ni
 * rezultate. Rečenica s citatom govori o tuđem istraživanju i ne ulazi.
 */
export function noDataFindings(input: { text: string; role: SectionRole }): DataFinding[] {
  if (input.role === 'teorija' || input.role === 'pregled_literature' || input.role === 'literatura' || input.role === 'prilozi') return []
  const out: DataFinding[] = []
  const prose = input.text.replace(/\r\n?/g, '\n').split('\n').filter((line) => !/^\s*(?:#{1,6}\s|\||Tablica:|Grafikon|Izvor:)/.test(line)).join('\n')
  const strict = input.role === 'metodologija' || input.role === 'rezultati' || input.role === 'sazetak'
  for (const sentence of sentences(withCitations(prose))) {
    if (attributed(sentence) || NOT_A_CLAIM.test(sentence) || !conducted(sentence)) continue
    if (input.role !== 'metodologija' && input.role !== 'rezultati' && !OWN_WORK.test(sentence) && (!RESEARCH.test(sentence) || OTHERS.test(sentence))) continue
    out.push({
      id: 'istrazivanje-nije-provedeno', level: strict || OWN_WORK.test(sentence) ? 'HARD' : 'SIGNAL', excerpt: clip(sentence),
      message: 'rečenica opisuje provedeno istraživanje, uzorak ili rezultate, a student podataka nema',
      advice: 'Ako je riječ o tuđem istraživanju, dodaj citat. Vlastito istraživanje opiši samo kao plan ili ga izostavi.',
    })
  }
  return out
}
