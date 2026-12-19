import { describe, expect, it } from 'vitest'

import { acceptLiveChaptersInto, planLiveAcceptance } from './live-acceptance'
import { appendPlainText, createManuscript, createSection, documentText, plainTextDocument } from './model'
import type { ManuscriptV1 } from './types'

const BASE = '2026-12-11T10:00:00.000Z'
const LATER = '2026-12-11T11:00:00.000Z'

function manuscript(): ManuscriptV1 {
  const base = createManuscript({ projectId: 'p1', workType: 's', now: BASE })
  return { ...base, sections: [{ ...createSection({ title: '1. Uvod', kind: 'chapter', order: 0, now: BASE }), id: 'sec-uvod' }] }
}

const text = (m: ManuscriptV1) => documentText(m.sections[0].content)

describe('accepting live chapters into the manuscript', () => {
  it('appends a delivered chapter once and marks the section as draft', () => {
    const outcome = acceptLiveChaptersInto(manuscript(), [{ sectionId: 'sec-uvod', text: 'Prvi odlomak.\n\nDrugi odlomak.', baseRevision: BASE }], LATER)
    if (outcome.ok === false) throw new Error(outcome.reason)
    expect(outcome.appended).toEqual(['sec-uvod'])
    expect(text(outcome.manuscript)).toBe('Prvi odlomak.\n\nDrugi odlomak.')
    expect(outcome.manuscript.sections[0]).toMatchObject({ status: 'draft', updatedAt: LATER })
  })

  it('does not append the same chapter twice when a second device accepts it again (idempotent per section)', () => {
    const item = { sectionId: 'sec-uvod', text: 'Prvi odlomak.\r\n\r\nDrugi odlomak.', baseRevision: BASE }
    const first = acceptLiveChaptersInto(manuscript(), [item], LATER)
    if (first.ok === false) throw new Error(first.reason)
    const again = acceptLiveChaptersInto(first.manuscript, [item], '2026-12-11T12:00:00.000Z')
    if (again.ok === false) throw new Error(again.reason)
    expect(again.appended).toEqual([])
    expect(again.already).toEqual(['sec-uvod'])
    expect(again.manuscript).toBe(first.manuscript)
    // Negativna kontrola: slijepo dodavanje (staro ponasanje) bi tekst udvostrucilo.
    expect(documentText(appendPlainText(first.manuscript.sections[0].content, item.text))).not.toBe(text(first.manuscript))
  })

  it('refuses a server chapter for a section that got other text after the run started', () => {
    const m = manuscript()
    const changed = { ...m, sections: [{ ...m.sections[0], content: plainTextDocument('Studentov vlastiti tekst.'), updatedAt: LATER }] }
    expect(acceptLiveChaptersInto(changed, [{ sectionId: 'sec-uvod', text: 'Serverski tekst.', baseRevision: BASE }], LATER)).toEqual({ ok: false, reason: 'changed', sectionIds: ['sec-uvod'] })
  })

  it('keeps the browser flow (no revision) appending, and reports a missing section', () => {
    const m = manuscript()
    const typed = { ...m, sections: [{ ...m.sections[0], content: plainTextDocument('Bilješka.'), updatedAt: LATER }] }
    const outcome = acceptLiveChaptersInto(typed, [{ sectionId: 'sec-uvod', text: 'Klijentski tekst.' }], LATER)
    if (outcome.ok === false) throw new Error(outcome.reason)
    expect(text(outcome.manuscript)).toBe('Bilješka.\n\nKlijentski tekst.')
    expect(acceptLiveChaptersInto(m, [{ sectionId: 'nema', text: 'X.' }], LATER)).toMatchObject({ ok: false, reason: 'missing' })
  })

  it('takes one item per section when the same chapter is in the batch twice', () => {
    const outcome = acceptLiveChaptersInto(manuscript(), [{ sectionId: 'sec-uvod', text: 'Jednom.' }, { sectionId: 'sec-uvod', text: 'Jednom.' }], LATER)
    if (outcome.ok === false) throw new Error(outcome.reason)
    expect(text(outcome.manuscript)).toBe('Jednom.')
  })

  it('refuses, instead of reporting success, when the section got other text while the restore point was saved', async () => {
    let latest = manuscript()
    const snapshots: ManuscriptV1[] = []
    const plan = await planLiveAcceptance({
      read: () => latest,
      items: [{ sectionId: 'sec-uvod', text: 'Serverski tekst.', baseRevision: BASE }],
      now: LATER,
      snapshot: async (current) => {
        snapshots.push(current)
        // Student pise u istu sekciju dok se tocka vracanja sprema.
        latest = { ...latest, sections: [{ ...latest.sections[0], content: plainTextDocument('Studentov tekst.'), updatedAt: '2026-12-11T10:30:00.000Z' }] }
      },
    })
    expect(snapshots).toHaveLength(1)
    expect(plan).toEqual({ ok: false, reason: 'changed' })
  })

  it('applies to the latest manuscript after the restore point and reports the appended sections', async () => {
    const latest = manuscript()
    const plan = await planLiveAcceptance({ read: () => latest, items: [{ sectionId: 'sec-uvod', text: 'Serverski tekst.', baseRevision: BASE }], now: LATER, snapshot: async () => {} })
    if (plan.ok === false) throw new Error(plan.reason)
    expect(plan.appended).toEqual(['sec-uvod'])
    expect(text(plan.apply(latest))).toBe('Serverski tekst.')
    // Ponovljena primjena (React updater) ne udvostrucuje tekst.
    expect(text(plan.apply(plan.apply(latest)))).toBe('Serverski tekst.')
    const failing = await planLiveAcceptance({ read: () => latest, items: [{ sectionId: 'sec-uvod', text: 'X.' }], now: LATER, snapshot: async () => { throw new Error('idb') } })
    expect(failing).toEqual({ ok: false, reason: 'snapshot' })
  })
})
