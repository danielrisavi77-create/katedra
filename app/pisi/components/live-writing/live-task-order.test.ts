// Izvori prije plana (katedra-pkg katedra-lite plan.md: plan imenuje izvore po poglavlju i potpoglavlju).
import { describe, expect, it } from 'vitest'

import { createManuscript } from '../../../../lib/manuscript/model'
import { buildChatLiveTasks } from './use-chat-live-writing'

const NOW = '2026-12-12T10:00:00.000Z'
const order = (title: string) => buildChatLiveTasks({ ...createManuscript({ projectId: 'p1', workType: 'z', now: NOW }), title }).slice(0, 2).map((task) => task.kind)

describe('redoslijed koraka autopilota u studiju', () => {
  it('korak izvora ide prije plana, pa plan vidi otkrivene izvore', () => {
    expect(order('Turizam i prihod')).toEqual(['sources', 'plan'])
  })

  it('rad bez naslova nema temu za pretragu: pretraga čeka pitanje i tezu iz plana', () => {
    expect(order('')).toEqual(['plan', 'sources'])
  })
})
