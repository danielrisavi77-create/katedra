// Završni pregled u pregledniku: cijeli rad (u dijelovima ako treba) i najviše jedan krug ciljanih popravaka kroz
// isti put kao mehanički popravak nacrta (zadatak improve s fixFindings, prihvat samo uz verify-rewrite). Svaki poziv ide
// kroz /api/chat; upute gradi server.
import { acceptFix } from '../../../../lib/agents/autopilot-checks'
import { splitAnswerNotes } from '../../../../lib/academic/answer-notes'
import type { WritingTask, WritingTaskContext } from '../../../../lib/manuscript/ai-task-contract'
import { parseAuditResponse, type AuditFinding, type AutopilotPlan, type BodyText } from '../../../../lib/manuscript/autopilot'
import { auditFixTargets, mergeReviewFindings, parseReviewClaims, renderReviewPart, reviewDigest, splitReviewParts, type ReviewClaims, type ReviewDraft } from '../../../../lib/manuscript/final-review'
import { isChapterTask, type LiveSession } from '../../../../lib/manuscript/live-writing'

type Stream = (task: WritingTask, context: Omit<WritingTaskContext, 'manuscript'>) => Promise<string>

const UNREADABLE = 'Završni pregled nije stigao u čitljivom obliku. Pokušaj ponovno.'

function parsed(raw: string) {
  const result = parseAuditResponse(raw)
  if (!result.ok) throw new Error(UNREADABLE)
  return result
}

export async function reviewWholePaper(input: {
  body: readonly BodyText[]
  plan: AutopilotPlan | null
  proposed: Record<string, string>
  stream: Stream
  onActivity: (activity: string) => void
}): Promise<{ findings: AuditFinding[]; summary: string }> {
  const { body, plan, stream } = input
  const parts = splitReviewParts(body)
  if (parts.length <= 1) return parsed(await stream({ kind: 'final_review' }, { plan, proposed: input.proposed }))
  const lists: AuditFinding[][] = []
  const claims: ReviewClaims[] = []
  for (const [index, part] of parts.entries()) {
    input.onActivity(`Čitam rad kao mentor (dio ${index + 1} od ${parts.length})…`)
    const raw = await stream({ kind: 'final_review' }, { plan, reviewScope: 'dio', chapterText: renderReviewPart(part) })
    lists.push(parsed(raw).findings)
    claims.push(...parseReviewClaims(raw))
  }
  input.onActivity('Uspoređujem poglavlja međusobno…')
  const cross = parsed(await stream({ kind: 'final_review' }, { plan, reviewScope: 'medjusobni', chapterText: reviewDigest(body, claims) }))
  // Međupoglavni prolaz vidi samo sažete tvrdnje: njegovi nalazi traže autora, nikad automatski popravak.
  lists.push(cross.findings.map((finding) => ({ ...finding, fix: 'treba_autora' as const })))
  return { findings: mergeReviewFindings(lists), summary: cross.summary }
}

const drafts = (session: LiveSession): ReviewDraft[] => session.tasks.flatMap((task) => {
  const chapter = isChapterTask(task) ? session.chapters[task.id] : undefined
  if (!chapter?.text.trim() || chapter.decision === 'rejected') return []
  return [{ taskId: task.id, title: chapter.title, text: chapter.text, open: chapter.decision === 'pending' && !chapter.edited && !chapter.interrupted }]
})

/** Jedan krug: po jedan poziv na potpoglavlje s popravljivim nalazom. Vraća broj primijenjenih i neprimijenjenih. */
export async function fixAuditFindings(input: {
  findings: readonly AuditFinding[]
  session: () => LiveSession
  stream: Stream
  signal: AbortSignal
  onActivity: (activity: string) => void
  apply: (action: { type: 'audit_fix_done'; taskId: string; base: string; text: string }) => void
}): Promise<{ applied: number; skipped: number }> {
  const targets = auditFixTargets(input.findings, drafts(input.session()))
  let applied = 0
  for (const [index, target] of targets.entries()) {
    if (input.signal.aborted) break
    const open = drafts(input.session()).find((draft) => draft.taskId === target.taskId)
    if (!open?.open || !open.text.includes(target.unit)) continue
    input.onActivity(`Popravljam nalaze pregleda (${index + 1} od ${targets.length}): ${target.heading ?? target.title}…`)
    const output = splitAnswerNotes(await input.stream({ kind: 'improve', sectionId: input.session().chapters[target.taskId].sectionId, selection: target.unit }, { fixFindings: target.findings })).body.trim()
    if (!output || output === target.unit || !acceptFix(target.unit, output, {}).safe) continue
    // Student je mogao urediti ili odlučiti poglavlje dok je odgovor stizao.
    const now = drafts(input.session()).find((draft) => draft.taskId === target.taskId)
    if (!now?.open || now.text !== open.text) continue
    input.apply({ type: 'audit_fix_done', taskId: target.taskId, base: open.text, text: open.text.replace(target.unit, () => output) })
    applied += 1
  }
  return { applied, skipped: targets.length - applied }
}
