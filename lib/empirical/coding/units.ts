// Jedinice analize (docs/product/EMPIRIJSKI_MODUL.md, E3). Dokument se dijeli na jedinice deterministički gdje može
// (priopćenje po odlomku, stenogram po govorniku i govoru iz parsera zaglavlja). Gdje ne može, model PREDLAŽE jedinicu s
// doslovnim navodom i pomakom, a kod prihvaća samo navod koji je doslovni podniz arhivirane kopije (text.ts); pomak i
// duljinu uvijek računa kod. Atribuciju govornika daje samo parser, nikad model.
//
// Vrata: svaka jedinica ima itemId, pomak, duljinu i atribuciju; isti ulaz daje iste jedinice (isti id-ovi). Svaki odbijen
// prijedlog je redak s razlogom, ne tiha praznina.
import { sha256Canonical, sha256Text, SHA256_HEX } from './hash'
import { locateVerbatim, normalizeWithMap, type VerbatimFailure } from './text'

export type UnitOrigin = 'paragraph' | 'speaker_turn' | 'model_proposal'

export interface UnitAttribution {
  speaker: string | null
  party: string | null
  /** 'parser': iz zaglavlja govornika; 'none': atribucije nema (npr. priopćenje). Model nikad nije izvor atribucije. */
  source: 'parser' | 'none'
}

export interface AnalysisUnit {
  /** Stabilan: sha256 nad itemId, pomakom, duljinom i hashom teksta. */
  unitId: string
  itemId: string
  /** Pomak i duljina u arhiviranoj kopiji (UTF-16 jedinice). `text === archive.slice(offset, offset + length)`. */
  offset: number
  length: number
  text: string
  textSha256: string
  attribution: UnitAttribution
  origin: UnitOrigin
}

export interface ArchivedItem {
  /** Id stavke iz zapisa podrijetla (provenance.ts). */
  itemId: string
  /** Tekst arhivirane kopije, točno kako je spremljen. */
  text: string
}

export type UnitRejectionReason = VerbatimFailure | 'out_of_range' | 'overlap' | 'duplicate' | 'empty' | 'invalid_proposal'

export interface UnitRejection {
  itemId: string
  /** Redni broj prijedloga ili govora u ulazu (od 0). */
  index: number
  reason: UnitRejectionReason
}

export interface UnitResult {
  units: AnalysisUnit[]
  rejected: UnitRejection[]
}

/** Govor iz parsera zaglavlja govornika (prikupljač stenograma, C2). */
export interface SpeakerTurn {
  speaker: string
  party?: string | null
  offset: number
  length: number
}

/** Prijedlog jedinice od modela (zadatak empirical_extract): doslovan navod i, po želji, pomak kao nagovještaj. */
export interface UnitProposal {
  quote: string
  offset?: number | null
}

const NO_ATTRIBUTION: UnitAttribution = { speaker: null, party: null, source: 'none' }

function assertItem(item: ArchivedItem): void {
  if (!item || typeof item.itemId !== 'string' || !SHA256_HEX.test(item.itemId)) throw new RangeError('jedinice: itemId mora biti SHA-256 (hex) iz zapisa podrijetla')
  if (typeof item.text !== 'string') throw new RangeError('jedinice: tekst arhivirane kopije mora biti niz')
}

async function makeUnit(item: ArchivedItem, offset: number, length: number, attribution: UnitAttribution, origin: UnitOrigin): Promise<AnalysisUnit> {
  const text = item.text.slice(offset, offset + length)
  const textSha256 = await sha256Text(text)
  const unitId = await sha256Canonical({ itemId: item.itemId, offset, length, textSha256 })
  return { unitId, itemId: item.itemId, offset, length, text, textSha256, attribution, origin }
}

/** Raspon bez rubnih razmaka; null kad je raspon prazan. */
function trimSpan(text: string, offset: number, end: number): [number, number] | null {
  let start = offset
  let stop = end
  while (start < stop && /\s/.test(text[start])) start++
  while (stop > start && /\s/.test(text[stop - 1])) stop--
  return stop > start ? [start, stop] : null
}

/** Odlomci: dijeli se na praznom retku (CR, LF ili CRLF, svaki kao jedan prijelom); rubni razmaci odlomka nisu dio jedinice. */
export async function paragraphUnits(item: ArchivedItem): Promise<AnalysisUnit[]> {
  assertItem(item)
  const units: AnalysisUnit[] = []
  // CRLF je jedan prijelom: samostalni CR ne smije biti CR iz para CRLF (inače bi se "\r\n" brojio kao dva prijeloma).
  const separator = /(?:\r\n|\r(?!\n)|\n)[^\S\r\n]*(?:(?:\r\n|\r(?!\n)|\n)[^\S\r\n]*)+/g
  let from = 0
  const spans: Array<[number, number]> = []
  for (const match of item.text.matchAll(separator)) {
    spans.push([from, match.index as number])
    from = (match.index as number) + match[0].length
  }
  spans.push([from, item.text.length])
  for (const [start, end] of spans) {
    const span = trimSpan(item.text, start, end)
    if (span) units.push(await makeUnit(item, span[0], span[1] - span[0], NO_ATTRIBUTION, 'paragraph'))
  }
  return units
}

