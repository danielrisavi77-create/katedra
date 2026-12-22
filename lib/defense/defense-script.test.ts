import { describe, expect, it } from 'vitest'

import { aiTaskRequest } from '../manuscript/ai-task-client'
import { createManuscript } from '../manuscript/model'
import type { ManuscriptV1, TiptapNode } from '../manuscript/types'
import { buildTaskMessages } from '../server/writing-engine'
import { parseWritingTaskRequest } from '../server/writing-engine/request'
import { answersRequest, checkDefenseDraft, speechRequest } from './defense-script'

const p = (text: string): TiptapNode => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const section = (id: string, title: string, order: number, ...content: TiptapNode[]) => ({ id, title, order, kind: 'chapter' as const, status: 'draft' as const, updatedAt: '', content: { type: 'doc' as const, content } })
const paper: ManuscriptV1 = {
  ...createManuscript({ projectId: 'p', workType: 'd' }),
  sections: [
    section('u', '1. Uvod', 0, p('Rad istražuje izlaznost na lokalnim izborima.')),
    section('r', 'Rezultati', 1, { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Anketa' }] }, p('Na izbore redovito izlazi 61 % od ukupno 240 ispitanika.')),
    section('z', 'Zaključak', 2, p('Izlaznost raste s povjerenjem u općinu.')),
  ],
}

describe('govor i odgovori za obranu', () => {
  it('šalje rad postojećim zadatkom koji server prihvaća, s trajanjem u riječima i pitanjima', () => {
    const speech = speechRequest(paper, 7)
    expect(speech.task).toMatchObject({ kind: 'question', sectionId: 'z' })
    expect(speech.task.instruction).toContain('oko 770 riječi')
    expect(speech.materials.map((item) => item.name)).toEqual(['Rad: 1. Uvod', 'Rad: Rezultati'])
    expect(speech.trimmed).toEqual([])
    const parsed = parseWritingTaskRequest(aiTaskRequest(paper, speech.task, { materials: speech.materials }))
    if (!parsed.ok) throw new Error('error' in parsed ? parsed.error : 'parse')
    // Uputa i tekst svih poglavlja stvarno stižu modelu.
    const sent = buildTaskMessages(parsed.value.task, { ...parsed.value, profile: null, overlay: null }).map((message) => message.content).join('\n')
    for (const part of ['oko 770 riječi', '61 % od ukupno 240', 'lokalnim izborima', 'Izlaznost raste s povjerenjem']) expect(sent).toContain(part)
    expect(answersRequest(paper, [{ question: 'Koje je pitanje?' }]).task.instruction).toContain('1. Koje je pitanje?')
  })

  it('dugačak rad skraćuje po poglavljima, unutar granica, i kaže koja nisu cijela', () => {
    const long = { ...paper, sections: Array.from({ length: 14 }, (_, index) => section(`s${index}`, `Poglavlje ${index}`, index, ...Array.from({ length: 40 }, () => p('Rečenica o izlaznosti birača u manjim sredinama i njihovu povjerenju. '.repeat(3))))) }
    const speech = speechRequest(long, 10)
    expect(speech.materials.length).toBeLessThanOrEqual(10)
    expect(speech.trimmed).toHaveLength(14)
    expect(speech.materials.reduce((sum, item) => sum + (item.text?.length ?? 0), 0)).toBeLessThan(32_000)
    expect(speech.task.instruction.length).toBeLessThanOrEqual(4_000)
  })

  it('javlja brojku i mjesto kojih u radu nema, a uz postojeće mjesto pokazuje rečenicu rada', () => {
    const check = checkDefenseDraft(paper, '### Koliko izlazi?\nIzlazi 75 % ispitanika.\nMjesto: Rasprava\n\n### Na temelju čega?\nNa izbore redovito izlazi 61 % ispitanika.\nMjesto: Anketa')
    expect(check.unknownNumbers).toEqual(['75'])
    expect(check.unknownPlaces).toEqual(['Rasprava'])
    expect(check.places).toEqual([{ about: 'Na temelju čega?', place: 'Anketa', quote: 'Na izbore redovito izlazi 61 % od ukupno 240 ispitanika.' }])
  })

  it('negativna kontrola: nacrt iz rada ne daje upozorenja, a odlomak bez mjesta se broji', () => {
    const check = checkDefenseDraft(paper, 'Rad istražuje izlaznost na lokalnim izborima. [mjesto: Uvod]\n\nUkupno je 240 ispitanika. [mjesto: Rezultati]\n\nHvala na pažnji.')
    expect(check).toMatchObject({ unknownNumbers: [], unknownPlaces: [], withoutPlace: 1 })
    expect(check.places.map((item) => item.place)).toEqual(['Uvod', 'Rezultati'])
  })
})
