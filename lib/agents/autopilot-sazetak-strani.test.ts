import { describe, expect, it } from 'vitest'

import { LEVEL_REGISTRY, levelPromptLines } from '../academic/level-registry'
import { sectionRole } from '../academic/section-roles'
import { createManuscript, createSection, plainTextDocument } from '../manuscript/model'
import { planEvidenceNote, summarySectionsToWrite, type AutopilotPlan } from '../manuscript/autopilot'
import type { ManuscriptSectionV1, ManuscriptV1 } from '../manuscript/types'
import { stripInternalRefs } from '../server/writing-engine/internal-refs'
import { autopilotSectionIds, planAutopilotStep, prepareAutopilotSpec, type AutopilotRunSpecV1 } from './autopilot-run'
import type { AgentStepResultPayloadV1 } from './run-result-storage'

const PROJECT = '11111111-1111-4111-8111-111111111111'
const RUN = '22222222-2222-4222-8222-222222222222'
const NOW = '2026-12-20T10:00:00.000Z'

describe('sectionRole: sažetak na jeziku studija', () => {
  it.each([
    'Sažetak na francuskom jeziku',
    'Sažetak na njemačkom jeziku',
    'Sažetak na talijanskom jeziku',
    'Sažetak na francuskom (Résumé)',
    'Résumé',
    'Zusammenfassung',
    'Riassunto',
    'Resumen',
  ])('%s je sazetak_strani', (title) => {
    expect(sectionRole(title, 'frontmatter')).toBe('sazetak_strani')
  })

  it('negativna kontrola: hrvatski i engleski sažetak ne postaju sazetak_strani', () => {
    expect(sectionRole('Sažetak', 'frontmatter')).toBe('sazetak')
    expect(sectionRole('Sažetak na hrvatskom jeziku', 'frontmatter')).toBe('sazetak')
    expect(sectionRole('Summary', 'frontmatter')).toBe('summary')
    expect(sectionRole('Sažetak na engleskom jeziku', 'frontmatter')).toBe('summary')
    // pridjev kao tema, ne kao oznaka jezika
    expect(sectionRole('Sažetak ruskog romana', 'chapter')).toBe('sazetak')
  })
})

function sections(titles: Array<[string, ManuscriptSectionV1['kind']]>): ManuscriptSectionV1[] {
  return titles.map(([title, kind], order) => ({ ...createSection({ title, kind, order, now: NOW }), id: `sec-${order}` }))
}

describe('summarySectionsToWrite: hrvatski, pa strani, pa Summary', () => {
  const base = createManuscript({ projectId: PROJECT, workType: 'z', now: NOW })
  const mixed = (): ManuscriptV1 => ({ ...base, sections: sections([
    ['Summary', 'frontmatter'], ['Sažetak na francuskom jeziku', 'frontmatter'], ['Sažetak', 'frontmatter'],
    ['1. Uvod', 'chapter'], ['2. Analiza', 'chapter'], ['3. Zaključak', 'conclusion'], ['Literatura', 'references'],
  ]) })

  it('redoslijed je hrvatski sažetak, sažetak na jeziku studija, Summary, a strani se ne preskače', () => {
    expect(summarySectionsToWrite(mixed()).map((item) => [item.section.title, item.role])).toEqual([
      ['Sažetak', 'sazetak'], ['Sažetak na francuskom jeziku', 'sazetak_strani'], ['Summary', 'summary'],
    ])
    expect(autopilotSectionIds(mixed()).slice(-3)).toEqual(['sec-2', 'sec-1', 'sec-0'])
  })

  it('negativna kontrola: ispunjen strani sažetak se ne piše ponovno, a poglavlja ga ne broje kao tijelo', () => {
    const m = mixed()
    const filled = { ...m, sections: m.sections.map((section, index) => index === 1 ? { ...section, content: plainTextDocument('Résumé du travail.') } : section) }
    expect(summarySectionsToWrite(filled).map((item) => item.role)).toEqual(['sazetak', 'summary'])
    expect(autopilotSectionIds(m)).not.toContain('sec-6')
    expect(autopilotSectionIds(m).slice(0, 3)).toEqual(['sec-3', 'sec-4', 'sec-5'])
  })
})

const PLAN: AutopilotPlan = {
  thesis: 'Teza.', question: 'Pitanje?', perspectives: [], visuals: [], origin: 'ai',
  chapters: [
    { title: 'Uvod', role: 'uvod', kind: 'chapter', pages: 2, content: 'Kontekst.', visuals: [], sectionId: 'sec-3' },
    { title: 'Teorijski okvir', role: 'teorija', kind: 'chapter', pages: 6, content: 'Pojmovi.', visuals: [], sectionId: 'sec-4' },
    { title: 'Zaključak', role: 'zakljucak', kind: 'conclusion', pages: 2, content: 'Odgovor.', visuals: [], sectionId: 'sec-5' },
  ],
}

function build(titles: Array<[string, ManuscriptSectionV1['kind']]>): { m: ManuscriptV1; s: AutopilotRunSpecV1 } {
  const base = createManuscript({ projectId: PROJECT, workType: 'z', now: NOW })
  const m: ManuscriptV1 = { ...base, title: 'Rad', sections: sections(titles) }
  const prepared = prepareAutopilotSpec(PLAN, m, { legacyPipeline: true })
  if (prepared.ok === false) throw new Error(prepared.error)
  return { m, s: prepared.spec }
}

