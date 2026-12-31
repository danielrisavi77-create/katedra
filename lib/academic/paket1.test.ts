import { describe, expect, it } from 'vitest'

import type { AutopilotPlan } from '../manuscript/autopilot'
import type { ManuscriptSourceV1 } from '../manuscript/types'
import { citedShortfall } from './plan-consistency'
import { approvalBlocks, approvePlan } from './plan-gate'

const plan = (sources: string[]): AutopilotPlan => ({
  thesis: 'Lokalni mediji slabije izvještavaju o proračunu nego nacionalni.', question: 'Kako lokalni mediji izvještavaju o proračunu?',
  perspectives: [], visuals: [], origin: 'ai',
  chapters: [{ kind: 'chapter', title: 'Razrada', role: 'razrada', pages: 5, content: 'Pregled istraživanja o lokalnim medijima.', visuals: [], subchapters: [
    { title: 'Lokalni mediji', words: 600, content: 'Što istraživanja kažu o lokalnim medijima.', sources, additionalSources: ['[D] službene statistike o medijima'] },
  ] }],
})

describe('svaki dio ima izvor', () => {
  it('„tek naći" nije izvor: plan se ne može odobriti', () => {
    expect(approvalBlocks(plan([]), 's').join(' ')).toContain('svaki dio mora imati izvor s popisa, a nemaju ga: 1.1 Lokalni mediji')
    expect(approvePlan(plan([]), 's')).toBeNull()
  })

  it('s izvorom s popisa prolazi', () => {
    expect(approvalBlocks(plan(['I1']), 's')).toEqual([])
    expect(approvePlan(plan(['I1']), 's')).not.toBeNull()
  })
})

describe('broj citiranih izvora nakon pisanja', () => {
  const sources = [
    { id: 'a', type: 'journal', authors: 'Horvat, A.', title: 'Prvi', year: '2020' },
    { id: 'b', type: 'journal', authors: 'Babić, B.', title: 'Drugi', year: '2021' },
  ] as ManuscriptSourceV1[]

  it('javlja manjak i imenuje necitirane', () => {
    expect(citedShortfall('Mediji šute (Horvat, 2020).', sources, 2)).toBe('Tekst citira 1 izvora, a rad traži najmanje 2. Necitirani s popisa: Drugi.')
  })

  it('šuti kad je dosta ili minimum nije poznat', () => {
    expect(citedShortfall('Tako (Horvat, 2020; Babić, 2021).', sources, 2)).toBeNull()
    expect(citedShortfall('Tako.', sources, undefined)).toBeNull()
  })
})
