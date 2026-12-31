// Prijedlog modela za jednu rečenicu i njegova provjera kodom. Model bira odlomak i eventualno predlaže blažu rečenicu;
// citat, stranicu, brojke i imena provjerava ili upisuje kod. Sve što ne prođe odbacuje se i mjesto ostaje otvoreno.
import { properNames } from '../../evidence/focus'
import { familyNames } from '../../academic/source-names'
import { foldDiacritics, tokenize } from '../../evidence/text'
import { citationUsage, splitSentences, type CitationFinding } from '../citation-check'
import type { ManuscriptSourceV1 } from '../types'
import { appendCitation, citationGroups, composeCitation, MARK, maskCitations, unmask } from './citations'
import { SOURCE_REPAIR_LIMITS, type SourceRepairItem } from './contract'
import { claimOf, numbersCovered, type Candidate, type RepairMaterial } from './evidence'
import { openSlots, setPage } from './pages'
import { disputedPiece, withoutNeedsSource, type RepairNeed } from './policy'
import { HEDGES } from './guard'
import type { RepairStyle } from './types'

export type ProposalKind = 'podupire' | 'ublazi' | 'nista'
export interface Proposal { id: number; kind: ProposalKind; passage: string | null; sentence: string; /** Tvrdnja je činjenična i vrijedi za nju tražiti novi izvor. */ search: boolean }

const KINDS: ReadonlySet<string> = new Set<ProposalKind>(['podupire', 'ublazi', 'nista'])

/** Odgovor modela; null kad nije čitljiv. Redak bez poznate radnje ili s nepoznatim brojem ispada. */
export function parseProposals(raw: string, count: number): Map<number, Proposal> | null {
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let data: unknown
  try { data = JSON.parse(raw.slice(start, end + 1)) } catch { return null }
  const rows = (data as { popravci?: unknown } | null)?.popravci
  if (!Array.isArray(rows)) return null
  const out = new Map<number, Proposal>()
  for (const item of rows) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    if (typeof row.id !== 'number' || !Number.isInteger(row.id) || row.id < 1 || row.id > count || out.has(row.id) || typeof row.radnja !== 'string' || !KINDS.has(row.radnja)) continue
    out.set(row.id, {
      id: row.id, kind: row.radnja as ProposalKind,
      passage: typeof row.odlomak === 'string' && /^P\d{1,3}$/.test(row.odlomak.trim()) ? row.odlomak.trim() : null,
      sentence: typeof row.recenica === 'string' ? row.recenica.replace(/\s+/g, ' ').trim() : '',
      search: row.traziti === true,
    })
  }
  return out
}

/** Zapis rečenice za zadatak: citati su oznake, pa ih model ne može prepraviti. Null kad ne stane u granice. */
export function repairItem(sentence: string, finding: Pick<CitationFinding, 'problem' | 'note'>, candidates: readonly Candidate[], sources: readonly ManuscriptSourceV1[]): SourceRepairItem | null {
  const masked = maskCitations(sentence, sources)
  if (!masked.text || masked.text.length > SOURCE_REPAIR_LIMITS.sentenceChars || masked.marks.length > SOURCE_REPAIR_LIMITS.marks) return null
  return {
    sentence: masked.text, marks: masked.marks.map((mark) => mark.slice(0, SOURCE_REPAIR_LIMITS.markChars)), problem: finding.problem,
    note: finding.note.slice(0, SOURCE_REPAIR_LIMITS.noteChars), passages: candidates.slice(0, SOURCE_REPAIR_LIMITS.passages).map((item) => item.ref),
  }
}

export interface Applied { text: string; candidate: Candidate; page?: string; /** Rečenica sada citira izvor koji prije nije citirala. */ newCitation: boolean }

const citedIds = (text: string, sources: readonly ManuscriptSourceV1[]): string[] => citationGroups(text, sources).flatMap((group) => group.pieces.flatMap((piece) => (piece.sourceId ? [piece.sourceId] : [])))

