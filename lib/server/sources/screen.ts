// Opcionalne AI kuke: sirenje upita i ocjena relevantnosti sazetaka. Sučelja su ovdje, model dolazi izvana
// (npr. Haiku preko usmjerivaca modela). Model nikad ne dodaje izvore: smije samo vratiti ocjenu za DANE id-ove,
// a sve ostalo se odbacuje.
import type { SourceCandidate } from './types'

export type ScreenVerdict = 'yes' | 'maybe' | 'no'

export interface ScreenRequest {
  topic: string
  inclusion: string[]
  exclusion: string[]
  items: Array<{ id: string; title: string; abstract: string | null; year: number | null }>
}

/** Ocjena po kandidatu. Povratni oblik je nepouzdan (model), pa se validira. */
export type ScreenFn = (request: ScreenRequest) => Promise<unknown>

export interface ExpandRequest { topic: string; seeds: string[]; max: number }
export type ExpandFn = (request: ExpandRequest) => Promise<unknown>

const VERDICTS: ReadonlySet<string> = new Set(['yes', 'maybe', 'no'])

export interface ScreenOutcome { verdicts: Map<string, ScreenVerdict>; ignored: number }

export async function screenCandidates(
  candidates: readonly SourceCandidate[],
  fn: ScreenFn,
  info: { topic: string; inclusion: string[]; exclusion: string[] },
): Promise<ScreenOutcome> {
  const given = new Set(candidates.map((c) => c.id))
  const raw = await fn({ ...info, items: candidates.map((c) => ({ id: c.id, title: c.title, abstract: c.abstract, year: c.year })) })
  const verdicts = new Map<string, ScreenVerdict>()
  let ignored = 0
  const list = Array.isArray(raw) ? raw : []
  for (const entry of list) {
    const id = (entry as { id?: unknown })?.id
    const verdict = (entry as { verdict?: unknown })?.verdict
    if (typeof id !== 'string' || !given.has(id) || typeof verdict !== 'string' || !VERDICTS.has(verdict) || verdicts.has(id)) { ignored += 1; continue }
    verdicts.set(id, verdict as ScreenVerdict)
  }
  return { verdicts, ignored }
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
