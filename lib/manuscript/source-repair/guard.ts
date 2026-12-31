// Granica izmjene teksta: popravak nikad ne smije pogoršati rad (test engina 2026-12-22). Model odlučuje iz nekoliko odlomaka,
// pa "nema potpore" često znači da odlomak nije ponuđen. Kod zato prije sužavanja traži izbačeni sadržaj u
// cijelom pročitanom tekstu izvora i gleda susjedne rečenice. Kad išta nije sigurno, rečenica ostaje, a mjesto otvoreno.
import { focusTokens, focusWeights } from '../../evidence/focus'
import { materialPassages } from '../../evidence/passages'
import { foldDiacritics, tokenize } from '../../evidence/text'
import type { CitationFinding } from '../citation-check'
import { citationGroups } from './citations'
import { claimOf, type RepairMaterial } from './evidence'
import { nextRefersBack, REFERS_BACK, sentenceSpans } from './sentences'

/** Riječi koje mijenjaju samo opseg tvrdnje; bez njih tvrdnja kaže manje, a nijedan podatak nije izgubljen. */
const SCOPE = new Set(tokenize('uvijek put puta nikad nikada svaki svaka svako svakog svima svih najcesce najvise najmanje najveci najveca prvi jedini jedina iskljucivo potpuno posve sasvim znatno izrazito uvelike nedvojbeno sigurno dokazano gotovo naprotiv dakle zapravo upravo'))
/** Riječi kojima se tvrdnja smije ograničiti: ne unose novi sadržaj. */
export const HEDGES = new Set(tokenize('rjede ceste rijetko moze mogu mogao mogla moglo mogli bi moguce mogucnost vjerojatno cini cine se ponekad cesto cesce djelomicno donekle uglavnom pretezno neki neke nekim pojedini pojedine pojedinim barem prema upucuje upucuju naznaka pretpostavka pretpostaviti ocekivati ocekuje smatra moguci'))
const HYPOTHESIS = /(?<!\p{L})hipotez\p{L}*|(?<![\p{L}\d])H\d(?!\d)/iu
const CONNECTIVE = /(?<!\p{L})(?:stoga|zato|zbog toga|time|taj|ta|to|te|ti|takav|takva|takvo|takvi|ondje|pritom|naprotiv|međutim|ipak|dakle|oba|obje|obje?ma|potonj\p{L}+|navedeno|spomenut\p{L}+)(?!\p{L})/iu
const CROATIAN = /(?<!\p{L})(?:je|se|su|koji|koja|koje|kako|ili|od|za|na)(?!\p{L})/giu
const FOREIGN = /(?<!\p{L})(?:the|of|and|with|was|were|les|des|une|est|dans|pour)(?!\p{L})/giu

const numbers = (text: string): string[] => text.match(/\d+(?:[.,]\d+)*/g) ?? []
/** Bez broja oblika "u 2.1" i sl.: svaka znamenka tvrdnje mora ostati. */
const losesNumber = (before: string, after: string): boolean => { const left = new Set(numbers(after)); return numbers(before).some((number) => !left.has(number)) }

const NEGATED = /(?<!\p{L})(?:ne|ni|nije|nisu|nema|nemaju|neće|bez)\s+(\p{L}{3,})/giu
/** Nestala ili nova negacija uz riječ koja stoji u obje rečenice okreće tvrdnju; popis stop-riječi je pri usporedbi ne vidi. */
function flipsNegation(before: string, after: string): boolean {
  const negated = (text: string) => new Set([...text.matchAll(NEGATED)].flatMap((match) => tokenize(match[1])))
  const [was, now] = [negated(before), negated(after)]
  const [old, left] = [new Set(tokenize(before)), new Set(tokenize(after))]
  if ([...left].some((token) => HEDGES.has(token) && !old.has(token))) return [...now].some((token) => !was.has(token))
  return [...now].some((token) => !was.has(token)) || [...was].some((token) => left.has(token) && !now.has(token))
}

/** Izvor je pročitan u cijelosti i na hrvatskom: samo tada kod može tvrditi da nečega u njemu nema. */
function readInCroatian(sourceId: string, material: RepairMaterial): boolean {
  const record = material.records.find((item) => item.sourceId === sourceId && item.passages.length > 0)
  if (!record) return false
  const sample = record.passages.map((item) => item.text).join(' ')
  return (sample.match(CROATIAN)?.length ?? 0) > (sample.match(FOREIGN)?.length ?? 0)
}

/** Stoji li izbačeni sadržaj igdje u pročitanoj građi rada, uz barem jednu riječ koja ostaje u rečenici. */
function statedInMaterial(dropped: ReadonlySet<string>, kept: ReadonlySet<string>, droppedText: string, material: RepairMaterial): boolean {
  const wanted = new Set([...dropped, ...[...focusWeights({ text: droppedText }).keys()].filter((token) => !token.startsWith('~'))])
  const enough = Math.max(1, Math.ceil(dropped.size / 2))
  const texts = [...material.records.flatMap((record) => materialPassages(record).map((item) => item.text)), ...material.sources.flatMap((source) => (source.abstract ? [source.abstract] : []))]
  return texts.some((text) => {
    const own = new Set(focusTokens(text))
    let hits = 0
    for (const token of wanted) if (own.has(token)) hits += 1
    return hits >= enough && (kept.size === 0 || [...kept].some((token) => own.has(token)))
  })
}

