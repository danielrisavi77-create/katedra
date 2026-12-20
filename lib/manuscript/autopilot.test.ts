import { describe, expect, it } from 'vitest'

import {
  aiStatementNeed, allocatePages, sameOutlineAndEmpty, applyPlanToManuscript, assembleBody, buildAssumptions,
  chapterSectionsToWrite, DATA_DEPENDENT_ROLES, fallbackPlan, ROLE_CONTENT, numberedTitles, parseAuditResponse, parsePlan, parsePlanLoose, planApplicability, planToSections, summarySectionsToWrite, targetPages, type AutopilotPlan,
} from './autopilot'
import { createManuscript, createSection, plainTextDocument } from './model'
import type { ManuscriptV1 } from './types'

const PLAN_JSON = `<!-- PLAN:JSON -->
{"thesis":"Oporavak je vrijednosni, ne volumni.","question":"Je li oporavak vrijednosni?","perspectives":[{"label":"Ekonomska","position":"Prihod raste."},{"label":"Okolišna","position":"Pritisak raste."}],
"chapters":[
{"title":"Sažetak","role":"sazetak","pages":0.5,"content":"Sažetak rada."},
{"title":"1. Uvod","role":"uvod","pages":2,"content":"Kontekst i pitanje."},
{"title":"Teorijski okvir","role":"teorija","pages":4,"content":"Pojmovi.","visuals":["Tablica 1: pojmovi"]},
{"title":"Analiza","role":"analiza","pages":6,"content":"Nalazi."},
{"title":"Zaključak","role":"zakljucak","pages":2,"content":"Odgovor."}
],"visuals":["Tablica 1"]}
<!-- /PLAN:JSON -->`

const ctx = { workType: 'z' as const }
const emptyManuscript = (): ManuscriptV1 => createManuscript({ projectId: 'p', title: 'Turizam', workType: 'z' })

describe('parsePlan', () => {
  it('reads a valid PLAN:JSON block and normalizes numbering, roles and kinds', () => {
    const parsed = parsePlan(`Evo plana\n${PLAN_JSON}`, ctx)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const { plan } = parsed
    expect(plan.thesis).toContain('vrijednosni')
    expect(plan.perspectives).toHaveLength(2)
    expect(plan.chapters.map((chapter) => chapter.title)).toEqual(['Sažetak', 'Uvod', 'Teorijski okvir', 'Analiza', 'Zaključak', 'Literatura'])
    expect(plan.chapters.map((chapter) => chapter.kind)).toEqual(['frontmatter', 'chapter', 'chapter', 'chapter', 'conclusion', 'references'])
    expect(plan.origin).toBe('ai')
  })

  it('tolerates code fences and trailing commas', () => {
    const raw = '<!-- PLAN:JSON -->\n```json\n{"thesis":"T","question":"Q","chapters":[{"title":"Uvod","content":"a",},{"title":"Razrada","content":"b"},],}\n```\n<!-- /PLAN:JSON -->'
    const parsed = parsePlan(raw, ctx)
    expect(parsed.ok).toBe(true)
  })

  it('rejects garbage and plans with fewer than two chapters so the caller falls back', () => {
    expect(parsePlan('ovo nije plan', ctx).ok).toBe(false)
    expect(parsePlan('<!-- PLAN:JSON -->{"thesis":"x","chapters":[{"title":"Uvod"}]}<!-- /PLAN:JSON -->', ctx).ok).toBe(false)
    expect(parsePlan('<!-- PLAN:JSON -->{"thesis":', ctx).ok).toBe(false)
  })

  it('fallbackPlan uses the discipline canonical structure with a page budget and says so', () => {
    const plan = fallbackPlan(emptyManuscript(), { pageMin: 25, pageMax: 35 })
    expect(plan.origin).toBe('fallback')
    expect(plan.note).toContain('kanonsku strukturu')
    expect(plan.chapters.map((chapter) => chapter.title)).toEqual(['Uvod', 'Teorijski okvir', 'Analiza', 'Zaključak', 'Literatura'])
    expect(plan.thesis).toBe('')
    const body = plan.chapters.filter((chapter) => chapter.role !== 'literatura').reduce((sum, chapter) => sum + chapter.pages, 0)
    expect(body).toBeGreaterThan(20)
    expect(body).toBeLessThan(40)
  })

  it('parsePlanLoose shows what has streamed so far, including a half-written chapter', () => {
    const partial = parsePlanLoose('<!-- PLAN:JSON -->{"thesis":"Teza koja se piše","question":"Pitanje?","chapters":[{"title":"Uvod","role":"uvod","pages":2,"content":"Gotovo"},{"title":"Analiza","content":"Pola rečeni')
    expect(partial.thesis).toBe('Teza koja se piše')
    expect(partial.chapters.map((chapter) => chapter.title)).toEqual(['Uvod', 'Analiza'])
    expect(partial.chapters[1].content).toBe('Pola rečeni')
    expect(parsePlanLoose('').chapters).toEqual([])
  })
})

