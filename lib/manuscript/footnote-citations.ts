// Fusnotni citati: ^[tekst bilješke] u pravnom (i Chicago) fusnotnom stilu nosi izvor kao "Prezime, Prezime, Naslov,
// Časopis, godina, str. N", skraćeno "Prezime, Naslov, godina", sekundarni navod "X, godina, prema Y, godina" ili
// pravni akt "Uredba (EU) 2016/679, SL L 119, čl. 5." / "Zakon o radu, NN 93/14, čl. 5.". Parser autor-godina u zagradi
// (citation-check.ts) takve citate nije vidio, pa je provjera citata za cijelo poglavlje javljala da tekst "ne citira
// nijedan izvor s popisa", a rubrika sourceConsistency da su svi izvori necitirani.
//
// Ovdje je čisto razrješavanje bilješke u izvor s popisa: bez modela i mreže. Bilješka bez prepoznatljivog autora i
// godine (propis koji nije na popisu, sudska odluka, ESLJP) nikad nije "citat bez izvora": tvrdnja o potpori ostaje
// zadatak provjere modelom, a ne lokalnog skeniranja.
import { isAuthorlessLegal, legalActOf, titleStem } from '../academic/legal-source'
import { familyNames } from '../academic/source-names'
import { foldName } from '../academic/name-fold'
import { normalizeAuthorList } from '../academic/author-names'

/** Jedna jedinica bilješke (dijelovi su odvojeni točkom sa zarezom): jedan izvor. */
export interface FootnotePiece {
  /** Cijela jedinica kako stoji u bilješci. */
  raw: string
  /** Dio koji imenuje izvor: kod sekundarnog navoda ("X, 1998., prema Y, 2022") samo Y, izvor koji je student čitao. */
  effective: string
  /** Prvi odsječak do zareza ("Pivčević", "Zakon o radu", "Uredba (EU) 2016/679"). */
  head: string
  /** Godine u `effective` (četveroznamenkaste, 1500 do 2099). */
  years: string[]
  /** Navod preko drugog izvora ("prema ..."). */
  secondary: boolean
  /** Pravni akt ili odluka (NN, SL, čl., naziv akta): ne prijavljuje se kao autor bez izvora na popisu. */
  legalLike: boolean
  /** Prepoznat autor i godina, pa nerazriješen navod smije biti nalaz "izvor nije na popisu". */
  checkable: boolean
}

export type FootnoteMatch = 'ok' | 'year' | null

