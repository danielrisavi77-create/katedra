// Imena autora iz registara za popis literature: titule van, "Ime Prezime" u "Prezime, Ime". Čisto i deterministički:
// ne pogađa ono što se ne može sigurno prepoznati (zapis sa zarezom, korporativni autor, jedno ime ostaju kakvi jesu).
// Isto prezime koristi i citatnica u tekstu (familyNames u source-names.ts), pa se popis i tekst ne razilaze.
import { institutionName, isAffiliation, isCorporateName, isInitials, splitName, suspectAuthor, swapGivenFamily } from '../server/sources/normalize'
import { joinHyphens } from './name-fold'

export interface AuthorName { family: string; given: string }

/**
 * Akademske i stručne titule ispred ili iza imena (Dr., Prof., mr. sc., dr. sc., PhD, mag. ...). Dijelove titule dijeli točka
 * ili razmak: bez toga je "OECD" pročitan kao "oec. d." i autor je nestao s popisa (test engina out10, EFOS).
 */
const TITLE = /(?:^|(?<=[\s,]))(?:(?:prof|doc|izv|red|dr|mr|mag|dipl|univ|ing|struc|bacc|spec|mult|dent|med|oec|iur|phil|ph)(?:(?:\.\s*|\s+)(?:dr|sc|ing|prof|iur|oec|phil|d|h|c))*\.?|phd|ph\.d\.?|msc|bsc|mba|prim|akademik)(?=$|[\s,])/giu

/** Titule van; razmaci i zarezi oko njih počišćeni. "Dr. Fouzia Naz" daje "Fouzia Naz", "Horvat, Ivan, dr. sc." daje "Horvat, Ivan". */
export function stripTitles(name: string): string {
  return name
    .replace(TITLE, ' ')
    .replace(/\s+/g, ' ')
    .replace(/(?:\s*,\s*)+$/g, '')
    .replace(/^\s*,\s*/g, '')
    .replace(/\s+,/g, ',')
    .trim()
}