describe('plan to sections', () => {
  it('maps chapters to numbered sections with kinds and targetWords from the page budget (300 words per page)', () => {
    const parsed = parsePlan(PLAN_JSON, ctx)
    if (!parsed.ok) throw new Error('plan')
    const sections = planToSections(parsed.plan)
    expect(sections.map((section) => section.title)).toEqual(['Sažetak', '1. Uvod', '2. Teorijski okvir', '3. Analiza', '4. Zaključak', 'Literatura'])
    expect(sections.map((section) => section.kind)).toEqual(['frontmatter', 'chapter', 'chapter', 'chapter', 'conclusion', 'references'])
    expect(sections.map((section) => section.targetWords)).toEqual([150, 600, 1200, 1800, 600, undefined])
    expect(numberedTitles([{ title: 'A', role: 'uvod' }, { title: 'S', role: 'sazetak' }, { title: 'B', role: 'analiza' }])).toEqual(['1. A', 'S', '2. B'])
  })

  it('allocates a page budget by role and falls back to the profile or work type target', () => {
    const pages = allocatePages(['uvod', 'analiza', 'zakljucak'], 20)
    expect(pages[1]).toBeGreaterThan(pages[0])
    expect(targetPages('d')).toBe(60)
    expect(targetPages('z', { wordMin: 6000, wordMax: 12000 })).toBe(30)
  })

  it('restructures an empty default manuscript and keeps ids on the plan chapters', () => {
    const manuscript = emptyManuscript()
    const parsed = parsePlan(PLAN_JSON, ctx)
    if (!parsed.ok) throw new Error('plan')
    expect(planApplicability(manuscript)).toBe('apply')
    const result = applyPlanToManuscript(manuscript, parsed.plan)
    expect(result.applied).toBe(true)
    expect(result.manuscript.sections).toHaveLength(6)
    expect(result.plan.chapters.every((chapter, index) => chapter.sectionId === result.manuscript.sections[index].id)).toBe(true)
    expect(result.manuscript.title).toBe('Turizam')
  })

  it('never restructures a manuscript that has written text or a custom outline; the plan only attaches as context', () => {
    const written = emptyManuscript()
    written.sections[1] = { ...written.sections[1], content: plainTextDocument('Već napisano.') }
    const custom = { ...emptyManuscript(), sections: [createSection({ title: 'Moje poglavlje', order: 0 }), createSection({ title: 'Zaključak', order: 1, kind: 'conclusion' })] }
    const parsed = parsePlan(PLAN_JSON, ctx)
    if (!parsed.ok) throw new Error('plan')
    for (const manuscript of [written, custom]) {
      expect(planApplicability(manuscript)).toBe('context')
      const result = applyPlanToManuscript(manuscript, parsed.plan)
      expect(result.applied).toBe(false)
      expect(result.manuscript).toBe(manuscript)
    }
    expect(applyPlanToManuscript(custom, parsed.plan).plan.chapters.find((chapter) => chapter.role === 'zakljucak')?.sectionId).toBe(custom.sections[1].id)
  })
})

