// Dijelovi dokumenta po naslovima (hrvatski i srodni, engleski, francuski): sažetak, uvod, metoda, rezultati, rasprava,
// zaključak, prilog i aparat (popis literature, tablice uključenih studija, izjave, kazalo). Test engina 2026-12-22: popis
// literature Cochraneova pregleda ("R E F E R E N C E S" na trećini teksta) i njegove tablice rizika pristranosti stizali su
// kao građa umjesto zaključka. Prepoznaje se naslov, a ne sadržaj odlomka, pa vrijedi za svaku struku. Čisto.
import { foldDiacritics } from './text'

/** Zadnja četiri su dijelovi sudske odluke: činjenice i mjerodavno pravo, navodi stranaka, ocjena suda, izdvojeno mišljenje. */
export const DOCUMENT_PARTS = ['sazetak', 'uvod', 'metoda', 'rezultati', 'rasprava', 'zakljucak', 'prilog', 'literatura', 'aparat', 'cinjenice', 'stranke', 'obrazlozenje', 'izdvojeno'] as const
export type DocumentPart = typeof DOCUMENT_PARTS[number]

/** Cijeli naslov bez razmaka, znakova i dijakritika ("R E F E R E N C E S", "5. Zaključak"); prvi pogodak vrijedi. */
const HEADINGS: ReadonlyArray<readonly [DocumentPart, RegExp]> = [
  ['literatura', /^(?:popis(?:koristene)?(?:literature|izvora)|(?:koristena)?literatura(?:iizvori)?|izvori(?:iliteratura)?|bibliografija|(?:listof)?references?(?:list)?|bibliography|workscited|literaturecited|sources|references?bibliographiques|bibliographie|literaturverzeichnis|bibliografia|kazalo(?:pojmova)?|index)$/],
  ['aparat', /^(?:characteristicsof(?:the)?(?:included|excluded|ongoing)?studies(?:.{0,40})|dataandanalyses|indexterms|(?:contributionsof|author|authors)(?:authors|contributions?)|(?:declarations?|conflicts?)of(?:competing)?interests?|competinginterests|sukobinteresa|sourcesofsupport|funding|financiranje|financement|acknowledge?ments?(?:.{0,24})|zahvale?|remerciements|developers|contributors|biljeske|(?:end|foot)?notes|fusnote|riskofbias(?:.{0,24})|searchstrateg(?:y|ies)|popis(?:kratica|slika|tablica|grafikona)|(?:listof)?abbreviations)$/],
  ['prilog', /^(?:summaryoffindings.{0,60}|prilo(?:g|zi)|dodatak|append(?:ix|ices)|annexes?|supplementarymaterials?)[a-z]?\d*$/],
  ['zakljucak', /^(?:zakljuc(?:ak|ci|na|no)(?:razmatranja|irasprava|ipreporuke)?|(?:authors)?conclusions?(?:and.{0,40})?|concludingremarks|(?:implicationsfor|implikacijeza)(?:the)?(?:practice|research|praksu).{0,40}|summaryofmainresults|keymessages|preporuke|(?:keyfindingsand)?recommendations|conclusionset.{0,30})$/],
  ['rasprava', /^(?:rasprava|diskusija|discussion)(?:(?:and|i|et).{0,40})?$/],
  ['rezultati', /^(?:rezultati|results|findings|mainresults|nalazi|resultats)(?:(?:and|i|istrazivanja|et|ofthesearch).{0,40})?$/],
  ['metoda', /^(?:metod[ae]|metodologija|(?:materijali?|ispitanici|bolesnici|sudionici)i?metode|metodei(?:materijali?|ispitanici|bolesnici)|(?:materials?(?:and)?)?methods?|methodology|methodologie|(?:researchdesign|dataandmethod(?:s|ology))|metodologijaistrazivanja)$/],
  ['sazetak', /^(?:sazetak|abstract|summary|resume|zusammenfassung|plainlanguagesummary|executivesummary)$/],
  ['uvod', /^(?:uvod|introduction|background|einleitung|objectives?)$/],
]
/** Sudska odluka: vrijede samo uz oznaku odluke u tekstu (JUDGMENT), jer su "Procedure" ili "The Government" inače obične riječi. */
const JUDGMENT_HEADINGS: ReadonlyArray<readonly [DocumentPart, RegExp]> = [
  ['izdvojeno', /(?:dissenting|concurring|separate)opinions?|izdvojenomisljenje/],
  // Sud Europske unije: pravni okvir i glavni postupak su činjenice, razmatranje pitanja je obrazloženje, troškovi nisu građa.
  ['aparat', /^(?:costs|troskovi)$/],
  ['stranke', /^(?:thepartiessubmissions.*|theapplicants?|thegovernment|thirdpart(?:y|ies)|the.{3,30}government|navodi(?:stranaka|podnositelja|tuzitelja|tuzenika).*)$/],
  ['obrazlozenje', /^(?:thecourtsassessment|assessmentofthecourt|(?:the)?courtsreply|findingsofthecourt|considerationofthequestions?referred.*|(?:onthe|the)?(?:first|second|third|fourth|fifth|sixth)(?:and.{4,14})?questions?(?:referred.*)?|(?:onthe)?preliminaryobservations|admissibilityoftherequest.*|(?:o|razmatranje)prethodn(?:om|ih|im)pitanj(?:u|a|ima)|(?:prvo|drugo|trece|cetvrto)(?:prethodno)?pitanje|onthosegroundsthecourt.*|ocjena(?:ustavnog|vrhovnog)?suda|obrazlozenje|forthesereasonsthecourt|iztihrazloga)$/],
  ['cinjenice', /^(?:procedure|legalcontext|legalframework|nationallaw|thedisputeinthemainproceedings.*|themainproceedings.*|pravniokvir|glavnipostupak.*|thefacts|thecircumstancesofthecase|relevantdomesticlaw.*|internationallawandpractice|europeanunionlaw|postupak|cinjenice)$/],
]
const JUDGMENT = /^(?:THE LAW|FOR THESE REASONS|U IME REPUBLIKE HRVATSKE|(?:JUDGMENT|ORDER) OF THE (?:GENERAL )?COURT|PRESUDA (?:OPĆEG )?SUDA)(?!\p{L})/u
const NUMBERED = /^(?:\d{1,2}\.?|[IVX]+\.)\s+\p{Lu}/u
const HEADING_MAX_CHARS = 90