/** Zapis autora kakav rad već koristi za taj izvor ("Horvat i sur."); u APA stilu tri i više autora uvijek su "i sur.". */
export function asInPaper(citation: string, source: ManuscriptSourceV1, material: RepairMaterial, style: RepairStyle): string {
  if (style.footnotes) {
    // Izvor koji rad već navodi: isti (skraćeni) zapis, uz stranicu ovog mjesta.
    const text = material.chapter ?? ''
    const notes = citationGroups(text, material.sources).filter((group) => group.kind === 'fusnota' && group.pieces.length === 1 && group.pieces[0].sourceId === source.id).map((group) => text.slice(group.pieces[0].start, group.pieces[0].end).replace(/,\s*(?:str|t|čl)\.\s.*$/u, '').replace(/\.$/, ''))
    const known = notes.sort((a, b) => a.length - b.length)[0]
    const page = /, str\. [^,\]]+(?=\.?\]$)/.exec(citation)?.[0] ?? ''
    const next = known ? `^[${known}${page}]` : citation
    return citedIds(`Tvrdnja.${next}`, material.sources).includes(source.id) ? next : citation
  }
  const head = /^\((.+?),\s(?=(?:1[5-9]|20)\d{2})/.exec(citation)
  if (!head || style.numeric) return citation
  const text = material.chapter ?? ''
  const used = citationGroups(text, material.sources).filter((group) => group.kind === 'zagrada').flatMap((group) => group.pieces.filter((piece) => piece.sourceId === source.id).map((piece) => /^(\p{Lu}.*?),?\s(?=(?:1[5-9]|20)\d{2})/u.exec(text.slice(piece.start, piece.end))?.[1]))[0]
  const families = familyNames(source.authors)
  const name = used ?? (/^apa/i.test(style.key) && families.length >= 3 ? `${families[0]} i sur.` : null)
  if (!name) return citation
  const next = `(${name}, ${citation.slice(head[0].length)}`
  return citedIds(next, material.sources).includes(source.id) ? next : citation
}

/** Rečenica koja citira izvor odabranog odlomka: osporeni citat se zamjenjuje, a bez njega se novi dodaje. */
function cite(sentence: string, finding: Pick<CitationFinding, 'problem' | 'sourceKey' | 'origin'>, candidate: Candidate, material: RepairMaterial, style: RepairStyle): Applied | null {
  const { sources } = material
  const source = sources.find((item) => item.id === candidate.sourceId)
  if (!source) return null
  const page = candidate.page && (style.pages === 'svaki') ? candidate.page : null
  if (citedIds(sentence, sources).includes(source.id)) {
    let text = sentence
    let written: string | undefined
    const slots = openSlots(sentence, finding, sources).filter((slot) => slot.piece.sourceId === source.id).sort((a, b) => b.start - a.start)
    if (candidate.page) for (const slot of slots) { const next = setPage(text, slot, candidate.page, style, sources); if (next !== null) { text = next; written = candidate.page } }
    return { text, candidate, newCitation: false, ...(written ? { page: written } : {}) }
  }
  const plain = composeCitation(source, page, style, sources)
  const composed = plain && asInPaper(plain, source, material, style)
  if (!composed) return null
  const target = disputedPiece(sentence, finding, sources)
  let text: string
  if (!target) text = appendCitation(sentence, composed)
  else {
    // "Horvat (2020) navodi": ime je dio rečenice, a goli broj ovisi o poretku popisa; takav citat kod ne zamjenjuje.
    if (target.group.kind === 'narativni' || target.group.kind === 'broj') return null
    const piece = target.group.pieces[target.index]
    if (target.group.pieces.length === 1) {
      const rest = sentence.slice(target.group.end).replace(/^\s*\[PROVJERI STR\.\]/, '')
      text = sentence.slice(0, target.group.start) + composed + rest
    } else {
      if (target.group.kind === 'fusnota' || composed.startsWith('^[')) return null
      text = sentence.slice(0, piece.start) + composed.slice(1, -1) + sentence.slice(piece.end)
    }
  }
  return citedIds(text, sources).includes(source.id) ? { text, candidate, newCitation: true, ...(page ? { page } : {}) } : null
}

const root = (text: string): Set<string> => new Set(tokenize(text).map((token) => token.slice(0, 5)))
/** Novi citat smije počivati samo na odlomku u kojem stoje riječi tvrdnje; izbor modela sam nije dokaz (mjerenje 2026-12-31). */
function carriesClaim(claim: string, passage: string): boolean {
  const wanted = [...root(claim)]
  const own = root(passage)
  return wanted.length > 0 && wanted.filter((token) => own.has(token)).length / wanted.length >= 0.5
}
/** Osporena fusnota navodi isto djelo s pogrešnim autorom: ista godina i barem dvije riječi naslova. */
function sameWork(sentence: string, finding: Pick<CitationFinding, 'problem' | 'sourceKey' | 'origin'>, candidate: Candidate, sources: readonly ManuscriptSourceV1[]): boolean {
  const source = sources.find((item) => item.id === candidate.sourceId)
  const target = disputedPiece(sentence, finding, sources)
  const piece = target?.group.pieces[target.index]
  if (!source?.year || !piece || piece.sourceId) return false
  const cited = sentence.slice(piece.start, piece.end)
  const written = root(cited)
  return cited.includes(source.year) && [...root(source.title)].filter((token) => written.has(token)).length >= 2
}