describe('writing order', () => {
  it('writes Sažetak and Summary after the body and the conclusion, Croatian before English', () => {
    const base = createManuscript({ projectId: 'p', workType: 'z' })
    const manuscript: ManuscriptV1 = {
      ...base,
      sections: [
        createSection({ title: 'Summary', order: 0, kind: 'frontmatter' }),
        createSection({ title: 'Sažetak', order: 1, kind: 'frontmatter' }),
        createSection({ title: '1. Uvod', order: 2 }),
        createSection({ title: '2. Analiza', order: 3 }),
        createSection({ title: '3. Zaključak', order: 4, kind: 'conclusion' }),
        createSection({ title: 'Literatura', order: 5, kind: 'references' }),
      ],
    }
    expect(chapterSectionsToWrite(manuscript).map((section) => section.title)).toEqual(['1. Uvod', '2. Analiza', '3. Zaključak'])
    expect(summarySectionsToWrite(manuscript).map((item) => item.section.title)).toEqual(['Sažetak', 'Summary'])
  })

  it('does not treat a chapter-kind Sažetak as a body chapter', () => {
    const base = createManuscript({ projectId: 'p', workType: 'z' })
    const manuscript = { ...base, sections: [createSection({ title: 'Sažetak', order: 0 }), createSection({ title: '1. Uvod', order: 1 })] }
    expect(chapterSectionsToWrite(manuscript).map((section) => section.title)).toEqual(['1. Uvod'])
  })
})

describe('chapter instruction and summary', () => {
  const parsed = parsePlan(PLAN_JSON, ctx)
  if (!parsed.ok) throw new Error('plan')
  const applied = applyPlanToManuscript(emptyManuscript(), parsed.plan)

  it('writes the summary from proposed texts and leaves rejected or missing chapters out', () => {
    const [uvod, , analiza] = [applied.manuscript.sections[1], applied.manuscript.sections[2], applied.manuscript.sections[3]]
    const body = assembleBody(applied.manuscript, { [uvod.id]: 'Tekst uvoda.', [analiza.id]: 'Tekst analize.' })
    expect(body.map((item) => item.title)).toEqual(['1. Uvod', '3. Analiza'])
    expect(assembleBody(applied.manuscript, {})).toEqual([])
  })
})

describe('statement, audit and assumptions', () => {
  it('requires the statement only when the profile says so, otherwise asks to verify', () => {
    expect(aiStatementNeed(null).need).toBe('unknown')
    expect(aiStatementNeed({ submissionFacts: ['Uz rad se predaje izjava o korištenju AI alata.'] })).toMatchObject({ need: 'required' })
    expect(aiStatementNeed({ manualChecks: ['Margine 2,5 cm'] }).need).toBe('unknown')
  })

  it('parses final review findings by severity', () => {
    const parsed = parseAuditResponse('<!-- PREGLED:JSON -->{"summary":"Ok","findings":[{"severity":"sitno","note":"b","fix":"mehanicki"},{"severity":"kriticno","place":"Uvod","quote":"x","note":"Nema teze","fix":"treba_autora"}]}<!-- /PREGLED:JSON -->')
    expect(parsed.ok && parsed.findings.map((finding) => finding.severity)).toEqual(['kriticno', 'sitno'])
    expect(parseAuditResponse('smeće').ok).toBe(false)
  })

  it('declares what is missing as assumptions instead of asking', () => {
    const manuscript = { ...emptyManuscript(), title: '' }
    const items = buildAssumptions({ manuscript, profile: null })
    expect(items.join(' ')).toContain('profilom fakulteta')
    expect(items.join(' ')).toContain('Nema dodanih izvora')
    expect(items.join(' ')).toContain('mentoru')
    expect(items.join(' ')).toContain('naslov')
    expect(buildAssumptions({ manuscript: { ...manuscript, title: 'X', sources: [{ id: 's', title: 'T', verified: true }], meta: { mentor: 'Dr. A' } }, profile: { status: 'verified' } })).toEqual([])
  })
})