/** Govori iz parsera: svaki govor je jedinica s atribucijom; raspon izvan teksta, prazan ili preklopljen se odbija. */
export async function speakerTurnUnits(item: ArchivedItem, turns: readonly SpeakerTurn[]): Promise<UnitResult> {
  assertItem(item)
  const units: AnalysisUnit[] = []
  const rejected: UnitRejection[] = []
  const order = turns.map((turn, index) => ({ turn, index })).sort((x, y) => x.turn.offset - y.turn.offset || x.index - y.index)
  let lastEnd = -1
  for (const { turn, index } of order) {
    const valid = turn && typeof turn.speaker === 'string' && turn.speaker.trim() && Number.isInteger(turn.offset) && Number.isInteger(turn.length) && turn.offset >= 0 && turn.length > 0
    if (!valid) { rejected.push({ itemId: item.itemId, index, reason: 'invalid_proposal' }); continue }
    if (turn.offset + turn.length > item.text.length) { rejected.push({ itemId: item.itemId, index, reason: 'out_of_range' }); continue }
    const span = trimSpan(item.text, turn.offset, turn.offset + turn.length)
    if (!span) { rejected.push({ itemId: item.itemId, index, reason: 'empty' }); continue }
    if (span[0] < lastEnd) { rejected.push({ itemId: item.itemId, index, reason: 'overlap' }); continue }
    lastEnd = span[1]
    const attribution: UnitAttribution = { speaker: turn.speaker.trim(), party: typeof turn.party === 'string' && turn.party.trim() ? turn.party.trim() : null, source: 'parser' }
    units.push(await makeUnit(item, span[0], span[1] - span[0], attribution, 'speaker_turn'))
  }
  rejected.sort((x, y) => x.index - y.index)
  return { units, rejected }
}

/**
 * Prijedlozi modela: prihvaća se samo doslovan navod (nakon normalizacije razmaka i CR); pomak i duljinu računa kod.
 * Atribucija dolazi iz govora parsera koji potpuno sadrži jedinicu, inače je nema. Preklopljen ili dvostruk prijedlog
 * se odbija (jedinica se ne broji dvaput).
 */
export async function proposedUnits(item: ArchivedItem, proposals: readonly UnitProposal[], turns: readonly SpeakerTurn[] = []): Promise<UnitResult> {
  assertItem(item)
  const hay = normalizeWithMap(item.text)
  const located: Array<{ index: number; offset: number; length: number }> = []
  const rejected: UnitRejection[] = []
  proposals.forEach((proposal, index) => {
    if (!proposal || typeof proposal !== 'object') { rejected.push({ itemId: item.itemId, index, reason: 'invalid_proposal' }); return }
    const found = locateVerbatim(hay, proposal.quote, proposal.offset ?? null)
    if (found.ok === false) { rejected.push({ itemId: item.itemId, index, reason: found.reason }); return }
    located.push({ index, ...found.span })
  })
  located.sort((x, y) => x.offset - y.offset || x.length - y.length || x.index - y.index)
  const units: AnalysisUnit[] = []
  let last: { offset: number; length: number } | null = null
  for (const span of located) {
    if (last && span.offset === last.offset && span.length === last.length) { rejected.push({ itemId: item.itemId, index: span.index, reason: 'duplicate' }); continue }
    if (last && span.offset < last.offset + last.length) { rejected.push({ itemId: item.itemId, index: span.index, reason: 'overlap' }); continue }
    last = span
    const turn = turns.find((t) => typeof t.speaker === 'string' && t.speaker.trim() && t.offset <= span.offset && span.offset + span.length <= t.offset + t.length)
    const attribution: UnitAttribution = turn ? { speaker: turn.speaker.trim(), party: typeof turn.party === 'string' && turn.party.trim() ? turn.party.trim() : null, source: 'parser' } : NO_ATTRIBUTION
    units.push(await makeUnit(item, span.offset, span.length, attribution, 'model_proposal'))
  }
  rejected.sort((x, y) => x.index - y.index)
  return { units, rejected }
}

/** Problemi skupa jedinica prema arhivi (prazno = vrata E3 prolaze). Id se računa ponovno, ne vjeruje se zapisanom. */
export async function unitProblems(units: readonly AnalysisUnit[], archive: ReadonlyMap<string, string>): Promise<string[]> {
  const problems: string[] = []
  const seen = new Set<string>()
  for (const unit of units) {
    const where = `jedinica ${unit.unitId.slice(0, 12)}`
    if (seen.has(unit.unitId)) problems.push(`${where}: dvostruki id`)
    seen.add(unit.unitId)
    const text = archive.get(unit.itemId)
    if (text === undefined) { problems.push(`${where}: stavka ${unit.itemId.slice(0, 12)} nije u arhivi`); continue }
    if (!Number.isInteger(unit.offset) || !Number.isInteger(unit.length) || unit.offset < 0 || unit.length <= 0 || unit.offset + unit.length > text.length) { problems.push(`${where}: pomak ili duljina izvan teksta`); continue }
    if (text.slice(unit.offset, unit.offset + unit.length) !== unit.text) problems.push(`${where}: tekst nije doslovni isječak arhive`)
    if (!unit.attribution || (unit.attribution.source !== 'parser' && unit.attribution.source !== 'none')) problems.push(`${where}: nema atribucije`)
    if ((await sha256Text(unit.text)) !== unit.textSha256) problems.push(`${where}: hash teksta ne odgovara`)
    else if ((await sha256Canonical({ itemId: unit.itemId, offset: unit.offset, length: unit.length, textSha256: unit.textSha256 })) !== unit.unitId) problems.push(`${where}: id ne odgovara sadržaju`)
  }
  return problems
}
