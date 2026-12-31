// RP7 u pregledniku: nacrt poglavlja po potpoglavlju (pisanje.md §1.2), determinističke provjere (lib/agents/
// autopilot-checks) i najviše jedan ciljani mehanički popravak koji verify-rewrite mora prihvatiti. Isti modul provjera
// koristi autopilot na serveru. Upute modelu gradi server: ovdje idu samo vrsta zadatka, broj potpoglavlja i nalazi.
//
// Pokrivenost dokazima (RP1) mjeri isti čisti modul kao server (lib/academic/evidence-coverage kroz measureCoverage),
// nad odlomcima koje poglavlje šalje modelu. Poglavlje bez ikakve građe staje prije prvog poziva modela (treba
// autora, bez troška), a poglavlje s punim tekstom svih planiranih izvora može biti "provjereno" i u pregledniku.
// Bez popisa izvora (stariji pozivatelj) pokrivenost ostaje "nije izmjerena", nikad "prošla".
import {
  acceptFix, acceptRevision, coverageBlocks, draftParts, revisionPlan, revisionRemainder, fixFindings, fixUnit, measureCoverage, previousPartTail, rewriteReasons, runChapterChecks, stitchParts,
  summarizeChecks, worstCategory, MAX_CHECK_ATTEMPTS, type AutopilotChecksV1, type CoverageState, type DraftPart,
} from '../../../../lib/agents/autopilot-checks'
import { mergeAnswerNotes, splitAnswerNotes } from '../../../../lib/academic/answer-notes'
import type { DisciplineId } from '../../../../lib/academic/disciplines'
import type { WritingTask, WritingTaskContext } from '../../../../lib/manuscript/ai-task-contract'
import type { AutopilotPlan } from '../../../../lib/manuscript/autopilot'
import type { ManuscriptMetaV1, ManuscriptSectionV1, ManuscriptSourceV1 } from '../../../../lib/manuscript/types'

export type ChapterStream = (task: WritingTask, context: Omit<WritingTaskContext, 'manuscript'>, onText: (full: string) => void) => Promise<string>

export interface CheckedChapterInput {
  section: Pick<ManuscriptSectionV1, 'id' | 'title' | 'kind'>
  plan: AutopilotPlan | null
  previousChapter: { title: string; text: string } | null
  evidence?: WritingTaskContext['evidence']
  /** Izvori s pročitanim punim tekstom, i oni čiji odlomci nisu izabrani za ovo poglavlje. */
  fullTextIds?: readonly string[]
  /** Popis izvora rada: s njim se mjeri pokrivenost dokazima (bez njega "nije izmjerena"). */
  sources?: readonly ManuscriptSourceV1[]
  /** Studentovi podaci za usporedbu brojki poglavlja s izračunom. */
  studentData?: ManuscriptMetaV1['studentData']
  citationStyle?: string
  /** Fusnote ranijih poglavlja, redom; bez njih provjera "prvo puni pa skraćeni oblik" nije izvedena. */
  priorFootnotes?: readonly string[]
  /** Tekst ranijih poglavlja: prag značajnosti, presude hipotezama i oznake jednadžbi vrijede za cijeli rad. */
  priorText?: string
  /** Ranija poglavlja ovog pisanja po sekciji: server iz njih vadi rezultate i odluke za ovaj dio. */
  proposed?: Record<string, string>
  /** Struka rada za provjere po struci (Val 4). */
  discipline?: DisciplineId
  stream: ChapterStream
  /** Tekst koji studio prikazuje dok nastaje (složeni dijelovi i dio koji upravo stiže). */
  show: (text: string) => void
  /** Greška koju popravak ne smije progutati (prekid, prijava, Pass, pravila fakulteta). */
  isFatal: (error: unknown) => boolean
  /**
   * Prethodni krug istog poglavlja s blokirajućim nalazom (dio B): prepisuju se samo potpoglavlja s nalazom, a ostala
   * se preuzimaju bez poziva modela. Bez njega poglavlje se piše cijelo.
   */
  previous?: { attempt: number; text: string; checks: AutopilotChecksV1 } | null
  /** Potpoglavlja napisana prije prekida: preuzimaju se bez poziva modela ako im je naslov u planu isti. */
  done?: ReadonlyArray<{ index: number; heading: string; text: string }>
  /** Dovršeno potpoglavlje, čim stigne. */
  onPart?: (part: { index: number; heading: string; text: string }) => void
}