describe('sameOutlineAndEmpty', () => {
  it('accepts the baseline outline and rejects any change of ids, titles, kinds, order, count or text', () => {
    const baseline = emptyManuscript()
    expect(sameOutlineAndEmpty(baseline, baseline)).toBe(true)
    expect(sameOutlineAndEmpty({ sections: [...baseline.sections] }, baseline)).toBe(true)
    const renamed = { sections: baseline.sections.map((section, index) => index === 1 ? { ...section, title: 'Moje ime' } : section) }
    const reordered = { sections: [baseline.sections[1], baseline.sections[0], ...baseline.sections.slice(2)] }
    const added = { sections: [...baseline.sections, createSection({ title: 'Novo', order: 9 })] }
    const removed = { sections: baseline.sections.slice(1) }
    const swapped = { sections: baseline.sections.map((section, index) => index === 1 ? createSection({ title: section.title, order: index, kind: section.kind }) : section) }
    const written = { sections: baseline.sections.map((section, index) => index === 1 ? { ...section, content: plainTextDocument('Tekst.') } : section) }
    for (const changed of [renamed, reordered, added, removed, swapped, written]) expect(sameOutlineAndEmpty(changed, baseline)).toBe(false)
  })
})

describe('RP4: plan s potpoglavljima, izvorima i upozorenjima', () => {
  const RICH = `<!-- PLAN:JSON -->
{"thesis":"Populizam je u kampanji 2024. bio stil, ne ideologija.","question":"U kojoj su mjeri čelnici koristili populistički stil?",
"perspectives":[{"label":"Ideacijska","position":"Populizam je tanka ideologija.","why":"Određuje što se kodira kao populizam.","sources":["[I1]","I2"]},{"label":"Stilska","position":"Populizam je stil komunikacije.","why":"Mjeri intenzitet, ne samo prisutnost.","sources":[]}],
"chapters":[
{"title":"1. Uvod","role":"uvod","pages":2,"content":"Kontekst i pitanje.","sources":["I1"]},
{"title":"Metodologija","role":"metodologija","pages":4,"content":"Analiza sadržaja objava.","sources":["I3"],"additionalSources":["[E] Facebook objave pet čelnika"],
 "subchapters":[{"title":"3.1 Uzorak objava","words":500,"content":"Razdoblje, čelnici, broj objava.","sources":["I3"]},{"title":"Kodna knjiga","words":600,"content":"Kategorije i pravila kodiranja.","sources":[],"additionalSources":["[D] kodna knjiga iz usporedive studije"]}]},
{"title":"Zaključak","role":"zakljucak","pages":2,"content":"Odgovor."}
],"methodWarnings":[{"claim":"broj objava po čelniku","procedure":"navesti razdoblje i izvor izvoza"}],"taskComponents":[{"name":"analiza sadržaja","needles":["analiza sadržaja"]}],"visuals":[]}
<!-- /PLAN:JSON -->`

  it('parsePlan čita nova polja i normalizira ključeve izvora', () => {
    const parsed = parsePlan(RICH, ctx)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const { plan } = parsed
    expect(plan.perspectives[0]).toEqual({ label: 'Ideacijska', position: 'Populizam je tanka ideologija.', why: 'Određuje što se kodira kao populizam.', sources: ['I1', 'I2'] })
    const method = plan.chapters.find((chapter) => chapter.role === 'metodologija')
    expect(method?.sources).toEqual(['I3'])
    expect(method?.additionalSources).toEqual(['[E] Facebook objave pet čelnika'])
    expect(method?.subchapters?.map((sub) => [sub.title, sub.words])).toEqual([['Uzorak objava', 500], ['Kodna knjiga', 600]])
    expect(method?.subchapters?.[1].additionalSources).toEqual(['[D] kodna knjiga iz usporedive studije'])
    expect(plan.methodWarnings).toEqual([{ claim: 'broj objava po čelniku', procedure: 'navesti razdoblje i izvor izvoza' }])
    expect(plan.taskComponents).toEqual([{ name: 'analiza sadržaja', needles: ['analiza sadržaja'] }])
  })

  it('stari oblik plana ostaje isti: bez novih ključeva', () => {
    const parsed = parsePlan(PLAN_JSON, ctx)
    if (!parsed.ok) throw new Error('plan')
    for (const chapter of parsed.plan.chapters) {
      expect(Object.keys(chapter).sort()).toEqual(['content', 'kind', 'pages', 'role', 'title', 'visuals'])
    }
    expect(parsed.plan.perspectives[0]).toEqual({ label: 'Ekonomska', position: 'Prihod raste.' })
    expect('methodWarnings' in parsed.plan || 'taskComponents' in parsed.plan || 'approval' in parsed.plan).toBe(false)
  })

  it('parsePlanLoose ne čita potpoglavlja kao poglavlja i ne čita upozorenja iza poglavlja', () => {
    const loose = parsePlanLoose(RICH)
    expect(loose.chapters.map((chapter) => chapter.title)).toEqual(['Uvod', 'Metodologija', 'Zaključak'])
    expect(loose.chapters[1].subchapters).toHaveLength(2)
    expect(loose.perspectives.map((item) => item.label)).toEqual(['Ideacijska', 'Stilska'])
    // Nedovršeno poglavlje s nedovršenim potpoglavljem: vidi se naslov i sadržaj poglavlja, ne potpoglavlja.
    const partial = parsePlanLoose('<!-- PLAN:JSON -->{"thesis":"T","chapters":[{"title":"Uvod","content":"a"},{"title":"Analiza","content":"Nalazi","subchapters":[{"title":"Prvo potpoglavlje","content":"po')
    expect(partial.chapters.map((chapter) => [chapter.title, chapter.content])).toEqual([['Uvod', 'a'], ['Analiza', 'Nalazi']])
  })
})

