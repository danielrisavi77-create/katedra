// Građa za popravak jedne rečenice: najbliži odlomci pročitanih izvora i sažeci, te stranica koju dohvaćeni odlomak dokazuje.
// Stranicu određuje kod iz zapisa odlomka; model bira samo odlomak. Fizički broj stranice PDF-a nikad nije tiskana oznaka.
import { abstractExcerpt } from '../../academic/abstract-excerpt'
import { cleanAbstract } from '../../academic/source-names'
import { isJudgment } from '../../academic/legal-source'
import { focusTokens, focusWeights, rankForFocus } from '../../evidence/focus'
import { materialPassages } from '../../evidence/passages'
import { clipAtWord, tokenize } from '../../evidence/text'
import type { EvidencePassage, EvidenceSourceRecord } from '../../evidence/types'
import { claimNumbers, materialNumbers } from '../../quality/claims/number-in-source'
import type { EvidenceSnapshot } from '../ai-task-contract'
import type { ManuscriptSourceV1 } from '../types'
import { citationGroups } from './citations'
import { abstractRef, passageRef } from './contract'
import { REPAIR_LIMITS } from './types'

export interface Candidate {
  ref: string
  sourceId: string
  /** Tiskana stranica odlomka; null kad je izvor nema ili nije potvrđena. */
  page: string | null
  text: string
  /** Odlomak punog teksta za zahtjev; sažetak ga nema (server ga ima uz izvor). */
  snapshot?: EvidenceSnapshot
}

export interface RepairMaterial {
  sources: readonly ManuscriptSourceV1[]
  records: readonly EvidenceSourceRecord[]
  /** FPZG: tvrdnja iz sažetka članka citira prvu stranicu članka (podatak registra). */
  abstractFirstPage?: boolean
  /** Tekst poglavlja: iz njega se čita kako rad već citira isti izvor. */
  chapter?: string
}

const ABSTRACT_ID = 'sazetak|'

/** Propis se citira člankom, a presuda točkom: ondje se stranica ne upisuje. */
export function usesPages(source: ManuscriptSourceV1 | undefined): boolean {
  return Boolean(source) && source?.type !== 'legal' && !isJudgment(source as ManuscriptSourceV1)
}

/** Pročitana web stranica nema paginaciju: navod bez stranice ondje je potpun (isto pravilo kao u uputi provjere). */
export const withoutPagination = (sourceId: string, material: RepairMaterial): boolean => material.records.some((record) => record.sourceId === sourceId && record.passages.length > 0 && record.passages.every((passage) => passage.webSection !== undefined && passage.pageLabel === null))

function candidateOf(passage: EvidencePassage, material: RepairMaterial): Candidate {
  const source = material.sources.find((item) => item.id === passage.sourceId)
  if (passage.id.startsWith(ABSTRACT_ID)) {
    const text = abstractExcerpt(passage.text, REPAIR_LIMITS.abstractChars, 1)
    const first = material.abstractFirstPage && !source?.sourceProof && usesPages(source) && /^\d{1,5}$/.test(source?.firstPage?.trim() ?? '') ? source?.firstPage?.trim() ?? null : null
    return { ref: abstractRef(passage.sourceId), sourceId: passage.sourceId, page: first, text }
  }
  const text = clipAtWord(passage.text, REPAIR_LIMITS.passageChars)
  const record = material.records.find((row) => row.sourceId === passage.sourceId)
  const proof = record?.materialProofs?.[passage.charStart]
  const snapshot: EvidenceSnapshot = {
    ...(proof ? { passageProof: proof } : {}),
    sourceId: passage.sourceId, pageLabel: passage.pageLabel, pageKind: passage.pageKind, passage: passage.passage,
    ...(passage.part ? { part: passage.part } : {}), ...(passage.webSection !== undefined ? { webSection: passage.webSection } : {}), text,
  }
  const page = passage.pageKind === 'printed' && usesPages(source) ? passage.pageLabel : null
  return { ref: passageRef(snapshot), sourceId: passage.sourceId, page, text, snapshot }
}

/** Odlomci punog teksta i sažeci izvora s popisa; sažetak kao odlomak bez paginacije. */
function pool(material: RepairMaterial, only?: ReadonlySet<string>): EvidencePassage[] {
  const allowed = new Set(material.sources.map((source) => source.id).filter((id) => !only || only.has(id)))
  const abstracts = material.sources.filter((source) => allowed.has(source.id)).flatMap((source): EvidencePassage[] => {
    const text = cleanAbstract(source.abstract)
    return text ? [{ id: `${ABSTRACT_ID}${source.id}`, sourceId: source.id, pageLabel: null, pageKind: 'none', passage: 0, text, charStart: 0, charEnd: text.length }] : []
  })
  return [...material.records.filter((record) => allowed.has(record.sourceId)).flatMap(materialPassages), ...abstracts]
}