export type CheckedChapterResult =
  | { kind: 'done'; text: string; checks: AutopilotChecksV1; notes: string[] }
  /** Dio je napisan, a sljedeći poziv nije uspio: plaćeni dijelovi ostaju vidljivi, poglavlje je prekinuto. */
  | { kind: 'partial'; text: string; error: unknown; notes: string[] }
  /** Poglavlje nema građe: staje prije prvog poziva modela s pitanjima za autora (pravilo 2, treća kategorija). */
  | { kind: 'needs_author'; checks: AutopilotChecksV1 }

export async function writeCheckedChapter(input: CheckedChapterInput): Promise<CheckedChapterResult> {
  const { section, plan } = input
  // Popis napomena nakon teksta (RUČNO PROVJERI) nije dio rada: tijelo ide u poglavlje i provjere, napomene uz poglavlje.
  let notes: string[] = []
  const stream: ChapterStream = async (task, context, onText) => {
    const split = splitAnswerNotes(await input.stream(task, context, (full) => onText(splitAnswerNotes(full).body)))
    notes = mergeAnswerNotes(notes, split.notes)
    return split.body
  }
  const evidence = { ...(input.evidence?.length ? { evidence: input.evidence } : {}), ...(input.fullTextIds?.length ? { fullTextIds: [...input.fullTextIds] } : {}) }
  const coverage: CoverageState = input.sources ? measureCoverage(plan, section, input.sources, input.evidence ?? []) : 'nije_izmjereno'
  if (coverageBlocks(coverage)) {
    const run = runChapterChecks({ text: '', section, plan, parts: null, coverage, citationStyle: input.citationStyle })
    return { kind: 'needs_author', checks: summarizeChecks({ text: '', run, coverage, parts: null, fix: null }) }
  }
  const parts = draftParts(plan, section)
  const revision = parts ? revisionPlan(parts, input.previous ?? null) : null
  const revisionTrace: AutopilotChecksV1['revision'] = revision ? { fromAttempt: revision.fromAttempt, kept: [...revision.kept.keys()], rewritten: [] } : undefined
  let written: Array<{ part: DraftPart; text: string }> | null = null
  let paid = 0
  let text: string
  if (parts) {
    written = []
    const earlier = new Map(revision ? [] : (input.done ?? []).filter((item) => item.text.trim()).map((item) => [`${item.index}:${item.heading}`, item.text] as const))
    for (const part of parts) {
      const resumed = earlier.get(`${part.index}:${part.heading}`)
      const kept = revision?.kept.get(part.index) ?? resumed
      if (resumed !== undefined) paid += 1
      if (kept !== undefined) { written.push({ part, text: kept }); if (resumed !== undefined) input.show(stitchParts(written)); continue }
      const stitched = stitchParts(written)
      const previous = written.length
        ? { title: `${section.title}, ${written[written.length - 1].part.heading}`, text: previousPartTail(stitched) }
        : input.previousChapter
      const prefix = `${stitched ? `${stitched}\n\n` : ''}${part.heading}\n\n`
      const target = revision?.rewrite.get(part.index)
      try {
        const output = (await stream({ kind: 'chapter_draft', sectionId: section.id, part: part.index }, {
          plan, previousChapter: previous, proposed: { ...input.proposed, ...(stitched ? { [section.id]: stitched } : {}) }, ...evidence, ...(target ? { revision: { findings: target.findings, previous: target.previous } } : {}),
        }, (full) => input.show(prefix + full))).trim()
        paid += 1
        if (target) {
          const verdict = acceptRevision(target, output, { citationStyle: input.citationStyle })
          written.push({ part, text: verdict.safe ? output : target.previous })
          revisionTrace?.rewritten.push({ part: part.index, applied: verdict.safe, reasons: verdict.safe ? [] : rewriteReasons(verdict) })
        } else written.push({ part, text: output })
        input.onPart?.({ index: part.index, heading: part.heading, text: written[written.length - 1].text })
      } catch (error) {
        if (!paid) throw error
        // Revizija ne gubi postojeci tekst: ostala potpoglavlja zadrzavaju tekst prethodnog kruga.
        if (revision) written.push(...revisionRemainder(revision, parts, written.length).map(({ part: item, text: body }) => ({ part: item, text: body })))
        return { kind: 'partial', text: stitchParts(written), error, notes }
      }
    }
    text = stitchParts(written)
  } else {
    text = (await stream({ kind: 'chapter_draft', sectionId: section.id }, { plan, previousChapter: input.previousChapter, proposed: input.proposed ?? {}, ...evidence }, input.show)).trim()
  }
  input.show(text)

  let checked = runChapterChecks({ text, section, plan, parts: written, coverage, citationStyle: input.citationStyle, priorFootnotes: input.priorFootnotes, priorText: input.priorText, sources: input.sources, studentData: input.studentData, discipline: input.discipline })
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
        checked = runChapterChecks({ text, section, plan, parts: written, coverage, citationStyle: input.citationStyle, priorFootnotes: input.priorFootnotes, priorText: input.priorText, sources: input.sources, studentData: input.studentData, discipline: input.discipline })
        input.show(text)
      } else fix = { attempted: true, applied: false, reasons: rewriteReasons(verdict) }
    } catch (error) {
      if (input.isFatal(error)) throw error
      fix = { attempted: true, applied: false, reasons: ['popravak nije dovršen'] }
    }
  }
  return { kind: 'done', text, checks: summarizeChecks({ text, run: checked, coverage, parts: written, fix, ...(revisionTrace ? { revision: revisionTrace } : {}) }), notes }
}

