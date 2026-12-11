import type { LiveTask, LiveTaskKind, LiveTaskStatus } from '../../../../lib/manuscript/live-writing'
import { projectAgentStatus, type AgenticTimelineStep } from '../agentic-timeline'

type AgentResult = { stepId?: unknown; step_id?: unknown; sectionId?: unknown; section_id?: unknown; output?: unknown }

const KIND_BY_AGENT: Record<string, LiveTaskKind> = {
  intake: 'plan', planning: 'plan', structure: 'plan', sources: 'sources', citation: 'sources', writing: 'chapter', review: 'review', export: 'review',
}

function statusFor(status: string): LiveTaskStatus {
  if (status === 'running' || status === 'retrying') return 'running'
  if (status === 'verified' || status === 'completed') return 'done'
  if (status === 'blocked') return 'needs_decision'
  if (status === 'failed') return 'error'
  return 'pending'
}

/** Maps the polled agentic run (steps + delivered results) to studio tasks and the full text each chapter has delivered. */
export function buildAgentLiveTasks(input: {
  steps: readonly AgenticTimelineStep[]
  results?: readonly AgentResult[]
  sections?: ReadonlyArray<{ id: string; title: string }>
}): { tasks: LiveTask[]; targets: Record<string, string> } {
  const titles = new Map((input.sections || []).map((section) => [section.id, section.title]))
  const outputs = new Map<string, string>()
  for (const result of input.results || []) {
    const output = typeof result.output === 'string' ? result.output.trim() : ''
    if (!output) continue
    const stepId = String(result.stepId ?? result.step_id ?? '')
    const sectionId = String(result.sectionId ?? result.section_id ?? '')
    if (stepId) outputs.set(`step:${stepId}`, output)
    if (sectionId) outputs.set(`section:${sectionId}`, output)
  }
  const tasks: LiveTask[] = []
  const targets: Record<string, string> = {}
  for (const step of input.steps) {
    const summary = projectAgentStatus(step)
    const sectionTitle = step.sectionId ? titles.get(step.sectionId) : undefined
    const isChapter = step.agent === 'writing' && Boolean(step.sectionId) && Boolean(sectionTitle)
    const kind: LiveTaskKind = isChapter ? 'chapter' : (KIND_BY_AGENT[step.agent] === 'chapter' ? 'plan' : KIND_BY_AGENT[step.agent] || 'plan')
    const status = statusFor(step.status)
    const title = isChapter ? (sectionTitle as string) : summary.phaseLabel
    const issue = step.lastVerification?.issues?.find((item) => item.message)?.message
    tasks.push({
      id: step.id,
      kind,
      title,
      status,
      sectionId: isChapter ? step.sectionId : undefined,
      activity: status === 'running' ? (isChapter ? `Pišem ${title}…` : `${summary.agentLabel}…`) : status === 'needs_decision' ? 'Treba tvoju odluku u pregledu rezultata.' : undefined,
      error: status === 'error' ? issue || 'Korak nije uspio. Detalje vidiš ispod.' : undefined,
    })
    if (isChapter) {
      const output = outputs.get(`step:${step.id}`) ?? outputs.get(`section:${step.sectionId}`)
      if (output) targets[step.id] = output
    }
  }
  return { tasks, targets }
}