function delivered(sectionId: string, order: number, output: string): AgentStepResultPayloadV1 {
  return {
    schemaVersion: 1, kind: 'agent-step-result', materialId: `agent-result:step-${sectionId}:1`, projectId: PROJECT, runId: RUN,
    stepId: `step-writing-${sectionId}`, agent: 'writing', verifier: 'writing_verifier', stepOrder: order, sectionId, attempt: 1,
    output, citations: [], verification: { status: 'verified', issues: [], evidence: [] }, provider: 'anthropic',
    usage: { inputTokens: 10, outputTokens: 20 }, createdAt: NOW, expiresAt: '2099-01-01T00:00:00.000Z',
  }
}

describe('autopilot: strani sažetak nije hrvatski sažetak', () => {
  const titles: Array<[string, ManuscriptSectionV1['kind']]> = [
    ['Sažetak na francuskom jeziku', 'frontmatter'], ['Summary', 'frontmatter'], ['1. Uvod', 'chapter'], ['2. Teorijski okvir', 'chapter'], ['3. Zaključak', 'conclusion'],
  ]
  const run = (m: ManuscriptV1, s: AutopilotRunSpecV1, sectionId: string, results: AgentStepResultPayloadV1[]) =>
    planAutopilotStep({ agent: 'writing', order: 9, sectionId }, { manuscript: m, spec: s, results, runId: RUN })

  it('Summary se ne prevodi iz sažetka na francuskom: bez hrvatskog sažetka nema prijevoda', () => {
    const { m, s } = build(titles)
    const results = [delivered('sec-2', 5, 'Uvod.'), delivered('sec-0', 8, 'Résumé du travail.')]
    expect(run(m, s, 'sec-1', results)).toEqual({ mode: 'deterministic', output: 'Nema hrvatskog sažetka za prijevod.' })
  })

  it('negativna kontrola: uz hrvatski sažetak Summary ide modelu kao prijevod', () => {
    const { m, s } = build([['Sažetak', 'frontmatter'], ...titles])
    const results = [delivered('sec-0', 5, 'Hrvatski sažetak rada.')]
    expect(run(m, s, 'sec-2', results)).toMatchObject({ mode: 'model', task: { kind: 'summary_en', sectionId: 'sec-2' } })
  })

  it('strani sažetak se piše kao zadatak summary iz poglavlja', () => {
    const { m, s } = build(titles)
    expect(run(m, s, 'sec-0', [delivered('sec-2', 5, 'Uvod.')])).toMatchObject({ mode: 'model', task: { kind: 'summary', sectionId: 'sec-0' } })
    expect(run(m, s, 'sec-0', [])).toEqual({ mode: 'deterministic', output: 'Nema poglavlja iz kojih bi se pisao sažetak.' })
  })
})

describe('procjena građe naspram opsega plana', () => {
  it('poruka studentu: velik manjak traži izvore prije pisanja, dovoljno građe ne daje poruku', () => {
    expect(planEvidenceNote({ level: 'velik_manjak', carriedWords: 400, targetWords: 2400 })).toMatch(/oko 400 od 2400.*Prije pisanja dodaj izvore/)
    expect(planEvidenceNote({ level: 'manjak', carriedWords: 1800, targetWords: 2400 })).toMatch(/Dodaj još izvora/)
    expect(planEvidenceNote({ level: 'dovoljno', carriedWords: 2400, targetWords: 2400 })).toBeNull()
    expect(planEvidenceNote({ level: 'velik_manjak', carriedWords: 0, targetWords: 0 })).toBeNull()
  })

  it('korak strukture u autopilotu nosi poruku kad plan nema izvora za opseg', () => {
    const { m, s } = build([['1. Uvod', 'chapter'], ['2. Teorijski okvir', 'chapter'], ['3. Zaključak', 'conclusion']])
    const out = planAutopilotStep({ agent: 'structure', order: 3 }, { manuscript: m, spec: s, results: [], runId: RUN })
    expect(out).toMatchObject({ mode: 'deterministic', output: expect.stringContaining('Izvori u planu nose oko') })
  })

  it('negativna kontrola: plan bez dijelova koji traže izvore ne dobiva poruku', () => {
    const { m, s } = build([['1. Uvod', 'chapter'], ['2. Teorijski okvir', 'chapter'], ['3. Zaključak', 'conclusion']])
    const bare = { ...s, plan: { ...s.plan, chapters: s.plan.chapters.filter((chapter) => chapter.role === 'zakljucak') } }
    const out = planAutopilotStep({ agent: 'structure', order: 3 }, { manuscript: m, spec: bare, results: [], runId: RUN })
    expect(out.mode === 'deterministic' ? out.output : '').not.toContain('Izvori u planu')
    expect(out.mode).toBe('deterministic')
  })
})

describe('registar razine: unutarnja putanja ne ide u uputu', () => {
  it('izvor ne nosi putanju do .md datoteke, a retci razine su već čisti', () => {
    expect(JSON.stringify(LEVEL_REGISTRY.razine)).not.toMatch(/references\/|\.md\b/)
    expect(JSON.stringify(LEVEL_REGISTRY.citatelji)).not.toMatch(/references\/|\.md\b/)
    const lines = levelPromptLines('diplomski', { hasData: false, reader: 'komisija' })
    for (const line of lines) expect(stripInternalRefs(line)).toBe(line)
  })

  it('negativna kontrola: stari tekst s putanjom bi pao na istoj provjeri', () => {
    expect(JSON.stringify({ doprinos: 'rasprava (references/rasprava.md)' })).toMatch(/references\/|\.md\b/)
  })
})
