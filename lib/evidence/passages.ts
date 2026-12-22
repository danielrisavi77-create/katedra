// Odlomci punog teksta koji smiju biti građa: spojeni retci, bez popisa literature, kazala i bilježaka s navodima.
// Test engina 2026-12-21 (pravo): PDF kojem je svaki redak postao vlastiti odlomak gubio je opis presuda, jer redak bez
// točke izgleda kao naslov, a popis literature je prolazio kao građa. Čisto; koriste ga preglednik, server i benchmark.
import { looksLikeHeading } from './text'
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

const REFERENCES_HEADING = /^(?:\d+(?:\.\d+)*\.?\s+|[IVX]+\.\s+)?(?:popis (?:korištene )?(?:literature|izvora)|literatura(?: i izvori)?|izvori(?: i literatura)?|bibliografija|list of references|reference list|references|bibliography|works cited|sources|références(?: bibliographiques)?|bibliographie|literaturverzeichnis|bibliografía|kazalo(?: pojmova)?|index)\b\s*[:.]?\s*/iu
/** Prvi unos popisa iza naslova u istom odlomku ("REFERENCES 1. Aloisi, A. ...", "Literatura Alexander, D. T. ..."). */
const FIRST_ENTRY = /^(?:\[\d+\]|\d{1,3}\.?\s|\p{Lu}[\p{L}'’-]+,|\p{Lu}[\p{L}'’-]+(?: \p{Lu}[\p{L}'’-]+)*,? (?:\d|\())/u
const AFTER_REFERENCES = /^(?:\d+(?:\.\d+)*\.?\s+)?(?:summary|abstract|sažetak|résumé|zusammenfassung|prilo(?:g|zi)|dodatak|append(?:ix|ices)|annexe?)\b/iu
/** Popis literature nikad ne počinje u prvom dijelu izvora: ondje riječ "References" stoji u sadržaju. */
const REFERENCES_FROM_SHARE = 0.4
/** Toliko teksta zaredom bez godine, broja navoda i poveznice znači da je popis završio (zbornik, knjiga s popisom po poglavlju). */
const BODY_RUN_CHARS = 1500

function startsReferences(text: string): boolean {
  const match = REFERENCES_HEADING.exec(text)
  if (!match) return false
  const rest = text.slice(match[0].length)
  return !rest || (FIRST_ENTRY.test(rest) && (rest.match(YEAR)?.length ?? 0) > 0)
}

const listLike = (text: string): boolean => new RegExp(YEAR.source).test(text) || new RegExp(CITATION_MARK.source, 'i').test(text)

/** Indeksi odlomaka unutar popisa literature: od naslova popisa do sažetka, priloga ili duljeg običnog teksta. */
function referenceIndexes(passages: readonly EvidencePassage[]): Set<number> {
  const out = new Set<number>()
  const total = passages.reduce((sum, passage) => sum + passage.text.length, 0)
  let before = 0
  let start = -1
  let run: number[] = []
  let runChars = 0
  passages.forEach((passage, index) => {
    const text = passage.text.trim()
    if (start < 0) {
      if (before >= total * REFERENCES_FROM_SHARE && startsReferences(text)) { start = index; run = []; runChars = 0; out.add(index) }
    } else if (AFTER_REFERENCES.test(text)) start = -1
    else {
      out.add(index)
      if (listLike(text)) { run = []; runChars = 0 } else {
        run.push(index)
        runChars += text.length
        if (runChars > BODY_RUN_CHARS) { for (const item of run) out.delete(item); start = -1 }
      }
    }
    before += passage.text.length
  })
  return out
}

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
/** Bilješka s navodom: "Journal of Law, 10 (2), p. 474" ili upućivanje na drugu bilješku ("Yang (n 5)"). */
const JOURNAL_REFERENCE = /\b\d{1,3} ?\(\d{1,3}\),? ?(?:pp?|str)\. ?\d/i
const NOTE_REFERENCE = /^\d{1,3}\.? [\s\S]*(?:\(n \d+\)|\bsupra note\b)/i
/** Dio izvora na početku ili kraju u kojem stoje potpis i životopisi. */
const EDGE_HEAD = 0.08
const EDGE_TAIL = 0.85

/** Odlomak govori o samom članku ili autorima, a ne o temi. `share`: položaj u izvoru (0 početak, 1 kraj). */
export function looksLikeFrontMatter(text: string, share: number): boolean {
  if (REPOSITORY.test(text) || ARTICLE_BOX.test(text) || STATEMENT_HEADING.test(text) || STATEMENT.test(text)) return true
  if (text.length < 260 && SPEAKER.test(text) && !/[.!?]\s+\p{Lu}/u.test(text)) return true
  if (TITLED_BYLINE.test(text) && text.length < 400) return true
  if (share > EDGE_HEAD && share < EDGE_TAIL) return false
  if ((text.match(MANUSCRIPT_DATE)?.length ?? 0) >= 2 || biography(text)) return true
  return share <= EDGE_HEAD && text.length < 500 && !/[.!?]$/.test(text) && (BYLINE.test(text) || (/^\d\s+\p{Lu}/u.test(text) && WORKPLACE.test(text)))
}

/** Popisi i natpisi bez sadržaja: vodeći autori, čestote, sam natpis slike, bilješka s navodom ili samo poveznice. */
export function looksLikeListing(text: string): boolean {
  if (LEADING_AUTHORS.test(text.slice(0, 140))) return true
  // Popis je gust: čestota uz gotovo svaki pojam. Rečenica s nekoliko primjera i brojem uz njih ostaje.
  const frequencies = text.match(FREQUENCY)?.length ?? 0
  if (frequencies >= 4 && frequencies / text.split(/\s+/).length > 0.12) return true
  if (CAPTION.test(text) && text.length < 160) return true
  if (NOTE_REFERENCE.test(text) || (text.length < 450 && JOURNAL_REFERENCE.test(text))) return true
  return text.length < 500 && (text.match(/https?:\/\//g)?.length ?? 0) >= 2
}

/**
 * Kako je istraživanje iz izvora provedeno (uzorak, upitnik, program): građa za metodologiju, a ne za Uvod i Zaključak
 * ovog rada, gdje bi se čitala kao opis vlastitog postupka.
 */
const STUDY_METHOD = /\b(?:sample (?:of|size|consist\w*)|sampling|questionnaire|likert|cronbach|snowball|margin of error|poststratification|exploratory factor|confirmatory factor|data (?:were|was) collected|we (?:surveyed|interviewed)|AntConc|concordancier|corpus (?:a été|est) (?:créé|composé|constitué)|unités sélectionnées)|anketn\p{L}+ upitni|upitni\p{L}+ (?:su|je)|(?:prigodn|slučajn|kvotn)\p{L}+ uzor|na uzorku od|instrument istraživanja|provedenoj anketi|snježn\p{L}+ grud|online anket/iu
export const looksLikeStudyMethod = (text: string): boolean => STUDY_METHOD.test(text)

const cache = new WeakMap<EvidenceSourceRecord, EvidencePassage[]>()

/** Odlomci zapisa koji mogu biti dokaz: bez popisa literature, kazala, bilježaka s navodima, zaglavlja i naslova. */
export function materialPassages(record: EvidenceSourceRecord): EvidencePassage[] {
  const known = cache.get(record)
  if (known) return known
  const own = record.passages.filter((passage) => passage.sourceId === record.sourceId && passage.text.trim())
  const references = referenceIndexes(own)
  const running = runningLines(own)
  const body = own.filter((passage, index) => !references.has(index) && !(passage.text.length <= LINE_CHARS && running.has(runningKey(passage.text))))
  // Položaj po udjelu teksta ispred odlomka: životopis i potpis traže se samo na početku i kraju izvora.
  const total = own.reduce((sum, passage) => sum + passage.text.length, 0) || 1
  const position = new Map<number, number>()
  let before = 0
  own.forEach((passage) => { position.set(passage.charStart, before / total); before += passage.text.length })
  const out = stitchLines(body).filter(({ text, charStart }) => !looksLikeFrontMatter(text, position.get(charStart) ?? 0) && !looksLikeListing(text) && !looksLikeReferences(text) && !looksLikeIndex(text) && !looksLikeApparatus(text) && !looksLikeHeading(text))
  cache.set(record, out)
  return out
}
