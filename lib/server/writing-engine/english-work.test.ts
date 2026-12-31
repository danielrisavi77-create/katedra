import { beforeAll, describe, expect, it, vi } from 'vitest'

import { runChapterChecks } from '../../agents/autopilot-checks'
import { PACK_TEXT } from '../../quality/cijeli-rad-paket'
import { TYPOGRAPHY_PROMPT_LINE } from '../../language/prompt-line'
import { createManuscript, plainTextDocument } from '../../manuscript/model'
import { referenceText } from '../../manuscript/reference-format'
import { renderCitationKeys } from '../../manuscript/citation-keys'
import { CROATIAN_ABSTRACT_MARK, ENGLISH_WORK_MARK } from './english-work'
import { buildTaskMessages, resolveEngineProfile } from '.'

beforeAll(() => { vi.stubGlobal('fetch', vi.fn(async () => new Response(PACK_TEXT))) })

async function prompt(profileId: string, title: string, kind: 'expand' | 'improve' | 'question' | 'diagram') {
  const engine = await resolveEngineProfile({ profileId, unitId: 'fpzg' })
  const base = createManuscript({ projectId: 'p', title: 'T', workType: 'd' })
  const section = { ...base.sections[0], title, content: plainTextDocument('Some text of the section with enough words to work with.') }
  const manuscript = { ...base, sections: [section], meta: { unitId: 'fpzg', profileId } }
  return buildTaskMessages({ kind, sectionId: section.id, instruction: 'x' }, { manuscript, ...engine, evidence: [] } as never).map((message) => message.content).join('\n')
}

describe('upute za rad na engleskom', () => {
  it('tekst rada traži engleski bez hrvatske tipografije i stila', async () => {
    for (const kind of ['expand', 'improve', 'diagram'] as const) {
      const text = await prompt('fpzg-mes-master-thesis', 'Introduction', kind)
      expect(text).toContain(ENGLISH_WORK_MARK)
      expect(text).not.toContain(TYPOGRAPHY_PROMPT_LINE)
      expect(text).not.toContain('KUĆNI STIL')
      expect(text).not.toContain('akademskom radu na hrvatskom jeziku')
    }
  })

  it('hrvatski sažetak ostaje hrvatski, a hrvatski profil ne dobiva ništa novo', async () => {
    const abstract = await prompt('fpzg-mes-master-thesis', 'Sažetak', 'improve')
    expect(abstract).toContain(CROATIAN_ABSTRACT_MARK)
    expect(abstract).not.toContain(ENGLISH_WORK_MARK)
    expect(abstract).toContain(TYPOGRAPHY_PROMPT_LINE)
    const croatian = await prompt('fpzg-politologija-diplomski', 'Uvod', 'improve')
    expect(croatian).not.toContain(ENGLISH_WORK_MARK)
    expect(croatian).toContain(TYPOGRAPHY_PROMPT_LINE)
  })
})

describe('provjere i zapisi za rad na engleskom', () => {
  it('hrvatske provjere se ne pokreću na engleskom tekstu', () => {
    const section = { ...createManuscript({ projectId: 'p', title: 'T', workType: 'd' }).sections[0], title: 'Introduction' }
    const plan = { thesis: '', question: '', perspectives: [], chapters: [], visuals: [], origin: 'ai' as const, language: 'en' as const }
    const result = runChapterChecks({ section, plan, text: 'The share was 12.5% in 2019 , and it "grew".', priorText: '', citationStyle: 'fpzg', coverage: null } as never)
    expect(result.findings.filter((item) => item.source === 'jezik' || item.source === 'stil')).toEqual([])
    expect(result.notApplicable).toContain('lektor (lintCroatian): rad je na engleskom')
    expect(result.failed).toEqual([])
  })

  it('popis literature i citati iz ključeva su engleski; hrvatski ostaju isti', () => {
    const source = { id: 's', title: 'A Study', authors: 'Smith, Anna; Brown, John; Clarke, Maya', year: '', type: 'article' as const, urlOrDoi: 'https://example.org/a', retrievedAt: '2013-01-15T00:00:00.000Z', verified: true, origin: 'student' as const }
    expect(referenceText(source, { style: 'fpzg', language: 'en' })).toContain('Smith, Anna et al. (n.d.)')
    expect(referenceText(source, { style: 'fpzg', language: 'en' })).toContain('Accessed 15 January 2013.')
    expect(referenceText(source, { style: 'fpzg' })).toContain('Smith, Anna i dr. (b.g.)')
    expect(referenceText(source, { style: 'fpzg' })).toContain('Pristupljeno 15. siječnja 2013.')
    const keyed = `(${'[@smith]'})`
    expect(renderCitationKeys(keyed, [source], new Map(), 'fpzg', 'en')).not.toMatch(/ i dr|b\.g\./)
  })
})
