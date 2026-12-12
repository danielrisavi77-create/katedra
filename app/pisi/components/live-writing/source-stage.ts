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

import { sectionEvidence } from '../../../../lib/evidence/snapshot'
import type { EvidenceStore } from '../../../../lib/evidence/store'
import type { EvidenceSnapshot } from '../../../../lib/manuscript/ai-task-contract'
import { chapterSectionsToWrite, type AutopilotPlan } from '../../../../lib/manuscript/autopilot'
import { SERVER_AUTOPILOT_EVIDENCE_CHARS } from '../../../../lib/manuscript/server-autopilot'
import type { SourceScreenSnapshot } from '../../../../lib/manuscript/ai-task-contract'
import {
  candidateToManuscriptSource, discoverRequestBody, discoverTopic, fetchFullTexts, foundSources, fullTextTargets, newCandidates, proposedConceptCache, requestDiscover,
  screenSnapshot, sourceVerdict, type DiscoverResponse,
} from '../../../../lib/manuscript/source-discovery'
import { applyModelScreening, parseConceptAnswer, parseScreenAnswer, type ProposedConceptRow } from '../../../../lib/manuscript/source-screening'
import { searchWebForSources, type WebHit } from '../../../../lib/manuscript/source-web'
import type { ManuscriptSourceV1, ManuscriptV1 } from '../../../../lib/manuscript/types'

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
  /** source_screen kroz /api/chat (naplaćeno); vraća sirovi odgovor modela. */
  screenSources: (snapshot: SourceScreenSnapshot) => Promise<string>
  /**
   * source_web_search kroz /api/chat (naplaćeno po tokenima i pretrazi): web pretraga modelom je prvi put do izvora,
   * registri potvrđuju metapodatke i dopunjuju. Vraća JSON koji je server već provjerio. Bez nje (ili kad padne) izvore
   * traže samo registri.
   */
  searchWeb?: (snapshot: SourceScreenSnapshot) => Promise<string>
}

export const SCREEN_FAILED = 'Probir izvora modelom nije uspio, pa nijedan pronađeni izvor nije ušao u rad (bez probira izvori ne ulaze). Pokušaj ponovno ili dodaj izvore ručno u Literaturi.'

const isAbort = (error: unknown, signal: AbortSignal) => signal.aborted || (error instanceof DOMException && error.name === 'AbortError')

const plural = (n: number, one: string, few: string, many: string) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many)