/** Tvrdnja bez citata, bilješki i oznaka: po njoj se traži odlomak. */
export function claimOf(sentence: string, sources: readonly ManuscriptSourceV1[]): string {
  let text = ''
  let last = 0
  for (const group of citationGroups(sentence, sources)) { text += sentence.slice(last, group.start); last = Math.max(last, group.end) }
  return (text + sentence.slice(last)).replace(/\[[^\]\n]*\]/g, ' ').replace(/\s+([.,;:!?])/g, '$1').replace(/\s+/g, ' ').trim()
}

/**
 * Odlomak citiranog izvora koji nosi sve brojke tvrdnje i bar tri njezina pojma (i u prijevodu): provjera je tvrdila da ih u
 * izvoru nema samo zato što joj odlomak nije bio ponuđen. Bez brojke kod ne odlučuje. Ponovljena provjera i dalje presuđuje.
 */
export function carriedByCode(claim: string, cited: readonly string[], material: RepairMaterial): Candidate | null {
  if (!claimNumbers(claim).length) return null
  const wanted = new Set([...focusWeights({ text: claim }).keys()].filter((token) => !/^~|^\d+$/.test(token)))
  const hits = pool(material).filter((passage) => cited.includes(passage.sourceId) && numbersCovered(claim, [passage.text])).map((passage) => {
    const own = new Set(focusTokens(passage.text))
    return { passage, shared: [...wanted].filter((token) => own.has(token)).length }
  }).sort((a, b) => b.shared - a.shared)
  return hits[0] && hits[0].shared >= 3 ? candidateOf(hits[0].passage, material) : null
}

/** Pojmovi tvrdnji o nalazima kojih rječnik poretka nema; vrijede samo za traženje odlomka uz tvrdnju. */
const CLAIM_TERMS: ReadonlyArray<readonly [RegExp, string]> = [
  [/sudioni/iu, 'participants sample samples'], [/premal|nedovolj|premalo/iu, 'small underpowered insufficient imprecision'], [/sigurnost sest|samopouzd|uvjeren/iu, 'confidence confident perception'],
  [/izostan|nedostatak/iu, 'lack absence'], [/učinkovit|učinak/iu, 'effective effectiveness effect'], [/nagib/iu, 'tilt'], [/podršk/iu, 'support targeted'], [/smanj/iu, 'reduction decrease reduced'], [/poveća/iu, 'increase increased'], [/smjernic/iu, 'guidelines'],
]
const query = (claim: string): string => [claim, ...CLAIM_TERMS.flatMap(([term, english]) => (term.test(claim) ? [english] : []))].join(' ')
const OWN_PASSAGES = 4

/**
 * Odlomci za tvrdnju iz cijelog pročitanog teksta: najviše četiri iz citiranih izvora (najprije oni koji nose njezine brojke),
 * zatim najbolji iz ostale građe rada. Odlomak s istim tekstom ulazi jednom.
 */
export function candidatesFor(claim: string, cited: readonly string[], material: RepairMaterial, max: number = REPAIR_LIMITS.passagesPerItem): Candidate[] {
  const all = pool(material)
  const rank = (passages: EvidencePassage[], role?: string): EvidencePassage[] => rankForFocus({ text: query(claim), ...(role ? { role } : {}) }, passages).map(({ passage }) => passage)
  const own = all.filter((passage) => cited.includes(passage.sourceId))
  const direct = rank(own)
  const numbers = claimNumbers(claim).length > 0
  // Opis uzorka i postupka poredak inače spušta, a tvrdnja se može odnositi baš na njega.
  const method = rank(own, 'metodologija')
  const carrying = numbers ? [...new Set([...direct, ...method])].filter((passage) => numbersCovered(claim, [passage.text])).slice(0, 2) : []
  const seen = new Set<string>()
  const unique = (passage: EvidencePassage): boolean => { const key = `${passage.sourceId}|${passage.text.replace(/\s+/g, ' ').trim().slice(0, 200)}`; if (seen.has(key)) return false; seen.add(key); return true }
  const first = [...carrying, ...direct.slice(0, 1), ...method.slice(0, 1), ...direct.slice(1)].filter(unique).slice(0, cited.length ? OWN_PASSAGES : 0)
  const perSource = new Map<string, number>()
  const others = rank(all.filter((passage) => !cited.includes(passage.sourceId))).filter((passage) => {
    const count = perSource.get(passage.sourceId) ?? 0
    if (count >= 2 || !unique(passage)) return false
    perSource.set(passage.sourceId, count + 1)
    return true
  })
  return [...first, ...others].slice(0, max).map((passage) => candidateOf(passage, material))
}

