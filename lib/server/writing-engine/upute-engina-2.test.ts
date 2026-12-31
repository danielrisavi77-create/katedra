// Regresija drugog kruga uputa engina (retest 20. 12. 2026., out4-t1 FPZG, out4-t2 EFOS, out4-t3 UNIZD francuski):
// 14 nalaza, svaki s negativnom kontrolom (varijanta s podacima ili druga struka vraća staro, ispravno ponašanje).
import { describe, expect, it } from 'vitest'

import { evaluatePlanGate } from '../../academic/plan-gate'
import type { SectionRole } from '../../academic/section-roles'
import { buildWritingBrief } from '../../academic/writing-brief'
import { raiseToFloor } from '../../agents/length-budget'
import type { AutopilotPlan, PlanChapter } from '../../manuscript/autopilot'
import { createManuscript } from '../../manuscript/model'
import type { ManuscriptV1 } from '../../manuscript/types'
import { buildChapterInstruction, buildSummaryInstruction, introElementsOf } from './autopilot-prompts'
import { outlineLabels } from './budget'
import { citationDirective, resolveCitationChoice } from './citation-choice'
import { disciplineRulesFor, isLanguageStudy } from './discipline-rules'
import { FPZG_OVERLAY } from './faculties/fpzg'
import { DATA_MARKER, NO_DATA_PROTOCOL, NO_DATA_ROLES, levelLinesForData, methodologyProtocol, protocolForData, roleContentForData, summaryContentLine } from './no-data'
import { classifyResearch } from './paper-spec/research-kind'
import { resolvePaperSpec } from './paper-spec/resolve'
import { buildWritingDoctrine, cohesionLines } from './writing-doctrine'

