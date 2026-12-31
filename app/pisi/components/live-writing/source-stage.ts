/**
 * Korak "Izvori" u autopilotu: prije plana (plan imenuje izvore po poglavlju) Katedra traži izvore u registrima, student u kratkom
 * prozoru može ukloniti one koje ne želi, odabrani ulaze u rad (porijeklo registar), a za izvore s
 * otvorenim pristupom dohvaća se puni tekst i odlomci se spremaju lokalno (lib/evidence). Pisanje
 * poglavlja zatim šalje najbolje odlomke kao dokaze. S manje izvora od minimuma struke autopilot staje i ne piše.
 *
 * Probir modelom (odluka vlasnika 2026-12-12: 0 % nerelevantnih izvora u radu): dva naplaćena poziva kroz /api/chat,
 * uloga "checks" (Haiku), isti put naplate kao provjera citata. (1) source_concepts: model predlaže pojmove teme s
 * hrvatskim i engleskim oblikom; server ih u /api/sources/discover provjerava deterministički (concepts.ts), a bez
 * prijedloga vrijedi rječnik. (2) source_screen: kandidati registra (odabir i pričuva) idu modelu kao ograđeni podaci;
 * u rad ulazi SAMO izvor koji je relevantan po pojmovima teme I kojem model da "da" s razlogom. Pad probira znači da
 * nijedan novi izvor ne ulazi u rad (autopilot staje), nikad dopuna sumnjivima ni prolaz bez ocjene.
 */

import { planEvidence, sectionEvidence } from '../../../../lib/evidence/snapshot'
import type { EvidenceStore } from '../../../../lib/evidence/store'
import { WRITING_TASK_LIMITS, type EvidenceSnapshot } from '../../../../lib/manuscript/ai-task-contract'
import { compactAuthors } from '../../../../lib/manuscript/screen-meta'
import { chapterSectionsToWrite, type AutopilotPlan } from '../../../../lib/manuscript/autopilot'
import { SERVER_AUTOPILOT_EVIDENCE_CHARS } from '../../../../lib/manuscript/server-autopilot'
import type { SourceScreenSnapshot } from '../../../../lib/manuscript/ai-task-contract'
import {
  candidateToManuscriptSource, countOpenCopies, DISCOVER_LIMIT, discoverRequestBody, discoverTopic, fetchFullTexts, foundSources, fullTextTargets, newCandidates, noteFullText, proposedConceptCache, requestDiscover,
  QUOTA_STUDENT_ADVICE, quotaLine, quotaShortfalls, reviewedMap, searchWarnings,
  screenMeta, screenSnapshot, sourceVerdict, type DiscoverResponse,
} from '../../../../lib/manuscript/source-discovery'
import { applyModelScreening, parseConceptAnswer, type ProposedConceptRow, type ScreenAnswerRow } from '../../../../lib/manuscript/source-screening'
import {
  applyScreeningUpdate, SCREEN_BATCH, screeningFromRow, screenTopic, sourceOrigin, sourcesForAi, sourcesToScreen, VERDICT_LABEL, yearKey,
  type ManuscriptSourceScreeningV1, type SourceScreeningUpdate, type VerdictFrame,
} from '../../../../lib/manuscript/source-verdict'
import { searchWebForSources, type WebHit } from '../../../../lib/manuscript/source-web'
import type { ManuscriptSourceV1, ManuscriptV1 } from '../../../../lib/manuscript/types'

/** Ispod ovoga broja izvora s punim tekstom poglavlja nemaju od čega nastati: kaže se prije pisanja. */
const MIN_FULLTEXT_SOURCES = 3
export function thinMaterialNote(withText: number, listed: number): string {
  if (!listed || withText >= Math.min(MIN_FULLTEXT_SOURCES, listed)) return ''
  return `Punog teksta ima premalo (${withText} od ${listed} izvora na popisu), pa će poglavlja biti kraća i oslonjena na sažetke. Otvori izvore koje nisam mogla pročitati i dodaj njihov PDF.`
}

/** Prozor u kojem student može ukloniti pronađene izvore prije nego što uđu u rad. */
export const SOURCE_GRACE_MS = 8000

