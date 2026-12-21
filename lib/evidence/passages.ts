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
  return a.pageLabel === b.pageLabel && b.passage === a.passage + 1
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

const cache = new WeakMap<EvidenceSourceRecord, EvidencePassage[]>()

/** Odlomci zapisa koji mogu biti dokaz: bez popisa literature, kazala, bilježaka s navodima, zaglavlja i naslova. */
export function materialPassages(record: EvidenceSourceRecord): EvidencePassage[] {
  const known = cache.get(record)
  if (known) return known
  const own = record.passages.filter((passage) => passage.sourceId === record.sourceId && passage.text.trim())
  const references = referenceIndexes(own)
  const running = runningLines(own)
  const body = own.filter((passage, index) => !references.has(index) && !(passage.text.length <= LINE_CHARS && running.has(runningKey(passage.text))))
  const out = stitchLines(body).filter(({ text }) => !looksLikeReferences(text) && !looksLikeIndex(text) && !looksLikeApparatus(text) && !looksLikeHeading(text))
  cache.set(record, out)
  return out
}
