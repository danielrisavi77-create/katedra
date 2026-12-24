// Odlomci punog teksta koji smiju biti građa: spojeni retci, bez popisa literature, kazala i bilježaka s navodima.
// Test engina 2026-12-21 (pravo): PDF kojem je svaki redak postao vlastiti odlomak gubio je opis presuda, jer redak bez
// točke izgleda kao naslov, a popis literature je prolazio kao građa. Čisto; koriste ga preglednik, server i benchmark.
import { documentParts, type DocumentPart } from './document-parts'
import { foldDiacritics, looksLikeHeading } from './text'
import type { EvidencePassage, EvidenceSourceRecord } from './types'

const YEAR = /\b(?:19|20)\d{2}[a-z]?\b/g
/** Znakovi bibliografskog navoda: svezak, broj, stranice, op. cit., poveznica, datum pristupa, službeno glasilo. */
const CITATION_MARK = /\bvol\. ?\d|\bno\. ?\d|\bpp?\. ?\d|\bparas?\. ?\d|\bop\. ?cit|\bibid|\bloc\. ?cit|available at|\baccessed\b|retrieved from|\bpristup(?:ljeno|an[oa]?)\b|https?:\/\/|\bdoi\b|\bECLI:|\bOJ [CL]\b/gi

/** Popis literature: puno godina i DOI-ja u jednom odlomku. Nije dokaz za tvrdnju, samo naslovi. */
export function looksLikeReferences(text: string): boolean {
  const years = text.match(YEAR)?.length ?? 0
  const dois = text.match(/doi\.org|\bdoi:/gi)?.length ?? 0
  const words = text.split(/\s+/).length || 1
  if (dois >= 2 || (years >= 4 && years / words > 0.04)) return true
  // Bilješka ili unos popisa bez mnogo godina ("Vol. 81, No. 4, 2018, pp. 688-700", "op. cit., note 23, at p. 236").
  const marks = text.match(CITATION_MARK)?.length ?? 0
  return marks >= 3 && (marks + years) / words > 0.06
}

/** Sadržaj (točkice do broja stranice) ili kazalo pojmova ("privola, 12, 45, 78"). */
export function looksLikeIndex(text: string): boolean {
  if ((text.match(/(?:\. ?){5,}\d{0,4}/g)?.length ?? 0) >= 2 || (/(?:\. ?){5,}\s*\d{1,4}\s*$/.test(text) && text.length < 200)) return true
  return (text.match(/\p{L}{3,},? \d{1,4}(?:[-–]\d{1,4})?(?:, \d{1,4}(?:[-–]\d{1,4})?)+/gu)?.length ?? 0) >= 4
}

const listLike = (text: string): boolean => new RegExp(YEAR.source).test(text) || new RegExp(CITATION_MARK.source, 'i').test(text)