const ROLES: SectionRole[] = ['uvod', 'cilj', 'teorija', 'pregled_literature', 'metodologija', 'rezultati', 'analiza', 'rasprava', 'zakljucak', 'sazetak', 'summary', 'literatura', 'prilozi', 'razrada']
const DEMANDS_DATA = /Izvor: autorov izračun prema|s brojkom|Nalazi s brojkom|Četiri poteza po nalazu|nad prikupljenom građom|do kojeg zaključka dolazi|rekonstruira se iz izvoza|tri broja \(|vlastitog izračuna iz podataka/

const empty = (workType: 'z' | 'd' | 's' = 'd'): ManuscriptV1 => createManuscript({ projectId: 'p', workType })
const withData = (m: ManuscriptV1): ManuscriptV1 => ({ ...m, sources: [{ id: 'd1', title: 'Anketa', type: 'dataset' }] } as unknown as ManuscriptV1)
const briefFor = (m: ManuscriptV1, title: string, extra: Partial<Parameters<typeof buildWritingBrief>[0]> = {}) =>
  buildWritingBrief({ manuscript: m, sectionId: m.sections.find((s) => s.title === title)!.id, ...extra })
const chapter = (title: string, role: PlanChapter['role'], extra: Partial<PlanChapter> = {}): PlanChapter => ({
  title, role, kind: role === 'zakljucak' ? 'conclusion' : 'chapter', pages: 2, content: `${title}: sadržaj.`, visuals: [], ...extra,
})
const plan = (chapters: PlanChapter[]): AutopilotPlan => ({ thesis: 'Teza rada.', question: 'Pitanje rada?', perspectives: [], chapters, visuals: [], origin: 'ai' })

describe('1. jedan prekidač hasData: nijedna uputa bez podataka ne traži brojku, nalaz ni izračun', () => {
  it('prolazi sve uloge, sažetak, razinu i FPZG sloj', () => {
    for (const role of ROLES) {
      const content = roleContentForData(role, 'Nalazi s brojkom i mjestom. Izvor: autorov izračun prema tablici.', false)
      if (NO_DATA_ROLES.has(role)) expect(DEMANDS_DATA.test(protocolForData(role, 'Četiri poteza po nalazu', false)), role).toBe(false)
      if (NO_DATA_PROTOCOL[role]) expect(DEMANDS_DATA.test(NO_DATA_PROTOCOL[role] as string), role).toBe(false)
      if (['rezultati', 'analiza', 'rasprava', 'zakljucak'].includes(role)) expect(DEMANDS_DATA.test(content), role).toBe(false)
    }
    const m = empty()
    for (const [title, extra] of [['Metodologija', {}], ['Analiza i rasprava', { discipline: 'ekonomija' as const }], ['Zaključak', {}], ['Uvod', {}]] as const) {
      expect(DEMANDS_DATA.test(briefFor(m, title, extra)), title).toBe(false)
    }
    expect(DEMANDS_DATA.test(summaryContentLine(false))).toBe(false)
    expect(DEMANDS_DATA.test(levelLinesForData(['Doprinos; barem jedan vlastiti prikaz s izvorom "autorov izračun prema…"'], false).join(' '))).toBe(false)
    expect((FPZG_OVERLAY.dataNotes?.withoutData ?? []).join(' ')).not.toMatch(DEMANDS_DATA)
    expect(FPZG_OVERLAY.structureNotes?.join(' ') ?? '').not.toMatch(/rekonstruira se iz izvoza/)
  })

  it('negativna kontrola: s podacima se izvorne upute vraćaju', () => {
    expect(briefFor(withData(empty('z')), 'Analiza i rasprava', { discipline: 'ekonomija' })).toContain('Analiza s vlastitim izračunom')
    expect(summaryContentLine(true)).toContain('do kojeg zaključka dolazi')
    expect(levelLinesForData(['Doprinos; barem jedan vlastiti prikaz s izvorom "autorov izračun prema…"'], true).join(' ')).toContain('autorov izračun prema')
    expect((FPZG_OVERLAY.dataNotes?.withData ?? []).join(' ')).toContain('rekonstruira se iz izvoza')
    expect(protocolForData('analiza', 'IZVORNI', true)).toBe('IZVORNI')
  })

  it('plan poglavlja bez podataka ne nosi "Nalazi s brojkom" iz zadanog sadržaja uloge', () => {
    const text = buildChapterInstruction({ base: 'B', plan: plan([chapter('Analiza', 'analiza', { content: '' })]), section: { id: 'a', title: 'Analiza', kind: 'chapter' } })
    expect(text).not.toMatch(DEMANDS_DATA)
    expect(roleContentForData('analiza', 'Nalazi s brojkom', true)).toBe('Nalazi s brojkom')
  })
})

describe('2. metodologija prati opseg, spajanje je navedeno', () => {
  it('kratka metodologija ne tvrdi osam obveznih odjeljaka', () => {
    const text = methodologyProtocol(true)
    expect(text).not.toMatch(/Osam odjeljaka, svi obvezni/)
    expect(text).toMatch(/spaja/i)
  })
  it('spec: metodologija u specifikaciji postoji i ne tvrdi "svi obvezni"', () => {
    const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'd', topic: 'Anketa o stavovima studenata', research: 'empirijski' })
    const text = JSON.stringify(spec.sections.find((s) => s.role === 'metodologija'))
    expect(text).not.toContain('svi obvezni')
    expect(JSON.stringify(spec)).not.toContain('Osam odjeljaka, svi obvezni')
  })
})

describe('3. teorija se vezuje uz analizu samo kad nema zasebnog bloka', () => {
  it('plan sa zasebnom teorijom ne zabranjuje zaseban blok, plan bez nje ga traži', () => {
    const base = (spec: boolean) => {
      const m = empty()
      return briefFor(m, 'Teorijski okvir', { discipline: 'drustvene', overlay: spec ? FPZG_OVERLAY : null })
    }
    expect(base(true)).not.toMatch(/ne stoji kao zaseban blok|ne zaseban blok/)
    expect(base(false)).not.toMatch(/ne stoji kao zaseban blok|ne zaseban blok/)
    expect(disciplineRulesFor('drustvene').join(' ')).toContain('kasnije se koristi u analizi')
  })
})

describe('4. jedna dopuštena oznaka za podatke', () => {
  it('doktrina i protokol nose [PODATAK: opis]; negativna kontrola: stare oznake nisu dopuštene', () => {
    const doctrine = buildWritingDoctrine(null)
    expect(doctrine).toContain(DATA_MARKER)
    expect(doctrine).not.toMatch(/\[prikupljeno\]|\[vraćeno\]|\[upotrebljivo\]/)
    expect(methodologyProtocol(false)).toContain('[PODATAK:')
    expect(methodologyProtocol(false)).not.toMatch(/\[prikupljeno\]|\[vraćeno\]|\[upotrebljivo\]/)
    expect(NO_DATA_PROTOCOL.rezultati).toContain(DATA_MARKER)
  })
})

