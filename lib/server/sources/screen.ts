// Opcionalne AI kuke: sirenje upita i ocjena relevantnosti sazetaka. Sučelja su ovdje, model dolazi izvana
// (npr. Haiku preko usmjerivaca modela). Model nikad ne dodaje izvore: smije samo vratiti ocjenu za DANE id-ove,
// a sve ostalo se odbacuje.
//
// Prije modela ide deterministički filtar iz pravila ISKLJUČI specifikacije (katedra-pkg glas_fpzg.md §5 i
// source_semantics.py): Wikipedia kad isključuje enciklopedijske sažetke, tekst bez autora kad isključuje tekstove
// bez autora. Ocjenski rad (vrsta `thesis`) je dopušten izvor (odluka vlasnika 2026-12-12) i ne ispada ni kad
// starija specifikacija spominje studentske radove; u retku izvora nosi oznaku "ocjenski rad".
// Ovdje je i klasa kvalitete A do X (source_semantics.classify_quality): dodjeljuje se samo kad je dokazana.
import { WRITING_TASK_LIMITS } from '../../manuscript/ai-task-contract'
import { compactAuthors, compactVenue } from '../../manuscript/screen-meta'
import type { SourceCandidate } from './types'

const fold = (s: string) => s.toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/[̀-ͯ]/g, '')

