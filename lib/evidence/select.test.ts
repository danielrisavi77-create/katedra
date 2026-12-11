import { describe, expect, it } from 'vitest'

import type { ManuscriptV1 } from '../manuscript/types'
import { EVIDENCE_CONTEXT_CHAR_CAP, selectEvidenceForSection } from './select'
import type { EvidencePassage } from './types'

function passage(id: string, text: string, over: Partial<EvidencePassage> = {}): EvidencePassage {
  return { id, sourceId: 'src_a', pageLabel: '12', pageKind: 'printed', passage: 1, text, charStart: 0, charEnd: text.length, ...over }
}

const manuscript = {
  schemaVersion: 1, projectId: 'p', title: 'Rad', activeSectionId: 's1', sources: [], meta: {}, createdAt: '', updatedAt: '',
  sections: [{ id: 's1', title: 'Socijalna dimenzija Europe', kind: 'chapter', order: 1, status: 'draft', updatedAt: '', content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'nezaposlenost mladih' }] }] } }],
} as unknown as ManuscriptV1

describe('selectEvidenceForSection', () => {
  const passages = [
    passage('e1', 'Kuhanje tjestenine zahtijeva vrelu vodu i sol.', { pageLabel: '1' }),
    passage('e2', 'Socijalna dimenzija Europe obuhvaca politike zaposljavanja.', { pageLabel: '7' }),
    passage('e3', 'Nezaposlenost mladih u Europskoj uniji raste.', { pageLabel: null, pageKind: 'none', passage: 4 }),
    passage('e4', 'Fizicka stranica o socijalnoj Europi.', { pageLabel: '33', pageKind: 'physical' }),
  ]

  it('rangira po preklapanju s naslovom i tekstom potpoglavlja, bez irelevantnih', () => {
    const { selected } = selectEvidenceForSection({ manuscript, sectionId: 's1', passages, limit: 5 })
    expect(selected.map((p) => p.id)).not.toContain('e1')
    expect(selected[0].id).toBe('e2')
    expect(selected.map((p) => p.id).sort()).toEqual(['e2', 'e3', 'e4'])
  })

  it('formatira lokatore i pravila (odl., fizicka, TREBA IZVOR, PROVJERI STR.)', () => {
    const { context } = selectEvidenceForSection({ manuscript, sectionId: 's1', passages, plan: 'politike zaposljavanja' })
    expect(context).toContain('[src:src_a str. 7] "Socijalna dimenzija Europe')
    expect(context).toContain('[src:src_a odl. 4] "Nezaposlenost')
    expect(context).toContain('[src:src_a str. 33 (fizicka)]')
    expect(context).toContain('[TREBA IZVOR]')
    expect(context).toContain('[PROVJERI STR.]')
  })

  it('postuje limit i ogranicenje velicine', () => {
    expect(selectEvidenceForSection({ manuscript, sectionId: 's1', passages, limit: 1 }).selected).toHaveLength(1)
    const big = Array.from({ length: 60 }, (_, i) => passage(`b${i}`, `socijalna Europa ${'rijec '.repeat(150)}${i}`))
    const { context } = selectEvidenceForSection({ manuscript, sectionId: 's1', passages: big, limit: 60 })
    expect(context.length).toBeLessThanOrEqual(EVIDENCE_CONTEXT_CHAR_CAP)
  })

  it('bez odlomaka daje eksplicitnu poruku, ne izmisljene lokatore', () => {
    const { context, selected } = selectEvidenceForSection({ manuscript, sectionId: 's1', passages: [] })
    expect(selected).toEqual([])
    expect(context).toContain('Nema odlomaka izvora')
    expect(context).not.toContain('[src:')
  })
})
