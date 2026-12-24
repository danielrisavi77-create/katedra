import { sectionRole } from '../academic/section-roles'
import { documentText } from '../manuscript/model'
import type { ManuscriptMaterialContext } from '../manuscript/context'
import type { ManuscriptV1 } from '../manuscript/types'

/** Studentov odgovor koji stane u granicu upute zadatka (4000 znakova) uz pitanje i pravila. */
export const ANSWER_CHARS = 2_800

/**
 * Glasovna obrana: povratna informacija ide postojećim zadatkom `question` (kontekstualna pomoć) nad poglavljem u kojem
 * je odgovor; ostala poglavlja idu kao materijali.
 */
export function oralDefenseRequest(manuscript: ManuscriptV1, question: string, answer: string, answerIn?: string) {
  const body = [...manuscript.sections]
    .sort((a, b) => a.order - b.order)
    .filter((section) => !['literatura', 'prilozi'].includes(sectionRole(section.title, section.kind)))
  const section = body.find((item) => item.title === answerIn)
    ?? body.find((item) => item.id === manuscript.activeSectionId)
    ?? body[0]
  const materials: ManuscriptMaterialContext[] = body
    .filter((item) => item.id !== section?.id)
    .map((item) => ({ name: `Rad: ${item.title}`, text: documentText(item.content) }))
    .filter((item) => item.text?.trim())
  const instruction = [
    'Vježbam obranu rada. Ovo je vježba, ne ocjenjivanje.',
    `Pitanje povjerenstva: ${question.slice(0, 600)}`,
    `Moj odgovor (možda prepoznat iz govora): ${answer.trim().slice(0, ANSWER_CHARS)}`,
    'Kratko, najviše 120 riječi, usporedi sadržaj odgovora s mojim radom: što je dobro, što nedostaje ili proturječi radu i jedna konkretna preporuka. Ne ocjenjuj naglasak, izgovor, gramatiku ni greške prepoznavanja govora. Ne daj školsku ocjenu i ne predviđaj ishod obrane. Ne dodaji činjenice kojih nema u radu.',
  ].join('\n')
  return { task: { kind: 'question' as const, sectionId: section?.id, instruction }, materials }
}
