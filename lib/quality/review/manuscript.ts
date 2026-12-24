import { anchorStatus, type MentorTaskV1 } from '../../manuscript/mentor-feedback'
import type { EvidenceSourceRecord } from '../../evidence/types'
import { captionedDisplays, missingDisplays } from '../../manuscript/displays'
import { documentText } from '../../manuscript/model'
import type { ManuscriptV1 } from '../../manuscript/types'
import { textBlocks } from './blocks'
import type { ReviewInput } from './index'

/** Rukopis u ulaz pregleda: naslovi potpoglavlja postaju "## " da se ne broje kao rečenice. */
export function reviewInputOf(manuscript: Pick<ManuscriptV1, 'sections' | 'workType' | 'meta'>, mentorTasks: readonly MentorTaskV1[] = []): ReviewInput {
  const titles = new Map(manuscript.sections.map((section) => [section.id, section.title]))
  return {
    workType: manuscript.workType,
    sections: [...manuscript.sections].sort((a, b) => a.order - b.order).map((section) => ({
      title: section.title,
      text: (section.content.content ?? []).map((node) => {
        const text = documentText({ type: 'doc', content: [node] }).trim()
        return node.type === 'heading' && text ? `## ${text}` : text
      }).filter(Boolean).join('\n\n'),
    })),
    ...(manuscript.meta.citationStyle ? { citationStyle: manuscript.meta.citationStyle } : {}),
    mentorTasks: mentorTasks.map((task) => ({
      text: task.text, done: task.done, unchanged: anchorStatus(manuscript, task) === 'nepromijenjeno',
      ...(task.sectionId && titles.has(task.sectionId) ? { section: titles.get(task.sectionId) } : {}),
    })),
  }
}

/** Isto uz provjere studentova teksta (navodi, fusnote, tablice, statistika); `records` je tekst izvora na uređaju. */
export function textReviewInputOf(manuscript: Pick<ManuscriptV1, 'sections' | 'workType' | 'meta' | 'sources'>, mentorTasks: readonly MentorTaskV1[], records: readonly EvidenceSourceRecord[] | null): ReviewInput {
  return { ...reviewInputOf(manuscript, mentorTasks), text: { blocks: textBlocks(manuscript.sections), sources: manuscript.sources, records, missingDisplays: missingDisplays(manuscript), captions: captionedDisplays(manuscript) } }
}