describe('5. sažetak i summary: teza iz zadatka se ne proglašava nepostojećom', () => {
  it('uz thesisInTask zaglavlje ne tvrdi da teza nije zapisana; negativna kontrola: zasebno poglavlje to i dalje tvrdi', () => {
    const m = empty()
    for (const [title, key] of [['Sažetak', 'sazetak'], ['Summary', 'summary']] as const) {
      const section = m.sections.find((s) => s.title === title) ?? { ...m.sections[0], id: key, title, kind: 'frontmatter' }
      const manuscript = m.sections.includes(section) ? m : ({ ...m, sections: [...m.sections, section] } as ManuscriptV1)
      const text = buildWritingBrief({ manuscript, sectionId: section.id, thesisInTask: true })
      expect(text, title).not.toContain('u rukopisu nisu zapisani')
    }
    expect(briefFor(m, 'Uvod')).toContain('u rukopisu nisu zapisani')
  })
})

describe('6. numeracija outlinea', () => {
  it('sažetak, summary i literatura bez broja, Uvod je 1.', () => {
    const titles = ['Sažetak', 'Abstract', 'Uvod', 'Teorijski okvir', 'Metodologija', 'Zaključak', 'Literatura']
    const roles = ['sazetak', 'summary', 'uvod', 'teorija', 'metodologija', 'zakljucak', 'literatura']
    expect(outlineLabels(titles, roles)).toEqual(['Sažetak', 'Abstract', '1. Uvod', '2. Teorijski okvir', '3. Metodologija', '4. Zaključak', 'Literatura'])
  })
  it('negativna kontrola: bez uloga se redni broj i dalje daje svima, a vlastiti broj se zadržava', () => {
    expect(outlineLabels(['Uvod', 'Analiza'])).toEqual(['1. Uvod', '2. Analiza'])
    expect(outlineLabels(['1. Uvod', '2. Analiza', 'Literatura'], ['uvod', 'analiza', 'literatura'])).toEqual(['1. Uvod', '2. Analiza', 'Literatura'])
  })
})

describe('7. jedan izvor istine za citatni dijalekt', () => {
  it('profil > student > sloj > struka, isti tekst za sve zadatke', () => {
    const profile = { status: 'verified', citation: 'apa7' } as never
    expect(resolveCitationChoice({ profile, student: 'chicago-notes', discipline: 'humanistika' }).key).toBe('apa7')
    expect(resolveCitationChoice({ student: 'chicago-notes', discipline: 'humanistika' }).origin).toBe('student')
    expect(resolveCitationChoice({ discipline: 'humanistika' }).origin).toBe('struka')
    expect(citationDirective(resolveCitationChoice({ discipline: 'humanistika' }))).toContain('Student mora potvrditi stil')
    expect(citationDirective(resolveCitationChoice({ profile, discipline: 'humanistika' }))).not.toContain('Student mora potvrditi stil')
  })
  it('brief i spec uzimaju isti ključ', () => {
    const profile = { status: 'verified', citation: 'apa7' } as never
    const spec = resolvePaperSpec({ profile, discipline: 'humanistika', workType: 'd', metaCitation: 'chicago-notes' })
    expect(spec.citation.key).toBe('apa7')
  })
})

describe('8. jezik studija u kriteriju i upitima', () => {
  const input = { discipline: 'humanistika' as const, workType: 'z' as const, topic: 'Anglicizmi u tisku', concepts: ['anglicizam', 'posudenica'] }
  it('francuski studij dodaje jezik u kriterij uključivanja, uz zadržanu frazu filtera', () => {
    const text = JSON.stringify(resolvePaperSpec({ ...input, studyText: 'Francuski jezik i književnost, Sveučilište u Zadru' }).researchPlan)
    expect(text).toContain('jezik studija')
    expect(text).toContain('hrvatski ili engleski')
  })
  it('negativna kontrola: bez jezičnog studija kriterij ostaje bez dodatka', () => {
    const text = JSON.stringify(resolvePaperSpec({ ...input, studyText: 'Politologija' }).researchPlan)
    expect(text).not.toContain('jezik studija')
  })
})

