// Popravak izvora jednog poglavlja nakon provjere citata: stranica, bolji odlomak, ciljana pretraga, pa ublažavanje ili
// uklanjanje. Svaka izmjena je jedna rečenica i vrijedi samo ako je ista provjera nakon nje bolja; inače se vraća staro.
// Pozivi modela, pretraga i spremanje dolaze izvana (`ports`), pa je tijek isti u pregledniku i u testu.
import type { EvidenceSnapshot } from '../ai-task-contract'
import { WRITING_TASK_LIMITS } from '../ai-task-contract'
import { mergeFindings, parseCitationCheckResponse, scanChapterCitations, type CitationFinding, type CitationScanOptions } from '../citation-check'
import { CITATION_SINGLE_MAX_CHARS } from '../citation-chunks'
import type { ManuscriptSourceV1 } from '../types'
import { citationGroups } from './citations'
import { passageKeys, passageRef, type SourceRepairItem } from './contract'
import { candidatesFor, carriedByCode, claimOf, numbersCovered, pageCandidates, usesPages, type Candidate, type RepairMaterial } from './evidence'
import { refuseChange } from './guard'
import { openSlots, repairPages, setPage, slotSource } from './pages'
import { hasFormalNumber, needOf, protectedReason, type Protection, type RepairNeed } from './policy'
import { applySoftened, applySupport, parseProposals, repairItem, wantsSearch, type Applied, type Proposal } from './proposals'
import { nextRefersBack, normalized, replaceSentence, sentenceSpans, spanForQuote } from './sentences'
import { REPAIR_LIMITS, REPAIR_TEXT_CHANGES, type NewSource, type OpenPlace, type RepairAction, type RepairBudget, type RepairStop, type RepairStyle, type RepairUpdate, type SourceRepair, type SourceRepairLog } from './types'

export interface RepairPorts {
  /** Jedan naplaćeni poziv zadatka source_repair; vraća sirovi odgovor. */
  propose(items: SourceRepairItem[], evidence: EvidenceSnapshot[], sources: readonly ManuscriptSourceV1[]): Promise<string>
  /** Jedan naplaćeni poziv iste provjere citata (citation_check) nad izmijenjenim odlomcima. */
  check(text: string, evidence: EvidenceSnapshot[], sources: readonly ManuscriptSourceV1[]): Promise<string>
  /** Ciljana pretraga postojećim putem s jednim naplaćenim probirom; vraća samo izvore s presudom "da". */
  search?(claim: string): Promise<NewSource[]>
  /** Sprema nove izvore koje popravak stvarno citira; false kad nije spremljeno. */
  save?(sources: NewSource[]): Promise<boolean>
  /** Poglavlje je još nepromijenjeno i nije prihvaćeno. */
  current(): boolean
  /** Greška naplate, prijave ili proračuna: nakon nje nema novih poziva. */
  isBudgetError(error: unknown): boolean
}

export interface RepairInput {
  text: string
  findings: readonly CitationFinding[]
  material: RepairMaterial
  /** Odlomci koje je dobila provjera; ponovljena provjera vidi istu građu. */
  evidence: readonly EvidenceSnapshot[]
  style: RepairStyle
  protection: Protection
  /** Vlastite izračunate brojke rada (lib/empirical/data/check.ts ownNumbers): ne traže izvor ni ovdje. */
  ownNumber?: CitationScanOptions['ownNumber']
  /** Smije li se mijenjati tvrdnja ili dodati citat; zadano REPAIR_TEXT_CHANGES. */
  textChanges?: boolean
  /** Tekst ostalih poglavlja: promijenjena rečenica ne smije ponoviti ono što rad već kaže drugdje. */
  elsewhere?: string
  previous?: SourceRepairLog | null
  /** Zbirna potrošnja rada; ova funkcija je uvećava prije svakog poziva. */
  budget: RepairBudget
  signal: AbortSignal
  ports: RepairPorts
}

interface Version { text: string; action: RepairAction; reason: string; candidate: Candidate | null; page?: string; model: boolean; /** 1 stranica, 2 potpora. */ level: 1 | 2 }
interface Work {
  before: string
  line: number
  finding: CitationFinding
  need: RepairNeed
  /** Izmjena koju dokazuje sam kod. */
  safe: Version | null
  /** Izmjena koju je predložio model. */
  model: Version | null
  soft: Version | null
  remove: boolean
  search: boolean
  candidates: Candidate[]
  why: string
}