describe('fallbackPlan: opis dijela ne traži nalaz kad rad nema podataka', () => {
  it('uloge s nalazima nemaju bezuvjetni ROLE_CONTENT; opis ondje daje prekidač hasData iz no-data.ts', async () => {
    const { NO_DATA_ROLES, roleContentForData } = await import('../server/writing-engine/no-data')
    const plan = fallbackPlan(emptyManuscript(), { pageMin: 25, pageMax: 35 })
    const analiza = plan.chapters.find((chapter) => chapter.role === 'analiza')
    expect(analiza?.content).toBe('')
    expect(plan.chapters.map((chapter) => chapter.content).join(' ')).not.toMatch(/Nalazi s brojkom|s nalazima/)
    // Isti prekidač: bez podataka nacrt bez nalaza, s podacima izvorni opis uloge.
    expect(roleContentForData('analiza', ROLE_CONTENT.analiza, false)).not.toContain('nalazima i vlastitim prikazom')
    expect(roleContentForData('analiza', ROLE_CONTENT.analiza, true)).toBe(ROLE_CONTENT.analiza)
    // Popis uloga ne smije odstupiti od onoga što no-data.ts smatra ulogama s nalazima.
    expect([...DATA_DEPENDENT_ROLES].sort()).toEqual([...NO_DATA_ROLES].sort())
  })

  it('negativna kontrola: uloga bez nalaza zadržava opis', () => {
    const plan = fallbackPlan(emptyManuscript(), { pageMin: 25, pageMax: 35 })
    expect(plan.chapters.find((chapter) => chapter.role === 'uvod')?.content).toBe(ROLE_CONTENT.uvod)
  })
})