/** Redak prijeloma: kraći od ovoga i bez kraja rečenice nastavlja se u sljedećem. */
const LINE_CHARS = 130
/** Redak kraći od ovoga (ćelija tablice, broj stranice) ne započinje spajanje. */
const LINE_MIN_CHARS = 40
/** Spojeni odlomak staje na kraju rečenice iznad ovoga, a nikad ne prelazi gornju granicu. */
const STITCH_TARGET_CHARS = 450
const STITCH_MAX_CHARS = 700
const SENTENCE_END = /[.!?…]["')\]»”’]*(?:\s?\d{1,3})?$/
const NOTE_OR_HEADING_START = /^(?:\d{1,3}\s+[\p{Lu}“„"]|\d+(?:\.\d+)+\.?\s|\d+\.\s+\p{Lu}|[•▪])/u

function sameFlow(a: EvidencePassage, b: EvidencePassage): boolean {
  return a.pageLabel === b.pageLabel && a.webSection === b.webSection && b.passage === a.passage + 1
}

/** Zaglavlje i podnožje: isti tekst (bez brojeva) na tri ili više mjesta. */
function runningLines(passages: readonly EvidencePassage[]): Set<string> {
  const count = new Map<string, number>()
  for (const { text } of passages) if (text.length <= LINE_CHARS) { const key = runningKey(text); if (key.length >= 12) count.set(key, (count.get(key) ?? 0) + 1) }
  return new Set([...count].filter(([, n]) => n >= 3).map(([key]) => key))
}
const runningKey = (text: string): string => text.replace(/\d+/g, '').replace(/\s+/g, ' ').trim().toLowerCase()

/**
 * Spaja uzastopne retke iste stranice u odlomak koji završava rečenicom. Lokator (stranica, redni broj) je onaj prvog
 * retka. Odlomci koje je rezanje već složilo, naslovi, bilješke i ćelije tablica ostaju kakvi jesu.
 */
export function stitchLines(passages: readonly EvidencePassage[]): EvidencePassage[] {
  const out: EvidencePassage[] = []
  for (let index = 0; index < passages.length; index += 1) {
    const first = passages[index]
    let text = first.text.trim()
    let last = first
    const startable = text.length >= LINE_MIN_CHARS && text.length < LINE_CHARS && !NOTE_OR_HEADING_START.test(text)
    while (startable && index + 1 < passages.length) {
      const next = passages[index + 1]
      const line = next.text.trim()
      const ended = SENTENCE_END.test(text)
      if (!sameFlow(last, next) || last.text.trim().length >= LINE_CHARS || NOTE_OR_HEADING_START.test(line)) break
      if (ended && (text.length >= STITCH_TARGET_CHARS || line.length < LINE_MIN_CHARS || line.length >= LINE_CHARS)) break
      if (text.length + line.length + 1 > STITCH_MAX_CHARS) break
      text = /\p{L}-$/u.test(text) && /^\p{Ll}/u.test(line) ? text.slice(0, -1) + line : `${text} ${line}`
      last = next
      index += 1
    }
    out.push(last === first ? first : { ...first, text, charEnd: last.charEnd })
  }
  return out
}

/** Bilješka uz tekst koja samo upućuje ("68 Bărbulescu, paras 73-81."), ključne riječi i podaci za dopisivanje. */
function looksLikeApparatus(text: string): boolean {
  if (text.length < LINE_CHARS && /^\d{1,3}\s+\p{Lu}/u.test(text)) return true
  if (text.length < LINE_MIN_CHARS && text.startsWith('(')) return true
  return /^(?:key ?words|ključne riječi|mots[- ]clés)\b/iu.test(text) || (text.length < 400 && /\S@\S+\.\w/.test(text))
}

// ---- naslovnica, bilješke o autorima, izjave i popisi (test engina 2026-12-22: stizali su kao građa poglavlja)

/** Tekst repozitorija (HAL) i podaci o samom zapisu, ne o temi. */
const REPOSITORY = /\bHAL (?:is a multi-disciplinary|Id\b)|HAL, est destinée|archive ouverte pluridisciplinaire|\bSubmitted on \d{1,2} \p{L}+ \d{4}|\bto cite this version\b/iu
/** Okvir članka: "Citation:", "Academic Editors:", "JEL:", podaci za dopisivanje. */
const ARTICLE_BOX = /^(?:Citation|Academic Editors?|Cite this|How to cite|Correspondence|JEL(?: classification)?|UDK|UDC)\s*:/
/** Povijest rukopisa: dva datuma ("Received: 29 September 2022 Accepted: 18 October 2022"). */
/** Zaglavlje časopisa i kataloški zapis: "ISSN: ... Journal homepage: ...", "Laila, Nisful; Ngah, Wan; Rosyidi, Luthfi". */
const MASTHEAD = /^ISSN\b|\bjournal homepage\s*:|^(?:\p{Lu}[\p{L}'’-]+, \p{Lu}[\p{L} .'’-]+; ){2,}/iu
const MANUSCRIPT_DATE = /\b(?:received|revised|accepted|published|primljen\p{L}*|zaprimljen\p{L}*|prihvaćen\p{L}*|reçu|accepté)\b[^.;]{0,45}?\b(?:19|20)\d{2}\b/giu
/** Izjave na kraju članka; naslov izjave je prva riječ odlomka. */
/** "Funding: ..." ili "Acknowledgements The authors", a ne rečenica koja počinje istom riječi ("Funding of small firms"). */
const STATEMENT_HEADING = /^(?:Funding|Financing|Financement|Acknowledge?ments?|Remerciements|Zahval[ae]|Conflicts? of interest)(?:\s*:|\s+\p{Lu})/u
const STATEMENT = /^(?:disclosure statement|declaration of conflicting|institutional review board statement|informed consent statement|data availability statement|author contributions|supplementary materials?|orcid\b|notes on contributors?|about the authors?|bilješk[ae] o autor|o autor(?:u|ici|ima)\b)/iu
const JOB = /\b(?:professor|lecturer|researcher|research fellow|(?:phd|doctoral) (?:candidate|student)|maître de conférences|professeure?)\b|(?<!\p{L})(?:izvanredn|redovit|izvanredna|redovita)\p{L}* profesor|(?<!\p{L})docent(?:ica)?(?!\p{L})/iu
const WORKPLACE = /\b(?:universit|institut|facult|department|college)|sveučilišt|fakultet/iu
/** Životopis: osoba "is a lecturer ... at the University of ...". Mjesto u izvoru (početak ili kraj) provjerava pozivatelj. */
const biography = (text: string): boolean => JOB.test(text) && WORKPLACE.test(text) && /\b(?:is|was|est|je)\b/i.test(text)
/** Potpis sugovornika ili autora priloga: "Ime Prezime Directeur général ... au ministère ..." bez rečenice. */
const SPEAKER = /^\p{L}[\p{L}'’-]+ \p{L}[\p{L}'’-]+ (?:directeur|directrice|ingénieure?|secrétaire|présidente?|cheffe?|déléguée?|sénat(?:eur|rice)|ministre)\b/iu
/** Tri ili više imena s prezimenom zaredom (potpis članka), ili titule ispred imena ("Doc. dr. sc. Nina Gumzej *"). */
const BYLINE = /(?:\p{Lu}[\p{L}'’-]+(?: \p{Lu}[\p{L}.'’-]*){1,2},? (?:[a-z\d*†] )?(?:(?:and|et|i|&) )?){3,}/u
const TITLED_BYLINE = /^(?:(?:doc|izv|red|prof|dr|mr|sc|univ|spec)\.\s*){2,}\p{Lu}/iu
/** Popis pojmova ili autora s čestotama ("tourism (3); marketing (52); ..."). */
const FREQUENCY = /\p{L}\)? \(\d{1,4}\)\s*[;,]/gu
const LEADING_AUTHORS = /\b(?:leading|most (?:relevant|contribut\w+|productive|prolific|cited)) authors?\b/i
const CAPTION = /^(?:figure|fig\.|slika|grafikon|table|tablica|tableau)\s*\d+\s*[.:]/i
/** Natpis složene slike s oznakama dijelova ispred ili iza: "(a) (b) Figure 9. Results of ...". */
const FIGURE_CAPTION = /^(?:\([a-z]\)\s*)*(?:figure|fig\.|slika|grafikon)\s*\d+\s*(?:[.:]|\p{Lu})[^.]*(?:\([a-z]\)|\.|$)/iu
/** Bilješka s navodom: "Journal of Law, 10 (2), p. 474" ili upućivanje na drugu bilješku ("Yang (n 5)"). */
const JOURNAL_REFERENCE = /\b\d{1,3} ?\(\d{1,3}\),? ?(?:pp?|str)\. ?\d/i
/** Naslov rada iza kojeg stoji kratica časopisa ("... a cross-sectional study. Int J Nurs Stud."). */
const JOURNAL_END = /[.?!]\s+(?:\p{Lu}\p{L}{1,9}\.? )*J\.? (?:\p{Lu}\p{L}{1,9}\.? ?){1,4}$/u
/** Bilješka koja samo upućuje dalje: "12. For details on ..., see ibid", "14 Vidi više u". */
const POINTER_NOTE = /^\d{1,3}\.?\s+(?:for (?:more |further )?(?:details?|information|discussion)|see\b|cf\.|ibid|vidi|usp\.|više (?:o|u)|voir\b)/iu
const NOTE_REFERENCE = /^\d{1,3}\.? [\s\S]*(?:\(n \d+\)|\bsupra note\b)/i
/** Dio izvora na početku ili kraju u kojem stoje potpis i životopisi. */
const EDGE_HEAD = 0.08
const EDGE_TAIL = 0.85

/** Odlomak govori o samom članku ili autorima, a ne o temi. `share`: položaj u izvoru (0 početak, 1 kraj). */
export function looksLikeFrontMatter(text: string, share: number): boolean {
  if (share <= EDGE_HEAD && MASTHEAD.test(text)) return true
  if (REPOSITORY.test(text) || ARTICLE_BOX.test(text) || STATEMENT_HEADING.test(text) || STATEMENT.test(text)) return true
  if (text.length < 260 && SPEAKER.test(text) && !/[.!?]\s+\p{Lu}/u.test(text)) return true
  if (TITLED_BYLINE.test(text) && text.length < 400) return true
  if (share > EDGE_HEAD && share < EDGE_TAIL) return false
  if ((text.match(MANUSCRIPT_DATE)?.length ?? 0) >= 2 || biography(text)) return true
  return share <= EDGE_HEAD && text.length < 500 && !/[.!?]$/.test(text) && (BYLINE.test(text) || (/^\d\s+\p{Lu}/u.test(text) && WORKPLACE.test(text)))
}

/** Popisi i natpisi bez sadržaja: vodeći autori, čestote, sam natpis slike, bilješka s navodom ili samo poveznice. */
export function looksLikeListing(text: string): boolean {
  if (LEADING_AUTHORS.test(text.slice(0, 140)) || /^(?:Izvor|Source)\s*:/.test(text)) return true
  // Popis je gust: čestota uz gotovo svaki pojam. Rečenica s nekoliko primjera i brojem uz njih ostaje.
  const frequencies = text.match(FREQUENCY)?.length ?? 0
  if (frequencies >= 4 && frequencies / text.split(/\s+/).length > 0.12) return true
  if (CAPTION.test(text) && text.length < 160) return true
  if ((FIGURE_CAPTION.test(text) && text.length < 300) || (TABLE_CAPTION.test(text) && text.length < 160)) return true
  if (POINTER_NOTE.test(text) || NOTE_REFERENCE.test(text) || (text.length < 450 && JOURNAL_REFERENCE.test(text))) return true
  if (text.length < 260 && JOURNAL_END.test(text)) return true
  return text.length < 500 && (text.match(/https?:\/\//g)?.length ?? 0) >= 2
}

/** Funkcijske riječi hrvatskog i srodnih jezika, engleskog i francuskog, bez dijakritika: rečenica ih ima, popis i tablica gotovo ne. */
const FUNCTION_WORDS = new Set((
  'i u na je se za da su od s sa o iz do po kao koji koja koje koju kojih kojima kojem kojoj ili ali te a ne nije nisu biti bio bila bilo bili kako sto kada kad ako jer uz pri prema izmedu kroz nego vec samo takoder ovo ova ovaj ove to taj ta ti njih njihov njihova svoje svoj moze mogu treba ' +
  'the of and in is that for with as was were are on by be this which from at an or not it its their they have has had can may but these those than also when where who we our been more between such if there how what into only ' +
  'le la les de des du un une et est sont en dans que qui pour par sur au aux ce cette ces il elle pas plus avec ou l d qu sont ete'
).split(' '))
/** Mjesto formule koje je izvlačenje teksta ispustilo ("is defined as: where ...") i zapis funkcije ("x(t)", "s0(t)"). */
const FORMULA_GAP = /\b(?:defined|given|expressed|written|calculated|computed|obtained|definira(?:na)?|izračunava|glasi)\s+(?:as|by|se kao|kao|izrazom)?\s*(?:\[\d+\])?\s*:\s*(?:where|and|gdje|$)/iu
const FUNCTION_NOTATION = /(?<!\p{L})[\p{L}]{1,2}\d?\s?\([a-zα-ω](?:, ?[a-z])?\)/gu
/** Ocjene rizika pristranosti: "Low risk Quote: ...", "Comment: researcher blinded". */
const RISK_OF_BIAS = /^(?:(?:low|high|unclear) risk\b|quote:|comment:|evidence(?: for [\p{L} ]+)?:)|\b(?:low|high|unclear) risk (?:quote|comment|evidence)\b|\b(?:random sequence generation|allocation concealment|other bias)\b[^.]{0,30}\b(?:low|high|unclear) risk\b/iu
/** Jedinica popisa literature izvan popisa: inicijali iza prezimena ("Dawson A, McLennan S,") i svezak ("2007; 64:642", "107(4):44"). */
const AUTHOR_INITIALS = /\p{Lu}[\p{L}'’-]+ \p{Lu}{1,3}(?=[,.])/gu
const VOLUME = /\b(?:19|20)\d{2};\s?\d|\b\d{1,3}\(\d{1,3}\):\s?\d|\{published data only\}/

/** Zapis upita u bibliografskoj bazi ("(reposition* or turn*).tw.", "S30 MH ...", "exp Posture/"). */
const SEARCH_STRING = /\.tw\.|\.ti,ab\.|\bexp \p{Lu}[^/]{2,40}\/|\badj\d?\b|\bS\d{1,3} (?:TI|AB|MH|OR|PT|S\d)|\p{L}\* (?:or|OR|and|AND) /gu
/**
 * Odlomak bez rečenica: popis imena i ustanova, redci tablice, krhotina formule, ocjena rizika pristranosti ili jedinica
 * popisa literature. Mjeri se oblik (udio funkcijskih riječi, velikih slova i brojki), pa ne ovisi o struci ni o izvoru.
 */
export function looksLikeFragment(text: string): boolean {
  if ((text.match(SEARCH_STRING)?.length ?? 0) >= 2) return true
  if (RISK_OF_BIAS.test(text) || FORMULA_GAP.test(text)) return true
  if ((text.match(AUTHOR_INITIALS)?.length ?? 0) >= 3 && /^(?:\d{1,3}\.\s)?\p{Lu}[\p{L}'’-]+ \p{Lu}{1,3}[,.]/u.test(text)) return true
  if (text.length < 500 && VOLUME.test(text) && (text.match(AUTHOR_INITIALS)?.length ?? 0) >= 1) return true
  const words = text.match(/\p{L}+/gu) ?? []
  if (words.length < 8) return false
  if ((text.match(FUNCTION_NOTATION)?.length ?? 0) >= 4) return true
  const share = (test: (word: string) => boolean, list: readonly string[]) => list.filter(test).length / list.length
  const functional = share((word) => FUNCTION_WORDS.has(foldDiacritics(word)), words)
  const capital = share((word) => /^\p{Lu}/u.test(word), words)
  const digits = share((token) => /\d/.test(token), text.trim().split(/\s+/))
  if (words.length >= 12 && capital >= 0.5 && functional < 0.35) return true
  if ((functional < 0.13 && digits >= 0.15) || (functional < 0.24 && digits >= 0.3)) return true
  return words.length >= 12 && functional < 0.08 && !/[•▪;.]/.test(text)
}

/**
 * Kako je istraživanje iz izvora provedeno (uzorak, upitnik, program): građa za metodologiju, a ne za Uvod i Zaključak
 * ovog rada, gdje bi se čitala kao opis vlastitog postupka.
 */
const STUDY_METHOD = /\b(?:we (?:used grade|searched|followed (?:clearly |pre)?|included (?:randomi[sz]ed|studies)|extracted)|(?:two|three) (?:review )?authors? (?:independently|assessed)|(?:search|searches|databases) (?:was|were) (?:conducted|searched|performed)|(?:medline|embase|cinahl|scopus|web of science)[^.]{0,60}(?:medline|embase|cinahl|central|scopus|pubmed)|random[- ]effects? model|funnel plot|egger|inclusion criteria|sample (?:of|size|consist\w*)|sampling|questionnaire|likert|cronbach|snowball|margin of error|poststratification|exploratory factor|confirmatory factor|data (?:were|was) collected|we (?:surveyed|interviewed)|AntConc|concordancier|corpus (?:a été|est) (?:créé|composé|constitué)|unités sélectionnées)|anketn\p{L}+ upitni|upitni\p{L}+ (?:su|je)|(?:prigodn|slučajn|kvotn)\p{L}+ uzor|na uzorku od|instrument istraživanja|provedenoj anketi|snježn\p{L}+ grud|online anket/iu
export const looksLikeStudyMethod = (text: string): boolean => STUDY_METHOD.test(text)

// ---- formule, tablice, nabrajanja i dvostruke stranice (test engina 2026-12-22: potpoglavlje o frekvencijama ležaja dobilo je
// opis pokusa bez ijedne formule, a stupnjevi dekubitusa došli su kao četiri krhotine)

/** Komadić jednadžbe: kratak redak bez obične riječi ("BPFO =", "n fs", "cosα"). */
const PLAIN_WORD = /\p{Ll}{4,}/u
const MATH_SIGN = /[=+−×·∑∫√≤≥±{}|<>]|\p{Sm}/u
const formulaBit = (text: string): boolean => text.length <= 80 && !PLAIN_WORD.test(text.normalize('NFKC').replace(/\b(?:sin|cos|tan|exp|log|max|min|lim)[a-zα-ω]*/giu, '')) && (text.length <= 12 || MATH_SIGN.test(text))
/** Nastavak iza jednadžbe koji objašnjava oznake. */
const WHERE_LINE = /^(?:where|with|in which|gdje|pri čemu|a oznake|où)(?!\p{L})/iu
/** Odlomak nosi jednadžbu: znak jednakosti uz operator ili broj jednadžbe u zagradi. */
export function carriesFormula(text: string): boolean {
  const math = text.normalize('NFKC')
  return /[\p{L}\d)\]]\s?=\s?[\p{L}\d({[−-]/u.test(math) && (/\(\d{1,2}[a-z]?\)/.test(math) || /=\s?[^=;]{0,60}[+×·√∑∫{}]/u.test(math)) && !carriesCode(text)
}
/** Programski kod (pozivi i dodjele s točkom sa zarezom) nije građa za rečenicu. */
const carriesCode = (text: string): boolean => (text.match(/[a-z]\w*\([^)]*\)[;,]/g)?.length ?? 0) >= 3 || (text.match(/[\w)\]]\s*\)?;/g)?.length ?? 0) >= 2 && (text.match(/\w\s?=\s?[\w([]/g)?.length ?? 0) >= 2 && /\w\([^)]*\)/.test(text)
const TABLE_CAPTION = /^(?:table|tablica|tabela|tableau|tabelle)\s*\d+(?:\.\d+)*\s*[.:]?\s*(?=[\p{Lu}(])/iu
/** Tablica s podacima: natpis i barem dva broja iza njega. */
export const carriesTable = (text: string): boolean => TABLE_CAPTION.test(text) && (text.replace(TABLE_CAPTION, '').match(/\d+(?:[.,]\d+)?/g)?.length ?? 0) >= 2
const proseLine = (text: string): boolean => text.length >= 60 && functionShare(text) >= 0.25
const functionShare = (text: string): number => { const words = text.match(/\p{L}+/gu) ?? []; return words.length ? words.filter((word) => FUNCTION_WORDS.has(foldDiacritics(word))).length / words.length : 0 }
/** Rečenica koja najavljuje jednadžbu: "are defined as follows [15].", "glasi:". */
const LEADS_IN = /(?:as follows|following(?: equations?)?|given by|kako slijedi|sljedeć\p{L}+ (?:izraz|jednadžb|formul)\p{L}*|glasi)[^.:]{0,20}[.:]\s*$/iu
/** Oznaka stavke nabrajanja na početku odlomka; stavke iste vrste čine jednu cjelinu (stupnjevi, mjerila, uvjeti). */
const ITEM_KINDS: readonly RegExp[] = [/^(?:[IVX]{1,4})\.?\s*(?:\p{Ll}|[-–])/u, /^\(?[a-z]\)\s/, /^\(?(?:i|ii|iii|iv|v|vi|vii|viii)\)\s/, /^\(?\d{1,2}\)\s/, /^[•▪–-]\s/]
const itemKind = (text: string): number => ITEM_KINDS.findIndex((kind) => kind.test(text))

/** Spoji jednadžbu s rečenicom koja je uvodi i s objašnjenjem oznaka, te natpis tablice s njezinim redcima. */
export function joinStructures(passages: readonly EvidencePassage[]): EvidencePassage[] {
  const out: EvidencePassage[] = []
  const text = (at: number) => passages[at].text.trim()
  const samePage = (a: number, b: number) => b < passages.length && passages[a].pageLabel === passages[b].pageLabel && passages[b].passage - passages[a].passage <= 2
  const merge = (from: number, to: number) => {
    out.push({ ...passages[from], text: passages.slice(from, to + 1).map((item) => item.text.trim()).join(' ').replace(/\s+/g, ' '), charEnd: passages[to].charEnd })
  }
  for (let index = 0; index < passages.length; index += 1) {
    if (TABLE_CAPTION.test(text(index)) && text(index).length <= 220) {
      let end = index
      let size = text(index).length
      while (samePage(end, end + 1) && !proseLine(text(end + 1)) && !CAPTION.test(text(end + 1)) && size + text(end + 1).length < STITCH_MAX_CHARS) { end += 1; size += text(end).length + 1 }
      if (end > index) { merge(index, end); index = end; continue }
    }
    if (formulaBit(text(index))) {
      let end = index
      while (samePage(end, end + 1) && formulaBit(text(end + 1))) end += 1
      const run = passages.slice(index, end + 1).map((item) => item.text).join(' ')
      if (/=/.test(run) && (end > index || /\(\d{1,2}[a-z]?\)\s*$/.test(run))) {
        // Uvod u jednadžbu: retci ispred nje do početka rečenice, najviše tri.
        let from = index
        const before: EvidencePassage[] = []
        while (before.length < 3 && out.length && out[out.length - 1].pageLabel === passages[index].pageLabel && (!SENTENCE_END.test(out[out.length - 1].text.trim()) || (!before.length && LEADS_IN.test(out[out.length - 1].text))) && out[out.length - 1].text.length < LINE_CHARS && !formulaBit(out[out.length - 1].text) && passages[from].passage - out[out.length - 1].passage <= 2) { before.unshift(out.pop() as EvidencePassage); from -= 1 }
        // Objašnjenje oznaka iza nje, do kraja rečenice; jednadžba koja slijedi ostaje u istoj cjelini.
        let last = end
        let size = [...before, ...passages.slice(index, end + 1)].reduce((sum, item) => sum + item.text.length + 1, 0)
        while (samePage(last, last + 1) && size + text(last + 1).length < STITCH_MAX_CHARS && (last > end ? !SENTENCE_END.test(text(last)) : WHERE_LINE.test(text(last + 1)))) { last += 1; size += text(last).length + 1 }
        const all = [...before, ...passages.slice(index, last + 1)]
        out.push({ ...all[0], text: all.map((item) => item.text.trim()).join(' ').replace(/\s+/g, ' '), charEnd: all[all.length - 1].charEnd })
        index = last
        continue
      }
    }
    const kind = itemKind(text(index))
    if (kind >= 0) {
      let end = index
      let size = text(index).length
      while (samePage(end, end + 1) && itemKind(text(end + 1)) === kind && SENTENCE_END.test(text(end).replace(/[;,]$/, '.')) && size + text(end + 1).length < STITCH_MAX_CHARS) { end += 1; size += text(end).length + 1 }
      if (end > index) { merge(index, end); index = end; continue }
    }
    out.push(passages[index])
  }
  return out
}

const ABBREVIATED_END = /(?:^|[\s(\[])(?:nos?|v|vs|art|arts|paras?|br|čl|st|str|toč|t|al|sur|figs?|eqs?|vol|cf|npr|tzv|dr|sc|prof|pp?|usp|sl|tab|\p{Lu}|\d{1,3})\.\s*$/iu
/** Odlomak dulji od granice upute dijeli se na kraju rečenice: rez od početka gubio je sve iza 700. znaka. */
export function splitLong(passage: EvidencePassage, max = STITCH_MAX_CHARS): EvidencePassage[] {
  if (passage.text.length <= max) return [passage]
  const out: EvidencePassage[] = []
  const sentences = [...passage.text.matchAll(/[\s\S]+?(?:[.!?]["')\]»”’]*(?=\s+["'„“«(\[]*[\p{Lu}\d])|$)/gu)].map((match) => ({ at: match.index ?? 0, text: match[0] })).filter((item) => item.text)
  // Točka iza kratice ("no. 5786/08", "čl. 8", "i sur. (2015)") nije kraj rečenice.
  for (let at = sentences.length - 1; at > 0; at -= 1) if (ABBREVIATED_END.test(sentences[at - 1].text)) { sentences[at - 1].text += sentences[at].text; sentences.splice(at, 1) }
  let from = 0
  let size = 0
  const push = (to: number) => {
    const raw = passage.text.slice(from, to)
    const lead = raw.length - raw.trimStart().length
    if (raw.trim()) out.push({ ...passage, id: from ? `${passage.id}+${from}` : passage.id, text: raw.trim(), charStart: passage.charStart + (from ? from + lead : 0), charEnd: passage.charStart + to })
    from = to
    size = 0
  }
  for (const sentence of sentences) {
    if (size && size + sentence.text.length > max) push(sentence.at)
    size += sentence.text.length
    // Jedna rečenica dulja od granice (nabrajanje s točkom sa zarezom): rez na razmaku ispred granice.
    while (size > max + 120) { const cut = passage.text.lastIndexOf(' ', from + max); if (cut <= from) break; const left = from + size - cut; push(cut); size = left }
  }
  push(passage.text.length)
  // Kratak ostatak ne nosi tvrdnju sam: ide uz prethodni dio (uputa ga reže na kraju rečenice).
  const tail = out[out.length - 1]
  if (out.length > 1 && tail.text.length < 120) { const before = out[out.length - 2]; out.splice(-2, 2, { ...before, text: `${before.text} ${tail.text}`, charEnd: tail.charEnd }) }
  return out
}

const plainTokens = (text: string): string[] => foldDiacritics(text.normalize('NFKC')).split(/[^a-z0-9]+/).filter(Boolean)
const trigrams = (tokens: readonly string[]): string[] => tokens.slice(0, Math.max(tokens.length - 2, 0)).map((token, at) => `${token} ${tokens[at + 1]} ${tokens[at + 2]}`)
/** Toliki udio nizova od tri riječi već viđen na istoj stranici: druga verzija istog odlomka. */
const DUPLICATE_SHARE = 0.65
/** Nova riječ ili broj znači drugi odlomak istog obrasca (redak tablice, sljedeće istraživanje), a ne drugu verziju. */
const NEW_TOKEN_SHARE = 0.03
/** Znakovi koje izvlačenje ostavlja umjesto simbola (indijska i druga pisma usred jednadžbe). */
const GARBLED = /[\u0900-\u0dff\u1200-\u137f]/gu

/** PDF s dvije verzije stranice (recenzentska i objavljena) daje isti odlomak dvaput, s drukčijim prijelomom redaka. */
export function withoutDuplicates(passages: readonly EvidencePassage[]): EvidencePassage[] {
  const seen = new Map<string, Set<string>>()
  const whole = new Set<string>()
  // Čitljivija verzija prva; redoslijed izvora se zatim vraća.
  const order = passages.map((passage, at) => ({ passage, at, bad: passage.text.match(GARBLED)?.length ?? 0 })).sort((a, b) => Number(a.bad > 2) - Number(b.bad > 2) || a.at - b.at)
  const kept: typeof order = []
  for (const item of order) {
    const tokens = plainTokens(item.passage.text)
    const key = tokens.join(' ')
    const grams = trigrams(tokens)
    const page = item.passage.pageLabel ?? ''
    // Bez paginacije "stranica" je cijeli dokument: ponavljanje se ondje traži samo kao isti odlomak.
    const known = item.passage.pageLabel === null ? null : seen.get(page) ?? new Set<string>()
    if (tokens.length >= 8 && whole.has(key)) continue
    if (known && grams.length >= 6 && grams.filter((gram) => known.has(gram)).length / grams.length >= DUPLICATE_SHARE
      && new Set(tokens).size - [...new Set(tokens)].filter((token) => known.has(token)).length <= (item.bad > 2 ? tokens.length : new Set(tokens).size * NEW_TOKEN_SHARE)) continue
    if (item.bad > 2 && kept.some((other) => other.passage.pageLabel === item.passage.pageLabel && other.bad <= 2 && ((carriesFormula(item.passage.text) && carriesFormula(other.passage.text)) || (carriesTable(item.passage.text) && other.passage.text.slice(0, 20) === item.passage.text.slice(0, 20))))) continue
    whole.add(key)
    if (known) { for (const gram of [...grams, ...tokens]) known.add(gram); seen.set(page, known) }
    kept.push(item)
  }
  return kept.sort((a, b) => a.at - b.at).map((item) => item.passage)
}

/** Unos popisa propisa i dokumenata na kraju rada: broj, ustanova kao autor i naslov akta ("39. European Parliament ...: Regulation"). */
const ACT_ENTRY = /^\d{1,3}\.\s+[^.:]{5,90}:\s|^(?:European (?:Parliament|Commission|Union|Data)|Council of|Narodne novine)[^.:]{0,80}:\s+(?:Regulation|Directive|Opinion|Guidelines|Recommendation|Uredba|Direktiva)/u
/** Ispod ove duljine odlomak mora biti cijela rečenica; inače je ostatak prijeloma ("…’", "by the questions referred.", "op. cit. note 32."). */
const SHORT_CHARS = 45
/** Kratka cijela rečenica (definicija, točka presude, nalaz) je građa: odlučuje oblik, a ne duljina. */
function tooShort(text: string): boolean {
  if (text.length >= SHORT_CHARS) return false
  const words = text.match(/\p{L}{2,}/gu) ?? []
  return !(/^(?:\d{1,4}\.?\s+)?["'“„«‘(]*\p{Lu}/u.test(text) && /[.!]["'”’)]*$/.test(text) && words.length >= 4 && words.filter((word) => /^\p{Ll}/u.test(word)).length >= 2 && !new RegExp(CITATION_MARK.source, 'i').test(text))
}

/** Oznaka sudske odluke: poslovni broj, broj zahtjeva ili predmeta, ili sud s datumom odluke (hr, en, de). */
export const DECISION = /(?<!\p{L})(?:Rev[rt]?|Gž|Kž|Kzz|Us|Usž|Usoz|Pž|Pr|P|Pn|U-I{1,3})[- ]?\s?\d+(?:&)?\/\d{2,4}|(?<!\p{L})C-\d+\/\d{2}|\b(?:no\.|br\.|zahtjev\p{L}* br\.)\s?\d{3,5}\/\d{2}|\b(?:Az\.|\d+ (?:Sa|AZR|Ca)) ?\d+\/\d{2}/u
/**
 * Bilješka koja prenosi odluke suda: navodi im riječi ili nabraja barem dvije. Pravni članak praksu često nosi samo u bilješkama, a
 * godine i poslovni brojevi u njoj izgledaju kao popis literature.
 */
const carriesDecisions = (text: string): boolean => DECISION.test(text) && (/[“„"«][^“”„"«»]{40,}/.test(text) || (text.match(new RegExp(DECISION.source, 'gu'))?.length ?? 0) >= 2)

const cache = new WeakMap<EvidenceSourceRecord, EvidencePassage[]>()

/** Dijelovi dokumenta koji ne govore o temi, nego o izvorima i nastanku rada. */
const NOT_MATERIAL: ReadonlySet<DocumentPart | null> = new Set<DocumentPart | null>(['literatura', 'aparat'])

/**
 * Odlomci zapisa koji mogu biti dokaz: bez popisa literature, aparata, kazala, bilježaka s navodima, krhotina tablica i
 * formula, zaglavlja i naslova. Svaki nosi dio dokumenta iz kojeg je (`part`), kad ga naslovi izvora pokazuju.
 */
export function materialPassages(record: EvidenceSourceRecord): EvidencePassage[] {
  const known = cache.get(record)
  if (known) return known
  const own = record.passages.filter((passage) => passage.sourceId === record.sourceId && passage.text.trim())
  const parts = documentParts(own.map((passage) => passage.text), listLike)
  const running = runningLines(own)
  // Položaj po udjelu teksta ispred odlomka: životopis i potpis traže se samo na početku i kraju izvora.
  const total = own.reduce((sum, passage) => sum + passage.text.length, 0) || 1
  const position = new Map<number, number>()
  const partAt = new Map<number, DocumentPart>()
  let before = 0
  own.forEach((passage, index) => {
    position.set(passage.charStart, before / total)
    const part = parts[index]
    if (part) partAt.set(passage.charStart, part)
    before += passage.text.length
  })
  // Naslovnica odluke (sastav vijeća, zastupnici) prethodi prvoj točki.
  const firstPoint = parts.includes('obrazlozenje') ? own.findIndex((passage) => /^1\.?\s+\p{Lu}/u.test(passage.text.trim())) : 0
  const body = own.filter((passage, index) => index >= firstPoint && !NOT_MATERIAL.has(parts[index]) && !(passage.text.length <= LINE_CHARS && running.has(runningKey(passage.text))))
  // Sudska odluka: točke počinju brojem ("30 Therefore ..."), pa ih oblik bilješke ili popisa ne smije izbaciti.
  const judgment = parts.includes('obrazlozenje')
  const usable = ({ text, charStart }: EvidencePassage): boolean => {
    if (carriesCode(text)) return false
    if (carriesFormula(text) || (carriesTable(text) && !RISK_OF_BIAS.test(text))) return true
    if (tooShort(text)) return false
    if (carriesDecisions(text)) return true
    if (judgment) return !looksLikeHeading(text) || /^\d{1,4}\.? \p{Lu}.*[.;:]$/u.test(text)
    return !ACT_ENTRY.test(text) && !looksLikeFrontMatter(text, position.get(charStart) ?? 0) && !looksLikeListing(text) && !looksLikeReferences(text) && !looksLikeIndex(text) && !looksLikeApparatus(text) && !looksLikeFragment(text) && !looksLikeHeading(text)
  }
  // Dug odlomak se dijeli prije spajanja: "I. stupanj" na kraju odlomka tada ide uz "II. stupanj" iz sljedećeg.
  const whole = body.map((passage) => { const part = partAt.get(passage.charStart); return part ? { ...passage, part } : passage }).flatMap((passage) => splitLong(passage))
  const out = withoutDuplicates(stitchLines(joinStructures(whole)).filter(usable))
  cache.set(record, out)
  return out
}
