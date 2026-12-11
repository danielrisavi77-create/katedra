import { describe, expect, it } from 'vitest'

import { TYPOGRAPHY_PROMPT_LINE } from '../../language'
import { createManuscript } from '../../manuscript/model'
import { buildSectionMessages } from './section-prompt'
import * as engine from './index'

function promptFor(action: 'draft' | 'improve' | 'expand' | 'review' | 'shorten' | 'question') {
  const manuscript = createManuscript({ projectId: 'project-1', workType: 'z' })
  return String(buildSectionMessages({ manuscript, sectionId: manuscript.sections[0].id, action })[0].content)
}

describe('hrvatske tipografske konvencije u uputi modelu', () => {
  it('dodaje liniju uz nacrt, poboljšanje i proširenje', () => {
    for (const action of ['draft', 'improve', 'expand'] as const) expect(promptFor(action)).toContain(TYPOGRAPHY_PROMPT_LINE)
  })
  it('ne dodaje je uz recenziju, skraćivanje i pitanje', () => {
    for (const action of ['review', 'shorten', 'question'] as const) expect(promptFor(action)).not.toContain(TYPOGRAPHY_PROMPT_LINE)
  })
  it('linija je kratka i ne tvrdi tehničku provjeru', () => {
    expect(TYPOGRAPHY_PROMPT_LINE.length).toBeLessThan(600)
    expect(TYPOGRAPHY_PROMPT_LINE).not.toMatch(/Lekt|usklađen/i)
  })
  it('traži ravne navodnike i ne spominje tipografske', () => {
    expect(TYPOGRAPHY_PROMPT_LINE).toContain('navodnici su ravni kao na hrvatskoj tipkovnici')
    expect(TYPOGRAPHY_PROMPT_LINE).not.toMatch(/[„“”‚‘’]/)
  })
  it('engine izlaže lintCroatian i lintReport', () => {
    expect(engine.lintCroatian('Prva  rečenica.')).toHaveLength(1)
    expect(engine.lintReport('Prva  rečenica.').total).toBe(1)
  })
})
