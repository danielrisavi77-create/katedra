// Rad na engleskom (profil writing.language = "en"): od plana do Worda bez hrvatskih naslova i nizova aplikacije.
import { beforeAll, describe, expect, it, vi } from 'vitest'

import { loadDocumentFacts } from '../academic/profile-hint-client'
import { writeWholeWork } from './cijeli-rad'
import { PACK_TEXT, packWorks } from './cijeli-rad-paket'
import type { WritingTask } from '../manuscript/ai-task-contract'

beforeAll(() => { vi.stubGlobal('fetch', vi.fn(async () => new Response(PACK_TEXT))) })

const MES = 'fpzg-mes-master-thesis'
const TITLE = 'The Impact of Digital Tools on the Quality of Work'

/** Simulirani plan ne nosi sažetke, a pravi model ih uvrštava (uputa za plan, pravilo 7). */
const addAbstracts = (text: string, task: WritingTask) => task.kind === 'plan'
  ? text.replace('"chapters":[', `"chapters":[{"title":"Sažetak","role":"sazetak","pages":1},{"title":"Summary","role":"summary","pages":1},`)
  : text

const EN_PROFILES = new Set((JSON.parse(PACK_TEXT) as { profiles: Array<{ id: string; writing?: { language?: string } }> }).profiles.filter((profile) => profile.writing?.language === 'en').map((profile) => profile.id))
const others = packWorks().filter((work) => work.profileId && work.profileId !== MES && EN_PROFILES.has(work.profileId))

describe('svaki profil s writing.language = "en"', () => {
  it.each(others)('$workType $profileId', async ({ workType, unitId, profileId }) => {
    const result = await writeWholeWork({ workType, title: TITLE, meta: { unitId, profileId }, facts: await loadDocumentFacts(profileId, unitId), tamper: addAbstracts })
    expect(result.problems).toEqual([])
  }, 180_000)
})

describe('MES diplomski na engleskom', () => {
  it('cijeli rad: engleski naslovi i stalni nizovi, hrvatski samo sažetak', async () => {
    const result = await writeWholeWork({ workType: 'd', title: TITLE, meta: { unitId: 'fpzg', profileId: MES }, facts: await loadDocumentFacts(MES, 'fpzg'), tamper: addAbstracts })
    expect(result.problems).toEqual([])
    for (const heading of ['Contents', 'Introduction', 'Conclusion', 'References', 'Summary', 'Sažetak', 'Master\'s Thesis', 'Supervisor: Mentor']) expect(result.docxText).toContain(heading)
    expect(result.plan?.language).toBe('en')
  }, 180_000)
})
