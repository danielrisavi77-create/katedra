// Puni tekst za benchmark: isti put kao produkcija (/api/sources/fetch): DOI, OA lokacija iz
// registara (trustCandidateUrl: false), i PDF web pogotka bez DOI-ja (webPdfUrl). Razlika: benchmark smije i PDF izvora koji je probir
// ocijenio "da" na drugoj domeni, a produkcija samo sluzbene domene; ekstrakcija u izoliranoj niti, zapis pod id-om izvora iz rada.
// Odlomci zatim idu kroz sectionEvidence (lib/evidence/snapshot.ts) kao u pregledniku.
import { recordForSource } from '../../evidence/snapshot'
import type { EvidenceSourceRecord } from '../../evidence/types'
import { FULLTEXT_MAX_DOIS, fullTextTargets, openalexIdOf } from '../../manuscript/source-discovery'
import { ingestOpenFullText, type FullTextCandidate, type IngestFullTextResult } from '../../server/sources/fulltext'
import type { SourceCandidate } from '../../server/sources/types'
import { withReadLink } from '../../server/sources/source-link'
import { webUrlKey } from '../../manuscript/source-web'

/** Isti broj DOI-ja kao autopilot u pregledniku: benchmark mjeri ono sto produkcija stvarno dohvaca. */
export const BENCHMARK_FULLTEXT_MAX = FULLTEXT_MAX_DOIS

export interface FullTextReport {
  /** Izvori (DOI, OpenAlex ID ili PDF web pogotka) za koje je dohvat pokušan. */
  attempted: number
  /** Izvori za koje su odlomci izvučeni. */
  withPassages: number
  passages: number
  failures: Record<string, number>
  /** version: verzija otvorene kopije (OpenAlex/Unpaywall); pagination dropped = druga verzija, odlomci bez stranica. */
  sources: Array<{ id: string; ok: boolean; passages: number; code?: string; message?: string; via?: string; version?: string | null; pagination?: 'listed' | 'dropped'; attempts?: Array<{ via: string; host: string; failure: string }> }>
}

export interface CaseFullText { records: EvidenceSourceRecord[]; report: FullTextReport }

export type IngestFn = (candidate: FullTextCandidate, options: { trustCandidateUrl: false; deadline: number; signedLink?: true }) => Promise<IngestFullTextResult>

/** Oznaka potpisa samo za mjerenje: ovdje nema klijenta kojem bi se vjerovalo, a politika poveznica (isLinkAllowed) ostaje ista. */
const BENCH_KEY = Buffer.from('katedra-obranjeni')
const BENCH_BINDING = { userId: 'obranjeni', projectId: 'obranjeni' }

/** Poveznica web pogotka postaje čitljiva kao u /api/sources/discover: bez toga proba ne čita zakone i izvješća koje aplikacija čita. */
export function withBenchmarkReadLink(candidate: SourceCandidate): SourceCandidate {
  const key = candidate.webPageUrl ? webUrlKey(candidate.webPageUrl) : null
  return candidate.readLink || !key ? candidate : withReadLink(candidate, new Set([key]), BENCH_BINDING, BENCH_KEY)
}

export async function fetchCaseFullText(input: { candidates: readonly SourceCandidate[]; max?: number; ingest?: IngestFn; deadlineMsPerSource?: number; clock?: () => number }): Promise<CaseFullText> {
  const ingest: IngestFn = input.ingest ?? ((candidate, options) => ingestOpenFullText(candidate, options))
  const clock = input.clock ?? (() => Date.now())
  const candidates = input.candidates.map(withBenchmarkReadLink)
  const targets = fullTextTargets(candidates, new Set(candidates.map((candidate) => candidate.id)), input.max ?? BENCHMARK_FULLTEXT_MAX)
  const records: EvidenceSourceRecord[] = []
  const report: FullTextReport = { attempted: targets.length, withPassages: 0, passages: 0, failures: {}, sources: [] }
  for (const target of targets) {
    let got: IngestFullTextResult
    try {
      const link = target.readLink
      got = link ? await ingest({ doi: target.doi, oaPdfUrl: null, title: target.title, type: target.type, webPdfUrl: link.url, ...(link.openalex ? { openalexId: link.openalex } : {}) }, { trustCandidateUrl: false, signedLink: true, deadline: clock() + (input.deadlineMsPerSource ?? 40_000) }) : await ingest({ doi: target.doi, oaPdfUrl: null, title: target.title, type: target.type, firstPage: target.firstPage ?? null, ...(openalexIdOf(target) ? { openalexId: openalexIdOf(target) } : {}), ...(target.webPdfUrl ? { webPdfUrl: target.webPdfUrl, authors: target.authors.map((author) => author.family) } : {}) }, { trustCandidateUrl: false, deadline: clock() + (input.deadlineMsPerSource ?? 40_000) })
    } catch {
      got = { ok: false, code: 'fetch_failed', attempts: [] }
    }
    if (got.ok && got.record.passages.length > 0) {
      records.push(recordForSource(got.record, target.id))
      report.withPassages += 1
      report.passages += got.record.passages.length
      report.sources.push({ id: target.id, ok: true, passages: got.record.passages.length, via: got.location.via, version: got.location.version, pagination: got.pagination })
    } else {
      const code = got.ok === false ? got.code : 'empty'
      report.failures[code] = (report.failures[code] ?? 0) + 1
      report.sources.push({ id: target.id, ok: false, passages: 0, code, ...(got.ok === false && got.message ? { message: got.message } : {}), ...(got.ok === false && got.attempts.length ? { attempts: got.attempts } : {}) })
    }
  }
  return { records, report }
}