/** Odlomak nosi tvrdnju kakva jest: rečenica ostaje ista, mijenja se samo citat. */
export function applySupport(sentence: string, finding: CitationFinding, candidate: Candidate, material: RepairMaterial, style: RepairStyle, offered: readonly Candidate[] = []): Applied | null {
  const claim = claimOf(sentence, material.sources)
  const base = withoutNeedsSource(sentence)
  const applied = cite(base, finding, candidate, material, style)
  if (!applied) return null
  // Svaka brojka tvrdnje mora stajati u ponuđenoj građi istog izvora; model to ne može proglasiti. Uz novi citat samo u odabranom.
  const same = applied.newCitation ? [] : offered.filter((item) => item.sourceId === candidate.sourceId).map((item) => item.text)
  if (applied.newCitation && !sameWork(base, finding, candidate, material.sources) && !carriesClaim(claim, candidate.text)) return null
  return numbersCovered(claim, [candidate.text, ...same]) ? applied : null
}

/** Riječi o postupku pisanja, a ne o temi: ne smiju ući u rad. */
const PROCESS_WORDS = /(?<!\p{L})(?:odlomak|odlomk\p{L}+|odlomc\p{L}+|izvad(?:ak|k\p{L}+|c\p{L}+)|građ[aeiou]\p{L}*|baz[aeiu] izvora|P\d{1,2})(?!\p{L})/iu
const stems = (text: string): Set<string> => new Set(foldDiacritics(text).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2).map((word) => word.slice(0, 5)))
const digitRuns = (text: string): string[] => text.match(/\d+/g) ?? []

/** Zašto blaža rečenica ne može ući u rad; null kad je prihvatljiva. `masked` je izvorna rečenica s oznakama. */
export function rejectRewrite(next: string, masked: string, markCount: number, candidate: Candidate | null): string | null {
  const plain = (text: string): string => text.replace(MARK, ' ').replace(/\s+/g, ' ').trim()
  const before = plain(masked)
  const after = plain(next)
  if (after.length < 20 || after.length > before.length * 1.25 + 40) return 'opseg'
  if (foldDiacritics(after) === foldDiacritics(before)) return 'bez promjene'
  if (!/[.!?…]["”]?$/.test(after) || splitSentences(after).length !== 1) return 'nije jedna rečenica'
  if (/[[\]^@#|*_`<>{}⟦⟧\n]|https?:/.test(after) || (/[—–]/.test(after) && !/[—–]/.test(before))) return 'nedopušteni znakovi'
  if (/\((?:[^()]*\D)?(?:1[5-9]|20)\d{2}[a-z]?(?:\D[^()]*)?\)/.test(after) && !/\([^()]*(?:1[5-9]|20)\d{2}/.test(before)) return 'novi citat u tekstu'
  const marks = [...next.matchAll(MARK)].map((match) => Number(match[1]))
  if (marks.some((mark) => mark < 1 || mark > markCount) || new Set(marks).size !== marks.length) return 'oznake citata'
  if (PROCESS_WORDS.test(after) && !PROCESS_WORDS.test(before)) return 'govor o postupku'
  if (!candidate) {
    // Bez odlomka se tvrdnja smije samo suziti: ništa što prije nije pisalo.
    const known = new Set(tokenize(before))
    return tokenize(after).every((token) => known.has(token) || HEDGES.has(token)) ? null : 'novi sadržaj bez odlomka'
  }
  if (!numbersCovered(after, [candidate.text])) return 'brojka nije u odlomku'
  const numbers = new Set(digitRuns(`${before} ${candidate.text}`))
  if (digitRuns(after).some((number) => !numbers.has(number))) return 'nova brojka'
  const names = stems(`${before} ${candidate.text}`)
  if (properNames(after).some((name) => !names.has(foldDiacritics(name).slice(0, 5)))) return 'novo ime'
  return null
}

/** Ublažena rečenica s citatom odlomka; null kad prijedlog ne prođe provjere. */
export function applySoftened(sentence: string, finding: CitationFinding, proposal: Pick<Proposal, 'sentence'>, candidate: Candidate | null, material: RepairMaterial, style: RepairStyle): (Omit<Applied, 'candidate'> & { candidate: Candidate | null }) | null {
  const { sources } = material
  const masked = maskCitations(sentence, sources)
  if (rejectRewrite(proposal.sentence, masked.text, masked.marks.length, candidate)) return null
  const next = unmask(proposal.sentence, masked.marks).replace(/\s+/g, ' ').trim()
  const known = new Set(citationUsage(sentence, sources).unmatched)
  const result = candidate ? cite(next, finding, candidate, material, style) : { text: next, candidate: null, newCitation: false }
  if (candidate && result?.newCitation && !carriesClaim(claimOf(next, sources), candidate.text)) return null
  if (!result || citationUsage(result.text, sources).unmatched.some((raw) => !known.has(raw))) return null
  // Samostalan odlomak bez ijednog citata ne smije postati "tvrdnja s izvorom" ni obrnuto: s odlomkom rečenica mora citirati.
  return candidate && !citedIds(result.text, sources).includes(candidate.sourceId) ? null : result
}

export const wantsSearch = (proposal: Proposal | undefined, need: RepairNeed): boolean => need === 'potpora' && Boolean(proposal?.search) && proposal?.kind !== 'podupire'
