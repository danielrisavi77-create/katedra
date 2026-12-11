import { describe, expect, it } from 'vitest'

import { createAcademicCatalog } from '../../lib/manuscript/academic-catalog'
import { DEMO_PACK_FIXTURE } from './__fixtures__/demo-pack'
import { demoManuscriptFixture, finishedSessionFixture } from './__fixtures__/demo-session'
import { createDemoManuscript, demoTitle, formatDuration, summarizeDemo } from './demo-model'
import { DUCTURA_PANEL } from './ductura-tekst'

const catalog = createAcademicCatalog(DEMO_PACK_FIXTURE)

describe('demo model', () => {
  it('names the project DEMO with a collapsed, bounded topic', () => {
    expect(demoTitle('  Populizam \n u   Hrvatskoj ')).toBe('DEMO Populizam u Hrvatskoj')
    expect(demoTitle('x'.repeat(400))).toHaveLength(5 + 200)
  })

  it('builds the same manuscript shape as onboarding, with faculty and programme metadata', () => {
    const manuscript = createDemoManuscript({
      projectId: 'p-1',
      topic: 'Populizam',
      workType: 'z',
      unit: catalog.units[0],
      profile: catalog.profiles[0],
    }, '2026-12-11T10:00:00.000Z')
    expect(manuscript).toMatchObject({
      projectId: 'p-1',
      title: 'DEMO Populizam',
      workType: 'z',
      sources: [],
      meta: { institution: 'Fakultet političkih znanosti', program: 'Politologija', unitId: 'fpzg', profileId: 'fpzg-politologija-zavrsni' },
    })
    expect(manuscript.sections.length).toBeGreaterThan(0)
    // Bez profila nema izmišljenog studija ni profila.
    const generic = createDemoManuscript({ projectId: 'p-2', topic: 'Inflacija', workType: 's', unit: catalog.units[1], profile: null })
    expect(generic.meta.profileId).toBeUndefined()
    expect(generic.meta.program).toBeUndefined()
  })

  it('summarises the finished run from session and manuscript only, leaving rejected chapters out', () => {
    const summary = summarizeDemo(finishedSessionFixture(), demoManuscriptFixture(), { startedAt: 1_000, finishedAt: 1_000 + 754_000 })
    expect(summary.durationMs).toBe(754_000)
    expect(summary.finished.words).toBe(10)
    expect(summary.finished.markers).toBe(1)
    expect(summary.sources).toEqual({ total: 3, verified: 2, unverified: 1 })
    expect(summary.citationFindings).toEqual({ total: 3, kriticno: 1, vazno: 1, sitno: 1, checkedChapters: 2, failedChapters: 0 })
    expect(summary.plannedPages).toBe(8)
    expect(summary.statementWritten).toBe(true)
    expect(summary.auditDone).toBe(true)
    expect(summary.auditFindings).toBe(1)
  })

  it('counts a failed AI citation check separately, never as a completed check', () => {
    const session = finishedSessionFixture()
    const chapter = session.chapters['chapter:s2']
    session.chapters['chapter:s2'] = { ...chapter, citations: { ...chapter.citations!, status: 'failed', aiFailed: true, message: 'Provjera je prekinuta.' } }
    const summary = summarizeDemo(session, demoManuscriptFixture(), { startedAt: 0, finishedAt: 1 })
    expect(summary.citationFindings).toMatchObject({ checkedChapters: 1, failedChapters: 1, total: 3 })
  })

  it('reads the sources from the manuscript it is given, not from an earlier copy', () => {
    const manuscript = demoManuscriptFixture()
    const later = { ...manuscript, sources: [...manuscript.sources, { ...manuscript.sources[0], id: 'novi-izvor', verified: false }] }
    const timing = { startedAt: 0, finishedAt: 1 }
    expect(summarizeDemo(finishedSessionFixture(), manuscript, timing).sources.total).toBe(3)
    expect(summarizeDemo(finishedSessionFixture(), later, timing).sources).toEqual({ total: 4, verified: 2, unverified: 2 })
  })

  it('negative control: a run without a start time reports no duration and no plan', () => {
    const session = { ...finishedSessionFixture(), plan: undefined }
    const summary = summarizeDemo(session, demoManuscriptFixture(), { startedAt: null, finishedAt: 5 })
    expect(summary.durationMs).toBeNull()
    expect(summary.plannedPages).toBeNull()
    expect(formatDuration(summary.durationMs)).toBe('nije izmjereno')
  })

  it('formats durations without dashes', () => {
    expect(formatDuration(45_000)).toBe('45 s')
    expect(formatDuration(754_000)).toBe('12 min 34 s')
    expect(formatDuration(3_720_000)).toBe('1 h 2 min')
  })

  it('keeps the Ductura panel empty until the owner fills it in', () => {
    if (!DUCTURA_PANEL.popunjeno) expect(DUCTURA_PANEL.odlomci).toEqual([])
    else expect(DUCTURA_PANEL.odlomci.some((text) => text.trim())).toBe(true)
    for (const text of [DUCTURA_PANEL.naslov, ...DUCTURA_PANEL.odlomci]) expect(text).not.toMatch(/[–—“”„]/u)
  })
})