class Aborted extends Error {}

const WHY = {
  page: 'Stranicu nije moguće potvrditi iz pročitanog teksta izvora.',
  unsupported: 'Ni u izvorima rada ni u pretrazi nije nađen odlomak koji nosi tvrdnju.',
  limit: 'Granica automatskih popravaka je dosegnuta.',
  worse: 'Popravak je vraćen jer ponovljena provjera nije bila bolja.',
  unchecked: 'Popravak nije ponovno provjeren, pa nije primijenjen.',
  formal: 'Rečenica nosi broj jednadžbe ili razinu pouzdanosti, pa se ne mijenja automatski.',
  refused: 'Izmjena bi mogla izbaciti točan sadržaj, pa rečenica ostaje kakva jest.',
  silent: 'Odgovor za ovu rečenicu nije stigao u čitljivom obliku.',
  none: 'Među ponuđenim odlomcima izvora nijedan ne nosi tvrdnju.',
  support: 'Odabrani odlomak ne sadrži sve brojke tvrdnje ili se citat ne može pouzdano upisati.',
  shape: 'Predložena rečenica nije prošla provjeru koda (novi sadržaj, brojka, ime ili oznaka citata).',
  off: 'Tvrdnja nema citirani odlomak koji je nosi, a Katedra sama ne mijenja njezin sadržaj.',
  unsaved: 'Novi izvor nije bilo moguće spremiti u rad, pa popravak nije primijenjen.',
} as const

const RANK: Record<RepairNeed, 1 | 2> = { stranica: 1, potpora: 2 }
const lineOf = (text: string, at: number): number => text.slice(0, at).split('\n').length - 1
const MARKER_FINDING = { problem: 'oznaka', origin: 'local' } as const

function pageVersion(text: string, finding: Pick<CitationFinding, 'problem' | 'origin' | 'sourceKey'>, material: RepairMaterial, style: RepairStyle): Version | null {
  const results = repairPages(text, finding, material, style)
  if (!results.length) return null
  const lead = results.find((item) => item.action !== 'stranica_uklonjena') ?? results[0]
  const reasons = results.map((item) => item.web
    ? 'Izvor je web stranica bez paginacije, pa je oznaka stranice maknuta.'
    : item.action === 'stranica_uklonjena' ? 'Stil ovog rada stranicu uz parafrazu ne traži, a iz pročitanog teksta nije potvrđena, pa je maknuta.'
    : item.action === 'stranica_ispravljena' ? `Tvrdnja u izvoru stoji na str. ${item.page}, pa je stranica ispravljena.` : `Tvrdnja stoji na str. ${item.page} pročitanog teksta izvora.`)
  return { text: results[results.length - 1].text, action: lead.action, reason: [...new Set(reasons)].join(' '), candidate: lead.candidate ?? null, ...(lead.page ? { page: lead.page } : {}), model: false, level: 1 }
}

/** Rečenice s nalazom koje Katedra smije popraviti; zaštićene i već obrađene izdvajaju se. */
function collect(input: RepairInput, open: OpenPlace[]): Work[] {
  const { text, material, protection } = input
  const spans = sentenceSpans(text)
  const done = new Set([...(input.previous?.repairs ?? []).flatMap((item) => (item.undone ? [item.after, item.before] : [item.after])), ...(input.previous?.open ?? []).map((item) => item.quote)].filter(Boolean))
  const works = new Map<string, Work>()
  for (const finding of input.findings) {
    const span = spanForQuote(spans, finding.quote)
    // Isti tekst na dva mjesta: ne zna se na koje se nalaz odnosi.
    if (!span || done.has(span.text) || spans.filter((item) => item.text === span.text).length > 1) continue
    const need = needOf(finding, span.text)
    if (!need) continue
    const reason = protectedReason(span.text, finding, material.sources, protection)
      ?? (need === 'potpora' && hasFormalNumber(span.text, input.style, text) ? WHY.formal : null)
    if (reason) { if (!open.some((item) => item.quote === span.text)) open.push({ quote: span.text, problem: finding.problem, why: reason }); continue }
    const known = works.get(span.text)
    if (known && RANK[known.need] >= RANK[need]) continue
    works.set(span.text, { before: span.text, line: lineOf(text, span.start), finding, need, safe: null, model: null, soft: null, remove: false, search: false, candidates: [], why: WHY[need === 'stranica' ? 'page' : 'unsupported'] })
  }
  return [...works.values()]
}