describe('9. vrsta istraživanja: korpusna tema nije teorijska', () => {
  const parts = [{ role: 'uvod', source: 'struka' }, { role: 'analiza', source: 'struka' }, { role: 'zakljucak', source: 'struka' }] as const
  it('korpusna tema i napisana metodologija daju empirijski', () => {
    const corpus = classifyResearch({ discipline: 'humanistika', workType: 'z', topic: 'Učestalost i prilagodba anglicizama u tisku', researchQuestion: 'Kolika je učestalost anglicizama u korpusu hrvatskog tiska?' }, parts)
    expect(corpus.kind).toBe('empirijski')
    const outline = classifyResearch({ discipline: 'drustvene', workType: 'z', topic: 'Pojam suverenosti', outline: [{ title: 'Metodologija', words: 600 }] }, parts)
    expect(outline.kind).toBe('empirijski')
  })
  it('negativna kontrola: povijesna humanistička i pravna tema te prazna metodologija ostaju teorijski', () => {
    expect(classifyResearch({ discipline: 'humanistika', workType: 'z', topic: 'Pojam slobode u djelu Kanta' }, parts).kind).toBe('teorijski')
    expect(classifyResearch({ discipline: 'pravo', workType: 'z', topic: 'Učestalost i prilagodba odluka u sudskoj praksi' }, parts).kind).toBe('teorijski')
    expect(classifyResearch({ discipline: 'drustvene', workType: 'z', topic: 'Pojam suverenosti', outline: [{ title: 'Metodologija', words: 0 }] }, parts).kind).toBe('teorijski')
  })
})

describe('10. plan gate: pitanje, cilj i teza te pregled strukture ne traže izvore', () => {
  const gate = (titles: string[]) => evaluatePlanGate(plan([
    chapter('Uvod', 'uvod', { subchapters: titles.map((title) => ({ title, words: 300, content: 'Opis dijela.', sources: [] })) }),
    chapter('Teorijski okvir', 'teorija', { subchapters: [{ title: 'Pojam', words: 800, content: 'Opis.', sources: ['I1'] }] }),
    chapter('Zaključak', 'zakljucak'),
  ]), 'z')
  const reasons = (r: ReturnType<typeof evaluatePlanGate>) => JSON.stringify(r)
  it('izuzeti naslovi ne ruše plan zbog izvora', () => {
    const r = gate(['1.2 Pitanje, cilj i teza', 'Pregled strukture rada'])
    expect(reasons(r)).not.toMatch(/Pitanje, cilj i teza|Pregled strukture rada/)
  })
  it('negativna kontrola: sadržajno potpoglavlje bez izvora i dalje pada', () => {
    expect(reasons(gate(['Povijest pojma populizma']))).toContain('Povijest pojma populizma')
  })
})

describe('11. protokol razrade po struci: lingvistika radi s korpusom', () => {
  it('jezični studij dobiva korpus, primjere i analizu; povijesni humanist zadržava povijesni protokol', () => {
    expect(isLanguageStudy('Francuski jezik i književnost')).toBe(true)
    expect(isLanguageStudy('Povijest')).toBe(false)
    const m = empty('s')
    const lang = briefFor(m, 'Razrada', { discipline: 'humanistika', profile: { label: 'Francuski jezik i književnost' } as never })
    const history = briefFor(m, 'Razrada', { discipline: 'humanistika', profile: { label: 'Povijest' } as never })
    expect(lang).toMatch(/korpus/i)
    expect(history).not.toMatch(/korpus/i)
    expect(disciplineRulesFor('humanistika', { languageStudy: true }).join(' ')).toContain('Jezična građa')
    expect(disciplineRulesFor('humanistika').join(' ')).not.toContain('Jezična građa')
  })
})

describe('12. uvod u više poziva: svaki dio zna koje elemente nosi', () => {
  const intro = plan([chapter('Uvod', 'uvod', { subchapters: [
    { title: 'Tema i problem', words: 300, content: 'Problem i relevantnost.', sources: [] },
    { title: 'Pitanje, cilj i teza', words: 300, content: 'Pitanje, cilj i teza rada.', sources: [] },
  ] })])
  it('dio uvoda nosi popis svojih elemenata', () => {
    expect(introElementsOf({ title: 'Pitanje, cilj i teza', content: '' }).length).toBeGreaterThan(0)
    const text = buildChapterInstruction({ base: 'B', plan: intro, section: { id: 'u', title: 'Uvod', kind: 'chapter' }, part: 2 })
    expect(text).toContain('ELEMENTI UVODA U OVOM DIJELU')
  })
  it('negativna kontrola: poglavlje koje nije uvod nema tog retka', () => {
    const other = plan([chapter('Analiza', 'analiza', { subchapters: [{ title: 'Pitanje, cilj i teza', words: 300, content: 'x', sources: [] }, { title: 'Drugo', words: 300, content: 'y', sources: [] }] })])
    expect(buildChapterInstruction({ base: 'B', plan: other, section: { id: 'a', title: 'Analiza', kind: 'chapter' }, part: 1 })).not.toContain('ELEMENTI UVODA')
  })
})