/**
 * Zašto se rečenica ne smije tako promijeniti; null kad smije. Citati se ne uspoređuju:
 * njih upisuje i provjerava kod. `against` je izvor čiji je odlomak zaseban poziv odabrao kao razlog izmjene: kad ga rečenica
 * citira i provjera je našla proturječje, dva su se poziva složila, pa smije ispasti i brojka i sadržaj stranog izvora.
 */
export function refuseChange(input: { text: string; before: string; after: string; finding: Pick<CitationFinding, 'problem' | 'note' | 'relation' | 'sourceKey'>; material: RepairMaterial; elsewhere?: string; against?: string | null }): string | null {
  const { text, before, after, finding, material } = input
  const was = claimOf(before, material.sources)
  const now = claimOf(after, material.sources)
  const cited = [...new Set(citationGroups(before, material.sources).flatMap((group) => group.pieces.flatMap((piece) => (piece.sourceId ? [piece.sourceId] : []))))]
  const confirmed = finding.relation === 'contradicts' && Boolean(input.against) && cited.includes(input.against ?? '')
  if (!confirmed && losesNumber(was, now)) return 'izbačena brojka'
  const old = new Set(tokenize(was))
  const left = new Set(tokenize(now))
  if ([...left].some((token) => !old.has(token) && !HEDGES.has(token))) return 'novi sadržaj'
  if (flipsNegation(was, now)) return 'promijenjena negacija'
  const dropped = new Set([...old].filter((token) => !left.has(token) && !SCOPE.has(token) && !HEDGES.has(token)))
  if (repeats(now, before, text, input.elsewhere ?? '')) return 'rečenica bi ponovila drugu rečenicu rada'
  if (!dropped.size) return null
  // Rečenica bez citata je autorovo obrazloženje, i kad je provjera ospori: smije izgubiti samo riječi opsega.
  if (!cited.length) return 'autorovo obrazloženje'
  if (!confirmed && cited.some((id) => !readInCroatian(id, material))) return 'izvor nije pročitan na hrvatskom'
  const droppedText = was.split(/\s+/).filter((word) => tokenize(word).some((token) => dropped.has(token))).join(' ')
  if (!confirmed && statedInMaterial(dropped, left, droppedText, material)) return 'sadržaj stoji u izvoru'
  if (brokenCut(withoutCitations(before), withoutCitations(after))) return 'rez kvari rečenicu'
  return breaksNeighbours(text, before, dropped)
}

const SUBORDINATE = /^\P{L}*(?:budući da|s obzirom na to|iako|premda|makar|dok|ako|kad|kada|kako|jer|čim|nakon što|prije nego|zato što)(?!\p{L})/iu
/** Oblik se gleda na cijeloj rečenici: `claimOf` uz narativni citat briše i riječi oko imena, a dulji navod donosi svoje zareze. */
const withoutCitations = (text: string): string => text.replace(/\^\[[^\]]*(?:\[[^\]]*\][^\]]*)*\]/g, '').replace(/\s*\([^()]*\d{4}[^()]*\)/g, '').trim()
const commas = (text: string): number => text.split(',').length

/** Rez koji rečenici oduzme početak ili riječ na koju se nastavlja umetak iza zareza ("u indeks preko košarice, skupa dobara"). */
function brokenCut(was: string, now: string): boolean {
  if (/^\P{L}*\p{Lu}/u.test(was) && !/^\P{L}*\p{Lu}/u.test(now)) return true
  // "Budući da X obrađuje razdoblje.": ostala je samo zavisna rečenica, glavna je odrezana.
  if (SUBORDINATE.test(now) && commas(now) < commas(was)) return true
  const heads = (text: string): string[] => text.split(/\s+/).filter((word) => /\p{L},$/u.test(word)).map((word) => foldDiacritics(word))
  const old = new Set(heads(was))
  const words = new Set(foldDiacritics(was).split(/\s+/))
  return heads(now).some((word) => !old.has(word) && words.has(word.slice(0, -1)))
}

/** Kaže li promijenjena rečenica isto što i neka druga u poglavlju ili ostatku rada (udio zajedničkih riječi). */
function repeats(now: string, before: string, text: string, elsewhere: string): boolean {
  const own = new Set(tokenize(now))
  if (own.size < 5) return false
  return [...sentenceSpans(text), ...sentenceSpans(elsewhere)].some((span) => {
    if (span.text === before) return false
    const other = new Set(tokenize(span.text))
    const shared = [...own].filter((token) => other.has(token)).length
    return shared / Math.min(own.size, Math.max(5, other.size)) >= 0.7
  })
}

/** Ostaje li u odlomku nešto što se oslanjalo na izbačeni dio: isti pojam, poveznica ili hipoteza bez obrazloženja. */
function breaksNeighbours(text: string, before: string, dropped: ReadonlySet<string>): string | null {
  const spans = sentenceSpans(text)
  const at = spans.findIndex((span) => span.text === before)
  if (at < 0) return 'nepoznato mjesto'
  const line = (index: number): number => text.slice(0, spans[index].start).split('\n').length
  const near = (index: number): string | null => (spans[index] && line(index) === line(at) ? spans[index].text : null)
  const paragraph = text.split('\n')[line(at) - 1]
  if (HYPOTHESIS.test(paragraph)) return 'odlomak nosi hipotezu'
  const next = near(at + 1)
  const previous = near(at - 1)
  if (next && (nextRefersBack(text, before) || REFERS_BACK.test(next) || CONNECTIVE.test(next.split(/\s+/).slice(0, 5).join(' ')))) return 'sljedeća rečenica upućuje natrag'
  if ([next, previous].some((other) => other && tokenize(other).some((token) => dropped.has(token)))) return 'susjedna rečenica govori o izbačenom'
  return null
}