export async function runSourceStage(input: SourceStageInput): Promise<SourceStageResult> {
  const { manuscript, signal } = input
  const projectId = manuscript.projectId
  const fetchImpl = input.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args))
  foundSources.set(projectId, { candidates: [], excluded: [], fullText: {}, queries: [], phase: 'searching', message: undefined })
  input.setActivity('Tražim izvore u bibliografskim registrima (OpenAlex, Crossref, Hrčak)…')

  const topic = discoverTopic(manuscript, input.plan)
  const question = (input.plan?.question ?? '').replace(/\s+/g, ' ').trim().slice(0, 500)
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

  const body = discoverRequestBody(manuscript, input.plan, undefined, concepts, web)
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
  const pending = found ? newCandidates(found.candidates, manuscript.sources) : []
  const reserve = found ? newCandidates(found.reserve, [...manuscript.sources, ...pending.map(candidateToManuscriptSource)]) : []
  let fresh: typeof pending = []
  let screenedMaybe: typeof pending = []
  // "ne" modela je konacno: isti izvor ne smije se vratiti na "mozda" ni iz popisa registra (found.maybe).
  let rejectedIds = new Set<string>()
  if (found && pending.length + reserve.length) {
    input.setActivity(`Provjeravam relevantnost ${pending.length + reserve.length} pronađenih izvora za temu…`)
    const snapshot = screenSnapshot({ topic, researchQuestion: question, concepts: found.concepts, candidates: pending, reserve })
    let raw: string
    try { raw = await input.screenSources(snapshot) } catch (error) {
      if (isAbort(error, signal)) return { kind: 'aborted' }
      foundSources.set(projectId, { phase: 'done', message: SCREEN_FAILED, maybe: found.maybe })
      return { kind: 'pause', message: SCREEN_FAILED, cause: error }
    }
    if (signal.aborted) return { kind: 'aborted' }
    const answer = parseScreenAnswer(raw)
    if (!answer.length) {
      foundSources.set(projectId, { phase: 'done', message: SCREEN_FAILED, maybe: found.maybe })
      return { kind: 'pause', message: SCREEN_FAILED }
    }
    const screenedIds = new Set(snapshot.candidates?.map((c) => c.id))
    const decided = applyModelScreening({ candidates: pending.filter((c) => screenedIds.has(c.id)), reserve: reserve.filter((c) => screenedIds.has(c.id)), answer, limit: Math.max(pending.length, 1) })
    fresh = decided.accepted
    screenedMaybe = decided.maybe
    rejectedIds = new Set(decided.rejected.map((c) => c.id))
  }
  const maybeList = [...screenedMaybe, ...(found?.maybe ?? []).filter((m) => !rejectedIds.has(m.id) && !screenedMaybe.some((x) => x.id === m.id) && !fresh.some((x) => x.id === m.id))]
  if (fresh.length) {
    foundSources.set(projectId, { candidates: fresh, maybe: maybeList, queries: found?.queries ?? [], phase: 'review' })
    input.setActivity(`Pronađeno ${fresh.length} ${plural(fresh.length, 'izvor', 'izvora', 'izvora')} u registrima (probrano za temu). Ukloni one koje ne želiš; nastavljam za nekoliko sekundi.`)
    await foundSources.waitReview(projectId, input.graceMs, signal)
    if (signal.aborted) return { kind: 'aborted' }
  } else if (found) foundSources.set(projectId, { maybe: maybeList, queries: found.queries })

  const chosen = newCandidates(fresh, manuscript.sources, new Set(foundSources.get(projectId).excluded))
  const added = chosen.map(candidateToManuscriptSource)
  let next = manuscript
  if (added.length) {
    if (!(await input.addSources(added, projectId))) {
      foundSources.set(projectId, { phase: 'done', message: 'Izvore nije bilo moguće spremiti u rad.' })
      return { kind: 'pause', message: 'Pronađene izvore nije bilo moguće spremiti u rad. Pokušaj ponovno.' }
    }
    next = { ...manuscript, sources: [...manuscript.sources, ...added] }
  }

  const verdict = sourceVerdict(next.sources.length, found?.minSources ?? null)
  if (verdict.ok === false) {
    const message = searchError ? `${verdict.message} (Pretraga: ${searchError})` : verdict.message
    foundSources.set(projectId, { phase: 'done', message })
    return { kind: 'pause', message }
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
      onResult: (id, ok) => foundSources.set(projectId, (current) => ({ fullText: { ...current.fullText, [id]: ok ? 'read' : 'none' } })),
    })
    if (signal.aborted) return { kind: 'aborted' }
    for (const record of result.records) {
      try { await input.evidenceStore.put(projectId, record); read += 1 } catch {
        foundSources.set(projectId, (current) => ({ fullText: { ...current.fullText, [record.sourceId]: 'none' } }))
      }
    }
    foundSources.set(projectId, (current) => ({ fullText: Object.fromEntries(Object.entries(current.fullText).map(([id, state]) => [id, state === 'pending' ? 'none' : state])) }))
  }
  foundSources.set(projectId, { phase: 'done' })
  const note = [
    added.length ? `Dodano ${added.length} ${plural(added.length, 'izvor', 'izvora', 'izvora')} (web pretraga i registri; metapodaci iz registra ili web pretrage, provjeri ih).` : 'Registri nisu dali nove izvore.',
    targets.length ? `Puni tekst pročitan za ${read} od ${targets.length}.` : '',
    `Na popisu ${next.sources.length}.`,
    searchError ? `Pretraga: ${searchError}` : '',
    webNote,
    conceptNote,
  ].filter(Boolean).join(' ')
  return { kind: 'ok', manuscript: next, note }
}

/**
 * Odlomci za poglavlje: zapisi iz lokalnog evidence storea (dohvaćeni ili studentovi PDF-ovi) samo
 * za izvore na popisu rada, rangirani prema naslovu, planu dijela, temi i upitima pretrage.
 */
export async function chapterEvidence(store: EvidenceStore, manuscript: ManuscriptV1, sectionId: string, plan: AutopilotPlan | null): Promise<EvidenceSnapshot[]> {
  if (!manuscript.sources.length) return []
  const section = manuscript.sections.find((item) => item.id === sectionId)
  if (!section) return []
  let records
  try { records = await store.list(manuscript.projectId) } catch { return [] }
  return sectionEvidence({ records, sourceIds: manuscript.sources.map((source) => source.id), section, plan, workTitle: manuscript.title, queries: foundSources.get(manuscript.projectId).queries })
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