/** Host iz poveznice (bez sheme, putanje, porta i korisnika), mala slova; prazno kad poveznice nema. */
function hostOf(url: string | null | undefined): string {
  const value = (url ?? '').trim()
  if (!value) return ''
  const match = /^\s*(?:[A-Za-z][A-Za-z0-9+.-]*:)?\/\/?([^/?#\s]+)/.exec(value)
  const host = match ? match[1] : value.split('/', 1)[0]
  return (host.split('@').pop() ?? '').split(':')[0].toLowerCase()
}

/** Točno ta domena ili njezina poddomena (hr.wikipedia.org), ne bilo koji podniz. */
const isDomain = (host: string, root: string) => host === root || host.endsWith(`.${root}`)

/**
 * Autorska pozicija iz polja autora. Polje nije cijeli bibliografski unos, pa se kao u source_semantics
 * (`_glava_izvora` bez godine) traži doslovno podudaranje s imenom servisa, nikad početak naslova.
 */
function authorHead(authors: string | undefined): string {
  return (authors ?? '').replace(/\s+/g, ' ').trim().replace(/^[\s.,;:()[\]–-]+|[\s.,;:()[\]–-]+$/g, '').toLowerCase()
}

/** Polja izvora koja provjere čitaju; zajednička kandidatu iz registra i izvoru u rukopisu. */
export interface SourceSemanticsFields {
  title?: string | null
  /** "Prezime, Ime; Prezime, Ime" ili studentov zapis. */
  authors?: string
  urls?: ReadonlyArray<string | null | undefined>
  type?: string | null
  /** Identitet izvora potvrđen (source_semantics `verified`). */
  verified?: boolean
}

/** Wikipedia po hostu ili autorskoj poziciji, nikad po spominjanju u naslovu (rad O Wikipediji je dopušten). */
export function isWikipediaSource(fields: SourceSemanticsFields): boolean {
  if ((fields.urls ?? []).some((url) => isDomain(hostOf(url), 'wikipedia.org'))) return true
  return ['wikipedia', 'wikipedija'].includes(authorHead(fields.authors))
}

/** Google Scholar je servis za pronalaženje, ne izvor (klasa E). */
export function isDiscoveryServiceSource(fields: SourceSemanticsFields): boolean {
  if ((fields.urls ?? []).some((url) => { const host = hostOf(url); return host.includes('scholar.google.') || host.startsWith('scholar.google') })) return true
  return authorHead(fields.authors) === 'google scholar'
}

export type QualityClass = 'A' | 'B' | 'C' | 'D' | 'E' | 'X'

const OFFICIAL_DOMAINS = ['eurostat', 'oecd.org', 'worldbank.org', 'ec.europa.eu', 'gov.hr', 'dzs.hr', 'hnb.hr']

/** Vrsta iz source_semantics.infer_source_type, ograničena na ono što tekstna polja i vrsta iz registra dokazuju. */
function semanticType(fields: SourceSemanticsFields): 'discovery_service' | 'inadmissible' | 'law' | 'eu_act' | 'court_decision' | 'official_report' | 'unknown' {
  if (isDiscoveryServiceSource(fields)) return 'discovery_service'
  if (isWikipediaSource(fields)) return 'inadmissible'
  const text = [fields.authors ?? '', fields.title ?? '', ...(fields.urls ?? []).map((url) => url ?? '')].join(' ').toLowerCase()
  if (/\bzakon\b/.test(text) && (text.includes('narodne novine') || /\bnn\s*\d/.test(text))) return 'law'
  if (text.includes('uredba (eu)') || /\bregulation \(eu\)/.test(text)) return 'eu_act'
  if (/\b(?:u-|gž-|rev-|usž-|pž-)\s*[ivx\d-]*\d/.test(text)) return 'court_decision'
  if (OFFICIAL_DOMAINS.some((domain) => text.includes(domain))) return 'official_report'
  // Vrsta "legal" iz konektora (EUR-Lex, Narodne novine) je ista tipizacija kao B10 `law`/`eu_act`.
  if (fields.type === 'legal') return 'law'
  return 'unknown'
}

const CLASS_BY_TYPE: Readonly<Record<string, QualityClass>> = { law: 'A', eu_act: 'A', court_decision: 'A', official_report: 'C' }

/**
 * Klasa kvalitete samo kad je dokazana (source_semantics.classify_quality): E za servis za pronalaženje,
 * X za nedopušten izvor, A ili C za potvrđen pravni ili službeni izvor. Članak, knjiga i poglavlje ne dobivaju
 * klasu iz same vrste (paket: `needs_classification`), pa je rezultat tada null.
 */
export function sourceQualityClass(fields: SourceSemanticsFields): QualityClass | null {
  const type = semanticType(fields)
  if (type === 'discovery_service') return 'E'
  if (type === 'inadmissible') return 'X'
  const klass = CLASS_BY_TYPE[type]
  return klass && fields.verified ? klass : null
}

/** Pravila iz ISKLJUČI specifikacije koja se mogu provjeriti bez modela. */
export interface ExclusionRules {
  /** "enciklopedijski sažeci": Wikipedia. */
  encyclopedia: boolean
  /** "tekstovi bez autora": nema autora (osim propisa, skupa podataka i izvještaja). */
  authorless: boolean
}

export function exclusionRules(exclusion: readonly string[]): ExclusionRules {
  const text = fold(exclusion.join(' | '))
  return {
    encyclopedia: /enciklopedijsk/.test(text),
    authorless: /bez autora/.test(text),
  }
}

export type RuleExclusionReason = 'enciklopedija' | 'bez autora'

const AUTHORLESS_ALLOWED: ReadonlySet<string> = new Set(['legal', 'dataset', 'report'])

function candidateFields(candidate: SourceCandidate): SourceSemanticsFields {
  return {
    title: candidate.title,
    authors: candidate.authors.map((author) => (author.given ? `${author.family}, ${author.given}` : author.family)).join('; '),
    urls: [candidate.url, candidate.oaPdfUrl],
    type: candidate.type,
  }
}

export function ruleExclusionReason(candidate: SourceCandidate, rules: ExclusionRules): RuleExclusionReason | null {
  if (rules.encyclopedia && isWikipediaSource(candidateFields(candidate))) return 'enciklopedija'
  if (rules.authorless && !candidate.authors.some((author) => author.family.trim()) && !AUTHORLESS_ALLOWED.has(candidate.type)) return 'bez autora'
  return null
}

/** Deterministički filtar prije ocjene modelom. Bez pravila u ISKLJUČI nijedan kandidat ne ispada. */
export function applyRuleExclusion<T extends SourceCandidate>(candidates: readonly T[], exclusion: readonly string[]): { kept: T[]; excluded: Array<{ id: string; title: string; reason: RuleExclusionReason }> } {
  const rules = exclusionRules(exclusion)
  const kept: T[] = []
  const excluded: Array<{ id: string; title: string; reason: RuleExclusionReason }> = []
  for (const candidate of candidates) {
    const reason = ruleExclusionReason(candidate, rules)
    if (reason) excluded.push({ id: candidate.id, title: candidate.title, reason })
    else kept.push(candidate)
  }
  return { kept, excluded }
}

export type ScreenVerdict = 'yes' | 'maybe' | 'no'

/**
 * Razlog modela kojim je izvor oznacen kao druga regija, populacija, jezik, zemlja ili kontekst ("druga regija; teorijski okvir"):
 * takav izvor ne pogada pitanje rada, pa ga dopuna do minimuma nikad ne uvrstava (produktna politika: minimum ostaje, ali dopuna ne
 * unosi nevezane izvore). Svedeni tekst, jer model pise s dijakriticima i bez.
 */
export function isOffTopicReason(reason: string | null | undefined, ctx?: OffTopicContext): boolean {
  const text = fold(reason ?? '')
  if (!/\bdrug\w*\s+(?:regij|region|populacij|jezik|jezic|zemlj|kontekst|podrucj|geograf)\w*|\bizvan\s+(?:regije|hrvatske|konteksta)\b/.test(text)) return false
  // Pravo: EU pravo, ESLJP i usporedna pravna literatura o istom institutu nisu druga regija (propisi i praksa EU vrijede u RH).
  if (ctx?.discipline === 'pravo' && (LEGAL_COMPARATIVE_REASON.test(text) || (ctx.candidate && isLegalWork(ctx.candidate)))) return false
  return true
}

/** Kontekst presude "druga regija": struka rada i kandidat (za pravo odlucuje je li izvor pravni). */
export interface OffTopicContext {
  discipline?: string | null
  candidate?: Pick<SourceCandidate, 'title' | 'abstract' | 'type' | 'venue'> | null
}

/** Razlog modela koji sam imenuje EU pravo, ESLJP, Konvenciju ili usporedbu pravnih sustava (svedeni tekst). */
const LEGAL_COMPARATIVE_REASON = /\b(?:eu|europsk\w*\s+unij\w*|eu\s+prav\w*|esljp|ecthr|echr|cjeu|sud\w*\s+eu|europsk\w*\s+sud\w*|konvencij\w*|uporedn\w*|usporedn\w*|komparativn\w*|comparative)\b/

/** Pravni signal u naslovu, sazetku ili izdanju (svedeni tekst): propis, presuda, pravna doktrina, sud, pravni naziv instituta. */
const LEGAL_WORK_SIGNAL = /\b(?:law|laws|legal|legislation|jurisprudence|case law|court|courts|ecthr|cjeu|directive|regulation|statute|convention|gdpr|pravo|prava|pravn\w*|zakon\w*|uredb\w*|direktiv\w*|presud\w*|sudsk\w*|sudov\w*|ustav\w*|konvencij\w*|esljp|recht|droit|diritto)\b/

/**
 * Pravni rad za struku pravo: vrsta `legal` ili pravni signal u naslovu, sazetku ili izdanju. Rad o istoj pojavi bez pravnog signala
 * (npr. empirijsko istrazivanje percepcije zaposlenika) nije pravni izvor, pa za njega "druga regija" i dalje vrijedi, a ni citiranost
 * ga ne cini temeljnim djelom struke.
 */
export function isLegalWork(c: Pick<SourceCandidate, 'title' | 'abstract' | 'type' | 'venue'>): boolean {
  if (c.type === 'legal') return true
  return LEGAL_WORK_SIGNAL.test(fold(`${c.title} ${c.abstract ?? ''} ${c.venue ?? ''}`))
}

export interface ScreenRequest {
  topic: string
  /** Istrazivacko pitanje: model veze razlog uz dio pitanja ili temu. */
  researchQuestion?: string
  /** Pojmovi teme (jezgra) iz concepts.ts: model kaze koji dio rada izvor nosi. */
  aspects?: string[]
  inclusion: string[]
  exclusion: string[]
  /** Struka rada (pravo dobiva posebnu uputu probira: EU pravo i ESLJP nisu druga regija). */
  discipline?: string
  items: ScreenItem[]
}

/** Kandidat u upitu probira. Autori, izdanje, vrsta, DOI i jezik su sazeti (lib/manuscript/screen-meta.ts); prazno znaci da ih registar nema. */
export interface ScreenItem {
  id: string; title: string; abstract: string | null; year: number | null; foundational?: boolean; citedBy?: number
  authors?: string | null; venue?: string | null; type?: string | null; doi?: boolean; language?: string | null
}

/** Kandidat registra kao stavka upita probira (jedno mjesto za produkciju i benchmark). */
export function screenItemOf(c: SourceCandidate & { foundational?: boolean }): ScreenItem {
  return {
    id: c.id, title: c.title, abstract: c.abstract, year: c.year,
    authors: compactAuthors(c.authors, c.language, WRITING_TASK_LIMITS.screenAuthorsChars) || null,
    venue: compactVenue(c.venue, WRITING_TASK_LIMITS.screenVenueChars) || null,
    type: c.type, ...(c.doi ? { doi: true } : {}), language: c.language,
    ...(c.foundational ? { foundational: true } : {}), ...(typeof c.citedBy === 'number' && c.citedBy > 0 ? { citedBy: c.citedBy } : {}),
  }
}

/** Ocjena po kandidatu. Povratni oblik je nepouzdan (model), pa se validira. */
export type ScreenFn = (request: ScreenRequest) => Promise<unknown>

export interface ExpandRequest { topic: string; seeds: string[]; max: number }
export type ExpandFn = (request: ExpandRequest) => Promise<unknown>

const VERDICTS: ReadonlySet<string> = new Set(['yes', 'maybe', 'no'])

export interface ScreenOutcome { verdicts: Map<string, ScreenVerdict>; reasons: Map<string, string>; ignored: number }

/** Model jos nije odgovorio (datoteke-nacin): otkrivanje staje i ceka, umjesto da nastavi bez ocjene. */
export class ScreenPending extends Error {
  constructor(readonly step: string) { super(`čeka odgovor: ${step}`); this.name = 'ScreenPending' }
}

const REASON_MAX = 300

export async function screenCandidates(
  candidates: ReadonlyArray<SourceCandidate & { foundational?: boolean }>,
  fn: ScreenFn,
  info: { topic: string; researchQuestion?: string; aspects?: string[]; inclusion: string[]; exclusion: string[]; discipline?: string },
): Promise<ScreenOutcome> {
  // Ono što pravila ISKLJUČI isključuju deterministički ne ide modelu i dobiva "no" bez obzira na odgovor.
  const ruled = applyRuleExclusion(candidates, info.exclusion)
  const verdicts = new Map<string, ScreenVerdict>(ruled.excluded.map((item) => [item.id, 'no']))
  const reasons = new Map<string, string>(ruled.excluded.map((item) => [item.id, `Isključeno pravilom: ${item.reason}.`]))
  const given = new Set(ruled.kept.map((c) => c.id))
  const raw = ruled.kept.length ? await fn({ ...info, items: ruled.kept.map(screenItemOf) }) : []
  let ignored = 0
  const list = Array.isArray(raw) ? raw : []
  for (const entry of list) {
    const id = (entry as { id?: unknown })?.id
    const verdict = (entry as { verdict?: unknown })?.verdict
    if (typeof id !== 'string' || !given.has(id) || typeof verdict !== 'string' || !VERDICTS.has(verdict) || verdicts.has(id)) { ignored += 1; continue }
    verdicts.set(id, verdict as ScreenVerdict)
    const reason = (entry as { reason?: unknown })?.reason
    if (typeof reason === 'string' && reason.trim()) reasons.set(id, reason.replace(/\s+/g, ' ').trim().slice(0, REASON_MAX))
  }
  return { verdicts, reasons, ignored }
}

/** Prošireni upiti: samo kratki tekstovi bez adresa; idu u stvarne registre, ne postaju izvori. */
export async function expandQueries(fn: ExpandFn, request: ExpandRequest): Promise<string[]> {
  const raw = await fn(request)
  if (!Array.isArray(raw)) return []
  const seen = new Set(request.seeds.map((s) => s.toLowerCase()))
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const q = item.replace(/\s+/g, ' ').trim()
    if (q.length < 3 || q.length > 160 || /https?:\/\//i.test(q) || seen.has(q.toLowerCase())) continue
    seen.add(q.toLowerCase())
    out.push(q)
    if (out.length >= request.max) break
  }
  return out
}