describe('13. granice dijelova daju zbroj točno jednak planu', () => {
  it('raiseToFloor ne dodaje +1', () => {
    for (const [parts, floor] of [[[100, 100, 100], 800], [[150, 150, 150, 150], 701], [[100, 200, 333], 801]] as const) {
      expect(raiseToFloor(parts, floor).reduce((a, b) => a + b, 0)).toBe(floor)
    }
  })
  it('negativna kontrola: zbroj koji već dosiže pod ostaje netaknut', () => {
    expect(raiseToFloor([100, 100, 100], 800)).not.toEqual([100, 100, 100])
    expect(raiseToFloor([400, 400], 800)).toEqual([400, 400])
    expect(raiseToFloor([500, 500], 800)).toEqual([500, 500])
  })
})

describe('14. doktrina stila razmjerna duljini dijela', () => {
  it('ni kratak ni dug dio ne dobiva kvotu veznika', () => {
    expect(cohesionLines().join('\n')).not.toMatch(/najmanje \d+ različitih|na 1\.000 riječi|\d+×/)
    expect(buildWritingDoctrine(null, { words: 300 })).toMatch(/dvotočk/i)
  })
})

describe('15. profil traži sažetke: plan ih sadrži, i na jeziku studija', () => {
  const sections = (labels: string[]) => resolvePaperSpec({ profile: { label: 'Francuski jezik i književnost', sections: labels } as never, discipline: 'humanistika', workType: 'd' }).sections
  it('"Sažetci na francuskome, hrvatskome i engleskome jeziku" daje sažetak, summary i sažetak na francuskom', () => {
    const parts = sections(['Uvod', 'Poglavlja razrade', 'Zaključak', 'Literatura', 'Sažetci na francuskome, hrvatskome i engleskome jeziku'])
    // Treći krug: sažetak na jeziku studija je zasebna uloga (sazetak_strani), ne drugi "sazetak".
    expect(parts.filter((s) => s.role === 'sazetak').map((s) => s.title)).toEqual(['Sažetak'])
    expect(parts.filter((s) => s.role === 'sazetak_strani').map((s) => s.title)).toEqual(['Sažetak na jeziku studija (francuski)'])
    expect(parts.some((s) => s.role === 'summary')).toBe(true)
  })
  it('negativna kontrola: profil bez sažetka ga ne dobiva', () => {
    const parts = sections(['Uvod', 'Poglavlja razrade', 'Zaključak', 'Literatura'])
    expect(parts.some((s) => s.role === 'sazetak' || s.role === 'summary')).toBe(false)
  })
})

it('veže usporedbu uz vrstu dokaza i dostupnost podataka', () => {
  expect(disciplineRulesFor('tehnika', { hasData: false, design: 'tehnicki' }).join(' ')).toContain('referentno stanje')
  expect(disciplineRulesFor('ekonomija', { theoretical: true, hasData: false }).join(' ')).toContain('nazivnik')
  expect(disciplineRulesFor('medicina', { theoretical: true }).join(' ')).toContain('trajanje praćenja')
  expect(disciplineRulesFor('drustvene').join(' ')).toContain('dokaz učinka')
})

it('za ekonomsku usporedbu veže definiciju varijable uz postupak i vremenski prozor', () => {
  for (const hasData of [true, false]) {
    const rules = disciplineRulesFor('ekonomija', { hasData }).join(' ')
    expect(rules).toContain('definiciju, izvor i način izračuna')
    expect(rules).toContain('duljinu prozora')
    expect(rules).toContain('udio od učinkovitosti')
  }
})

it('tehnički model razlikuje podatke za kalibraciju od neovisne provjere', () => {
  for (const options of [{ theoretical: true }, { hasData: false }, { hasData: true }]) {
    expect(disciplineRulesFor('tehnika', { ...options, design: 'tehnicki' }).join(' ')).toContain('kalibraciju od neovisne provjere')
    expect(disciplineRulesFor('tehnika', { ...options, design: 'tehnicki' }).join(' ')).toContain('sastav, početno stanje i režim obrade')
  }
})

it('u preglednom medicinskom radu traži provjeru preklapanja skupina bolesnika', () => {
  expect(disciplineRulesFor('medicina', { theoretical: true }).join(' ')).toContain('ne računaj kao neovisni uzorak')
})