export type ChapterRoundsResult =
  | Exclude<CheckedChapterResult, { kind: 'done' }>
  /** `blocked`: razlog zbog kojeg pisanje staje (treba autora ili nalaz i nakon zadnjeg pokušaja); null kad poglavlje prolazi. */
  | (Extract<CheckedChapterResult, { kind: 'done' }> & { blocked: string | null })

/**
 * Krugovi jednog poglavlja kao u studiju (i u probi radova): blokirajući nalaz traži novi nacrt, najviše
 * MAX_CHECK_ATTEMPTS pokušaja (deadlock guard); "treba autora" staje odmah. `done` vrijedi samo za prvi krug.
 */
export async function writeCheckedRounds(
  input: Omit<CheckedChapterInput, 'previous'>,
  hooks: { onRound: (round: number) => void; onDone: (result: Extract<CheckedChapterResult, { kind: 'done' }>) => void },
): Promise<ChapterRoundsResult> {
  // Dio B: krug nakon blokirajućeg nalaza prepisuje samo potpoglavlja s nalazom (ostala ostaju iz prošlog kruga).
  let previous: CheckedChapterInput['previous'] = null
  for (let round = 1; ; round += 1) {
    hooks.onRound(round)
    const result = await writeCheckedChapter({ ...input, previous, done: round === 1 ? input.done : undefined })
    if (result.kind !== 'done') return result
    if (!result.text) throw new Error('Katedra nije vratila tekst. Pokušaj ponovno.')
    hooks.onDone(result)
    const worst = worstCategory(result.checks.hard)
    if (!worst) return { ...result, blocked: null }
    previous = { attempt: round, text: result.text, checks: result.checks }
    if (worst === 'treba_autora') return { ...result, blocked: `Treba autora: ${result.checks.questions.join(' ')}` }
    if (round >= MAX_CHECK_ATTEMPTS) return { ...result, blocked: `Blokirajući nalaz ostao je i nakon ${MAX_CHECK_ATTEMPTS} pokušaja: ${result.checks.hard[0]?.message ?? 'nepoznat nalaz'}. Pisanje staje; pogledaj nalaz uz poglavlje.` }
  }
}