const keyOf = (text: string): string => foldDiacritics(text).replace(/^\s*(?:\d+(?:\.\d+)*\.?\s+|[ivx]+\.\s+|\([a-z]+\)\s+)/, '').replace(/&/g, 'and').replace(/[^a-z0-9]/g, '')
const lookup = (key: string, judgment = false): DocumentPart | null => (key ? (judgment ? [...JUDGMENT_HEADINGS, ...HEADINGS] : HEADINGS).find(([, pattern]) => pattern.test(key))?.[0] ?? null : null)

/** Dio koji naslov otvara: cijeli odlomak je naslov, ili odlomak naslovom počinje. Rečenica ("Rezultati su pokazali") nije naslov. */
export function headingPart(text: string, judgment = false): DocumentPart | null {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= HEADING_MAX_CHARS) {
    const whole = lookup(keyOf(flat), judgment)
    if (whole) return whole
  }
  // Razmaknuta slova ("L I T E R A T U R A 1. Hančević").
  const spaced = /^(?:\p{Lu} ){4,}\p{Lu}(?=\s|$)/u.exec(flat)?.[0]
  if (spaced) return lookup(keyOf(spaced))
  // Najduži početak koji je naslov: "Implications for practice There is ...", "RASPRAVA Slično".
  const body = flat.replace(/^(?:\d+(?:\.\d+)*\.?\s+|[IVX]+\.\s+|\([a-z]+\)\s+)/, '')
  const words = body.split(' ')
  for (let n = Math.min(4, words.length - 1); n >= 1; n -= 1) {
    const head = words.slice(0, n).join(' ')
    const next = words[n]
    if (!/^\p{Lu}/u.test(head) || !(/[.:]$/.test(head) || /^(?:[-–/]|[\p{Lu}\d“„"[(])/u.test(next))) continue
    const part = lookup(keyOf(head), judgment)
    if (part) return part
  }
  return null
}

/** Ključne riječi zatvaraju sažetak; bez njih i bez novog naslova sažetak ne traje dulje od ovoga (članak bez naslova dijelova). */
const KEYWORDS = /(?:^|\s)(?:key ?words|ključne riječi|mots[- ]clés)\s*:/iu
const ABSTRACT_CHARS = 4500
/** Aparat osim tablica studija završava i bez novog naslova: zahvala je kratka, a iza nje može teći tekst. */
const SHORT_APPARATUS_CHARS = 2500
/** Tablice uključenih studija sustavnog pregleda imaju vlastite "Methods" i "Results": njih zatvara tek sljedeći dio aparata ili prilog. */
const LONG_APPARATUS = /^(?:characteristicsof|dataandanalyses|indexterms)/
/** Naslov koji ne može biti zaglavlje tablice: sam u retku i u drugom dijelu izvora otvara popis i kad su mu retci prelomljeni. */
const SURE_LIST = /^(?:popis(?:koristene)?(?:literature|izvora)|literatura(?:iizvori)?|bibliografija|references|bibliography|references?bibliographiques|bibliographie|literaturverzeichnis)$/
const LIST_FROM_SHARE = 0.4
/** Naslov popisa literature inače vrijedi kad iza njega stoji popis: toliko sljedećih odlomaka, barem polovica s oznakama navoda. */
const LIST_LOOKAHEAD = 8
/** Toliko teksta zaredom bez oznaka navoda znači da je popis završio (zbornik, knjiga s popisom po poglavlju). */
const BODY_RUN_CHARS = 1500

/**
 * Dio svakog odlomka, redom izvora; null je tijelo rada bez prepoznatog dijela. Numerirani naslov prve razine koji nije u
 * popisu ("3. Wavelet analysis") otvara tijelo; podnaslov ne mijenja dio. `listLike`: odlomak ima oznake bibliografskog
 * navoda (godina, svezak, poveznica); bez njih "References" ili "Sources" je zaglavlje tablice, a ne popis.
 */
export function documentParts(texts: readonly string[], listLike: (text: string) => boolean): Array<DocumentPart | null> {
  const out: Array<DocumentPart | null> = []
  let part: DocumentPart | null = null
  let long = false
  let chars = 0
  let run = 0
  let total = 0
  const offsets = texts.map((text) => { const at = total; total += text.length; return at })
  const startsList = (index: number): boolean => {
    if (SURE_LIST.test(keyOf(texts[index])) && offsets[index] >= total * LIST_FROM_SHARE) return true
    const after = texts.slice(index + 1, index + 1 + LIST_LOOKAHEAD)
    if (texts[index].trim().length > HEADING_MAX_CHARS) after.unshift(texts[index])
    return after.length > 0 && after.filter(listLike).length >= after.length / 2
  }
  const judgment = texts.some((text) => JUDGMENT.test(text.trim()))
  // Odluka prije prvog naslova nosi stranke i predmet spora, a ne ocjenu.
  if (judgment) part = 'cinjenice'
  texts.forEach((text, index) => {
    const flat = text.trim()
    // Izdvojeno mišljenje traje do kraja odluke: suci u njemu ponavljaju iste naslove kao većina.
    if (judgment && part === 'izdvojeno') { out.push(part); return }
    const heading = headingPart(flat, judgment)
    const found = heading === 'literatura' && !startsList(index) ? null
      : long && heading !== 'aparat' && heading !== 'prilog' && heading !== 'literatura' ? null : heading
    if (found) {
      long = LONG_APPARATUS.test(keyOf(flat)) || (long && found === 'aparat')
      part = found
      chars = 0
      run = 0
    } else if (part === 'literatura') {
      run = listLike(flat) ? 0 : run + flat.length
      if (run > BODY_RUN_CHARS) {
        // Vrati odlomke niza u tijelo: popis je završio prije njih.
        part = null
        for (let back = index - 1, left = run - flat.length; back >= 0 && left > 0; back -= 1) { left -= texts[back].trim().length; out[back] = null }
      }
    } else if (part && !long && !judgment && NUMBERED.test(flat) && flat.length <= HEADING_MAX_CHARS && !/[.;,]$/.test(flat)) part = null
    else if (part === 'sazetak' && !long && ((chars += flat.length) > ABSTRACT_CHARS || KEYWORDS.test(texts[index - 1] ?? ''))) part = null
    else if (part === 'aparat' && !long && (chars += flat.length) > SHORT_APPARATUS_CHARS) part = null
    out.push(part)
  })
  return out
}