export type SourceStageResult =
  | { kind: 'ok'; manuscript: ManuscriptV1; note: string }
  | { kind: 'pause'; message: string; /** Greška poziva modela (naplata, prijava), da domaćin pokaže isti razlog kao drugdje. */ cause?: unknown }
  | { kind: 'aborted' }

export interface SourceStageInput {
  manuscript: ManuscriptV1
  plan: AutopilotPlan | null
  signal: AbortSignal
  graceMs: number
  setActivity: (text: string) => void
  /** Sprema dodane izvore u rukopis (domaćin, nakon verzije); false kad ništa nije spremljeno. */
  addSources: (sources: ManuscriptSourceV1[], projectId: string) => Promise<boolean>
  evidenceStore: EvidenceStore
  fetchImpl?: typeof fetch
  /** source_concepts kroz /api/chat (naplaćeno); vraća sirovi odgovor modela. */
  proposeConcepts: (snapshot: SourceScreenSnapshot) => Promise<string>
  /**
   * source_screen kroz /api/chat (naplaćeno): sirovi odgovor modela i potpisane presude servera (okvir stiže tek nakon
   * naplate; null znači da presude nema i nijedan izvor ne ulazi).
   */
  screenSources: (snapshot: SourceScreenSnapshot) => Promise<ScreenCallResult>
  /**
   * Presude za izvore koji su već u radu i uklanjanje izvora iz registra koje probir nije potvrdio (domaćin sprema u
   * rukopis); false kad ništa nije spremljeno.
   */
  updateSources?: (update: SourceScreeningUpdate, projectId: string) => Promise<boolean>
  /**
   * source_web_search kroz /api/chat (naplaćeno po tokenima i pretrazi): web pretraga modelom je prvi put do izvora,
   * registri potvrđuju metapodatke i dopunjuju. Vraća JSON koji je server već provjerio. Bez nje (ili kad padne) izvore
   * traže samo registri. Pogoci weba prolaze isti potpisani probir kao kandidati registara.
   */
  searchWeb?: (snapshot: SourceScreenSnapshot) => Promise<string>
}

export interface ScreenCallResult { raw: string; frame: VerdictFrame | null }

export const SCREEN_NEEDS_TITLE = 'Relevantnost izvora provjerava se za naslov rada, a rad još nema naslov. Upiši naslov rada pa pokreni pisanje ponovno; bez provjere nijedan izvor ne ulazi u rad.'

/** Najviše probira po pokušaju: 4 x 40 pokriva i doktorski minimum uz odbijene kandidate. */
const SCREEN_ROUNDS = 4
export const SCREEN_FAILED = 'Probir izvora modelom nije uspio, pa nijedan pronađeni izvor nije ušao u rad (bez probira izvori ne ulaze). Pokušaj ponovno ili dodaj izvore ručno u Literaturi.'

const isAbort = (error: unknown, signal: AbortSignal) => signal.aborted || (error instanceof DOMException && error.name === 'AbortError')

const plural = (n: number, one: string, few: string, many: string) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many)