function applyWorks(text: string, works: readonly Work[], pick: (work: Work) => Version | null): string {
  let out = text
  for (const work of works) {
    const version = pick(work)
    if (version && version.text !== work.before) out = replaceSentence(out, work.before, version.text) ?? out
  }
  return out
}

const uniqueEvidence = (lists: ReadonlyArray<readonly EvidenceSnapshot[]>): EvidenceSnapshot[] => {
  const out = new Map<string, EvidenceSnapshot>()
  let used = 0
  for (const item of lists.flat()) {
    // Ista oznaka kojom se rečenica poziva na odlomak: broj se u izvoru bez paginacije ponavlja, pa bi izbačen odlomak srušio zahtjev.
    const key = passageRef(item)
    if (out.has(key) || out.size >= WRITING_TASK_LIMITS.evidencePassages || used + item.text.length > WRITING_TASK_LIMITS.evidenceChars) continue
    used += item.text.length
    out.set(key, item)
  }
  return [...out.values()]
}

export async function repairSources(input: RepairInput): Promise<RepairUpdate> {
  const { text, style, budget, signal, ports } = input
  const changes = input.textChanges ?? REPAIR_TEXT_CHANGES
  const scan = { ...(input.ownNumber ? { ownNumber: input.ownNumber } : {}) }
  const usable = (sources: readonly ManuscriptSourceV1[]) => scanChapterCitations(text, [...sources], [...input.evidence], scan)
  const unchanged = (log: SourceRepairLog): RepairUpdate => ({ text, log, findings: [...input.findings], uncitedSources: usable(input.material.sources).uncitedSources, newSources: [] })
  const previous = input.previous ?? null
  const open: OpenPlace[] = [...(previous?.open ?? [])]
  const spent = { calls: previous?.calls ?? 0, searches: previous?.searches ?? 0 }
  let stop: RepairStop | undefined
  let halted = false
  const left = (): number => (halted ? 0 : Math.min(REPAIR_LIMITS.callsPerChapter - spent.calls, REPAIR_LIMITS.callsPerWork - budget.calls))
  /** Jedan plaćeni poziv; broji se prije slanja, a nakon greške novih poziva nema. */
  const pay = async <T>(run: () => Promise<T>): Promise<T | null> => {
    if (signal.aborted) throw new Aborted()
    if (left() < 1) { stop ??= 'granica'; return null }
    spent.calls += 1
    budget.calls += 1
    try {
      const value = await run()
      if (signal.aborted) throw new Aborted()
      return value
    } catch (error) {
      if (error instanceof Aborted || signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw new Aborted()
      halted = true
      stop = ports.isBudgetError(error) ? 'proracun' : 'greska'
      return null
    }
  }
  const finish = (repairs: SourceRepair[]): SourceRepairLog => ({ repairs: [...(previous?.repairs ?? []), ...repairs], open, calls: spent.calls, searches: spent.searches, ...(stop ? { stoppedBy: stop } : {}) })

  let material: RepairMaterial = { ...input.material, chapter: text }
  const found: NewSource[] = []
  const citedIn = (sentence: string): string[] => citationGroups(sentence, material.sources).flatMap((group) => group.pieces.flatMap((piece) => (piece.sourceId ? [piece.sourceId] : [])))
  /**
   * Izvor koji je provjera sama navela uz tvrdnju bez citata. Propis ispada: traži članak, a njega odlomak ne upisuje pouzdano.
   * Rečenica s oznakom ili citatom ostaje za ostale putove.
   */
  const supportOf = (work: Work): string | null => {
    const key = work.finding.problem === 'bez_izvora' && !work.before.includes('[') && !citedIn(work.before).length ? /^I(\d+)$/.exec(work.finding.supportKey ?? '') : null
    const source = key ? input.material.sources[Number(key[1]) - 1] : undefined
    return source && usesPages(source) ? source.id : null
  }
  const works = collect(input, open).filter((work) => {
    // Bez izmjene tvrdnje rečenica bez citata dobiva samo citat izvora koji je provjera navela; inače se ne troši poziv.
    if (changes || work.need !== 'potpora' || citedIn(work.before).length || supportOf(work)) return true
    open.push({ quote: work.before, problem: work.finding.problem, why: WHY.off })
    return false
  })
  if (!works.length) return unchanged(finish([]))

  try {
    // 1. Stranice: bez modela.
    for (const work of works) work.safe = pageVersion(work.before, work.need === 'stranica' ? work.finding : MARKER_FINDING, material, style)

    // 2. Potpora i preostale stranice: model bira odlomak među ponuđenima; jedan poziv ostaje za ponovnu provjeru.
    const waiting = works.filter((work) => {
      const claim = claimOf(work.before, material.sources)
      if (work.need === 'potpora') {
        const cited = citedIn(work.before)
        const carried = carriedByCode(claim, cited, material)
        const applied = carried ? applySupport(work.before, work.finding, carried, material, style) : null
        if (carried && applied && !applied.newCitation) {
          work.candidates = [carried]
          work.model = { text: applied.text, action: 'odlomak', reason: 'U pročitanom tekstu citiranog izvora stoje brojke i pojmovi ove tvrdnje.', candidate: carried, ...(applied.page ? { page: applied.page } : {}), model: false, level: 2 }
          return false
        }
        const support = supportOf(work)
        work.candidates = candidatesFor(claim, support ? [support] : cited, material)
        return changes || work.candidates.length > 0
      }
      if (work.safe) return false
      const source = openSlots(work.before, work.finding, material.sources).map((slot) => slotSource(slot, material.sources)).find(Boolean)
      work.candidates = source && style.pages === 'svaki' ? pageCandidates(claim, source.id, material) : []
      return work.candidates.length > 0
    })
    const ask = async (batch: readonly Work[]): Promise<Array<{ work: Work; proposal: Proposal | undefined; candidate: Candidate | null }>> => {
      const rows = batch.flatMap((work) => { const item = repairItem(work.before, work.finding, work.candidates, material.sources); return item ? [{ work, item }] : [] })
      if (!rows.length) return []
      const items = rows.map((row) => row.item)
      const evidence = uniqueEvidence([rows.flatMap(({ work }) => work.candidates.flatMap((item) => (item.snapshot ? [item.snapshot] : [])))])
      const raw = await pay(() => ports.propose(items, evidence, material.sources))
      const answers = raw === null ? null : parseProposals(raw, items.length)
      const keys = passageKeys(items)
      return rows.map(({ work }, index) => {
        const proposal = answers?.get(index + 1)
        // Odlomak vrijedi samo ako je bio ponuđen baš ovoj rečenici.
        const candidate = proposal?.passage ? work.candidates.find((item) => keys.get(item.ref) === proposal.passage) ?? null : null
        return { work, proposal, candidate }
      })
    }
    const settle = (work: Work, proposal: Proposal | undefined, candidate: Candidate | null, fresh: boolean): void => {
      if (!proposal) { work.why = WHY.silent; return }
      if (proposal.kind === 'nista') { work.why = WHY.none; work.search ||= wantsSearch(proposal, work.need); return }
      if (work.need === 'stranica') {
        const slot = openSlots(work.before, work.finding, material.sources).find((item) => item.piece.sourceId === candidate?.sourceId)
        if (proposal.kind !== 'podupire' || !candidate?.page || !slot || !numbersCovered(claimOf(work.before, material.sources), [candidate.text])) return
        const next = setPage(work.before, slot, candidate.page, style, material.sources)
        if (next !== null) work.model = { text: next, action: slot.page && slot.page !== candidate.page ? 'stranica_ispravljena' : 'stranica_potvrdena', reason: `Odlomak izvora koji nosi tvrdnju nalazi se na str. ${candidate.page}.`, candidate, page: candidate.page, model: true, level: 1 }
        return
      }
      const version = (applied: Pick<Applied, 'text' | 'page' | 'newCitation'>, action: RepairAction, reason: string, from: Candidate | null): Version => {
        // Oznaka stranice koju stil ne traži ne ostaje ni u popravljenoj rečenici.
        const paged = pageVersion(applied.text, MARKER_FINDING, material, style)
        return { text: paged?.text ?? applied.text, action, reason, candidate: from, ...(applied.page ?? paged?.page ? { page: applied.page ?? paged?.page } : {}), model: true, level: 2 }
      }
      if (proposal.kind === 'podupire') {
        const applied = candidate ? applySupport(work.before, work.finding, candidate, material, style, work.candidates) : null
        const added = Boolean(applied?.newCitation) && !fresh && candidate !== null && candidate.sourceId === supportOf(work)
        if (applied && added) work.model = version(applied, 'citat_dodan', 'Tvrdnju nosi odlomak pročitanog izvora ovog rada, pa je dodan citat. Rečenica nije mijenjana.', candidate)
        else if (applied && (changes || !applied.newCitation)) work.model = version(applied, fresh ? 'novi_izvor' : applied.newCitation ? 'drugi_izvor' : 'odlomak', fresh ? 'Ciljana pretraga našla je izvor čiji odlomak nosi tvrdnju.' : applied.newCitation ? 'Tvrdnju nosi odlomak drugog izvora ovog rada, pa je citat usklađen.' : 'U citiranom izvoru nađen je odlomak koji nosi tvrdnju.', candidate)
        else { work.search = true; work.why = applied ? WHY.off : WHY.support }
        return
      }
      work.search ||= wantsSearch(proposal, work.need)
      if (!changes) { work.why = WHY.off; return }
      const refused = (after: string): boolean => {
        const reason = refuseChange({ text, before: work.before, after, finding: work.finding, material, elsewhere: input.elsewhere, against: candidate?.sourceId ?? null })
        if (reason) work.why = `${WHY.refused} Razlog: ${reason}.`
        return reason !== null
      }
      if (proposal.kind === 'ukloni') { work.remove = !refused(''); return }
      const softened = proposal.passage && !candidate ? null : applySoftened(work.before, work.finding, proposal, candidate, material, style)
      if (!softened) work.why = WHY.shape
      if (softened && !refused(softened.text)) work.soft = version(softened, 'ublazeno', candidate ? 'Odlomak nosi užu tvrdnju, pa je rečenica svedena na ono što u njemu piše.' : 'Za puni opseg tvrdnje nema potpore, pa je rečenica sužena bez novog sadržaja.', candidate)
    }
    const room = REPAIR_LIMITS.itemsPerCall * REPAIR_LIMITS.batchesPerChapter
    for (const work of waiting.slice(room)) work.why = WHY.limit
    for (let at = 0; at < Math.min(waiting.length, room); at += REPAIR_LIMITS.itemsPerCall) {
      const batch = waiting.slice(at, Math.min(at + REPAIR_LIMITS.itemsPerCall, room))
      if (left() < 2) { stop ??= 'granica'; for (const work of batch) work.why = WHY.limit; continue }
      for (const { work, proposal, candidate } of await ask(batch)) settle(work, proposal, candidate, false)
    }

    // 2b. Ciljana pretraga: samo za činjenične tvrdnje bez potpore, i kad ostaje mjesta za izbor odlomka i ponovnu provjeru.
    const missing = works.filter((work) => work.search && !work.model)
    if (changes && missing.length && ports.search && spent.searches < REPAIR_LIMITS.searchesPerChapter && budget.searches < REPAIR_LIMITS.searchesPerWork && left() >= 3) {
      spent.searches += 1
      budget.searches += 1
      const search = ports.search
      const results = await pay(() => search(claimOf(missing[0].before, material.sources)))
      const known = new Set(material.sources.map((source) => source.id))
      const fresh = (results ?? []).filter((item) => !known.has(item.source.id)).slice(0, REPAIR_LIMITS.newSourcesPerSearch)
      if (fresh.length && left() >= 2) {
        found.push(...fresh)
        // Novi izvori idu na kraj popisa: ključevi postojećih ostaju isti.
        material = { ...material, sources: [...material.sources, ...fresh.map((item) => item.source)], records: [...material.records, ...fresh.flatMap((item) => (item.record ? [item.record] : []))] }
        const only: RepairMaterial = { ...material, sources: fresh.map((item) => item.source), records: fresh.flatMap((item) => (item.record ? [item.record] : [])) }
        const batch = missing.slice(0, REPAIR_LIMITS.itemsPerCall).filter((work) => { work.candidates = candidatesFor(claimOf(work.before, material.sources), [], only); return work.candidates.length > 0 })
        for (const { work, proposal, candidate } of await ask(batch)) if (proposal?.kind === 'podupire' || (proposal?.kind === 'ublazi' && candidate && !work.soft)) settle(work, proposal, candidate, true)
      }
    }

    // 3. Bez potpore: uža tvrdnja, a tek onda uklanjanje rečenice na koju se sljedeća ne poziva.
    let removals = 0
    const narrow = (batch: readonly Work[]): void => {
      for (const work of batch) {
        if (work.model || work.need !== 'potpora') continue
        if (work.soft) { work.model = work.soft; continue }
        if (!work.remove || removals >= REPAIR_LIMITS.removalsPerChapter || /(?<!\p{L})(?:tablic|grafikon|slik|shem|prilog)\p{L}*\s+\d/iu.test(work.before) || nextRefersBack(text, work.before) || replaceSentence(text, work.before, '') === null) continue
        removals += 1
        work.model = { text: '', action: 'uklonjeno', reason: 'Citirani izvor kaže suprotno od tvrdnje, pa je uklonjena.', candidate: null, model: true, level: 2 }
      }
    }
    narrow(works)

    const chosen = new Map<Work, Version>()
    const choose = (batch: readonly Work[]): void => { for (const work of batch) { const version = work.model ?? work.safe; if (version) chosen.set(work, version) } }
    choose(works)
    const pick = (work: Work): Version | null => chosen.get(work) ?? null
    const revert = (work: Work, why: string): void => { chosen.delete(work); work.why = why }
    if (!chosen.size) { for (const work of works) open.push({ quote: work.before, problem: work.finding.problem, why: work.why }); return unchanged(finish([])) }

    // 4. Ista provjera ponovno, samo nad izmijenjenim odlomcima. Greška koju otkrije ide u drugi krug popravka, a ne u zaborav:
    // ako ni tada nije riješena, ostaje zapisana uz rečenicu.
    const sources = [...material.sources]
    const ai: CitationFinding[] = []
    const extra: CitationFinding[] = []
    const oldQuotes = new Set(input.findings.map((finding) => normalized(finding.quote)))
    const originals = sentenceSpans(text)
    const untouched = new Set(originals.map((span) => span.text))
    const flagged = new Set(input.findings.flatMap((finding) => { const span = spanForQuote(originals, finding.quote); return span ? [span.text] : [] }))
    /** Je li popravak bolji od starog prema nalazima koji pogađaju popravljenu rečenicu. */
    const own = (version: Version, findings: readonly CitationFinding[]): CitationFinding[] => findings.filter((finding) => version.text && spanForQuote([{ start: 0, end: version.text.length, text: version.text }], finding.quote))
    const better = (work: Work, version: Version, findings: readonly CitationFinding[]): boolean => {
      const rank = Math.max(0, ...own(version, findings).map((finding) => { const need = needOf(finding, version.text); return need ? RANK[need] : 0 }))
      return version.level === 2 ? rank < 2 : rank !== 1 && rank <= RANK[work.need]
    }
    const evidenceOf = (): EvidenceSnapshot[] => uniqueEvidence([[...chosen.values()].flatMap((version) => (version.candidate?.snapshot ? [version.candidate.snapshot] : [])), input.evidence, works.flatMap((work) => work.candidates.flatMap((item) => (item.snapshot ? [item.snapshot] : [])))])
    let batch = [...chosen.keys()]
    for (let round = 0; batch.length; round += 1) {
      const draft = applyWorks(text, works, pick)
      const lines = [...new Set(batch.map((work) => work.line))].sort((a, b) => a - b)
      const checkText = lines.map((line) => draft.split('\n')[line]).filter((line) => line.trim()).join('\n\n')
      const raw = checkText.length <= CITATION_SINGLE_MAX_CHARS ? await pay(() => ports.check(checkText, evidenceOf(), sources)) : null
      const parsed = raw === null ? null : parseCitationCheckResponse(raw, checkText)
      if (!parsed?.ok) {
        // Bez ponovljene provjere ostaje samo ono što dokazuje kod; modelski prijedlozi se vraćaju.
        for (const work of batch) if (chosen.get(work)?.model || chosen.get(work)?.level === 2) { if (work.safe) chosen.set(work, work.safe); else revert(work, WHY.unchecked) }
        break
      }
      const spans = sentenceSpans(checkText)
      // Nepromijenjenu rečenicu prva je provjera već pregledala, pa je ponovljena ne otvara kao tvrdnju bez izvora, osim uz uklonjenu.
      const checked = parsed.findings.filter((finding) => {
        const span = finding.problem === 'bez_izvora' ? spanForQuote(spans, finding.quote) : null
        if (!span || flagged.has(span.text) || !untouched.has(span.text)) return true
        return [...chosen].some(([work, version]) => version.action === 'uklonjeno' && draft.split('\n')[work.line].includes(span.text))
      })
      ai.push(...checked)
      const failed: Work[] = []
      for (const work of batch) {
        const version = chosen.get(work)
        if (!version || better(work, version, checked)) continue
        const found = own(version, checked).find((finding) => needOf(finding, version.text) === 'potpora')
        revert(work, WHY.worse)
        if (found) { work.finding = { ...found, quote: work.before, note: [...new Set([found.note, work.finding.note])].join(' ') }; work.need = 'potpora'; failed.push(work) }
      }
      for (const finding of checked) {
        const span = spanForQuote(spans, finding.quote)
        if (!span || failed.some((work) => work.finding.id === finding.id) || [...chosen.values()].some((version) => version.text === span.text)) continue
        extra.push(finding)
        if (oldQuotes.has(normalized(finding.quote))) continue
        // Susjedna rečenica je ostala bez potpore nakon uklanjanja: uklanjanje se vraća.
        for (const [work, version] of [...chosen]) if (version.action === 'uklonjeno' && draft.split('\n')[work.line].includes(span.text)) revert(work, WHY.worse)
      }
      batch = []
      if (changes && round === 0 && failed.length && left() >= 2) {
        const again = failed.slice(0, REPAIR_LIMITS.itemsPerCall)
        for (const work of again) { work.model = null; work.soft = null; work.remove = false }
        for (const { work, proposal, candidate } of await ask(again)) settle(work, proposal, candidate, false)
        narrow(again)
        choose(again.filter((work) => work.model))
        batch = again.filter((work) => chosen.has(work))
      }
      // Neriješena nova greška ostaje kao nalaz izvorne rečenice.
      for (const work of failed) if (!chosen.has(work)) extra.push(work.finding)
      if (batch.length) { const retried = new Set(batch.map((work) => work.finding.id)); for (let at = ai.length - 1; at >= 0; at -= 1) if (retried.has(ai[at].id)) ai.splice(at, 1) }
    }
    const passages = uniqueEvidence([input.evidence, evidenceOf()])
    const local = (value: string) => scanChapterCitations(value, sources, passages, scan)
    const keyOf = (finding: CitationFinding): string => `${normalized(finding.quote)}|${finding.problem}`
    const localBefore = new Set(local(text).findings.map(keyOf))
    // Lokalni sloj provjere vrijedi za cijelo poglavlje: popravak ne smije otvoriti nov nalaz ni u susjednoj rečenici.
    for (let round = 0; round <= works.length; round += 1) {
      const current = applyWorks(text, works, pick)
      const now = local(current).findings
      const failed = [...chosen].filter(([work, version]) => {
        if (version.text !== work.before && !better(work, version, now)) return true
        const line = current.split('\n')[work.line] ?? ''
        return now.some((finding) => !localBefore.has(keyOf(finding)) && !(version.text && spanForQuote([{ start: 0, end: 0, text: version.text }], finding.quote)) && ![...chosen.values()].some((other) => other.text && normalized(other.text).includes(normalized(finding.quote))) && normalized(line).includes(normalized(finding.quote)))
      })
      if (!failed.length) break
      for (const [work] of failed) revert(work, WHY.worse)
    }

    // 5. Novi izvor ulazi u rad samo ako ga popravak citira, i prije nego što tekst na njega uputi.
    const usedNew = (): NewSource[] => found.filter((item) => [...chosen.values()].some((version) => version.text && citationGroups(version.text, sources).some((group) => group.pieces.some((piece) => piece.sourceId === item.source.id))))
    if (signal.aborted || !ports.current()) throw new Aborted()
    const needed = usedNew()
    if (needed.length && !(ports.save && await ports.save(needed))) {
      const ids = new Set(needed.map((item) => item.source.id))
      for (const [work, version] of [...chosen]) if (citationGroups(version.text, sources).some((group) => group.pieces.some((piece) => piece.sourceId !== null && ids.has(piece.sourceId)))) revert(work, WHY.unsaved)
    }
    if (signal.aborted) throw new Aborted()

    const newSources = usedNew()
    const finalSources = [...input.material.sources, ...newSources.map((item) => item.source)]
    const next = applyWorks(text, works, pick)
    /** Susjed u istom odlomku kakav stoji u konačnom tekstu; uz njega se uklonjena rečenica može vratiti. */
    const besideOf = (work: Work): SourceRepair['beside'] => {
      const all = sentenceSpans(text)
      const at = all.findIndex((span) => span.text === work.before)
      const now = (index: number): string | null => {
        const span = all[index]
        if (!span || lineOf(text, span.start) !== work.line) return null
        const other = works.find((item) => item.before === span.text)
        const version = other ? chosen.get(other) : undefined
        return version ? version.text || null : span.text
      }
      const before = now(at - 1)
      if (before) return { sentence: before, at: 'iza' }
      const after = now(at + 1)
      return after ? { sentence: after, at: 'ispred' } : undefined
    }
    const repairs = [...chosen].map(([work, version], index): SourceRepair => {
      const source = version.candidate ? finalSources.find((item) => item.id === version.candidate?.sourceId) : undefined
      const beside = version.action === 'uklonjeno' ? besideOf(work) : undefined
      return {
        id: `popravak-${(previous?.repairs.length ?? 0) + index + 1}`, action: version.action, problem: work.finding.problem, before: work.before, after: version.text, reason: version.reason, model: version.model, ...(beside ? { beside } : {}),
        ...(source && version.candidate ? { source: { id: source.id, title: source.title, ...(version.page ? { page: version.page } : {}), passage: version.candidate.text } } : {}),
      }
    })
    for (const work of works) if (!chosen.has(work)) open.push({ quote: work.before, problem: work.finding.problem, why: work.why })
    // Nalazi popravljenih rečenica zamjenjuje ponovljena provjera; ostali ostaju kakvi su bili.
    const repaired = new Set([...chosen.keys()].map((work) => work.before))
    const spans = sentenceSpans(text)
    const kept = input.findings.filter((finding) => { const span = spanForQuote(spans, finding.quote); return !span || !repaired.has(span.text) })
    const after = scanChapterCitations(next, finalSources, passages, scan)
    const nextSpans = sentenceSpans(next)
    // Nova greška na mjestu koje već ima nalaz spaja se s njim (mergeFindings), da ne nestane.
    const reopened = new Set(works.filter((work) => !chosen.has(work)).map((work) => work.finding.id))
    const fresh = [...extra, ...ai.filter((finding) => !extra.some((item) => item.id === finding.id))].filter((finding) => { const span = spanForQuote(nextSpans, finding.quote); return Boolean(span) && (reopened.has(finding.id) || !kept.some((item) => normalized(item.quote) === normalized(finding.quote))) })
    return { text: next, log: finish(repairs), findings: mergeFindings(after.findings, [...kept.filter((finding) => finding.origin !== 'local'), ...fresh]), uncitedSources: after.uncitedSources, newSources }
  } catch (error) {
    if (!(error instanceof Aborted)) throw error
    // Prekid: tekst ostaje kakav je bio, a potrošeni pozivi ostaju zapisani.
    stop = 'prekid'
    return unchanged({ repairs: previous?.repairs ?? [], open: previous?.open ?? [], calls: spent.calls, searches: spent.searches, stoppedBy: 'prekid' })
  }
}
