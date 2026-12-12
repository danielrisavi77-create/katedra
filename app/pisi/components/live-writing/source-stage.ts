/**
 * Korak "Izvori" u autopilotu: prije plana (plan imenuje izvore po poglavlju) Katedra traži izvore u registrima, student u kratkom
 * prozoru može ukloniti one koje ne želi, odabrani ulaze u rad (porijeklo registar), a za izvore s
 * otvorenim pristupom dohvaća se puni tekst i odlomci se spremaju lokalno (lib/evidence). Pisanje
 * poglavlja zatim šalje najbolje odlomke kao dokaze. Bez modela i bez naplate (upiti su
 * deterministički); s manje izvora od minimuma struke autopilot staje i ne piše.
 */

import { sectionEvidence } from '../../../../lib/evidence/snapshot'
import type { EvidenceStore } from '../../../../lib/evidence/store'
import type { EvidenceSnapshot } from '../../../../lib/manuscript/ai-task-contract'
import { chapterSectionsToWrite, type AutopilotPlan } from '../../../../lib/manuscript/autopilot'
import { SERVER_AUTOPILOT_EVIDENCE_CHARS } from '../../../../lib/manuscript/server-autopilot'
import {
  candidateToManuscriptSource, discoverRequestBody, fetchFullTexts, foundSources, fullTextTargets, newCandidates, requestDiscover, sourceVerdict,
  type DiscoverResponse,
} from '../../../../lib/manuscript/source-discovery'
import type { ManuscriptSourceV1, ManuscriptV1 } from '../../../../lib/manuscript/types'

/** Prozor u kojem student može ukloniti pronađene izvore prije nego što uđu u rad. */
export const SOURCE_GRACE_MS = 8000

export type SourceStageResult =
  | { kind: 'ok'; manuscript: ManuscriptV1; note: string }
  | { kind: 'pause'; message: string }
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
}

const plural = (n: number, one: string, few: string, many: string) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many)

export async function runSourceStage(input: SourceStageInput): Promise<SourceStageResult> {
  const { manuscript, signal } = input
  const projectId = manuscript.projectId
  const fetchImpl = input.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args))
  foundSources.set(projectId, { candidates: [], excluded: [], fullText: {}, queries: [], phase: 'searching', message: undefined })
  input.setActivity('Tražim izvore u bibliografskim registrima (OpenAlex, Crossref, Hrčak)…')

  const body = discoverRequestBody(manuscript, input.plan)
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

  const fresh = found ? newCandidates(found.candidates, manuscript.sources) : []
  if (fresh.length) {
    foundSources.set(projectId, { candidates: fresh, maybe: found?.maybe ?? [], queries: found?.queries ?? [], phase: 'review' })
    input.setActivity(`Pronađeno ${fresh.length} ${plural(fresh.length, 'izvor', 'izvora', 'izvora')} u registrima. Ukloni one koje ne želiš; nastavljam za nekoliko sekundi.`)
    await foundSources.waitReview(projectId, input.graceMs, signal)
    if (signal.aborted) return { kind: 'aborted' }
  }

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
  const pool = [...chosen, ...(found?.candidates ?? []).filter((candidate) => !chosen.some((item) => item.id === candidate.id))]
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
    added.length ? `Dodano ${added.length} ${plural(added.length, 'izvor', 'izvora', 'izvora')} iz registara (metapodaci iz registra, provjeri ih).` : 'Registri nisu dali nove izvore.',
    targets.length ? `Puni tekst pročitan za ${read} od ${targets.length}.` : '',
    `Na popisu ${next.sources.length}.`,
    searchError ? `Pretraga: ${searchError}` : '',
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
