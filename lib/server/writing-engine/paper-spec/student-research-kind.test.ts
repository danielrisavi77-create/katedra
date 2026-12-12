import { describe, expect, it } from 'vitest'

import type { ManuscriptV1 } from '../../../manuscript/types'
import { specForManuscript } from '../index'

// Produkcija: rukopis prije plana nema istraživačko pitanje, pa vrstu rada procjenjuje samo naslov.
const manuscript = (meta: ManuscriptV1['meta'] = {}): ManuscriptV1 => ({
  schemaVersion: 1, projectId: 'p1', title: 'Populizam na parlamentarnim izborima u Hrvatskoj 2024. godine', workType: 'z', activeSectionId: 's1',
  sections: [{ id: 's1', title: 'Uvod', kind: 'chapter', order: 0, status: 'draft', content: { type: 'doc', content: [] }, updatedAt: '2026-12-12T10:00:00.000Z' }],
  sources: [], meta, createdAt: '2026-12-12T10:00:00.000Z', updatedAt: '2026-12-12T10:00:00.000Z',
})
const roles = (meta: ManuscriptV1['meta']) => specForManuscript({ manuscript: manuscript(meta), discipline: 'drustvene' }).sections.map((section) => section.role)

describe('specFor poštuje vrstu istraživanja koju je student potvrdio', () => {
  it('naslov o populizmu bez studentova izbora ispada teorijski (procjena iz naslova)', () => {
    const spec = specForManuscript({ manuscript: manuscript(), discipline: 'drustvene' })
    expect(spec.method?.kind).toBe('teorijski')
    expect(roles({})).not.toContain('metodologija')
  })

  it('studentov izbor "empirijski" daje poglavlje Metodologija i obrazloženje o studentovoj vrsti', () => {
    const spec = specForManuscript({ manuscript: manuscript({ researchKind: 'empirijski' }), discipline: 'drustvene' })
    expect(spec.method).toMatchObject({ kind: 'empirijski', basis: 'vrsta istraživanja koju je student zadao' })
    expect(roles({ researchKind: 'empirijski' })).toContain('metodologija')
  })

  it('studentov izbor "teorijski" nadjačava i empirijsku procjenu (kontrola)', () => {
    const empirical = { ...manuscript({ researchKind: 'teorijski' }), title: 'Anketa i intervjui o stavovima birača u kampanji' }
    const spec = specForManuscript({ manuscript: empirical, discipline: 'drustvene' })
    expect(spec.method?.kind).toBe('teorijski')
    expect(spec.sections.some((section) => section.role === 'metodologija')).toBe(false)
  })
})