export async function runSourceStage(input: SourceStageInput): Promise<SourceStageResult> {
  const { manuscript, signal } = input
  const projectId = manuscript.projectId
  const fetchImpl = input.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args))
  foundSources.set(projectId, { candidates: [], excluded: [], fullText: {}, queries: [], phase: 'searching', message: undefined, quotaNeeds: null, warnings: [], reviewed: undefined, awaitingQuota: false })
  input.setActivity('Tražim izvore u bibliografskim registrima (OpenAlex, Crossref, Hrčak)…')

  const topic = discoverTopic(manuscript, input.plan)
  const question = (input.plan?.question ?? '').replace(/\s+/g, ' ').trim().slice(0, 500)
  // Tema probira je naslov rada: server veže presudu na nju (source-verdict.ts), pa probir bez naslova nije moguć.
  const screenFor = screenTopic(manuscript.title)

  // (0) Izvori koji su vec u radu bez presude za ovu temu (stari rukopisi, promijenjen naslov, rucni unos): probir prije
  // plana. Izvor iz registra bez "da" izlazi iz rada uz vidljivo objasnjenje; studentov ostaje, vidljivo blokiran.
  let base = manuscript
  let existingNote = ''
  if (sourcesToScreen(base).length) {
    const existing = await screenExistingSources({ ...input, manuscript: base, topic: screenFor, question })
    if (existing.kind !== 'ok') return existing
    base = existing.manuscript
    existingNote = existing.note
  }
  // (1) Pojmovi teme modelom: predmemorija po projektu, temi i pitanju; pad ne zaustavlja pretragu (vrijedi rjecnik).
  let concepts: ProposedConceptRow[] = []
  let conceptNote = ''
  if (topic.length >= 3) {
    const cached = proposedConceptCache.get(projectId, topic, question)
    if (cached) concepts = cached
    else {
      input.setActivity('Određujem pojmove teme za pretragu (hrvatski i engleski oblici)…')
      try {
        concepts = parseConceptAnswer(await input.proposeConcepts({ topic, ...(question ? { researchQuestion: question } : {}) }))
        proposedConceptCache.set(projectId, topic, question, concepts)
      } catch (error) {
        if (isAbort(error, signal)) return { kind: 'aborted' }
        conceptNote = 'Pojmove teme nije bilo moguće odrediti modelom; pretraga koristi rječnik struke.'
      }
      if (signal.aborted) return { kind: 'aborted' }
    }
  }
  // (1b) Web pretraga modelom (prvi put do izvora): poveznice samo iz stvarnih rezultata alata, provjerava server.
  let web: WebHit[] = []
  let webNote = ''
  if (input.searchWeb && topic.length >= 3) {
    input.setActivity('Tražim izvore na webu (pretraga modelom: Hrčak, repozitoriji, propisi, časopisi)…')
    const searched = await searchWebForSources(input.searchWeb, { topic, researchQuestion: question || undefined, concepts: concepts.map((c) => c.hr), signal })
    if (searched.kind === 'aborted' || signal.aborted) return { kind: 'aborted' }
    web = searched.answer.hits
    webNote = searched.note
  }
  input.setActivity(web.length ? 'Potvrđujem pronađene izvore u registrima (Hrčak, Crossref, OpenAlex) i dopunjujem popis…' : 'Tražim izvore u bibliografskim registrima (OpenAlex, Crossref, Hrčak)…')

  const body = discoverRequestBody(base, input.plan, undefined, concepts, web)
  let found: DiscoverResponse | null = null
  let searchError = ''
  if (body.topic.length < 3) searchError = 'Rad nema temu ni naslov, pa pretraga registara nije moguća.'
  else {
    try { found = await requestDiscover(body, { fetchImpl, signal }) } catch (error) {
      if (signal.aborted) return { kind: 'aborted' }
      searchError = error instanceof Error ? error.message : 'Pretraga izvora trenutno nije dostupna.'
    }
  }
  if (signal.aborted) return { kind: 'aborted' }

  // (2) Probir modelom: samo novi kandidati (odabir pa pricuva); u rad samo "da" s razlogom, najvise koliko je ruta odabrala.
  const pending = found ? newCandidates(found.candidates, base.sources) : []
  const reserve = found ? newCandidates(found.reserve, [...base.sources, ...pending.map(candidateToManuscriptSource)]) : []
  let fresh: typeof pending = []
  let screenedMaybe: typeof pending = []
  // "ne" modela je konacno: isti izvor ne smije se vratiti na "mozda" ni iz popisa registra (found.maybe).
  let rejectedIds = new Set<string>()
  // Potpisane presude servera po id-u kandidata: izvor ulazi u rad samo s presudom "da" (source-verdict.ts).
  const signed = new Map<string, ManuscriptSourceScreeningV1>()
  if (found && pending.length + reserve.length) {
    if (topicNormalLength(screenFor) < 3) {
      foundSources.set(projectId, { phase: 'done', message: SCREEN_NEEDS_TITLE, maybe: found.maybe })
      return { kind: 'pause', message: SCREEN_NEEDS_TITLE }
    }
    input.setActivity(`Provjeravam relevantnost ${pending.length + reserve.length} pronađenih izvora za temu…`)
    // Jedan probir prima najviše 40 kandidata, a specijalistički traži 45 i doktorski 100 izvora: dok minimum nije
    // dosegnut, ostatak ide u idući probir. Bez poznatog minimuma ili s dovoljno izvora ostaje jedan naplaćen poziv.
    const answer: ScreenAnswerRow[] = []
    const screenedIds = new Set<string>()
    const minimum = found.minSources ?? 0
    for (let round = 0; round < SCREEN_ROUNDS; round += 1) {
      const rest = (list: typeof pending) => list.filter((c) => !screenedIds.has(c.id))
      const snapshot = screenSnapshot({ topic: screenFor, researchQuestion: question, concepts: found.concepts, candidates: rest(pending), reserve: rest(reserve) })
      let result: ScreenCallResult | null = null
      let cause: unknown
      try { result = await input.screenSources(snapshot) } catch (error) {
        if (isAbort(error, signal)) return { kind: 'aborted' }
        cause = error
      }
      if (signal.aborted) return { kind: 'aborted' }
      const rows = result ? frameAnswer(result.frame) : []
      if (!rows.length || !result?.frame) {
        // Pad kasnijeg probira ne odbacuje presude koje su već naplaćene i potpisane.
        if (round > 0) break
        foundSources.set(projectId, { phase: 'done', message: SCREEN_FAILED, maybe: found.maybe })
        return { kind: 'pause', message: SCREEN_FAILED, ...(cause === undefined ? {} : { cause }) }
      }
      for (const row of result.frame.verdicts) signed.set(row.id, screeningFromRow(row, result.frame))
      answer.push(...rows)
      for (const item of snapshot.candidates ?? []) screenedIds.add(item.id)
      const accepted = answer.filter((row) => row.verdict === 'yes').length
      if (sourcesForAi(base).length + accepted >= minimum || !rest(pending).length && !rest(reserve).length) break
    }
    const decided = applyModelScreening({ candidates: pending.filter((c) => screenedIds.has(c.id)), reserve: reserve.filter((c) => screenedIds.has(c.id)), answer,
      // Odabir bez modela zna imati tri izvora (tema izvan rječnika), a pričuva dvadeset potvrđenih: granica je popis rada, ne odabir registra.
      limit: Math.max(pending.length, minimum, DISCOVER_LIMIT) })
    fresh = decided.accepted.filter((c) => signed.get(c.id)?.verdict === 'yes')
    screenedMaybe = decided.maybe
    rejectedIds = new Set(decided.rejected.map((c) => c.id))
  }
  const maybeList = [...screenedMaybe, ...(found?.maybe ?? []).filter((m) => !rejectedIds.has(m.id) && !screenedMaybe.some((x) => x.id === m.id) && !fresh.some((x) => x.id === m.id))]
  // Kvote i upozorenja pretrage student vidi uz izvore, prije nego što se išta piše.
  if (found) foundSources.set(projectId, { quotaNeeds: found.quotaNeeds ?? null, warnings: searchWarnings(found.warnings), reviewed: reviewedMap([...found.candidates, ...found.reserve, ...found.maybe]) })
  if (fresh.length) {
    foundSources.set(projectId, { candidates: fresh, maybe: maybeList, queries: found?.queries ?? [], phase: 'review' })
    input.setActivity(`Pronađeno ${fresh.length} ${plural(fresh.length, 'izvor', 'izvora', 'izvora')} u registrima (probrano za temu). Ukloni one koje ne želiš; nastavljam za nekoliko sekundi.`)
    await foundSources.waitReview(projectId, input.graceMs, signal)
    if (signal.aborted) return { kind: 'aborted' }
  } else if (found) foundSources.set(projectId, { maybe: maybeList, queries: found.queries })

  const chosen = newCandidates(fresh, base.sources, new Set(foundSources.get(projectId).excluded))
  const added = chosen.map((candidate) => ({ ...candidateToManuscriptSource(candidate), screening: signed.get(candidate.id) as ManuscriptSourceScreeningV1 }))
  let next = base
  if (added.length) {
    if (!(await input.addSources(added, projectId))) {
      foundSources.set(projectId, { phase: 'done', message: 'Izvore nije bilo moguće spremiti u rad.' })
      return { kind: 'pause', message: 'Pronađene izvore nije bilo moguće spremiti u rad. Pokušaj ponovno.' }
    }
    next = { ...base, sources: [...base.sources, ...added] }
  }

  // Manjak po kvotama mjeri se nad izvorima koje rad stvarno dobiva. Upozorenje ne zaustavlja; izričito pravilo profila
  // traži studentovu odluku (nastaviti svjesno ili stati i dodati izvore).
  const short = found?.quotaNeeds ? quotaShortfalls(found.quotaNeeds, sourcesForAi(next), foundSources.get(projectId).reviewed) : []
  const quotaNote = short.length ? `Manjak po vrstama izvora: ${short.map(quotaLine).join('; ')}.` : ''

  // Prag broji samo izvore koje Katedra smije koristiti (relevantni za temu ili studentovi uz obrazloženje).
  const verdict = sourceVerdict(sourcesForAi(next).length, found?.minSources ?? null)
  if (verdict.ok === false) {
    const message = [existingNote, searchError ? `${verdict.message} (Pretraga: ${searchError})` : verdict.message, quotaNote].filter(Boolean).join(' ')
    foundSources.set(projectId, { phase: 'done', message })
    return { kind: 'pause', message }
  }
  let acknowledged = false
  if (short.some((item) => item.rule)) {
    input.setActivity(`${quotaNote} Profil fakulteta to izričito traži: odluči hoćeš li nastaviti bez toga ili stati i dodati izvore.`)
    const proceed = await foundSources.waitQuota(projectId, signal)
    if (signal.aborted) return { kind: 'aborted' }
    if (!proceed) {
      const message = `${quotaNote} Stao sam prije plana. ${QUOTA_STUDENT_ADVICE}`
      foundSources.set(projectId, { phase: 'done', message })
      return { kind: 'pause', message }
    }
    acknowledged = true
  }

  // Otvoreni puni tekst: samo zakoniti OA (ruta ponovno pita registre za DOI), odlomci ostaju na uređaju.
  // Ciljevi: svi izvori s popisa rada koje je registar vratio (i oni od ranijeg pokušaja), osim onih
  // koji već imaju spremljene odlomke; tako ponovni pokušaj dohvaća i ono što je prije propalo.
  let stored = new Set<string>()
  try { stored = new Set((await input.evidenceStore.list(projectId)).map((record) => record.sourceId)) } catch { /* bez storea: dohvati sve */ }
  // Pricuva je dio skupa: izvor iz pricuve koji je raniji pokusaj vec spremio (a puni tekst nije dohvacen) dohvaca se ponovno.
  const pool = [...chosen, ...[...(found?.candidates ?? []), ...(found?.reserve ?? [])].filter((candidate, index, all) => !chosen.some((item) => item.id === candidate.id) && all.findIndex((item) => item.id === candidate.id) === index)]
  const targets = fullTextTargets(pool.filter((candidate) => !stored.has(candidate.id)), new Set(next.sources.map((source) => source.id)))
  let read = 0
  if (targets.length) {
    foundSources.set(projectId, (current) => ({ fullText: { ...current.fullText, ...Object.fromEntries(targets.map((target) => [target.id, 'pending' as const])) } }))
    input.setActivity(`Dohvaćam otvoreni puni tekst za ${targets.length} ${plural(targets.length, 'izvor', 'izvora', 'izvora')}…`)
    const result = await fetchFullTexts(projectId, targets, {
      fetchImpl, signal,
      onResult: (id, ok) => foundSources.set(projectId, (current) => ({ fullText: { ...current.fullText, [id]: ok || current.ownPdf?.includes(id) ? 'read' : 'none' } })),
    })
    if (signal.aborted) return { kind: 'aborted' }
    noteFullText(projectId, [], result.failures)
    for (const record of result.records) {
      try { await input.evidenceStore.put(projectId, record); read += 1 } catch {
        foundSources.set(projectId, (current) => ({ fullText: { ...current.fullText, [record.sourceId]: 'none' } }))
      }
    }
    foundSources.set(projectId, (current) => ({ fullText: Object.fromEntries(Object.entries(current.fullText).map(([id, state]) => [id, state === 'pending' ? 'none' : state])) }))
  }
  foundSources.set(projectId, { phase: 'done' })
  const note = [
    existingNote,
    quotaNote,
    acknowledged ? 'Nastavljaš svjesno unatoč pravilu profila.' : '',
    added.length ? `Dodano ${added.length} ${plural(added.length, 'izvor', 'izvora', 'izvora')} (web pretraga i registri; metapodaci iz registra ili web pretrage, provjeri ih).` : 'Registri nisu dali nove izvore.',
    targets.length ? `Puni tekst pročitan za ${read} od ${targets.length}.` : '',
    thinMaterialNote(stored.size + read, next.sources.length),
    chosen.length ? `Otvoren puni tekst vjerojatan za ${countOpenCopies(chosen)} od ${chosen.length} odabranih izvora (ostali se pišu prema sažetku, bez navoda stranica).` : '',
    `Na popisu ${next.sources.length}, Katedra koristi ${sourcesForAi(next).length} (relevantni za temu).`,
    searchError ? `Pretraga: ${searchError}` : '',
    webNote,
    conceptNote,
  ].filter(Boolean).join(' ')
  return { kind: 'ok', manuscript: next, note }
}

