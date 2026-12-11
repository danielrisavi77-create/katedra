// Tvrde provjere nad Katedrinim radom: izvori, specifikacija, linter, opseg i curenje izvornika kroz popis literature.
import { lintReport } from '../../language/croatian'
import { matchExclusion, type SourceExclusion } from '../../server/sources/exclusion'
import type { SourceCandidate } from '../../server/sources/types'
import { countWords, runRubric, type QualityManuscript, type QualitySource, type QualitySpec } from '../rubric'
import type { ObranjeniCase } from './case'

export interface ObranjeniSource extends QualitySource { verified?: boolean; doi?: string; url?: string }
export interface ObranjeniManuscript extends Omit<QualityManuscript, 'sources'> { sources: ObranjeniSource[] }
export interface HardCheck { name: string; ok: boolean; detail: string }
export interface HardChecksResult {
  ok: boolean
  checks: HardCheck[]
  counts: { sources: number; verifiedSources: number; sourcesWithLocator: number; words: number; lintTotal: number; lintErrors: number; rubricFails: number; leakedSources: number }
}

function toCandidate(s: ObranjeniSource): SourceCandidate {
  const authors = (s.authors ?? '').split(/[;&]/).map((a) => a.trim()).filter(Boolean).map((a) => {
    const [family, given] = a.includes(',') ? a.split(',').map((x) => x.trim()) : [a.split(/\s+/).slice(-1)[0] ?? a, a.split(/\s+/).slice(0, -1).join(' ')]
    return { family: family ?? '', given: given ?? '' }
  })
  return {
    id: s.id ?? `ms:${s.title ?? ''}`, title: s.title ?? '', authors, year: s.year ? Number(s.year) || null : null, venue: null, type: 'other', doi: s.doi ?? null,
    url: s.url ?? null, oaPdfUrl: null, abstract: null, language: null, citedBy: null, provider: [], peerReviewed: false, retrievedAt: '',
  }
}

/** Drugi sloj zastite od curenja: izvornik se ne smije pojaviti u popisu literature gotovog rada. */
export function leakedSources(sources: readonly ObranjeniSource[], exclusion: SourceExclusion): ObranjeniSource[] {
  return sources.filter((s) => matchExclusion(toCandidate(s), exclusion) !== null)
}

export function runHardChecks(manuscript: ObranjeniManuscript, testCase: ObranjeniCase, spec: QualitySpec & { minSources?: { total: number } }, exclusion: SourceExclusion): HardChecksResult {
  const text = manuscript.sections.map((s) => s.text).join('\n\n')
  const words = countWords(text)
  const sources = manuscript.sources
  const verified = sources.filter((s) => s.verified).length
  const located = sources.filter((s) => s.doi || s.url).length
  const rubric = runRubric(manuscript as QualityManuscript, { spec })
  const rubricFails = rubric.findings.filter((f) => f.severity === 'fail').length
  const lint = lintReport(text)
  const leaks = leakedSources(sources, exclusion)
  const checks: HardCheck[] = []
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail: ok ? '' : detail })
  const min = spec.minSources?.total ?? 0
  add('izvori: najmanji broj', sources.length >= min, `${sources.length} < ${min}`)
  add('izvori: svi provjereni', sources.length > 0 && verified === sources.length, `${verified} od ${sources.length} provjereno`)
  add('izvori: svaki ima DOI ili poveznicu', sources.length > 0 && located === sources.length, `${located} od ${sources.length} ima lokator`)
  add('opseg unutar raspona slucaja', words >= testCase.wordCount.min && words <= testCase.wordCount.max, `${words} izvan ${testCase.wordCount.min} do ${testCase.wordCount.max}`)
  add('specifikacija: bez pada rubrike', rubricFails === 0, `${rubricFails} nalaza razine fail`)
  add('linter: bez grešaka', lint.bySeverity.greska === 0, `${lint.bySeverity.greska} grešaka`)
  add('curenje: izvornik nije u literaturi', leaks.length === 0, `${leaks.length} izvora odgovara izvorniku`)
  return {
    ok: checks.every((c) => c.ok), checks,
    counts: { sources: sources.length, verifiedSources: verified, sourcesWithLocator: located, words, lintTotal: lint.total, lintErrors: lint.bySeverity.greska, rubricFails, leakedSources: leaks.length },
  }
}