/** Odlomci s tiskanom stranicom jednog izvora, za tvrdnju čija stranica nije potvrđena. */
export function pageCandidates(claim: string, sourceId: string, material: RepairMaterial, max: number = REPAIR_LIMITS.passagesPerItem): Candidate[] {
  return rankForFocus({ text: claim }, pool(material, new Set([sourceId]))).map(({ passage }) => candidateOf(passage, material)).filter((item) => item.page !== null).slice(0, max)
}

/** Jesu li sve brojke tvrdnje u danim tekstovima (isti zapis kao provjera brojka-izvor). */
export function numbersCovered(claim: string, texts: readonly string[]): boolean {
  const numbers = claimNumbers(claim)
  if (!numbers.length) return true
  const known = materialNumbers(texts.join('\n'))
  return numbers.every((number) => {
    const digits = number.replace(/\D/g, '')
    return known.exact.has(digits) || (/^\d+$/.test(number) && known.integers.has(digits))
  })
}

const squash = (text: string): string => tokenize(text).join(' ')
/** Doslovni navodi rečenice (bar tri nosive riječi); naslov ili jedan pojam u navodnicima nije navod. */
export function directQuotes(text: string): string[] {
  return [...text.matchAll(/[„“"»]([^„“”"»«]{12,})[”“"«]/g)].map((match) => match[1]).filter((quote) => squash(quote).split(' ').length >= 3)
}

/** Najmanji udio nosivih riječi tvrdnje u odlomku kad se stranica potvrđuje samo riječima, i prednost pred drugom stranicom. */
const WORDS_SHARE = 0.65
const WORDS_LEAD = 0.2
const WORDS_MIN = 6

export interface ConfirmedPage { page: string; candidate: Candidate; how: 'navod' | 'brojke' | 'rijeci' }

/**
 * Stranica koju građa izvora dokazuje bez modela: na njoj stoji doslovni navod, sve brojke tvrdnje uz zajedničke pojmove, ili
 * gotovo sve nosive riječi tvrdnje. Kad isto stoji na dvije stranice, ili stranica nije tiskana, potvrde nema.
 */
export function confirmPage(claim: string, sourceId: string, material: RepairMaterial): ConfirmedPage | null {
  const passages = pool(material, new Set([sourceId]))
  const single = (hits: readonly EvidencePassage[], how: ConfirmedPage['how']): ConfirmedPage | null => {
    const found = hits.map((passage) => candidateOf(passage, material))
    const [first] = found
    return first?.page && found.every((item) => item.page === first.page) ? { page: first.page, candidate: first, how } : null
  }
  const quotes = directQuotes(claim).map(squash)
  // Navod mora stajati u izvoru doslovno; ako ga nema, druge riječi rečenice ne potvrđuju njegovu stranicu.
  if (quotes.length) return single(passages.filter((passage) => { const text = squash(passage.text); return quotes.every((quote) => text.includes(quote)) }), 'navod')
  const own = new Set(focusTokens(claim).filter((token) => !/^\d+$/.test(token)))
  const shared = (passage: EvidencePassage): number => { const text = new Set(focusTokens(passage.text)); return [...own].filter((token) => text.has(token)).length }
  const numbers = claimNumbers(claim)
  // Jedna dvoznamenkasta brojka stoji na mnogo mjesta: dokaz je tek decimalna, troznamenkasta ili više njih.
  if (numbers.length > 1 || numbers.some((number) => number.replace(/\D/g, '').length >= 3)) {
    return single(passages.filter((passage) => numbersCovered(claim, [passage.text]) && shared(passage) >= 2), 'brojke')
  }
  const words = new Set(tokenize(claim))
  if (words.size < WORDS_MIN) return null
  const scored = passages.map((passage) => { const text = new Set(tokenize(passage.text)); return { passage, share: [...words].filter((word) => text.has(word)).length / words.size } }).sort((a, b) => b.share - a.share)
  const best = scored[0]
  if (!best || best.share < WORDS_SHARE || !numbersCovered(claim, [best.passage.text])) return null
  const close = scored.filter((item) => item.share > best.share - WORDS_LEAD).map((item) => item.passage)
  return single(close, 'rijeci')
}
