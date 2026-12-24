// Izvori u uputi modelu: stalni id, ključ autor-godina, porijeklo koje je istinito i dokazi
// (izvadak sažetka, odlomci punog teksta) umjesto samih naslova. Čisto i determinističko.
//
// Proračun: `budget` (ContextLimits.sourcesChars) pokriva retke izvora bez odlomaka i sve
// izvatke sažetaka. Izvori s odlomcima uvijek se prikazuju s odlomcima jer njihov broj već
// određuju evidenceTop i evidenceExtra (redoslijed rezanja u index.ts ostaje isti).
//
// RP1 (katedra-pkg pisanje_dokazi.md §2.1, fpzg-diplomski stranice-i-izvori.md §2): izvor kojem u uputi
// nije ostao ni sažetak ni odlomak dobiva jedan kratak redak i ide na kraj (buildSourceParts ga vraća
// odvojeno, da proračun može njega rezati prvog); klasa A do X stoji u retku samo kad je dokazana; za FPZG
// tvrdnja iz sažetka članka citira prvu stranicu članka kad je poznata iz metapodataka, inače marker.
import { citationKeyTag } from '../../manuscript/citation-keys'
import { citationKeyOf, isAuthorlessLegal, isJudgment, legalFootnoteExample, legalInTextExample } from '../../academic/legal-source'
import { MARKERS } from '../../academic/markers'
import { cleanAbstract } from '../../academic/source-names'
import type { SectionRole } from '../../academic/section-roles'
import { carriesFormula } from '../../evidence/passages'
import { rankPassages } from '../../evidence/rank'
import { tokenize } from '../../evidence/text'
import { sourceEvidenceLevel, type EvidenceLevel } from '../../academic/evidence-coverage'
import type { EvidenceSnapshot } from '../../manuscript/ai-task-contract'
import type { ManuscriptSourceV1 } from '../../manuscript/types'
import { sectionLabel } from '../sources/html-text'
import { firstPageOf } from '../sources/normalize'
import { sourceQualityClass, type QualityClass } from '../sources/screen'
import { ABSTRACT_NOT_SHOWN, FULL_TEXT_LABEL, METADATA_ONLY, NOT_IN_LIST, PASSAGES_NOT_SHOWN, PROVENANCE_LABEL, sourceProvenance } from '../../manuscript/source-provenance'
import { clip, clipAtWord } from './budget'
import type { PageLocatorPolicy } from '../../academic/page-locator'
import { fenceData } from './fence'

export { firstPageOf } from '../sources/normalize'
// Imena autora i čisti sažetak žive u neutralnom modulu (preglednik ih treba za pokrivenost dokazima).
export { authorKey, cleanAbstract, familyNames } from '../../academic/source-names'
export { citationKeyOf } from '../../academic/legal-source'
export { ABSTRACT_NOT_SHOWN, FULL_TEXT_LABEL, METADATA_ONLY, NOT_IN_LIST, PASSAGES_NOT_SHOWN, PROVENANCE_LABEL, sourceProvenance, type SourceProvenance } from '../../manuscript/source-provenance'

/** Izvadak sažetka: dulji za prve izvore, kraći kad ne stane. Rez je na granici riječi, nikad usred riječi. */
export const ABSTRACT_EXCERPT_CHARS = 600
const ABSTRACT_SHORT_CHARS = 280
/** Provjera citata: cijeli sažetak kad u proračunu ostane mjesta. */
const CITED_ABSTRACT_CHARS = 3000
/** Sažetak do ovoliko iznad granice prikazuje se cijel: bolje 20% duži izvadak nego izgubljena zadnja rečenica. */
export const ABSTRACT_GRACE = 1.2

/** Rečenica koja nosi nalaz ili zaključak: oznaka strukturiranog sažetka ("Findings ...") ili glagol nalaza (hr, en, fr). */
const FINDING_SENTENCE = /^(?:findings?|results?|conclusions?|rezultati|nalazi|zaključ(?:ak|ci)|résultats|conclusion)(?=[\s:.])|(?<!\p{L})(?:(?:findings?|results?|analysis|study|data|we|authors?)\s+(?:\p{L}+\s+){0,3}?(?:indicates?|shows?|showed|suggests?|reveals?|revealed|demonstrates?|confirms?|confirmed|finds?|found|conclude[sd]?)|(?:rezultati|nalazi|analiza|istraživanje|podaci|rad)\s+(?:\p{L}+\s+){0,3}?(?:pokazuj[eu]|pokazal[aoi]|pokazao|upućuj[eu]|potvrđuj[eu]|potvrdil[aoi]|otkrivaj[u]?|sugerira(?:ju)?)|(?:utvrđeno|pokazalo se|zaključeno|zaključuje se)|(?:résultats|étude|analyse)\s+(?:\p{L}+\s+){0,3}?(?:montre(?:nt)?|révèle(?:nt)?|indique(?:nt)?|suggère(?:nt)?)|statistički\s+značaj\p{L}*|značaj\p{L}*\s+(?:\p{L}+\s+)?(?:predikt|povezan|razlik|korelac|doprin)\p{L}*|significant(?:ly)?\s+(?:\p{L}+\s+)?(?:predict|associat|correlat|relat|differ|effect)\p{L}*)(?!\p{L})/iu
/** Nalaz da veze ili učinka nema: mijenja smisao rada, pa u izvadak ide prije ostalih nalaza (test engina 2026-12-22, prokrastinacija kao prediktor). */
const NULL_FINDING = /(?<!\p{L})(?:nije|nisu|nema|not|no)\s+(?:\p{L}+\s+){0,3}?(?:značaj|significant|predikt|predict|povezan|associat|correlat)\p{L}*/iu
/** Cilj rada: bez njega nalaz nema na što se odnosi. */
const PURPOSE_SENTENCE = /(?<!\p{L})(?:purpose|aims?|objective|cilj|svrha|objectif)(?!\p{L})/iu

/**
 * Izvadak sažetka: cijel ako je tek malo iznad granice. Dulji sažetak s prepoznatim nalazom daje nalaze i zaključak, zatim cilj, a
 * uvodne rečenice tek ako ostane mjesta (test engina out10: rez od početka je završio prije nalaza). Izostavljeno stoji kao "…",
 * a rečenice su doslovne i u izvornom redoslijedu. Bez prepoznatog nalaza: rez na kraju rečenice ili riječi.
 */
