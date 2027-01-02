// Pomocnici za normalizaciju metapodataka. Ciste funkcije.
import { trimDoi } from '../../academic/doi'
import { foldName, joinHyphens } from '../../academic/name-fold'
import { sentenceCaseTitle } from '../../manuscript/reference-format-title'
import type { ProviderId, SourceAuthor, SourceCandidate, SourceType } from './types'

export function cleanDoi(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const m = /(10\.\d{4,9}\/[^\s"<>]+)/i.exec(raw.trim())
  if (!m) return null
  return trimDoi(m[1]).toLowerCase()
}

export function parseYear(raw: unknown): number | null {
  const m = /\b(1[5-9]\d{2}|20\d{2})\b/.exec(String(raw ?? ''))
  return m ? Number(m[1]) : null
}

export function stripTags(raw: string): string {
  return raw.replace(/<[^>]*>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim()
}

/** Prezimenske čestice (de Vreese, van der Berg, von Beyme, di Maggio, da Silva, le Bon). */
const PARTICLES = new Set(['de', 'del', 'della', 'der', 'den', 'des', 'di', 'da', 'das', 'do', 'dos', 'du', 'la', 'le', 'van', 'von', 'ter', 'ten', 'zu'])
const isParticle = (token: string) => PARTICLES.has(token.toLowerCase())
/** Samo inicijali s točkom ("G.", "J. K.", "J.-K."): to nije prezime. */
export function isInitials(text: string): boolean {
  return /^(?:\p{Lu}\.[\s-]?)+$/u.test(text.trim())
}

/** Naziv tijela pocinje ustanovom ("Agencija za ...", "Državni zavod ...", "Ministère de ..."). Vlastita imena (Vlada) samo uz odrednicu. */
const CORPORATE_START = /^(?:državn[iaoe]|europsk[aieo]|european|hrvatsk[aieo]|narodn[aeio]|vlada (?:republike|rh)|republika|središnj[aieo]|nacionaln[aieo]|national|vrhovni|ustavni|ured|office|direction|directorate|council of|bureau (?:of|for)|central bureau|croatian (?:bureau|parliament|government|national)|world (?:bank|health|trade)|(?:deutsche|central) bank|united nations|ujedinjeni narodi|banque|banca|banco|haut|centre national|real academia)(?=\s|$)/iu
/** Rijeci koje imenuju ustanovu gdje god stoje, na hrvatskom i stranim jezicima (nisu prezimena). */
const CORPORATE_WORD = /(?<!\p{L})(?:agencija|agency|agence|agentur|akademija|academy|acad[eé]mi[ea]|accademia|ministarstvo|minist[eè]re|ministry|ministerio|ministero|(?:bundes)?ministerium|bundesamt|zavod|institut[eo]?|istituto|sveučilište|veleučilište|universit(?:y|é|à|ät|at|ies)|universidade?|fakultet|faculty|department|vijeće|council|conseil|commission|commissariat|kommission|komisija|comit[eé]|d[eé]l[eé]gation|assembl[eé]e|parliament|parlement|organi[sz]a(?:cija|tion)|udruga|udruženje|društvo|savez|zaklada|foundation|fondation|stiftung|association|committee|nations|banka|gmbh|ltd|inc)(?!\p{L})/iu
/** Naziv tijela zavrsava ustanovom ("Reuters Center"). "Bank" i "Press" su i prezimena, pa vrijede tek od treće riječi. */
const CORPORATE_END = /\s(?:union|cent(?:er|re)|group|company|office|journal|international)$|\s\S+\s(?:bank|press)$/iu

/** Mala rijec koja u imenu osobe ne postoji ("Vijeće za ...", "Council of ...", "Conseil pour ..."). */
const FUNCTION_WORDS = new Set(['za', 'of', 'for', 'the', 'à', 'aux', 'pour', 'für'])
/** Male rijeci koje u imenu osobe postoje, a nisu čestice iz PARTICLES. */
const PERSON_LOWER = new Set(['and', 'und', 'bin', 'ibn', 'ben', 'bint', 'het', 'zur', 'zum', 'vom', 'auf', 'dalla', 'dello', 'delle', 'dal', 'degli', 'dei', 'junior', 'senior', 'mlađi', 'stariji', 'dit', 'sur'])

/**
 * Oblik naziva koji ime osobe nema: veznik ustanove ("za", "of", "à") ili barem dvije obicne male rijeci uz česticu
 * ("Comité ... de la langue française"). Čestice same ("Oscar de la Renta", "Ludwig van der Berg") nisu znak ustanove.
 */
function hasCorporateShape(name: string): boolean {
  const words = name.split(' ')
  if (words.length < 3 || !/^\p{Lu}/u.test(words[0])) return false
  const lower = words.slice(1).filter((w) => /^\p{Ll}[\p{L}'’-]*$/u.test(w))
  if (lower.some((w) => FUNCTION_WORDS.has(w))) return true
  const content = lower.filter((w) => w.length >= 3 && !PARTICLES.has(w) && !PERSON_LOWER.has(w))
  return content.length >= 2 && lower.some((w) => PARTICLES.has(w))
}

/** Grad ili općina kao izdavač ("Grad Rijeka"). Prezime "Grad" uz inicijal ili iza imena ("Franc Grad") nije ustanova. */
const TOWN = /^(?:grad|općina|županija)\s\p{Lu}\p{Ll}{2,}/iu
/** "Novi list", "Večernji list": malo slovo na kraju razlikuje novine od prezimena ("Friedrich List"). */
const PAPER = /\slist$/u
const TOWN_ONLY = /^(?:Grad|Općina|Županija)$/u
/** Mediji koje registar ili pisac navodi kao autora nepotpisane objave ("Glas Istre", "Dubrovnik Insider", "Radio Mrežnica"). */
const MEDIA = /^(?:glas|radio|televizija|portal)\s\p{Lu}|\s(?:insider|portal|news|press|express|tv)$/iu

/** Naziv ustanove ili tijela, ne osobe: ne smije se razdvojiti na ime i prezime ("podataka, Agencija za zaštitu osobnih"). */
export function isCorporateName(name: string): boolean {
  const text = name.replace(/\s+/g, ' ').trim()
  return !text.includes(',') && text.includes(' ') && (CORPORATE_START.test(text) || CORPORATE_WORD.test(text) || CORPORATE_END.test(text) || TOWN.test(text) || MEDIA.test(text) || PAPER.test(text) || hasCorporateShape(text))
}

/**
 * Cijeli naziv ustanove iz zapisa autora, ili null za osobu. Zarez u nazivu ne razdvaja ustanovu ("Ministarstvo znanosti,
 * obrazovanja i mladih"), a naziv koji je ranije razdvojen kao osoba ("de France, Délégation générale ... aux langues",
 * "podataka, Agencija za zaštitu osobnih") vraca se u izvorni redoslijed.
 */
export function institutionName(raw: string): string | null {
  const name = raw.replace(/\s+/g, ' ').trim()
  const at = name.indexOf(',')
  if (at < 0) return isCorporateName(name) ? name : null
  const head = name.slice(0, at).trim()
  const rest = name.slice(at + 1).trim()
  if (isCorporateName(head)) return name
  if (TOWN_ONLY.test(rest)) return `${rest} ${head}`
  const cutMidName = /^\p{Ll}/u.test(head) || /\s(?:za|of|for|u|the)$/u.test(rest)
  return cutMidName && isCorporateName(rest) ? `${rest} ${head}` : null
}

const UNIT = /(?<!\p{L})(?:odjel|odsjek|zavod|katedra|department|faculty|fakultet|school|institute?)(?!\p{L})/iu
const SCHOOL = /(?<!\p{L})(?:university|sveučilišt[ea]|veleučilišt[ea]|universit(?:y|é|à|ät|at))(?!\p{L})/iu
/**
 * Adresa ustanove ("Odjel za psihologiju, Hrvatsko katoličko sveučilište, Zagreb", "University of Kragujevac, Faculty of Law, Serbia"):
 * sastavnica i sveučilište u zasebnim dijelovima. Uz imenovane osobe to je njihova ustanova koju je registar upisao kao autora.
 */
export function isAffiliation(name: string): boolean {
  const parts = name.split(',').map((part) => part.trim()).filter(Boolean)
  return parts.length > 1 && parts.some((part, index) => UNIT.test(part) && parts.some((other, at) => at !== index && SCHOOL.test(other)))
}

/** Rijec od barem tri slova pisana samo velikim slovima, bez tocke (inicijali "J.K." nisu). */
const isCapsWord = (word: string): boolean => /^[\p{Lu}'’-]{3,}$/u.test(word) && (word.match(/\p{Lu}/gu)?.length ?? 0) >= 3
const calmWord = (word: string): string => (isParticle(word) ? word.toLowerCase() : word.toLowerCase().replace(/(^|['’-])(\p{Ll})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase()))

/**
 * Registar ponekad prezime vodi velikim slovima ("CHESLEY, PAULA", "MILANOVIĆ GLAVAN" uz ime "Ljubica"). Ustanova bez imena
 * ("OECD") i inicijali ostaju kakvi jesu.
 */
function calmCaps(author: SourceAuthor): SourceAuthor {
  if (!author.given) return author
  const family = author.family.split(' ')
  if (!family.some(isCapsWord) || !family.every((w) => isCapsWord(w) || w === w.toUpperCase())) return author
  const given = author.given.split(' ')
  // Velika slova oznacuju prezime: velika rijec na kraju inace obicno pisanog imena je dio prezimena.
  if (given.some((w) => /\p{Ll}/u.test(w))) while (given.length > 1 && isCapsWord(given[given.length - 1])) family.unshift(given.pop() as string)
  // Ime od dva slova uz prezime velikim slovima: "LI" je ime (suglasnik i samoglasnik), a "AP" i "LN" su inicijali.
  const shortName = (w: string) => /^[^AEIOU\P{Lu}][AEIOUY]$/u.test(w)
  const calm = (w: string) => (isCapsWord(w) || isParticle(w) ? calmWord(w) : w)
  return { family: family.map(calm).join(' '), given: given.map((w) => (isCapsWord(w) || shortName(w) ? calmWord(w) : w)).join(' ') }
}

const nameTokens = (a: SourceAuthor): string => foldName(`${a.family} ${a.given}`).split(/[^\p{L}]+/u).filter(Boolean).sort().join(' ')

/**
 * Osobna imena koja u Hrvatskoj praktički nisu prezimena (bez dijakritika). Služe samo kao dokaz da je registar ime stavio na
 * mjesto prezimena. Imena koja su i prezimena (Marin, Filip) ovdje namjerno ne stoje.
 */
const GIVEN_NAMES = new Set('ana anamarija andrea anita antonija barbara biljana bojana branka danijela dijana dragana dubravka dunja elena gabrijela gordana helena irena iva ivana ivona jasmina jasna jelena josipa karolina katarina klara kristina lana lea lidija ljiljana lucija maja manuela marija marijana marina marta martina matea melita mihaela mirjana mirela monika nada natalija natasa nevenka nikolina nina paula petra renata sandra sanja senka silvija slavica snjezana sonja stefanija suzana tajana tamara tanja tatjana tea tena tihana valentina vanja vedrana vesna vlasta zeljka zrinka ante bozidar darko davor denis dino domagoj drazen goran hrvoje igor ivica josip kresimir kristijan mario marko mislav mladen nenad neven nikola ranko robert sasa sinisa slaven stjepan tihomir tomislav vedran vjekoslav vladimir zeljko zlatko zoran zvonimir'.split(' '))
const isGivenName = (word: string): boolean => GIVEN_NAMES.has(foldName(word))
/** Prezime na -ić ili -ičić, -ović: jedini oblik koji je siguran bez drugog izvora. */
const isIcSurname = (name: string): boolean => /^\p{Lu}[\p{L}'-]*ić$/u.test(name)

/** Zapis u kojem je "prezime" osobno ime, a "ime" prezime na -ić ("Anita, Idžanović"): oba dokaza zajedno, inače ostaje kakav jest. */
export function swapGivenFamily(author: SourceAuthor): SourceAuthor {
  return isGivenName(author.family) && isIcSurname(author.given) ? { family: author.given, given: author.family } : author
}

const COMMON_CHINESE_SURNAMES = new Set('wang li zhang liu chen yang huang zhao wu zhou xu sun zhu lin guo'.split(' '))

/** Zašto ime autora treba provjeriti u izvoru, ili null. Ne ispravlja ništa: bez drugog izvora to bi bilo nagađanje. */
export function suspectAuthor(author: SourceAuthor): string | null {
  if (/[^\P{L}\p{Script=Latin}]/u.test(`${author.family}${author.given}`)) return 'ime nije zapisano latinicom'
  if (!author.given) return null
  const [lead, ...rest] = author.family.split(' ')
  if (rest.length && isGivenName(lead)) return `"${lead}" je možda dio imena, a ne prezimena`
  if (!rest.length && isGivenName(lead) && !isInitials(author.given)) return 'ime i prezime možda su zamijenjeni'
  if (COMMON_CHINESE_SURNAMES.has(foldName(author.given)) && !COMMON_CHINESE_SURNAMES.has(foldName(author.family))) return 'ime i prezime možda su zamijenjeni'
  return null
}

/**
 * Isti autor razdvojen na dva nacina: registar koji daje samo prikazano ime ("Ivana Erceg Ćurić") pogadja da je prezime zadnja rijec,
 * a drugi izvor izrijekom navodi "Erceg Ćurić, Ivana". Kad su rijeci imena iste, vrijedi dulje prezime uz navedeno ime.
 */
export function reconcileAuthors(authors: SourceAuthor[], other: readonly SourceAuthor[]): SourceAuthor[] {
  if (!other.length) return authors
  // Dulje prezime koje počinje osobnim imenom ("Marija Bašić, Ana") nije dvostruko prezime, nego krivo razdvojeno "Ana Marija Bašić".
  const splitsGiven = (longer: SourceAuthor, shorter: SourceAuthor): boolean => longer.family.split(' ').length > shorter.family.split(' ').length && isGivenName(longer.family.split(' ')[0]) && nameTokens(longer) === nameTokens(shorter)
  return authors.map((a) => other.find((o) => o.given && o.family.split(' ').length > a.family.split(' ').length && nameTokens(o) === nameTokens(a) && !splitsGiven(o, a))
    ?? other.find((o) => o.given && splitsGiven(a, o)) ?? a)
}

/**
 * Prezime i ime iz registra s česticama u prezimenu: čestice na kraju imena ("Claes H. de") idu
 * ispred prezimena, a zamijenjeni podaci (prezime su samo inicijali) se vraćaju na mjesto.
 */
export function normalizeAuthor(author: SourceAuthor): SourceAuthor {
  let family = author.family.replace(/\s+/g, ' ').trim()
  let given = author.given.replace(/\s+/g, ' ').trim()
  // Registar zna upisati točku ili crticu umjesto imena osobe s jednim imenom ("Sutrisno, .").
  if (!/\p{L}/u.test(given)) given = ''
  // Crtica u imenu osobe je obična spojnica ("Živčić–Bećirević" i "Đapić – Kolak" iz OpenAlexa); naziv ustanove se ne dira.
  if (given) { family = joinHyphens(family); given = joinHyphens(given) }
  const institution = given ? institutionName(`${family}, ${given}`) : null
  if (institution) return { family: institution, given: '' }
  if (isInitials(family) && given && !isInitials(given)) {
    const swapped = splitName(given)
    return { family: swapped.family, given: [swapped.given, family].filter(Boolean).join(' ') }
  }
  const tokens = given ? given.split(' ') : []
  const moved: string[] = []
  // Samo mala slova: "de" na kraju imena je čestica, "De" bi moglo biti dio imena.
  while (tokens.length > 1 && /^\p{Ll}/u.test(tokens[tokens.length - 1]) && isParticle(tokens[tokens.length - 1])) moved.unshift(tokens.pop() as string)
  if (moved.length) { family = `${moved.join(' ')} ${family}`; given = tokens.join(' ') }
  return swapGivenFamily(calmCaps({ family, given }))
}

const JUNIOR = /^([^,]+),\s*((?:ml|st|jr|sr)\.?)\s+(\p{Lu}[^,]*)$/iu

/**
 * Autor iz prikazanog imena registra i imena kako stoji na radu. Prikazano ime spaja sve radove osobe, pa zna izgubiti drugo prezime
 * ("Iva Černja" za "Iva Černja Rajter") ili dodatak ("ml. Matešić Krunoslav" za "Krunoslav, ml. Matešić"): tada vrijedi ime s rada.
 */
export function authorFromNames(shown: string, printed: string | null | undefined): SourceAuthor {
  const author = splitName(shown)
  const raw = (printed ?? '').replace(/\s+/g, ' ').trim()
  if (!raw || !author.given) return author
  if (JUNIOR.test(raw)) return splitName(raw)
  const at = foldName(raw).indexOf(foldName(`${author.given} ${author.family} `))
  const rest = at === 0 ? raw.slice(`${author.given} ${author.family} `.length) : ''
  return /^\p{Lu}[\p{L}'’-]+$/u.test(rest) ? { ...author, family: `${author.family} ${rest}` } : author
}

/** "Ivan Horvat" -> {family: Horvat, given: Ivan}; "Horvat, Ivan" -> isto; "Claes H. de Vreese" -> {family: "de Vreese"}. */
export function splitName(full: string): SourceAuthor {
  const name = full.replace(/\s+/g, ' ').trim()
  const institution = institutionName(name)
  if (institution) return { family: institution, given: '' }
  // "Krunoslav, ml. Matešić": zarez stoji uz dodatak imenu, a ne iza prezimena.
  const junior = JUNIOR.exec(name)
  if (junior) return normalizeAuthor({ family: junior[3].trim(), given: `${junior[1].trim()}, ${junior[2]}` })
  if (name.includes(',')) {
    const [family, ...rest] = name.split(',')
    return normalizeAuthor({ family: family.trim(), given: rest.join(',').trim() })
  }
  const parts = name.split(' ')
  if (parts.length === 1) return { family: parts[0], given: '' }
  let start = parts.length - 1
  // Čestice ispred prezimena, ali ne prva riječ (ona je ime: "Van Morrison" ostaje Morrison).
  while (start > 1 && isParticle(parts[start - 1])) start -= 1
  return { family: parts.slice(start).join(' '), given: parts.slice(0, start).join(' ') }
}

export function normalizeLanguage(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null
  const v = raw.trim().toLowerCase()
  // OpenAlex hrvatske radove cesto oznacava kao srpskohrvatske (sh/hbs); za filtar jezika to je hrvatski.
  if (v === 'hrv' || v === 'hr' || v.startsWith('hr-') || v === 'sh' || v === 'hbs' || v === 'scr') return 'hr'
  if (v === 'eng' || v === 'en' || v.startsWith('en-')) return 'en'
  return v.length === 3 || v.length === 2 ? v.slice(0, 2) : v
}

/** Domaći repozitoriji, Hrčak i ostali izvori na .hr. */
const onCroatianHost = (url: string | null | undefined): boolean => { try { return /\.hr$/i.test(new URL(url ?? '').hostname) } catch { return false } }

/**
 * Prepoznavanje jezika iz teksta miješa hrvatski sa srpskim i bosanskim, pa je diplomski rad iz domaćeg repozitorija vođen kao "sr"
 * ispadao na filtru jezika. Na hrvatskoj domeni takva oznaka znači hrvatski; izvor s druge domene zadržava svoju.
 */
export function languageOf(language: string | null | undefined, urls: ReadonlyArray<string | null | undefined>): string | null {
  return (language === 'sr' || language === 'bs') && urls.some(onCroatianHost) ? 'hr' : language ?? null
}

export function makeId(doi: string | null, provider: ProviderId, nativeId: string): string {
  return doi ? `doi:${doi}` : `${provider}:${nativeId}`
}

/** Redni broj poglavlja ispred naslova ("10. Otoci i mostovi") nije dio naslova; "10. travnja" i "20. stoljeće" jesu. */
export const withoutChapterNumber = (title: string): string => title.replace(/^\s*\d{1,2}\.\s+(?=\p{Lu})/u, '')

export function baseCandidate(provider: ProviderId, nativeId: string, now: Date, fields: Partial<SourceCandidate> & { title: string }): SourceCandidate {
  const doi = fields.doi ?? null
  return {
    id: makeId(doi, provider, nativeId),
    title: (fields.type === 'chapter' ? withoutChapterNumber(fields.title) : fields.title).replace(/\s+/g, ' ').trim(),
    authors: (fields.authors ?? []).map(normalizeAuthor).filter((author) => author.family),
    year: fields.year ?? null,
    ...(fields.onlineYear ? { onlineYear: true } : {}),
    venue: fields.venue ?? null,
    type: fields.type ?? 'other',
    doi,
    url: fields.url ?? null,
    oaPdfUrl: fields.oaPdfUrl ?? null,
    ...(fields.openAccess ? { openAccess: true } : {}),
    abstract: fields.abstract ?? null,
    // Neobavezno polje: samo kad je registar dao prvu stranicu (stari kandidati i ostali konektori bez njega).
    ...(fields.firstPage ? { firstPage: fields.firstPage } : {}),
    ...(fields.volume ? { volume: fields.volume } : {}),
    ...(fields.issue ? { issue: fields.issue } : {}),
    ...(fields.pages ? { pages: fields.pages } : {}),
    ...(fields.place ? { place: fields.place } : {}),
    ...(fields.publisher ? { publisher: fields.publisher } : {}),
    language: languageOf(fields.language, [fields.url, fields.oaPdfUrl]),
    citedBy: fields.citedBy ?? null,
    provider: [provider],
    peerReviewed: fields.peerReviewed ?? false,
    retrievedAt: now.toISOString(),
  }
}

export function isHttpUrl(value: unknown): value is string {
  return typeof value === 'string' && /^https?:\/\//i.test(value)
}

/** Ciscenje upita za API-je bez booleovih operatora. */
export function plainQuery(query: string): string {
  return query.replace(/\b(AND|OR|NOT)\b/g, ' ').replace(/[*"()]/g, ' ').replace(/\s+/g, ' ').trim()
}

export const PEER_TYPES: ReadonlySet<SourceType> = new Set(['article', 'conference'])

/**
 * Prva stranica iz zapisa stranica u metapodacima (Crossref `page` "338-355", OpenAlex `biblio.first_page`,
 * "338–355", "e1234"); null kad nije jasna. FPZG pravilo stranice iz sažetka članka (source-context.ts).
 */
export function firstPageOf(pages: string | null | undefined): string | null {
  const first = String(pages ?? '').trim().split(/\s*[-–]\s*/)[0]
  // Sest i vise znamenki je broj clanka ("230704", "101493"), nikad stranica.
  return /^[A-Za-z]?\d{1,5}$/.test(first) ? first : null
}

/**
 * Prva stranica iz zapisa registra (prva i zadnja): broj clanka izdanja bez paginacije nije stranica, pa se ne smije citirati kao
 * "prva str.". Broj clanka je e-oznaka ("e1234"), isti broj kao prva i zadnja stranica ("230704", "230704") ili cetveroznamenkast
 * broj bez zadnje stranice.
 */
export function registryFirstPage(first: string | null | undefined, last: string | null | undefined): string | null {
  const page = firstPageOf(first)
  if (!page || /^e/i.test(page)) return null
  const end = String(last ?? '').trim()
  if (end ? end === page : /\d{4,}$/.test(page)) return null
  return page
}

const PAGE = /^[A-Za-z]{0,3}\d{1,9}[A-Z]{0,2}$/
/** Raspon stranica članka za popis literature ("171-191", s oznakom dijela "9WL-12WL"), ili broj članka kad paginacije nema ("1562980"); null kad podatka nema. */
export function registryPages(first: string | null | undefined, last: string | null | undefined): string | null {
  const from = String(first ?? '').trim()
  const to = String(last ?? '').trim()
  if (!PAGE.test(from)) return null
  return PAGE.test(to) && to !== from ? `${from}-${to}` : from
}

/** Svezak ili broj bez riječi koju registar zna ostaviti u polju ("Volume 11", "Vol. 11", "No. 2", "Suplement 1" ostaje); prazno je undefined. */
export function registryVolume(raw: string | null | undefined): string | undefined {
  return (raw ?? '').replace(/\s+/g, ' ').trim().replace(/^(?:volume|vol\.?|issue|no\.?|number|god\.?|sv\.?|br\.?)\s*(?=\d)/i, '') || undefined
}

/**
 * Izdavač iz naziva koji OpenAlex daje zbirci e-knjiga ("Routledge eBooks", "Springer eBooks"): to je izdavač, a ne naslov knjige.
 * Naziv bez tog dodatka vraća se nepromijenjen.
 */
export const ebookPublisher = (name: string): string => name.replace(/\s+eBooks$/i, '')
export const isEbookCollection = (name: string | null | undefined): boolean => /\beBooks$/i.test((name ?? '').trim())

/** Naziv ustanove pisan velikim slovima ("FAKULTET STROJARSTVA I BRODOGRADNJE, SVEUČILIŠTE U ZAGREBU") u običnom obliku. */
export const calmCapsText = (text: string): string => sentenceCaseTitle(text.replace(/\s+/g, ' ').trim())

/**
 * Autori zapisa koji zna samo prikazano ime, usklađeni sa zapisom istog DOI-ja koji prezime navodi zasebno: isti autor na istom mjestu
 * dobiva puno prezime ("Černja" i "Černja Rajter", "Fuster" i "González Fuster"). Drugi broj autora ili drugo ime ne mijenja ništa.
 */
export function alignAuthors(authors: SourceAuthor[], stated: readonly SourceAuthor[]): SourceAuthor[] {
  const base = reconcileAuthors(authors, stated)
  if (base.length !== stated.length) return base
  return base.map((author, i) => {
    const other = stated[i]
    const [own, full] = [foldName(author.family), foldName(other.family)]
    return other.given && full !== own && ` ${full.replace(/-/g, ' ')} `.includes(` ${own.replace(/-/g, ' ')} `) && foldName(author.given)[0] === foldName(other.given)[0] ? other : author
  })
}