const topicNormalLength = (topic: string) => topic.replace(/[^\p{L}\p{N}]+/gu, '').length

/** Presude servera kao retci odgovora (applyModelScreening); bez okvira nema presuda. */
function frameAnswer(frame: VerdictFrame | null): ScreenAnswerRow[] {
  return frame ? frame.verdicts.map((row) => ({ id: row.id, verdict: row.verdict, reason: row.reason })) : []
}

/** Kandidat za probir iz izvora koji je već u radu (id, naslov, godina i sažetak kao kod registra; porijeklo se veže). */
function existingCandidate(source: ManuscriptSourceV1) {
  const year = Number(yearKey(source.year))
  const abstract = source.abstract?.replace(/\s+/g, ' ').trim().slice(0, 500)
  return {
    id: source.id,
    title: source.title.replace(/\s+/g, ' ').trim().slice(0, 300),
    ...(year ? { year } : {}),
    ...(abstract ? { abstract } : {}),
    ...screenMeta({ authors: compactAuthors(source.authors, null, WRITING_TASK_LIMITS.screenAuthorsChars), venue: source.venue, type: source.type, doi: /10\.\d{4,9}\//.test(source.urlOrDoi ?? '') }),
    ...(sourceOrigin(source) === 'student' ? { origin: 'student' as const } : {}),
  }
}

const quoteList = (sources: ReadonlyArray<{ title: string; reason: string }>) => sources.map((item) => `„${item.title.slice(0, 120)}"${item.reason ? ` (${item.reason.slice(0, 160)})` : ''}`).join('; ')

export interface WorkScreening {
  update: SourceScreeningUpdate
  admitted: number
  /** Izvori iz registra bez "da": izlaze iz rada (imenovani u bilješci). */
  removed: Array<{ id: string; title: string; reason: string }>
  /** Studentovi izvori bez "da": ostaju u Literaturi, blokirani dok student ne napiše obrazloženje. */
  blocked: Array<{ id: string; title: string; reason: string }>
  unrated: number
}

/**
 * Naplaćen probir izvora koji su već u radu (po SCREEN_BATCH u pozivu), za autopilot i Literaturu. Izvor iz registra bez
 * "da" ide na uklanjanje; studentov dobiva presudu i ostaje (blokiran dok ne napiše obrazloženje). Neocijenjen izvor
 * ostaje neprovjeren (ne koristi se). Greška poziva prekida probir; dotad dobivene presude se ne gube.
 */
export async function screenWorkSources(input: {
  sources: readonly ManuscriptSourceV1[]
  topic: string
  question?: string
  screenSources: (snapshot: SourceScreenSnapshot) => Promise<ScreenCallResult>
  signal?: AbortSignal
}): Promise<{ kind: 'ok'; result: WorkScreening } | { kind: 'error'; cause: unknown; result: WorkScreening } | { kind: 'aborted'; result: WorkScreening }> {
  const result: WorkScreening = { update: { screenings: {}, remove: [] }, admitted: 0, removed: [], blocked: [], unrated: 0 }
  for (let at = 0; at < input.sources.length; at += SCREEN_BATCH) {
    const batch = input.sources.slice(at, at + SCREEN_BATCH)
    let call: ScreenCallResult
    try {
      call = await input.screenSources({ topic: input.topic, ...(input.question ? { researchQuestion: input.question } : {}), candidates: batch.map(existingCandidate) })
    } catch (cause) {
      // Presude ranijih, već plaćenih poziva vraćaju se i kod prekida, da ih pozivatelj spremi (bez ponovne naplate).
      if (input.signal && isAbort(cause, input.signal)) return { kind: 'aborted', result }
      result.unrated += input.sources.length - at
      return { kind: 'error', cause, result }
    }
    const frame = call.frame
    for (const source of batch) {
      const row = frame?.verdicts.find((item) => item.id === source.id)
      if (!row || !frame) { result.unrated += 1; continue }
      const reason = row.reason || VERDICT_LABEL[row.verdict]
      if (row.verdict === 'yes') { result.admitted += 1; result.update.screenings[source.id] = screeningFromRow(row, frame); continue }
      if (sourceOrigin(source) === 'registry') { result.update.remove.push(source.id); result.removed.push({ id: source.id, title: source.title, reason }); continue }
      result.update.screenings[source.id] = screeningFromRow(row, frame)
      result.blocked.push({ id: source.id, title: source.title, reason })
    }
    // Prekid nakon plaćenog poziva: presude ovog poziva su već u rezultatu i spremaju se.
    if (input.signal?.aborted) return { kind: 'aborted', result }
  }
  return { kind: 'ok', result }
}

/** Bilješka za studenta: svaki uklonjeni i blokirani izvor imenovan s razlogom (ništa se ne uklanja tiho). */
export function workScreeningNote(result: WorkScreening): string {
  return [
    `Provjera relevantnosti izvora u radu: ${result.admitted} relevantno za temu.`,
    result.removed.length ? `Uklonjeno iz rada ${result.removed.length} ${plural(result.removed.length, 'izvor', 'izvora', 'izvora')} iz registra koji nisu relevantni za temu: ${quoteList(result.removed)}.` : '',
    result.blocked.length ? `Tvoji izvori bez potvrđene relevantnosti (ostaju u Literaturi, ali se ne koriste dok tamo ne napišeš obrazloženje, koje ide u izjavu o AI-ju): ${quoteList(result.blocked)}.` : '',
    result.unrated ? `${result.unrated} ${plural(result.unrated, 'izvor nije ocijenjen', 'izvora nisu ocijenjena', 'izvora nije ocijenjeno')} i ne koristi se dok se ne provjeri u Literaturi.` : '',
  ].filter(Boolean).join(' ')
}

/**
 * Korak autopilota prije plana: probir izvora koji su već u radu, a nemaju presudu za sadašnju temu (stari rukopisi,
 * promijenjen naslov, ručni unos). Presude i uklanjanja sprema domaćin; bilješka koraka imenuje svaki uklonjeni i
 * blokirani izvor. Naplata i prijava zaustavljaju korak s istim razlogom kao drugdje; drugi pad ostavlja izvore
 * neprovjerenima (Katedra ih ne koristi) i to piše u bilješci.
 */
export async function screenExistingSources(input: SourceStageInput & { topic: string; question: string }): Promise<SourceStageResult> {
  const { manuscript, signal } = input
  const projectId = manuscript.projectId
  const pendingSources = sourcesToScreen(manuscript)
  if (!pendingSources.length) return { kind: 'ok', manuscript, note: '' }
  if (topicNormalLength(input.topic) < 3) return { kind: 'pause', message: SCREEN_NEEDS_TITLE }
  if (!input.updateSources) return { kind: 'pause', message: SCREEN_FAILED }
  input.setActivity(`Provjeravam relevantnost ${pendingSources.length} ${plural(pendingSources.length, 'izvora', 'izvora', 'izvora')} koji su već u radu…`)
  const outcome = await screenWorkSources({ sources: pendingSources, topic: input.topic, question: input.question, screenSources: input.screenSources, signal })
  const { update } = outcome.result
  const saved = !(Object.keys(update.screenings).length || update.remove.length) || await input.updateSources(update, projectId)
  if (outcome.kind === 'aborted') return { kind: 'aborted' }
  if (!saved) {
    return { kind: 'pause', message: 'Presude provjere izvora nije bilo moguće spremiti u rad. Pokušaj ponovno.' }
  }
  const note = workScreeningNote(outcome.result)
  if (outcome.kind === 'error') return { kind: 'pause', message: `Provjera relevantnosti izvora u radu nije dovršena, pa se neprovjereni izvori ne koriste. ${SCREEN_FAILED}`, cause: outcome.cause }
  return { kind: 'ok', manuscript: { ...manuscript, sources: applyScreeningUpdate(manuscript.sources, update) }, note }
}

/** Po jedan odlomak svakog izvora s punim tekstom, za korak plana (ista oznaka građe kao pri pisanju). */
export async function planStepEvidence(store: EvidenceStore, manuscript: ManuscriptV1): Promise<EvidenceSnapshot[]> {
  const usable = sourcesForAi(manuscript)
  if (!usable.length) return []
  try {
    const records = await store.list(manuscript.projectId)
    return planEvidence({ records, sourceIds: usable.map((source) => source.id), workTitle: manuscript.title, queries: foundSources.get(manuscript.projectId).queries })
  } catch { return [] }
}

/** Izvori rada s pročitanim punim tekstom (lokalni zapisi): oznaka građe ista je i kad im odlomci nisu uz korak. */
export async function readSourceIds(store: EvidenceStore, manuscript: ManuscriptV1): Promise<string[]> {
  const usable = new Set(sourcesForAi(manuscript).map((source) => source.id))
  try { return (await store.list(manuscript.projectId)).filter((record) => usable.has(record.sourceId) && record.passages.length > 0).map((record) => record.sourceId) } catch { return [] }
}

/**
 * Odlomci za poglavlje: zapisi iz lokalnog evidence storea (dohvaćeni ili studentovi PDF-ovi) samo
 * za izvore na popisu rada, rangirani prema naslovu, planu dijela, temi i upitima pretrage.
 */
export async function chapterEvidence(store: EvidenceStore, manuscript: ManuscriptV1, sectionId: string, plan: AutopilotPlan | null): Promise<EvidenceSnapshot[]> {
  // Odlomci samo izvora koje Katedra smije koristiti (probir relevantnosti za temu, source-verdict.ts).
  const usable = sourcesForAi(manuscript)
  if (!usable.length) return []
  const section = manuscript.sections.find((item) => item.id === sectionId)
  if (!section) return []
  let records
  try { records = await store.list(manuscript.projectId) } catch { return [] }
  return sectionEvidence({ records, sourceIds: usable.map((source) => source.id), section, plan, workTitle: manuscript.title, queries: foundSources.get(manuscript.projectId).queries, titles: new Map(usable.map((source) => [source.id, source.title])) })
}

/**
 * Odlomci za pisanje na serveru: za svako poglavlje koje run piše isti izbor koji bi poglavlje dobilo u pregledniku
 * (chapterEvidence). Server ih provjerava i zamrzava uz run (lib/agents/autopilot-run), pa poglavlja na serveru pišu
 * iz istog punog teksta i mogu biti "provjerena". Zbroj ostaje unutar SERVER_AUTOPILOT_EVIDENCE_CHARS: poglavlje koje
 * više ne stane ide bez odlomaka (pokrivenost to iskreno pokaže), nikad s odrezanim dijelom.
 */
export async function serverRunEvidence(store: EvidenceStore, manuscript: ManuscriptV1, plan: AutopilotPlan | null, excluded: ReadonlySet<string> = new Set(), limit = SERVER_AUTOPILOT_EVIDENCE_CHARS): Promise<Record<string, EvidenceSnapshot[]>> {
  const out: Record<string, EvidenceSnapshot[]> = {}
  let total = 0
  for (const section of chapterSectionsToWrite(manuscript)) {
    if (excluded.has(section.id)) continue
    const passages = (await chapterEvidence(store, manuscript, section.id, plan)).filter((passage) => passage.text.trim())
    const size = passages.reduce((sum, passage) => sum + passage.text.length, 0)
    if (!passages.length || total + size > limit) continue
    total += size
    out[section.id] = passages
  }
  return out
}