export function abstractExcerpt(text: string, max: number): string {
  if (text.length <= Math.round(max * ABSTRACT_GRACE)) return text
  const sentences = text.split(/(?<=[.!?])\s+(?=[\p{Lu}\d("„«])/u)
  const isFinding = (sentence: string) => FINDING_SENTENCE.test(sentence) || NULL_FINDING.test(sentence)
  const first = sentences.findIndex(isFinding)
  if (first < 0) return clipAtWord(text, max)
  const join = (picked: ReadonlySet<number>): string => {
    let out = ''
    let last = -1
    for (const index of [...picked].sort((a, b) => a - b)) {
      out += `${index > last + 1 ? `${out ? ' ' : ''}… ` : out ? ' ' : ''}${sentences[index]}`
      last = index
    }
    return last < sentences.length - 1 ? `${out} …` : out
  }
  const rank = (index: number) => (NULL_FINDING.test(sentences[index]) ? -1 : isFinding(sentences[index]) ? 0 : PURPOSE_SENTENCE.test(sentences[index]) ? 1 : index > first ? 2 : 3)
  const picked = new Set<number>()
  for (const index of sentences.map((_, i) => i).sort((a, b) => rank(a) - rank(b) || a - b)) {
    picked.add(index)
    if (join(picked).length > max) picked.delete(index)
  }
  // Nalaz dulji od cijelog izvatka: počinje njime i reže se na riječi.
  return [...picked].some((index) => rank(index) <= 0) ? join(picked) : `… ${clipAtWord(sentences.slice(first).join(' '), max - 2)}`
}
const PASSAGE_QUOTE_CHARS = 700
const TITLE_CHARS = 220
const VENUE_CHARS = 120
const LOCATOR_CHARS = 120
/** Naslov u kratkom retku izvora bez građe. */
const COMPACT_TITLE_CHARS = 80

/** Značenje klase u retku izvora (source_semantics QUALITY_TAXONOMY). */
export const QUALITY_LABEL: Readonly<Record<QualityClass, string>> = {
  A: 'klasa A: primarni ili službeni izvor',
  B: 'klasa B: akademski sekundarni izvor',
  C: 'klasa C: institucijski izvještaj',
  D: 'klasa D: kontekstualni ili novinarski izvor',
  E: 'klasa E: servis za pronalaženje, nije izvor',
  X: 'klasa X: nedopušten izvor',
}

const TYPE_LABEL: Readonly<Record<string, string>> = {
  article: 'članak',
  preprint: 'preprint',
  book: 'knjiga',
  chapter: 'poglavlje u knjizi',
  conference: 'konferencijski rad',
  report: 'izvještaj',
  thesis: 'ocjenski rad',
  legal: 'pravni izvor',
  dataset: 'skup podataka',
}

function locatorOf(urlOrDoi: string | undefined): string | null {
  const value = urlOrDoi?.trim()
  if (!value) return null
  const doi = value.match(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)(10\.\S+)$/i)?.[1] ?? (/^10\.\d{4,9}\/\S+$/.test(value) ? value : null)
  return clip(doi ? `doi:${doi}` : value, LOCATOR_CHARS)
}

/**
 * Oznaka lokatora pravnog izvora bez autora u retku izvora (glas_fpzg.md §3, pisanje.md §2): ključ je kratica, lokator
 * članak. sourceRules prepoznaje blok s takvim izvorom po LEGAL_LOCATOR_TAG i dodaje pravilo za pravne izvore.
 */
export const LEGAL_LOCATOR_TAG = 'lokator: članak'
/** Sudska odluka se citira po točki; sourceRules po ovoj oznaci dodaje pravilo za presude. */
export const JUDGMENT_LOCATOR_TAG = 'lokator: točka presude'
/** Oznake odlomka sudske odluke koji nije ocjena suda. */
export const SEPARATE_OPINION_TAG = 'izdvojeno mišljenje, nije stajalište suda'
export const PARTY_TAG = 'navodi stranke, nije stajalište suda'
function legalTag(source: ManuscriptSourceV1, footnotes = false): string[] {
  if (!isAuthorlessLegal(source)) return []
  const example = footnotes ? legalFootnoteExample(source) : legalInTextExample(source)
  return [`${isJudgment(source) ? JUDGMENT_LOCATOR_TAG : LEGAL_LOCATOR_TAG}${example ? `, npr. ${example}` : ''}`]
}

/** Odlomak obične web stranice: stranice (str.) nema i ne može se provjeriti; sourceRules po ovoj oznaci dodaje pravilo. */
export const WEB_LOCATOR_TAG = 'web stranica'

/**
 * Lokator uz odlomak. Redni broj odlomka (`passage`) se ne prikazuje: to je položaj u Katedri, a ne oznaka u izvoru, pa bi
 * "odl. 374" u radu izgledao kao točan navod. Bez pouzdanog lokatora stoji oznaka za provjeru.
 */
function pageOf(passage: EvidenceSnapshot, source: ManuscriptSourceV1 | null, pages: PageLocatorPolicy = 'svaki'): string {
  if (passage.webSection !== undefined && passage.pageLabel === null && !(source && isJudgment(source))) {
    const section = passage.webSection ? sectionLabel(passage.webSection) : null
    // Propis na web stranici: lokator je i dalje članak, iz naslova odjeljka kad ga nosi.
    if (source?.type === 'legal') {
      const article = /^(?:članak|article|art\.)\s*(\d+(?:\.?\s?[a-z])?)(?![\p{L}\d])/iu.exec(section ?? '')?.[1]
      return article ? `čl. ${article}` : `bez oznake članka, ${MARKERS.checkArticle}`
    }
    return `${WEB_LOCATOR_TAG}${section ? `, odjeljak „${section}“` : ' bez odjeljka'}`
  }
  // Službeni tekst propisa: lokator je članak (stavak je na početku teksta odlomka), nikad stranica.
  if (passage.pageKind === 'article' && passage.pageLabel) return `čl. ${passage.pageLabel}`
  // Izdvojeno mišljenje i navodi stranke nisu stajalište suda: oznaka stoji uz lokator.
  if (source && isJudgment(source) && passage.part === 'izdvojeno') return SEPARATE_OPINION_TAG
  if (source && isJudgment(source) && passage.part === 'stranke' && passage.points) return `${PARTY_TAG}, t. ${passage.points.replace('-', ' do ')}`
  if (source && isJudgment(source)) return passage.points ? `t. ${passage.points.replace('-', ' do ')}` : 'broj točke nepoznat'
  // Stil bez stranice uz parafrazu: lokator ostaje u građi za provjeru, ali bez oznake koju bi model prepisao u citat.
  if (pages === 'navod' && source?.type !== 'legal') {
    if (passage.pageLabel === null || passage.pageKind === 'none') return 'bez paginacije'
    if (passage.pageKind === 'physical') return `str. ${passage.pageLabel} fizička, nije tiskana oznaka`
  }
  if (passage.pageLabel === null || passage.pageKind === 'none') return source?.type === 'legal' ? `bez oznake članka, ${MARKERS.checkArticle}` : `bez paginacije, ${MARKERS.checkPage}`
  if (passage.pageKind === 'physical') return `str. ${passage.pageLabel} fizička, ${MARKERS.checkPage}`
  return `str. ${passage.pageLabel}`
}

/** Pojmovi uloge dijela: teorija traži pojmove i pristupe, analiza podatke i slučaj. */
const ROLE_TERMS: Partial<Record<SectionRole, string>> = {
  teorija: 'teorija teorijski pojam koncept definicija pristup okvir ideologija stil perspektiva theory theoretical concept conceptual definition approach framework ideology style perspective',
  pregled_literature: 'teorija pristup istraživanje pregled literatura perspektiva theory approach research review literature perspective',
  metodologija: 'metoda analiza sadržaja uzorak kodiranje podaci method content analysis sample coding data measurement',
  analiza: 'analiza podaci slučaj empirijski izbori kampanja rezultati nalazi analysis data case empirical election campaign results findings evidence',
  rezultati: 'rezultati nalazi podaci analiza empirijski results findings data analysis empirical',
  rasprava: 'rasprava usporedba nalazi implikacije discussion comparison findings implications',
}

export interface SourceFocus {
  /** Naslov aktivnog dijela. */
  title?: string
  /** Plan za ovaj dio i tema rada. */
  text?: string
  role?: SectionRole | null
  /**
   * Izvori koje plan dodjeljuje ovom dijelu (id izvora ili ključ "I3"), redom plana: prikazuju se prvi i uvijek
   * (redak izvora izvan proračuna, izvadak sažetka prvi), pa proračun ne može izbaciti izvor koji dio mora koristiti.
   */
  planned?: readonly string[]
}

/** Najviše planiranih izvora po dijelu koji idu izvan proračuna (plan potpoglavlja ih ima nekoliko). */
export const PLANNED_SOURCES_MAX = 12

interface Entry {
  key: string
  index: number
  source: ManuscriptSourceV1 | null
  passages: EvidenceSnapshot[]
  abstract: string
  /** Izvor ima sažetak ili puni tekst i kad ovdje nije prikazan (način compact ga izostavlja). */
  grade: EvidenceLevel
  score: number
  quality: QualityClass | null
  /** Prva stranica članka iz metapodataka, samo kad vrijedi FPZG pravilo stranice iz sažetka. */
  firstPage: string | null
  /** Ključ po Pravilima navođenja FPZG-a: od trećeg autora "i dr". */
  fpzg?: boolean
}

function qualityOf(source: ManuscriptSourceV1): QualityClass | null {
  return sourceQualityClass({ title: source.title, authors: source.authors, urls: [source.urlOrDoi], type: source.type, verified: source.verified })
}

/** Oznaka građe izvora čiji izvadak nije prikazan: prema podacima izvora, ne prema proračunu (isti rječnik u planu, pisanju i provjeri citata). */
function gradeTag(entry: Entry): string {
  return entry.grade === 'odlomci' ? PASSAGES_NOT_SHOWN : entry.grade === 'sazetak' ? ABSTRACT_NOT_SHOWN : METADATA_ONLY
}

function compactLine(entry: Entry, footnotes = false, numeric = false): string {
  const source = entry.source as ManuscriptSourceV1
  const author = citationKeyOf(source, entry.fpzg) ?? 'autor nepoznat'
  const year = source.year?.trim() || 'godina nepoznata'
  return [
    `[${entry.key}] ${author} (${year})`,
    ...(numeric ? [`ključ za citat: ${citationKeyTag(source)}`] : []),
    clip(cleanAbstract(source.title) || 'naslov nepoznat', COMPACT_TITLE_CHARS),
    ...legalTag(source, footnotes),
    // Ocjenski rad je dopušten izvor, ali se citira kao takav: vrsta ostaje vidljiva i u kratkom retku.
    ...(source.type === 'thesis' ? [TYPE_LABEL.thesis] : []),
    ...(entry.quality ? [QUALITY_LABEL[entry.quality]] : []),
    gradeTag(entry),
  ].join(' | ')
}

function headOf(entry: Entry, fullText: boolean, withFirstPage = false, footnotes = false, numeric = false): string {
  if (!entry.source) {
    return `[${entry.key}] (bez metapodataka; odlomci iz datoteke src:${entry.passages[0]?.sourceId ?? ''}) | ${NOT_IN_LIST} | ${FULL_TEXT_LABEL}`
  }
  const source = entry.source
  const author = citationKeyOf(source, entry.fpzg) ?? 'autor nepoznat'
  const year = source.year?.trim() || 'godina nepoznata'
  const parts = [
    `[${entry.key}] ${author} (${year})`,
    ...(numeric ? [`ključ za citat: ${citationKeyTag(source)}`] : []),
    clip(cleanAbstract(source.title) || 'naslov nepoznat', TITLE_CHARS),
    ...(cleanAbstract(source.venue) ? [clip(cleanAbstract(source.venue), VENUE_CHARS)] : []),
    ...(source.type && TYPE_LABEL[source.type] ? [TYPE_LABEL[source.type]] : []),
    ...legalTag(source, footnotes),
    ...(locatorOf(source.urlOrDoi) ? [locatorOf(source.urlOrDoi) as string] : []),
    ...(withFirstPage && entry.firstPage ? [`${FIRST_PAGE_TAG.slice(2)}${entry.firstPage}`] : []),
    ...(entry.quality ? [QUALITY_LABEL[entry.quality]] : []),
    [PROVENANCE_LABEL[sourceProvenance(source)], ...(fullText ? [FULL_TEXT_LABEL] : [])].join('; '),
  ]
  return parts.join(' | ')
}

/** Tekst web stranice piše bilo tko: "[I2.1, str. 5]" u njemu ne smije izgledati kao odlomak drugog izvora. */
const passageText = (passage: EvidenceSnapshot): string => {
  const text = passage.text.replace(/\s+/g, ' ').trim()
  return passage.webSection === undefined ? text : text.replace(/\[(?=[IX]\d)/g, '(')
}

function passageLines(entry: Entry, pages?: PageLocatorPolicy): string[] {
  return entry.passages.map((passage, index) => `  [${entry.key}.${index + 1}, ${pageOf(passage, entry.source, pages)}] "${clip(passageText(passage), PASSAGE_QUOTE_CHARS)}"`)
}

function render(entry: Entry, abstractChars: number, fullText: boolean, footnotes = false, pages?: PageLocatorPolicy, numeric = false): string {
  const abstract = abstractChars > 0 && entry.abstract ? abstractExcerpt(entry.abstract, abstractChars) : ''
  // Prva stranica članka vrijedi samo za tvrdnju iz sažetka, pa stoji samo uz prikazan sažetak.
  const lines = [headOf(entry, fullText, Boolean(abstract), footnotes, numeric)]
  if (abstract) lines.push(`  sažetak (izvadak): ${abstract}`)
  lines.push(...passageLines(entry, pages))
  return lines.join('\n')
}

function rank(entries: Entry[], focus: SourceFocus): void {
  const title = tokenize(focus.title ?? '')
  const query = [...title, ...title, ...tokenize(focus.text ?? ''), ...tokenize((focus.role && ROLE_TERMS[focus.role]) || '')]
  const documents = entries.map((entry, position) => ({
    id: String(position).padStart(6, '0'),
    sourceId: entry.key,
    pageLabel: null,
    pageKind: 'none' as const,
    passage: 0,
    text: [entry.source?.title ?? '', entry.source?.title ?? '', entry.source?.venue ?? '', entry.abstract, ...entry.passages.map((passage) => passage.text)].join(' '),
    charStart: 0,
    charEnd: 0,
  }))
  for (const { passage, score } of rankPassages(query, documents)) entries[Number(passage.id)].score = score
}

export interface SourceBlockInput {
  sources: readonly ManuscriptSourceV1[]
  /** Odlomci koji već jesu u proračunu (evidenceTop/evidenceExtra), redom kako ih je klijent rangirao. */
  passages?: readonly EvidenceSnapshot[]
  focus?: SourceFocus
  /** Znakovi za retke izvora bez odlomaka i izvatke sažetaka. */
  budget: number
  /** Bez sažetaka (provjera citata: samo popis s porijeklom). */
  compact?: boolean
  /** Lektin unitId rada; "fpzg" uključuje pravilo prve stranice za tvrdnju iz sažetka članka. */
  unitId?: string | null
  /** Prva stranica članka iz metapodataka, po id-u izvora (npr. Crossref `page` "338-355" daje "338"). */
  firstPages?: ReadonlyMap<string, string>
  /** Id-ovi izvora s pročitanim punim tekstom čiji odlomci ovdje nisu prikazani (oznaka građe ostaje ista). */
  fullTextIds?: ReadonlySet<string>
  /** Izvori (indeksi u popisu) koji se ovdje ne prikazuju jer su u drugom bloku upute; ključevi ostaju isti. */
  exclude?: ReadonlySet<number>
  /** Dijalekt rada citira fusnotama (CitationChoice.footnotes): ključ i lokator idu u fusnotu, ne u zagradu. */
  footnotes?: boolean
  /** Brojčani dijalekt (CitationChoice.numeric): redak izvora nosi ključ [@...] koji pisac upisuje u tekst. */
  numeric?: boolean
  /** Kad citat nosi stranicu (page-locator.ts); bez vrijednosti uz svaki citat. */
  pages?: PageLocatorPolicy
}

/** fpzg-diplomski stranice-i-izvori.md §2 vrijedi za FPZG (odluka vlasnika: specifičniji izvor). */
export function usesAbstractFirstPage(unitId: string | null | undefined): boolean {
  return String(unitId ?? '').trim().toLowerCase() === 'fpzg'
}


/** Pravila koja idu uz blok izvora (izvan ograde, jer su uputa, ne podaci). */
const PAGE_RULE = `- Citiraj u citatnom dijalektu ovog rada. Stranicu uzmi samo iz oznake "str." uz odlomak; za brojku, navod ili određeno mjesto iz odlomka sa stranicom za provjeru stavi ${MARKERS.checkPage} umjesto stranice. Tvrdnja iz izvatka sažetka govori o djelu u cjelini: citira se bez stranice i bez te oznake. Izvor bez paginacije nosi oznaku samo uz svoj prvi citat u ovom dijelu, a ostali citati istog izvora idu bez stranice.`
const PAGE_RULE_FPZG = `- Citiraj u citatnom dijalektu ovog rada. Stranicu uzmi iz oznake "str." uz odlomak. Tvrdnja koja stoji u izvatku sažetka članka s oznakom "prva str. N" citira stranicu N (sažetak je na prvoj stranici članka), a šira interpretacija ide u sljedeću rečenicu bez stranice. Za tvrdnju iz sažetka bez te oznake, iz odlomka bez paginacije ili sa stranicom za provjeru stavi ${MARKERS.checkPage} umjesto stranice.`
/** FPZG kućni stil: "bez stranice samo kad se upućuje na djelo u cjelini". Sprječava preplavu oznaka uz izvore bez paginacije (benchmark runda 3: 26 oznaka na 5 500 riječi). */
export const WHOLE_WORK_RULE_FPZG = `- Tvrdnja o izvoru u cjelini (njegova teza, okvir ili pojam koji uvodi) citira se bez stranice, (Autor, godina), kako traži kućni stil. ${MARKERS.checkPage} nosi svaka tvrdnja vezana uz određeno mjesto u izvoru (broj, navod, slučaj) kojoj stranica nije potvrđena, uz svaki takav citat, jer pravilo fakulteta traži stranicu uz svaki citat; tvrdnja o izvoru u cjelini ne nosi ni stranicu ni tu oznaku.`
/** Stil koji stranicu traži samo uz doslovni navod (APA, Harvard, IEEE, Vancouver; page-locator.ts). */
const PAGE_RULE_QUOTE = `- Citiraj u citatnom dijalektu ovog rada. Parafraza i tvrdnja prepričana iz izvora ili sažetka citiraju se bez stranice i bez oznake za stranicu. Stranicu nosi samo doslovni navod u navodnicima, iz oznake "str." uz odlomak; kad je ondje nema ili nije tiskana oznaka, uz doslovni navod stavi ${MARKERS.checkPage}. Lokator uz odlomak služi za provjeru, ne prepisuje se uz parafrazu.`
/** Jednadžba izvučena iz PDF-a gubi razlomačke crte i eksponente: bez pravila je pisac prepiše kao niz znakova ili je izostavi. */
const FORMULA_RULE = `- Jednadžba u odlomku je u jednom retku bez razlomačke crte i eksponenata (npr. "n fs 2 { 1 - d D cosα }" znači n · fs / 2 · (1 - d/D · cosα)): ispiši je u matematičkom obliku, s oznakama i brojem jednadžbe iz izvora, i provjeri je uvrštavanjem ako odlomci nose brojke; ako se iz odlomka ne može pouzdano složiti, u RUČNO PROVJERI traži provjeru prema izvoru. Tablica u odlomku je također u jednom retku: naziv pa vrijednost.`
const QUALITY_RULE = '- Izvor s oznakom "klasa E" ili "klasa X" ne nosi nijednu tvrdnju.'
/** glas_fpzg.md §3 i pisanje.md §2: pravni izvor citira se kraticom iz retka i člankom, ne stranicom. */
const LEGAL_RULE = `- Pravni izvor s oznakom "${LEGAL_LOCATOR_TAG}": ključ za citat je kratica iz retka (prvi put puni naziv i "u nastavku: kratica"), lokator je članak, npr. (UEU, 2016: čl. 24), nikad ${MARKERS.checkPage}. Broj članka uzmi iz odlomka "čl. N" ili iz izvatka; što piše u članku tvrdi samo iz odlomka službenog teksta, a broj koji nemaš u građi nosi ${MARKERS.checkArticle}.`

/** Oznaka članka koji je novela djelomično mijenjala (lib/server/legal-texts, Narodne novine): tekst uz nju nije važeći. */
export const AMENDED_TAG = 'MIJENJAN: NN'
const AMENDED_RULE = `- Odlomak propisa s oznakom "MIJENJAN" nosi raniji tekst članka i uputu novele, a ne važeći tekst: ne navodi ga kao ono što zakon danas propisuje. Smiješ reći da je članak mijenjan, uz broj NN iz oznake, a svaka tvrdnja o sadržaju članka nosi ${MARKERS.checkArticle} i u popisu RUČNO PROVJERI napomenu da se provjeri pročišćeni tekst.`

/** Presuda: točka iz teksta odlomka. Odlomak s više točaka: broj ispred rečenice u odlomku označava početak te točke. */
const judgmentRule = (footnotes: boolean): string => `- Sudska odluka s oznakom "${JUDGMENT_LOCATOR_TAG}": lokator je točka, npr. ${footnotes ? '^[Naziv predmeta, br. zahtjeva ili predmeta, sud, t. 45]' : '(Naziv predmeta, godina: t. 45)'}, nikad "čl. N" ni "str. N". Broj točke uzmi samo iz oznake "t. N" uz odlomak; kad odlomak nosi više točaka ("t. 45 do 46"), točka počinje svojim brojem u tekstu odlomka ("46. ..." ili "46 In ..."), a tekst prije njega pripada prethodnoj. Bez poznate točke odluka se navodi bez lokatora i bez oznake ${MARKERS.checkPage} (sudska odluka nema stranicu), a u RUČNO PROVJERI ide redak da se upiše broj točke. Odlomak s oznakom "nije stajalište suda" (izdvojeno mišljenje, navodi stranke) pripiši sucu ili stranci, nikad sudu.`

/**
 * Web stranica: bez broja stranice i bez oznake za provjeru stranice (nema se što provjeriti). Odjeljak je lokator samo kad tvrdnja
 * ovisi o mjestu u izvoru. Datum pristupa u svakom stilu dodaje popis literature (reference-format.ts), pa ga model ne piše ni ne pogađa.
 */
const webRule = (footnotes: boolean, numeric: boolean): string => `- Odlomak s oznakom "${WEB_LOCATOR_TAG}" je s web stranice, koja nema stranice: uz njega nikad ne piši "str. N", redni broj odlomka ni ${MARKERS.checkPage} (ovo ima prednost pred pravilom o izvoru bez paginacije). Navodi se ${footnotes ? 'u fusnoti bez stranice, ^[Autor, Naslov, godina]' : numeric ? 'ključem [@...] iz retka izvora' : 'kao (Autor, godina)'}; uz doslovan navod, brojku ili točno određeno mjesto dodaj naslov odjeljka iz oznake: ${footnotes ? '^[Autor, Naslov, godina, odjeljak „Naslov odjeljka“]' : '(Autor, godina: odjeljak „Naslov odjeljka“)'}. Bez odjeljka u oznaci lokatora nema i ne izmišljaj ga. Datum pristupa ne piši u tekst: stoji u popisu literature.`

/** Fusnotni dijalekt (pravo, Chicago): ista pravila, ali navod stoji u fusnoti, a ne u zagradi (autor, godina). */
const KEY_RULE = 'Ključ za citat je autor i godina iz retka izvora.'
const KEY_RULE_FOOTNOTES = 'Izvor se navodi u fusnoti ^[...], prvi put punim podacima iz retka izvora: ^[Prezime, Prezime, Naslov, Časopis ili nakladnik, godina, str. N], a svaki sljedeći put skraćeno ^[Prezime, Skraćeni naslov, godina, str. N]; suautore odvajaj zarezom, a točkom sa zarezom samo dva različita izvora; navod (autor, godina) u zagradi u ovom radu ne rabiš.'
const KEY_RULE_NUMERIC = 'Ključ za citat je oznaka [@...] iz retka izvora, prepisana točno; redni broj ne piši, jer konačni poredak citata dodjeljuje Katedra. Lokator, kad je potreban, ide u istu zagradu: [@ključ, str. N].'
const SECONDARY_RULE_NUMERIC = '(autor, godina, prema [@ključ nositelja])'
const SECONDARY_RULE = '(autor, godina, prema nositelj, godina)'
const SECONDARY_RULE_FOOTNOTES = '^[Autor, godina, prema Nositelj, Skraćeni naslov, godina, str. N]'
const LEGAL_RULE_FOOTNOTES = `- Pravni izvor s oznakom "${LEGAL_LOCATOR_TAG}": u fusnoti se navodi nazivom i službenim glasilom iz retka (npr. ^[Zakon o radu, NN 93/14, čl. 5.]), a lokator je članak, nikad ${MARKERS.checkPage}. Kratica iz retka služi samo u rečenici, uvedena pri prvom spominjanju ("u nastavku: kratica"). Broj članka uzmi iz odlomka "čl. N" ili iz izvatka; što piše u članku tvrdi samo iz odlomka službenog teksta, a broj koji nemaš u građi nosi ${MARKERS.checkArticle}, iza zatvorene fusnote.`

export const SOURCE_RULES = [
  'PRAVILA ZA IZVORE:',
  `- [I1], [I2] ... su stalni id-ovi izvora (redom popisa rada), [I1.1] interni id odlomka iz punog teksta izvora; ni id ni redni broj odlomka nije lokator i ne ide u citat (nikad "odl. N"). ${KEY_RULE}`,
  `- Porijeklo: "${PROVENANCE_LABEL.registry}" znači da su autori, godina i naslov iz bibliografskog registra, ne da je itko izvor pročitao; "${PROVENANCE_LABEL.web}" znači da je poveznica stvarna, a autore i godinu treba provjeriti; "${PROVENANCE_LABEL.student}" znači da ga je student dodao; "${FULL_TEXT_LABEL}" znači da su odlomci izvučeni iz punog teksta.`,
  '- O sadržaju izvora tvrdi samo ono što piše u njegovu izvatku sažetka ili odlomcima ispod. Ne zaključuj o sadržaju iz naslova.',
  `- Izvor s oznakom "ne pripisuj tvrdnje" (samo metapodaci, neprikazan sažetak ili neprikazani odlomci) smiješ spomenuti samo kao postojeću literaturu, bez tvrdnje o tome što u njemu piše; tvrdnja kojoj treba takav izvor nosi ${MARKERS.needsSource}.`,
  PAGE_RULE,
  `- Odlomak izvora koji ${NOT_IN_LIST} smiješ koristiti, ali tvrdnja iz njega nosi ${MARKERS.needsSource} dok ga student ne doda na popis.`,
  `- Sekundarni navod (autor kojeg citira izvor iz popisa, a njegovo djelo nije na popisu): piši ${SECONDARY_RULE} ili ga označi s ${MARKERS.needsSource}; bez jednog od tih dvaju oblika ne navodi takvo djelo kao da je pročitano.`,
  '- Ne izmišljaj izvore, autore, godine, stranice ni brojke.',
].join('\n')

const NO_SOURCES = '- Nema dodanih izvora. Ne izmišljaj izvore ni bibliografske podatke.'

/** Oznaka web odlomka na početku retka odlomka (naslov ili tekst izvora s istim riječima ne uključuje pravilo). */
const WEB_PASSAGE = new RegExp(`^ {2}\\[[IX]\\d+\\.\\d+, ${WEB_LOCATOR_TAG}`, 'm')

const PASSAGE_LINE = /^ {2}\[[IX]\d+\.\d+,[^"]*"(.*)"$/gm
const blockCarriesFormula = (block: string): boolean => [...block.matchAll(PASSAGE_LINE)].some((match) => carriesFormula(match[1]))

/** Oznaka prve stranice u retku izvora (headOf); pravilo prve stranice vrijedi samo kad je barem jedna prikazana. */
export const FIRST_PAGE_TAG = '| prva str. '

/**
 * Pravila za izvore za ovaj rad: FPZG pravilo prve stranice i pravilo klase samo kad vrijede. Pravilo prve
 * stranice ide samo uz blok u kojem je barem jedan izvadak sažetka s prvom stranicom (`block`): bez toga ono
 * ne mijenja ništa, a trošilo bi sobu teksta sekcije.
 */
export function sourceRules(options: { unitId?: string | null; withQualityClass?: boolean; block?: string; footnotes?: boolean; numeric?: boolean; pages?: PageLocatorPolicy } = {}): string {
  let rules = SOURCE_RULES
  if (options.pages === 'navod') rules = rules.replace(PAGE_RULE, PAGE_RULE_QUOTE)
  if (usesAbstractFirstPage(options.unitId) && (options.block === undefined || options.block.includes(FIRST_PAGE_TAG))) rules = rules.replace(PAGE_RULE, PAGE_RULE_FPZG)
  if (usesAbstractFirstPage(options.unitId)) rules = `${rules}\n${WHOLE_WORK_RULE_FPZG}`
  if (options.block?.includes(LEGAL_LOCATOR_TAG)) rules = `${rules}\n${options.footnotes ? LEGAL_RULE_FOOTNOTES : LEGAL_RULE}`
  if (options.block?.includes(AMENDED_TAG)) rules = `${rules}\n${AMENDED_RULE}`
  if (options.block?.includes(JUDGMENT_LOCATOR_TAG)) rules = `${rules}\n${judgmentRule(Boolean(options.footnotes))}`
  if (options.block && WEB_PASSAGE.test(options.block)) rules = `${rules}\n${webRule(Boolean(options.footnotes), Boolean(options.numeric))}`
  if (options.block && blockCarriesFormula(options.block)) rules = `${rules}\n${FORMULA_RULE}`
  if (options.footnotes) rules = rules.replace(KEY_RULE, KEY_RULE_FOOTNOTES).replace(SECONDARY_RULE, SECONDARY_RULE_FOOTNOTES)
  if (options.numeric) rules = rules.replace(KEY_RULE, KEY_RULE_NUMERIC).replace(SECONDARY_RULE, SECONDARY_RULE_NUMERIC)
  return options.withQualityClass ? `${rules}\n${QUALITY_RULE}` : rules
}

/** Blok izvora u dva dijela: izvori s građom (sažetak ili odlomci) i kratki retci izvora bez građe. */
export interface SourceParts {
  /** Izvori sa sažetkom ili odlomcima, redom ranga. */
  evidence: string
  /** Jedan redak po izvoru bez građe (i napomena o neprikazanima); ide zadnji i reže se prvi. */
  metadataOnly: string
}

/** Unosi izvora s odlomcima; odlomci izvora kojeg nema na popisu dobivaju vlastiti unos (X1, X2 ...). */
function entriesOf({ sources, passages = [], compact = false, unitId, firstPages, fullTextIds }: SourceBlockInput): Entry[] {
  const pageRule = usesAbstractFirstPage(unitId)
  const byId = new Map<string, Entry>()
  const entries: Entry[] = sources.map((source, index) => {
    const firstPage = pageRule && source.type === 'article' ? firstPageOf(firstPages?.get(source.id)) : null
    const entry: Entry = { key: `I${index + 1}`, index, source, passages: [], abstract: compact ? '' : cleanAbstract(source.abstract), grade: sourceEvidenceLevel(source, fullTextIds?.has(source.id) || passages.some((item) => item.sourceId === source.id) ? 1 : 0), score: 0, quality: qualityOf(source), firstPage }
    if (!byId.has(source.id)) byId.set(source.id, entry)
    return entry
  })
  let orphans = 0
  for (const passage of passages) {
    let entry = byId.get(passage.sourceId)
    if (!entry) {
      orphans += 1
      entry = { key: `X${orphans}`, index: sources.length + orphans, source: null, passages: [], abstract: '', grade: 'odlomci', score: 0, quality: null, firstPage: null }
      byId.set(passage.sourceId, entry)
      entries.push(entry)
    }
    entry.passages.push(passage)
  }
  return entries
}

/** Položaj planiranih izvora u planu (id izvora ili ključ "I3" / "[I3]"); nepoznati zapisi se preskaču. */
function plannedOrder(entries: readonly Entry[], planned: readonly string[] | undefined): Map<Entry, number> {
  const out = new Map<Entry, number>()
  if (!planned?.length) return out
  const byId = new Map<string, Entry>()
  const byKey = new Map<string, Entry>()
  for (const entry of entries) {
    if (!entry.source) continue
    if (!byId.has(entry.source.id)) byId.set(entry.source.id, entry)
    byKey.set(entry.key, entry)
  }
  for (const raw of planned) {
    if (out.size >= PLANNED_SOURCES_MAX) break
    const item = raw.trim()
    const key = /^\[?(I\d+)\]?$/.exec(item)?.[1]
    const entry = byId.get(item) ?? (key ? byKey.get(key) : undefined)
    if (entry && !out.has(entry)) out.set(entry, out.size)
  }
  return out
}

const omittedNote = (count: number) => `- (još ${count} izvora nije prikazano zbog ograničenja konteksta: ne citiraj ih i ne pripisuj im tvrdnje)`

/**
 * Blok izvora za uputu u dva dijela. Redoslijed: izvori s odlomcima, zatim po relevantnosti za dio (BM25 nad
 * naslovom, sažetkom i odlomcima, uz pojmove uloge), zatim redom popisa. Izvaci sažetaka dijele se redom ranga
 * prije kratkih redaka (puni izvadak dok stane, zatim kraći), i to bez preskakanja: čim izvor ne dobije izvadak,
 * ne dobiva ga ni izvor nižeg ranga, pa niže rangirani sažetak nikad ne istisne bolje rangirani. Izvor koji dobije
 * sažetak dobiva i puni redak. Ostatak proračuna ide kratkim retcima (METADATA_ONLY) izvora bez građe, redom
 * ranga, na kraju; neprikazane sažima jedan redak. U načinu `compact` svi izvori imaju puni redak bez sažetka,
 * redom ranga, kao i prije.
 */
export function buildSourceParts(input: SourceBlockInput): SourceParts {
  const { budget, compact = false, focus = {}, exclude, footnotes = false, numeric = false, pages } = input
  const entries = entriesOf(input).filter((entry) => !(entry.source && exclude?.has(entry.index)))
  if (!entries.length) return { evidence: NO_SOURCES, metadataOnly: '' }
  if (input.unitId === 'fpzg' && !footnotes && !numeric) for (const entry of entries) entry.fpzg = true
  rank(entries, focus)
  const plannedAt = plannedOrder(entries, focus.planned)
  const isPlanned = (entry: Entry) => plannedAt.has(entry)
  // Planirani izvori dijela prvi (redom plana), zatim izvori s odlomcima, zatim po relevantnosti, zatim redom popisa.
  const ordered = [...entries].sort((a, b) => (plannedAt.get(a) ?? Infinity) - (plannedAt.get(b) ?? Infinity)
    || Number(b.passages.length > 0) - Number(a.passages.length > 0) || b.score - a.score || a.index - b.index)
  const position = new Map(ordered.map((entry, at) => [entry, at]))
  const byRank = (a: Entry, b: Entry) => (position.get(a) ?? 0) - (position.get(b) ?? 0)
  const fullText = (entry: Entry) => entry.passages.length > 0
  // Redak izvora bez sažetka: kratak za izvor bez odlomaka (osim u načinu provjere citata), inače puni.
  const baseLine = (entry: Entry) => (compact || fullText(entry) ? render(entry, 0, fullText(entry), footnotes, pages, numeric) : compactLine(entry, footnotes, numeric))
  // U načinu compact redak izvora bez odlomaka nosi stanje građe (inače bi provjera citata sve takve vodila kao "bez građe").
  const lineOf = (entry: Entry) => (compact && !fullText(entry) ? `${baseLine(entry)} | ${gradeTag(entry)}` : baseLine(entry))

  // Izvori s odlomcima i planirani izvori dijela su izvan proračuna (broj je već ograničen); ostali ulaze dok stanu.
  const withPassages = ordered.filter((entry) => entry.passages.length > 0 || isPlanned(entry))
  const rest = ordered.filter((entry) => entry.passages.length === 0 && !isPlanned(entry))
  const abstractChars = new Map<Entry, number>()
  let used = 0

  if (!compact) {
    // Izvaci sažetaka redom ranga, prije kratkih redaka. Uz njih se drži mjesto za napomenu o neprikazanima.
    const reserve = rest.length ? omittedNote(rest.length).length + 1 : 0
    const cost = (entry: Entry, size: number) => render(entry, size, fullText(entry), footnotes, pages, numeric).length + 1 - (fullText(entry) || abstractChars.has(entry) ? render(entry, abstractChars.get(entry) ?? 0, fullText(entry), footnotes, pages, numeric).length + 1 : 0)
    const candidates = ordered.filter((entry) => entry.abstract)
    for (const size of [ABSTRACT_EXCERPT_CHARS, ABSTRACT_SHORT_CHARS]) {
      for (const entry of candidates) {
        if (abstractChars.has(entry)) continue
        const extra = cost(entry, size)
        if (used + extra + reserve > budget) break
        used += extra
        abstractChars.set(entry, size)
      }
    }
  }

  // Kratki retci (u načinu compact puni retci) izvora bez građe, redom ranga, dok stanu.
  const lined = rest.filter((entry) => !abstractChars.has(entry))
  const listed: Entry[] = []
  let index = 0
  for (; index < lined.length; index += 1) {
    const lineCost = lineOf(lined[index]).length + 1
    const note = index + 1 < lined.length ? omittedNote(lined.length - index - 1).length + 1 : 0
    if (used + lineCost + note > budget) break
    used += lineCost
    listed.push(lined[index])
  }
  const omitted = lined.length - index

  const withEvidence = [...withPassages, ...rest.filter((entry) => abstractChars.has(entry)), ...(compact ? listed : [])].sort(byRank)
  // Planirani izvor bez sažetka i odlomaka stoji kao kratki redak, ali u bloku građe (ne reže ga metadataOnlyChars).
  const evidence = withEvidence.map((entry) => (abstractChars.has(entry) ? render(entry, abstractChars.get(entry) ?? 0, fullText(entry), footnotes, pages, numeric) : lineOf(entry)))
  const metadataOnly = compact ? [] : listed.sort(byRank).map((entry) => compactLine(entry, footnotes, numeric))
  if (omitted) metadataOnly.push(omittedNote(omitted))
  // U načinu compact napomena ide uz popis (nema odvojenog dijela bez građe).
  return { evidence: evidence.join('\n'), metadataOnly: metadataOnly.join('\n') }
}

export interface CitedSourceBlockInput {
  sources: readonly ManuscriptSourceV1[]
  /** Indeksi citiranih izvora u popisu, redom prvog citata (citedSourceOrder). */
  cited: readonly number[]
  /** Odlomci punog teksta; ulaze samo odlomci citiranih izvora. */
  passages?: readonly EvidenceSnapshot[]
  /** Odlomci u kojima stoje brojke iz teksta: ulaze prije ostalih odlomaka bilo kojeg izvora. */
  priority?: ReadonlySet<EvidenceSnapshot>
  /** Znakovi za retke, izvatke sažetaka i odlomke citiranih izvora. */
  budget: number
  unitId?: string | null
  firstPages?: ReadonlyMap<string, string>
  /** Izvori s pročitanim punim tekstom čiji odlomci možda nisu u zahtjevu. */
  fullTextIds?: ReadonlySet<string>
  /** Dijalekt rada citira fusnotama (CitationChoice.footnotes): ključ i lokator idu u fusnotu, ne u zagradu. */
  footnotes?: boolean
  /** Brojčani dijalekt (CitationChoice.numeric): redak izvora nosi ključ [@...] koji pisac upisuje u tekst. */
  numeric?: boolean
}

const citedOmittedNote = (count: number) => `- (još ${count} citiranih izvora nije prikazano zbog ograničenja konteksta: njihovu potporu ne procjenjuj)`

/**
 * Građa izvora koje dio poglavlja citira, za provjeru citata (RP8, katedra-pkg rad-audit faza D): redom prvog
 * citata, svaki s punim retkom, pa izvacima sažetaka (puni, zatim kraći) i odlomcima punog teksta dok stanu u
 * proračun. Raspodjela ide redom citiranja i bez preskakanja, kao u buildSourceParts. Citirani izvor kojem
 * nije ostalo ni sažetka ni odlomka nosi METADATA_ONLY: njegovu potporu model ne procjenjuje.
 */
export function buildCitedSourceBlock({ sources, cited, passages: given = [], priority = new Set(), budget, unitId, firstPages, fullTextIds, footnotes = false, numeric = false }: CitedSourceBlockInput): string {
  const pageRule = usesAbstractFirstPage(unitId)
  const passages = [...given.filter((item) => priority.has(item)), ...given.filter((item) => !priority.has(item))]
  const entries: Entry[] = []
  for (const index of cited) {
    const source = sources[index]
    if (!source || entries.some((entry) => entry.index === index)) continue
    const firstPage = pageRule && source.type === 'article' ? firstPageOf(firstPages?.get(source.id)) : null
    entries.push({ key: `I${index + 1}`, index, source, passages: passages.filter((passage) => passage.sourceId === source.id), abstract: cleanAbstract(source.abstract), grade: sourceEvidenceLevel(source, fullTextIds?.has(source.id) || passages.some((passage) => passage.sourceId === source.id) ? 1 : 0), score: 0, quality: qualityOf(source), firstPage })
  }
  if (!entries.length) return ''
  const abstractOf = new Map<Entry, number>()
  const passageCount = new Map<Entry, number>()
  const lines = (entry: Entry) => {
    const abstract = abstractOf.has(entry) ? abstractExcerpt(entry.abstract, abstractOf.get(entry) ?? 0) : ''
    const shownPassages = passageCount.get(entry) ?? 0
    const head = headOf({ ...entry, passages: entry.passages.slice(0, shownPassages) }, shownPassages > 0, Boolean(abstract), footnotes, numeric)
    const out = [abstract || shownPassages ? head : `${head} | ${gradeTag(entry)}`]
    if (abstract) out.push(`  sažetak (izvadak): ${abstract}`)
    out.push(...passageLines({ ...entry, passages: entry.passages.slice(0, shownPassages) }))
    return out.join('\n')
  }
  const shown = new Set<Entry>()
  const omittedCount = () => entries.length - shown.size
  const sizes = new Map<Entry, number>()
  const sizeOf = (entry: Entry) => { const known = sizes.get(entry); if (known !== undefined) return known; const size = lines(entry).length + 1; sizes.set(entry, size); return size }
  const render = () => [...entries.filter((entry) => shown.has(entry)).map(lines), ...(omittedCount() ? [citedOmittedNote(omittedCount())] : [])].join('\n')
  // Duljina bez slaganja cijelog bloka: mijenja se samo jedan izvor, a provjera se ponavlja za svaki odlomak.
  const fits = () => [...shown].reduce((sum, entry) => sum + sizeOf(entry), omittedCount() ? citedOmittedNote(omittedCount()).length : -1) <= budget
  /** Primijeni promjenu; ako blok više ne stane, vrati je i javi neuspjeh. */
  const attempt = (entry: Entry, apply: () => void, undo: () => void) => { apply(); sizes.delete(entry); if (fits()) return true; undo(); sizes.delete(entry); return false }

  // Izvaci sažetaka redom citiranja (puni, pa kraći), prije redaka ostalih citiranih izvora i bez preskakanja:
  // čim izvor ne dobije izvadak, ne dobiva ga ni izvor citiran kasnije.
  for (const chars of [ABSTRACT_EXCERPT_CHARS, ABSTRACT_SHORT_CHARS]) {
    for (const entry of entries) {
      if (!entry.abstract || abstractOf.has(entry)) continue
      const wasShown = shown.has(entry)
      if (!attempt(entry, () => { abstractOf.set(entry, chars); shown.add(entry) }, () => { abstractOf.delete(entry); if (!wasShown) shown.delete(entry) })) break
    }
  }
  // Retci ostalih citiranih izvora (bez građe ili bez mjesta za izvadak) redom citiranja dok stanu.
  for (const entry of entries) {
    if (shown.has(entry)) continue
    if (!attempt(entry, () => shown.add(entry), () => shown.delete(entry))) break
  }
  // Odlomci s brojkama iz teksta, svi, prije ostalih odlomaka: bez njih provjera javlja da brojke u izvoru nema.
  for (const entry of entries) {
    if (!shown.has(entry)) continue
    const count = entry.passages.filter((item) => priority.has(item)).length
    for (let n = 1; n <= count; n += 1) if (!attempt(entry, () => passageCount.set(entry, n), () => passageCount.set(entry, n - 1))) break
  }
  // Odlomci punog teksta naizmjence po prikazanom izvoru, redom citiranja, dok stanu.
  for (let round = 0, added = true; added; round += 1) {
    added = false
    for (const entry of entries) {
      if (!shown.has(entry) || entry.passages.length <= round) continue
      if ((passageCount.get(entry) ?? 0) > round) { added = true; continue }
      if (!attempt(entry, () => passageCount.set(entry, round + 1), () => passageCount.set(entry, round))) return render()
      added = true
    }
  }
  // Ostane li mjesta, sažetak ide cijel: brojka iz sredine sažetka inače izgleda kao da je u izvoru nema. Prvo izvori bez odlomaka.
  for (const entry of [...entries].sort((a, b) => Number(a.passages.length > 0) - Number(b.passages.length > 0))) {
    const before = abstractOf.get(entry)
    if (before && entry.abstract.length > before) attempt(entry, () => abstractOf.set(entry, CITED_ABSTRACT_CHARS), () => abstractOf.set(entry, before))
  }
  return render()
}


/** Prve stranice članaka iz metapodataka izvora rada (ManuscriptSourceV1.firstPage), po id-u izvora. */
export function firstPagesOf(sources: readonly ManuscriptSourceV1[]): Map<string, string> {
  return new Map(sources.filter((source) => source.firstPage).map((source) => [source.id, source.firstPage as string]))
}

/** Blok izvora za uputu: izvori s građom, zatim kratki retci izvora bez građe (buildSourceParts). */
export function buildSourceBlock(input: SourceBlockInput): string {
  const parts = buildSourceParts(input)
  return [parts.evidence, parts.metadataOnly].filter(Boolean).join('\n')
}

/** Blok s pravilima i ogradom: sažeci i odlomci dolaze iz tuđih dokumenata, pa su podaci. */
export function formatSourceSection(input: SourceBlockInput): string {
  if (!input.sources.length && !input.passages?.length) return NO_SOURCES
  const withQualityClass = input.sources.some((source) => qualityOf(source) !== null)
  const block = buildSourceBlock(input)
  return `${sourceRules({ unitId: input.unitId, withQualityClass, block, footnotes: input.footnotes, numeric: input.numeric, pages: input.pages })}\n${fenceData('izvori rada', block)}`
}
