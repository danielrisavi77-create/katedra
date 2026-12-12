// RP7 u pregledniku: nacrt poglavlja po potpoglavlju (pisanje.md §1.2), determinističke provjere (lib/agents/
// autopilot-checks) i najviše jedan ciljani mehanički popravak koji verify-rewrite mora prihvatiti. Isti modul provjera
// koristi autopilot na serveru. Upute modelu gradi server: ovdje idu samo vrsta zadatka, broj potpoglavlja i nalazi.
//
// Pokrivenost dokazima (RP1) mjeri isti čisti modul kao server (lib/academic/evidence-coverage kroz measureCoverage),
// nad odlomcima koje poglavlje šalje modelu. Poglavlje bez ikakve građe staje prije prvog poziva modela (treba
// autora, bez troška), a poglavlje s punim tekstom svih planiranih izvora može biti "provjereno" i u pregledniku.
// Bez popisa izvora (stariji pozivatelj) pokrivenost ostaje "nije izmjerena", nikad "prošla".
import {
  acceptFix, coverageBlocks, draftParts, fixFindings, fixUnit, measureCoverage, previousPartTail, rewriteReasons, runChapterChecks, stitchParts,
  summarizeChecks, worstCategory, type AutopilotChecksV1, type CoverageState, type DraftPart,
} from '../../../../lib/agents/autopilot-checks'
import type { WritingTask, WritingTaskContext } from '../../../../lib/manuscript/ai-task-contract'
import type { AutopilotPlan } from '../../../../lib/manuscript/autopilot'
import type { ManuscriptSectionV1, ManuscriptSourceV1 } from '../../../../lib/manuscript/types'

export type ChapterStream = (task: WritingTask, context: Omit<WritingTaskContext, 'manuscript'>, onText: (full: string) => void) => Promise<string>

export interface CheckedChapterInput {
  section: Pick<ManuscriptSectionV1, 'id' | 'title' | 'kind'>
  plan: AutopilotPlan | null
  previousChapter: { title: string; text: string } | null
  evidence?: WritingTaskContext['evidence']
  /** Popis izvora rada: s njim se mjeri pokrivenost dokazima (bez njega "nije izmjerena"). */
  sources?: readonly ManuscriptSourceV1[]
  citationStyle?: string
  stream: ChapterStream
  /** Tekst koji studio prikazuje dok nastaje (složeni dijelovi i dio koji upravo stiže). */
  show: (text: string) => void
  /** Greška koju popravak ne smije progutati (prekid, prijava, Pass, pravila fakulteta). */
  isFatal: (error: unknown) => boolean
}

export type CheckedChapterResult =
  | { kind: 'done'; text: string; checks: AutopilotChecksV1 }
  /** Dio je napisan, a sljedeći poziv nije uspio: plaćeni dijelovi ostaju vidljivi, poglavlje je prekinuto. */
  | { kind: 'partial'; text: string; error: unknown }
  /** Poglavlje nema građe: staje prije prvog poziva modela s pitanjima za autora (pravilo 2, treća kategorija). */
  | { kind: 'needs_author'; checks: AutopilotChecksV1 }

export async function writeCheckedChapter(input: CheckedChapterInput): Promise<CheckedChapterResult> {
  const { section, plan, stream } = input
  const evidence = input.evidence?.length ? { evidence: input.evidence } : {}
  const coverage: CoverageState = input.sources ? measureCoverage(plan, section, input.sources, input.evidence ?? []) : 'nije_izmjereno'
  if (coverageBlocks(coverage)) {
    const run = runChapterChecks({ text: '', section, plan, parts: null, coverage, citationStyle: input.citationStyle })
    return { kind: 'needs_author', checks: summarizeChecks({ text: '', run, coverage, parts: null, fix: null }) }
  }
  const parts = draftParts(plan, section)
  let written: Array<{ part: DraftPart; text: string }> | null = null
  let text: string
  if (parts) {
    written = []
    for (const part of parts) {
      const stitched = stitchParts(written)
      const previous = written.length
        ? { title: `${section.title}, ${written[written.length - 1].part.heading}`, text: previousPartTail(stitched) }
        : input.previousChapter
      const prefix = `${stitched ? `${stitched}\n\n` : ''}${part.heading}\n\n`
      try {
        const output = await stream({ kind: 'chapter_draft', sectionId: section.id, part: part.index }, { plan, previousChapter: previous, ...evidence }, (full) => input.show(prefix + full))
        written.push({ part, text: output.trim() })
      } catch (error) {
        if (!written.length) throw error
        return { kind: 'partial', text: stitchParts(written), error }
      }
    }
    text = stitchParts(written)
  } else {
    text = (await stream({ kind: 'chapter_draft', sectionId: section.id }, { plan, previousChapter: input.previousChapter, ...evidence }, input.show)).trim()
  }
  input.show(text)

  let checked = runChapterChecks({ text, section, plan, parts: written, coverage, citationStyle: input.citationStyle })
  let fix: AutopilotChecksV1['fix'] = null
  if (text && worstCategory(checked.findings) === 'mehanicko') {
    const unit = fixUnit(checked.findings, written)
    const target = unit.part !== null && written ? written[unit.part - 1] : null
    const before = target ? target.text : text
    const headings = target ? [] : (written ?? []).map((item) => item.part.heading)
    try {
      const output = (await stream({ kind: 'improve', sectionId: section.id, selection: before }, { fixFindings: fixFindings(checked.findings) }, () => {})).trim()
      const verdict = acceptFix(before, output, { citationStyle: input.citationStyle, headings })
      if (verdict.safe) {
        if (target && written) { target.text = output; text = stitchParts(written) } else text = output
        fix = { attempted: true, applied: true, reasons: [] }
        checked = runChapterChecks({ text, section, plan, parts: written, coverage, citationStyle: input.citationStyle })
        input.show(text)
      } else fix = { attempted: true, applied: false, reasons: rewriteReasons(verdict) }
    } catch (error) {
      if (input.isFatal(error)) throw error
      fix = { attempted: true, applied: false, reasons: ['popravak nije dovršen'] }
    }
  }
  return { kind: 'done', text, checks: summarizeChecks({ text, run: checked, coverage, parts: written, fix }) }
}
