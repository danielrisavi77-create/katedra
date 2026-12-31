// Veza između agentnog runa i pisanja cijelog rada (pipelineVersion 3): što pisac dobiva iz zamrznutog rukopisa i plana te kako
// se predani rad raspoređuje po koracima runa. Raspored koraka zadaje Lekta: cijeli rad nastaje u prvom koraku pisanja, a
// koraci ostalih poglavlja iz njega samo preuzimaju svoj tekst, bez modela i bez naplate.
import type { DoctrineProfileHint } from '../academic/profile-hint'
import { sectionRole } from '../academic/section-roles'
import { hasStudentData } from '../empirical/data/student-data'
import type { EvidenceSnapshot } from '../manuscript/ai-task-contract'
import { assembleBody, AUDIT_JSON_CLOSE, AUDIT_JSON_OPEN, isSummaryRole, pagesToWords, planChapterFor, type AuditFinding, type AutopilotPlan } from '../manuscript/autopilot'
import type { ManuscriptSourceV1, ManuscriptV1 } from '../manuscript/types'
import { WHOLE_PAPER_LIMITS, type WholePaperV1 } from '../manuscript/whole-paper'
import type { WriterBrief } from '../server/writing-agent/prompts'
import { specForManuscript } from '../server/writing-engine'
import type { FacultyOverlay } from '../server/writing-engine/faculties'
import { chapterNumber } from './autopilot-checks'
import type { AgentStepResultPayloadV1 } from './run-result-storage'

export const WHOLE_PAPER_PIPELINE_VERSION = 3
/** Odlomci idu u prvu poruku razgovora i u provjeru, pa svaki njihov znak plaćaju svi potezi. */
const EVIDENCE_CHARS = 150_000

/** Pisac piše cijeli rad ili ništa: započet rad, preskočene sekcije i vlastiti podaci studenta ostaju na dosadašnjem tijeku. */
export function wholePaperFits(manuscript: ManuscriptV1, excluded: number, chapterIds: readonly string[]): boolean {
  return !excluded && chapterIds.length > 0 && manuscript.sources.length <= WHOLE_PAPER_LIMITS.sources && assembleBody(manuscript, {}).length === 0 && !hasStudentData(manuscript)
}

export const validStartedAt = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value

function pageOf(passage: EvidenceSnapshot): string {
  if (passage.pageKind === 'article') return `, čl. ${passage.pageLabel}`
  if (passage.pageLabel && passage.pageKind === 'printed') return `, str. ${passage.pageLabel}`
  // Fizički redni broj lista nije broj za citat, ali pomaže da se mjesto nađe.
  if (passage.pageLabel) return `, list PDF-a ${passage.pageLabel} (tiskana stranica nije poznata)`
  return passage.points ? `, t. ${passage.points}` : ''
}

/** Odlomci svih poglavlja, svaki jednom, s brojem djela iz popisa koji pisac dobiva. */
export function evidenceText(evidence: Record<string, EvidenceSnapshot[]> | undefined, sources: readonly ManuscriptSourceV1[]): string {
  const numbers = new Map(sources.map((source, index) => [source.id, index + 1]))
  const seen = new Set<string>()
  const lines: string[] = []
  let left = EVIDENCE_CHARS
  for (const passage of Object.values(evidence ?? {}).flat()) {
    const number = numbers.get(passage.sourceId)
    const text = passage.text.trim()
    const key = `${passage.sourceId}|${text}`
    if (!number || !text || seen.has(key)) continue
    seen.add(key)
    const line = `[djelo ${number}${pageOf(passage)}] ${text}`
    if (line.length > left) continue
    left -= line.length
    lines.push(line)
  }
  return lines.join('\n\n')
}

export function wholePaperBrief(input: {
  manuscript: ManuscriptV1
  plan: AutopilotPlan
  evidence?: Record<string, EvidenceSnapshot[]>
  chapterIds: readonly string[]
  startedAt: string
  profile: DoctrineProfileHint | null
  overlay: FacultyOverlay | null
}): WriterBrief {
  const { manuscript, plan, overlay } = input
  const evidence = evidenceText(input.evidence, manuscript.sources)
  return {
    title: manuscript.title, question: plan.question, thesis: plan.thesis,
    spec: specForManuscript({ manuscript, profile: input.profile, overlay }),
    sections: manuscript.sections.filter((section) => input.chapterIds.includes(section.id)).map((section) => {
      const chapter = planChapterFor(plan, section)
      if (!chapter) return { id: section.id, title: section.title, number: null }
      return {
        id: section.id, title: section.title, number: chapterNumber(plan, chapter, section), words: pagesToWords(chapter.pages), content: chapter.content,
        ...(chapter.subchapters?.length ? { subchapters: chapter.subchapters.map(({ title, words, content }) => ({ title, words, content })) } : {}),
      }
    }),
    overlay,
    institution: [manuscript.meta?.institution, manuscript.meta?.program].filter(Boolean).join(', ') || null,
    sources: manuscript.sources,
    ...(evidence ? { evidence } : {}),
    today: input.startedAt.slice(0, 10),
  }
}

export interface DeliveredPaper { paper: WholePaperV1; provider: string }

/** Rad iz prvog koraka pisanja ovog runa; zadnji pokušaj pobjeđuje. */
export function deliveredPaper(results: readonly AgentStepResultPayloadV1[], scope: { runId: string; projectId: string }): DeliveredPaper | null {
  const [latest] = results.filter((result) => result.runId === scope.runId && result.projectId === scope.projectId
    && result.agent === 'writing' && result.verification?.status === 'verified' && result.wholePaper).sort((a, b) => b.attempt - a.attempt)
  return latest?.wholePaper ? { paper: latest.wholePaper, provider: latest.wholePaper.provider } : null
}

export const paperChapter = (paper: WholePaperV1, sectionId: string): string => paper.texts.find((item) => item.sectionId === sectionId)?.text ?? ''
export const CHAPTER_NOT_WRITTEN = 'Ovo poglavlje nije napisano jer je pisanje prekinuto prije njega. Napiši ga sam ili pokreni pisanje ponovno.'

/** Završni pregled bez drugog modela: provjera prema izvorima već je dio pisanja, a ovdje su njezini otvoreni nalazi. */
export function paperAudit(paper: WholePaperV1, manuscript: ManuscriptV1, chapterIds: readonly string[]): string {
  const missing = manuscript.sections.filter((section) => chapterIds.includes(section.id) && !paperChapter(paper, section.id) && !isSummaryRole(sectionRole(section.title, section.kind)))
  const findings: AuditFinding[] = [
    ...missing.map((section): AuditFinding => ({ severity: 'kriticno', place: section.title, quote: '', note: CHAPTER_NOT_WRITTEN, fix: 'treba_autora' })),
    ...paper.unchecked.map((item): AuditFinding => ({ severity: 'vazno', place: item.place ? 'Nije potvrđeno u izvoru' : 'Cijeli rad', quote: item.place, note: item.reason || 'Mjesto nije bilo moguće provjeriti u izvoru.', fix: 'treba_autora' })),
  ]
  const summary = paper.status === 'checked'
    ? `Rad je pri pisanju provjeren prema izvorima: ispravaka ${paper.changes.length}, nepotvrđenih mjesta ${paper.unchecked.length}.`
    : paper.status === 'unchecked' ? 'Rad je napisan, ali provjera prema izvorima nije dovršena.' : 'Pisanje je prekinuto prije kraja, pa rad nije cijel.'
  return `${AUDIT_JSON_OPEN}${JSON.stringify({ findings, summary })}${AUDIT_JSON_CLOSE}`
}