const YEAR = /(?<![\d/])(1[5-9]\d{2}|20\d{2})[a-z]?(?![\d/])/g
const SECONDARY = /\bprema\s+/iu
/** Uvodna riječ bilješke ispred navoda ("Vidi Horvat, ...", "Usp. ...", "Tako i ..."): nije dio imena autora. */
const LEAD_IN = /^\s*(?:(?:vidi|v\.|usp\.|usporedi|cf\.|tako|npr\.|više|detaljnije|opširnije|o tome)(?:\s+(?:i|u|kod|više|tako))*:?\s+)+/iu
const COURT_START = /^\s*(?:esljp|sud eu|sud europske|europski sud|vsrh|vrhovni sud|visoki|županijski|općinski|upravni sud|ustavni sud|presud|odluk|rješenj)/iu
/** Broj predmeta Suda EU (C-34/21) ili zahtjeva ESLJP-a (61496/08); broj Narodnih novina (93/14) je kraći pa ne ulazi. */
const CASE_NUMBER = /\b[CT]-\d{1,4}\/\d{2}\b|(?<![\d/])\d{4,5}\/\d{2}(?!\d)/g
const LEGAL_START = /^\s*(?:uredb|direktiv|zakon|pravilnik|ustav|odluk|presud|rješenj|konvencij|ugovor|povelj|kazneni|obiteljski|esljp|sud eu|sud europske|vsrh|vrhovni sud|visoki|županijski|općinski|upravni sud|ustavni sud|eklj|ecli|curia)/iu
const LEGAL_MARK = /\bNN\s*\d|\bSL\s+[LC]\b|\bčl\.|\bčlank|\bbr\.\s*\d+\/\d{2}|\bCELEX\b|\bU-[IVX]+\b|\bC-\d+\/\d+/iu
const NAME_WORD = /^(?:\p{Lu}[\p{L}'’.-]*|i|sur\.?|et|al\.?|de|van|von|del|di|da|le|la|ten|ter|bin|ibn)$/u

const fold = (value: string): string => foldName(value).replace(/\s+/g, ' ').trim()

/** Sadržaj svih ^[...] bilježaka teksta, redom. */
export function inlineFootnotes(text: string): string[] {
  return Array.from(text.matchAll(/\^\[([^[\]\n]+)\]/g), (match) => match[1].trim()).filter(Boolean)
}

function nameLike(head: string): boolean {
  const words = head.trim().split(/\s+/).filter(Boolean)
  if (!words.length || words.length > 5 || /\d/.test(head)) return false
  return words.every((word) => NAME_WORD.test(word)) && /^\p{Lu}/u.test(words[0])
}

/** Jedinice jedne bilješke ("A, 2021; B, 2019" su dva izvora). Prazne otpadaju. */
export function footnotePieces(note: string): FootnotePiece[] {
  const out: FootnotePiece[] = []
  // "Pivčević; Erceg Ćurić, Nadzor u radnome okruženju, 2022": prezimena suautora odvojena su istim znakom kao i navodi.
  // Dio koji je samo prezime (bez naslova i godine) pripada sljedećem dijelu.
  const units: string[] = []
  let names = ''
  const parts = note.split(';').map((part) => part.trim()).filter(Boolean)
  parts.forEach((part, index) => {
    // "X, br. 62617/00, prema Pivčević; Erceg Ćurić, Naslov, 2022": isti prekid iza nositelja sekundarnog navoda.
    const carrier = /(?:^|[\s,])prema\s+([^,\d]+)$/iu.exec(part)?.[1]
    if (index < parts.length - 1 && carrier && nameLike(carrier) && nameLike(parts[index + 1].split(',', 1)[0])) { names += `${part}, `; return }
    if (index < parts.length - 1 && !part.includes(',') && !LEGAL_START.test(part) && nameLike(part.replace(LEAD_IN, '')) && nameLike(parts[index + 1].replace(LEAD_IN, '').split(',', 1)[0])) { names += `${part}, `; return }
    units.push(`${names}${part}`)
    names = ''
  })
  for (const raw of units) {
    const split = raw.split(SECONDARY)
    const secondary = split.length > 1
    const effective = (secondary ? split[split.length - 1] : raw).replace(LEAD_IN, '').trim()
    if (!effective) continue
    const head = effective.split(',', 1)[0].trim()
    const years = Array.from(effective.matchAll(YEAR), (match) => match[1])
    const legalLike = LEGAL_START.test(effective) || LEGAL_MARK.test(effective)
    out.push({ raw, effective, head, years, secondary, legalLike, checkable: !legalLike && years.length > 0 && nameLike(head) })
  }
  return out
}

interface SourceLike { title: string; authors?: string; year?: string; type?: string; venue?: string; urlOrDoi?: string }

/** Prezimena autora bez adrese ustanove koju je registar upisao ispred osoba ("University of ..., Faculty of Law; Urdarević, Bojan"). */
export function citedFamilies(authors: string | undefined): string[] {
  // MEDLINE piše prezime ispred inicijala bez točaka. Traži isti uzorak u cijelom popisu
  // da kratica ustanove uz jednu riječ ne bi postala osobno ime. Sačuvaj izvorni zapis za prikaz.
  if (authors?.includes(',') && !authors.includes(';')) {
    const parts = authors.trim().replace(/,\s*et al\.?$/iu, '').split(/,\s*/)
    const matches = parts.map(part => /^(\p{Lu}[\p{L}’'‐-]*\p{Ll})\s+[A-Z]{1,4}$/u.exec(part.trim()))
    if (matches.length > 1 && matches.every(m => m !== null)) return matches.map(m => m[1])
  }
  return familyNames(normalizeAuthorList(authors))
}

/** Prezime prvog autora izvora, bez dijakritika; null za izvor bez autora ili s autorom-ustanovom. */
function firstFamily(source: SourceLike): string | null {
  const first = citedFamilies(source.authors)[0]
  return first ? fold(first) : null
}

interface SourceNames { legal: boolean; family: string | null; authors: string; title: string }
/** Podaci izvora koji ne ovise o bilješci: rad s tristo bilježaka i sto izvora inače bi ih računao trideset tisuća puta. */
const SOURCE_NAMES = new WeakMap<SourceLike, SourceNames>()
function sourceNames(source: SourceLike): SourceNames {
  let value = SOURCE_NAMES.get(source)
  if (!value) {
    value = { legal: isAuthorlessLegal(source), family: firstFamily(source), authors: fold((source.authors ?? '').replace(/\([^)]*\)/g, '')), title: fold(source.title) }
    SOURCE_NAMES.set(source, value)
  }
  return value
}

/** Broj predmeta ili ime stranke ("Bărbulescu protiv Rumunjske") iz bilješke sudske odluke stoji u naslovu izvora s popisa. */
function matchesCourtCase(piece: FootnotePiece, source: SourceLike): boolean {
  const haystack = `${source.title} ${source.venue ?? ''} ${source.urlOrDoi ?? ''}`
  const numbers = piece.effective.match(CASE_NUMBER) ?? []
  if (numbers.some((number) => haystack.includes(number))) return true
  const party = /(?:^|,\s*)([^,]+?)\s+(?:protiv|v\.?)\s+\p{Lu}/u.exec(piece.effective)?.[1]
  return Boolean(party && fold(party).length >= 4 && startsAsWord(fold(source.title).replace(/^(?:case of|predmet)\s+/, ''), fold(party)))
}

/** Ime ispred prezimena u glavi bilješke ("Nina Gumzej, Video Surveillance ...", "N. Gumzej i D. Dragičević"). */
function givenNameFirst(piece: FootnotePiece, family: string): boolean {
  if (!nameLike(piece.head)) return false
  const first = fold(piece.head).split(/\s+(?:i|et|and)\s+/)[0]
  return first.split(' ').length <= 3 && first.endsWith(` ${family}`)
}

function startsAsWord(haystack: string, needle: string): boolean {
  if (!needle || !haystack.startsWith(needle)) return false
  const next = haystack.charAt(needle.length)
  return !next || !/[\p{L}\p{N}]/u.test(next)
}

/** Pravni akt bez autora: bilješka ga imenuje kraticom ili početkom naslova ("Uredba (EU) 2016/679", "Zakon o radu"). */
function matchesLegalHead(piece: FootnotePiece, source: SourceLike): boolean {
  const head = fold(piece.head)
  if (head.length < 4) return false
  const act = legalActOf(source)
  const titles = [source.title, titleStem(source.title), act?.title ?? '', act ? titleStem(act.title) : ''].filter(Boolean).map(fold)
  if (act && fold(act.key) === head) return true
  return titles.some((title) => title === head || title.startsWith(head) || (head.startsWith(title) && title.length >= 8))
}

/**
 * Odgovara li jedinica bilješke izvoru s popisa. `ok`: ime i godina (ili jedno od njih ako ga bilješka nema),
 * `year`: ime odgovara, a godina u bilješci nije godina izvora, null: ne odgovara.
 */
export function matchFootnoteSource(piece: FootnotePiece, source: SourceLike): FootnoteMatch {
  const effective = fold(piece.effective)
  const year = source.year?.trim().slice(0, 4) ?? ''
  const yearResult = (): FootnoteMatch => (!year || !piece.years.length || piece.years.includes(year) ? 'ok' : 'year')
  // Sudska odluka se prepoznaje po predmetu, ne po sudu: dvije presude istog suda nisu isti izvor.
  if (source.type === 'legal' && COURT_START.test(piece.effective)) return matchesCourtCase(piece, source) ? 'ok' : null
  const { legal, family, authors, title } = sourceNames(source)
  if (legal) return matchesLegalHead(piece, source) ? 'ok' : null
  if (family && (startsAsWord(effective, family) || givenNameFirst(piece, family))) return yearResult()
  // Autor-ustanova ("Agencija za zaštitu osobnih podataka (AZOP)"): bilješka počinje punim imenom ustanove.
  if (authors.length >= 5 && !family && startsAsWord(effective, authors)) return yearResult()
  if (authors.length >= 5 && family && fold(piece.head).length >= 5 && startsAsWord(authors, fold(piece.head))) return yearResult()
  // Izvor bez autora: bilješka počinje naslovom.
  if (!authors && title.length >= 15 && effective.startsWith(title.slice(0, Math.min(title.length, 40)))) return yearResult()
  return null
}

/** Naslov izvora (ili njegov početak, skraćeni navod) stoji u bilješci: razlikuje dva rada istog autora. */
function namesTitle(piece: FootnotePiece, source: SourceLike): boolean {
  const title = fold(source.title)
  return fold(piece.effective).split(/,\s*/).slice(1).some((part) => part.length >= 8 && title.startsWith(part.replace(/[.…]+$/, '')))
}

/**
 * Izvor s popisa kojem jedinica odgovara. Puni pogodak ide ispred razlike u godini; među više punih pogodaka (dva rada
 * istog autora) odlučuje naslov iz bilješke, inače prvi po popisu.
 */
export function resolveFootnotePiece(piece: FootnotePiece, sources: readonly SourceLike[]): { index: number; yearMismatch?: string } | null {
  let first: number | null = null
  let undated: number | null = null
  let mismatch: { index: number; yearMismatch: string } | null = null
  for (let index = 0; index < sources.length; index += 1) {
    const match = matchFootnoteSource(piece, sources[index])
    if (match === 'ok') {
      if (namesTitle(piece, sources[index])) return { index }
      // Izvor bez godine odgovara svakoj bilješci istog autora, pa ustupa mjesto djelu iz godine koju bilješka navodi.
      if (piece.years.length && !sources[index].year?.trim()) undated ??= index
      else first ??= index
    }
    if (match === 'year' && !mismatch) mismatch = { index, yearMismatch: sources[index].year?.trim().slice(0, 4) ?? '' }
  }
  if (first !== null) return { index: first }
  if (undated !== null) return { index: undated }
  // Tek kad nijedno prezime ne odgovara: dva moguća izvora ostaju nepovezana, jer se ne pogađa.
  const misspelled = sources.flatMap((source, index) => (sameWorkMisspelled(piece, source) ? [index] : []))
  return misspelled.length === 1 ? { index: misspelled[0] } : mismatch
}

/** Najviše dvije zamjene, umetanja ili ispuštanja slova. */
function withinTwoEdits(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 2) return false
  let row = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i]
    for (let j = 1; j <= b.length; j += 1) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length] <= 2
}

/**
 * Registar zna krivo zapisati prezime ("Bodiroga-Vukobrat" kao "Bodiroga-Vukobar"), a u samom izvoru stoji ispravno.
 * Isto djelo je samo uz istu godinu, naslov iz bilješke i dugo prezime koje se razlikuje za najviše dva slova.
 */
function sameWorkMisspelled(piece: FootnotePiece, source: SourceLike): boolean {
  const { legal, family } = sourceNames(source)
  const year = source.year?.trim().slice(0, 4) ?? ''
  if (legal || !family || family.length < 8 || !year || !piece.years.includes(year) || !namesTitle(piece, source)) return false
  return withinTwoEdits(fold(piece.effective).split(/,\s*/)[0], family)
}