/** Riječ imena osobe: velika početna (ili čestica), slova, crtica, apostrof, točka (inicijal). */
const NAME_WORD = /^(?:\p{Lu}[\p{L}'’\-.]*|\p{Ll}{1,4})$/u
const PARTICLE = /^(?:de|del|della|der|den|des|di|da|das|do|dos|du|la|le|van|von|ter|ten|zu|bin|ibn|al|el)$/iu

/** "Ime Prezime" (2 do 5 riječi, bez zareza i znamenki, nije ustanova): vjerojatno osoba. */
function looksLikePerson(name: string): boolean {
  if (/[,;\d]/.test(name) || isCorporateName(name)) return false
  const words = name.split(' ')
  if (words.length < 2 || words.length > 5) return false
  if (!words.every((word) => NAME_WORD.test(word) && (/^\p{Lu}/u.test(word) || PARTICLE.test(word)))) return false
  return /^\p{Lu}/u.test(words[0]) && /\p{L}/u.test(words[words.length - 1]) && !isInitials(words[words.length - 1])
}

const unit = (family: string, given: string): string => (given ? `${family}, ${given}` : family)

/** Jedan autor: zapis sa zarezom ostaje (samo titule van), "Ime Prezime" postaje "Prezime, Ime". */
function normalizeOne(value: string): string {
  const institution = institutionName(value)
  if (institution) return institution
  const raw = joinHyphens(value)
  // Kratica tijela koja je slovima jednaka tituli ("ING", "MED") sama za sebe je autor, ne titula.
  const name = stripTitles(raw) || (/^\p{Lu}{3,}$/u.test(raw.trim()) && !/^(?:PHD|MSC|BSC|MBA)$/.test(raw.trim()) ? raw.trim() : '')
  if (!name) return ''
  if (name.includes(',')) {
    const [family, ...rest] = name.split(',')
    if (!/\p{L}/u.test(rest.join(''))) return family.trim()
    const fixed = swapGivenFamily({ family: family.trim(), given: rest.join(',').trim() })
    return fixed.family === family.trim() ? name : unit(fixed.family, fixed.given)
  }
  if (!looksLikePerson(name)) return name
  const { family, given } = splitName(name)
  return unit(family, given)
}

/** Dijelovi popisa bez točke-zareza: veznici "i", "and", "&" razdvajaju samo kad je svaki dio osoba (ne "Hrvatska akademija znanosti i umjetnosti"). */
function splitConnected(raw: string): string[] {
  const parts = raw.split(/\s+(?:i|and|&|te)\s+/iu).map((part) => stripTitles(part)).filter(Boolean)
  return parts.length > 1 && parts.every(looksLikePerson) ? parts : [raw]
}

const ROLE = /\b(?:research (?:student|scholar|guide)|programme head|(?:assistant|associate) professor|ph\.? ?d\.? (?:student|scholar))\b/i

/**
 * Autori iz registra ili studentova zapisa kao "Prezime, Ime; Prezime, Ime". Što već ima zarez ostaje (uz maknute titule),
 * "Javed Iqbal; Dr. Fouzia Naz" daje "Iqbal, Javed; Naz, Fouzia", a "Vančura, Alma, Martinović, Nera" (parovi samo zarezom,
 * bez inicijala) daje "Vančura, Alma; Martinović, Nera". Što se ne može sigurno prepoznati ostaje kakvo je.
 */
export function normalizeAuthorList(authors: string | undefined): string | undefined {
  const raw = (authors ?? '').replace(/\s+/g, ' ').trim()
  if (!raw) return authors
  if (raw.includes(';')) {
    const all = raw.split(';')
    // Registar zna kao autora upisati funkciju i adresu ("Research Student, ... School of Management, Pune"); to nije ime.
    const named = all.filter((item) => !ROLE.test(item))
    const items = (named.length ? named : all).map(normalizeOne).filter(Boolean)
    // Adresa ustanove ili ista ustanova dvaput uz osobe je njihova ustanova, ne autor (Crossref, "Odjel za psihologiju, ..."); autor se ne navodi dvaput.
    const affiliation = (item: string) => institutionName(item) !== null && (isAffiliation(item) || items.filter((other) => other === item).length > 1)
    const persons = items.filter((item) => institutionName(item) === null)
    return (persons.length ? items.filter((item) => !affiliation(item)) : items).join('; ')
  }
  const institution = institutionName(raw)
  if (institution) return institution
  if (raw.includes(',')) {
    const pieces = raw.split(',').map((piece) => stripTitles(piece)).filter(Boolean)
    const singleWords = pieces.length >= 4 && pieces.length % 2 === 0 && pieces.every((piece) => /^\p{Lu}[\p{L}'’\-]+$/u.test(piece) && !isInitials(piece))
    if (singleWords) {
      const pairs: string[] = []
      for (let index = 0; index < pieces.length; index += 2) pairs.push(`${pieces[index]}, ${pieces[index + 1]}`)
      return pairs.join('; ')
    }
    return stripTitles(raw)
  }
  const parts = splitConnected(raw)
  return parts.map(normalizeOne).filter(Boolean).join('; ')
}

/** Autori kao popis imena; prazan popis kad zapis nije prepoznat. Prezime ostaje onako kako ga daje normalizeAuthorList. */
export function authorNames(authors: string | undefined): AuthorName[] {
  const list = normalizeAuthorList(authors)
  if (!list) return []
  return list.split(';').map((part) => part.trim()).filter(Boolean).map((part) => {
    if (!part.includes(',') || institutionName(part)) return { family: part, given: '' }
    const [family, ...rest] = part.split(',')
    return { family: family.trim(), given: rest.join(',').trim() }
  })
}

/** Autori čiji zapis iz registra treba provjeriti u izvoru: "Lie-qin, Wang (ime i prezime možda su zamijenjeni)". */
export function authorsToCheck(authors: string | undefined): string[] {
  const names = authorNames(authors)
  const hasPerson = names.some((name) => name.given)
  return names.flatMap((name) => {
    const reason = suspectAuthor(name) ?? (hasPerson && !name.given && /^(?:odjel|odsjek|zavod|katedra|department|faculty|fakultet|filozofski fakultet|school of|university|sveučilište)(?=[\s,])/iu.test(name.family) ? 'možda je ustanova autora, a ne autor' : null)
    return reason ? [`${name.family}${name.given ? `, ${name.given}` : ''} (${reason})`] : []
  })
}

/** Prvi autor za oznaku izvora i abecedu popisa: prezime (dio prije zareza), a ustanova punim nazivom. */
export function firstAuthorLabel(authors: string | undefined): string | undefined {
  const first = authors?.split(';')[0].trim()
  if (!first) return undefined
  return institutionName(first) ?? first.split(',')[0].trim()
}

/**
 * Inicijali bez točke iz registara biomedicine ("AP", "Sally EM"): dva velika slova, ili tri bez samoglasnika. Tri velika slova sa
 * samoglasnikom mogu biti ime ("IVA"), pa ostaju jedno ime.
 */
const BARE_INITIALS = /^(?:\p{Lu}{2}|[^AEIOU\P{Lu}]{3})$/u

/** Inicijali imena: "Nicole B." daje "N. B.", "Jean-Paul" daje "J.-P.", "A.C." i "AC" daju "A. C.". */
export function initialsOf(full: string): string {
  // Dodatak iza zareza ("Krunoslav, ml.") nije ime: ostaje iza inicijala.
  const [given, ...suffix] = full.split(/\s*,\s*/)
  const out: string[] = []
  for (const token of given.split(/\s+/).filter(Boolean)) {
    if (/^(?:\p{Lu}\.)+$/u.test(token)) { out.push(...token.match(/\p{Lu}\./gu)!); continue }
    if (BARE_INITIALS.test(token)) { out.push(...[...token].map((letter) => `${letter}.`)); continue }
    if (/^\p{Ll}/u.test(token) && PARTICLE.test(token)) { out.push(token); continue }
    out.push(token.split('-').filter(Boolean).map((part) => `${part[0].toUpperCase()}.`).join('-'))
  }
  return [out.join(' '), ...suffix.filter(Boolean)].join(', ')
}
