// Regresija trećeg kruga uputa engina (retest 20. 12. 2026., out5-t1 FPZG, out5-t2 EFOS, out5-t3 UNIZD francuski, out5-t4 pravo).
// Svaka točka ima negativnu kontrolu: varijanta bez problema vraća staro, ispravno ponašanje.
import { sourceRules } from './source-context'
import { describe, expect, it } from 'vitest'

import { evaluatePlanGate, planEvidenceEstimate } from '../../academic/plan-gate'
import { buildWritingBrief } from '../../academic/writing-brief'
import type { WritingTask } from '../../manuscript/ai-task-contract'
import type { AutopilotPlan, PlanChapter } from '../../manuscript/autopilot'
import { createManuscript } from '../../manuscript/model'
import type { ManuscriptSourceV1, ManuscriptV1 } from '../../manuscript/types'
import { FPZG_OVERLAY } from './faculties/fpzg'
import { foreignAbstractLanguage } from './foreign-abstract'
import { buildTaskMessages, type EngineContext } from './index'
import { metadataOnlyKeys } from './autopilot-prompts'
import { formatSpecForPlan, resolvePaperSpec, specSectionFor } from './paper-spec'
import { parseWritingTaskRequest } from './request'

const FRENCH_PROFILE = { label: 'UNIZD diplomska Francuski jezik i književnost', status: 'verified', citation: 'apa7', sections: ['Uvod', 'Poglavlja razrade', 'Zaključak', 'Literatura', 'Sažetci na francuskome, hrvatskome i engleskome jeziku', 'Ključne riječi'] } as never

function frenchSnapshot(sazetakTitle = 'Sažetak na jeziku studija (francuski)') {
  return {
    title: 'Anglicizmi u suvremenom francuskom tisku',
    workType: 'd',
    sections: [
      { id: 'uvod', title: '1. Uvod', kind: 'chapter', text: 'Uvod o anglicizmima u francuskom tisku.', targetWords: 900 },
      { id: 'razrada', title: '2. Razrada', kind: 'chapter', text: 'Razrada o prilagodbi posuđenica.', targetWords: 3000 },
      { id: 'zakljucak', title: '3. Zaključak', kind: 'conclusion', text: 'Zaključak o prilagodbi.', targetWords: 750 },
      { id: 'literatura', title: 'Literatura', kind: 'references', text: '' },
      { id: 'sazetak', title: 'Sažetak', kind: 'frontmatter', text: '' },
      { id: 'sfr', title: sazetakTitle, kind: 'frontmatter', text: '' },
    ],
    sources: [],
    meta: { program: 'Francuski jezik i književnost' },
  }
}

function build(task: WritingTask, snapshot: unknown, extra: Record<string, unknown> = {}, profile: EngineContext['profile'] = FRENCH_PROFILE): string {
  const parsed = parseWritingTaskRequest({ projectId: 'p1', task, context: { manuscript: snapshot, ...extra } })
  if (!parsed.ok) throw new Error('error' in parsed ? parsed.error : 'parse')
  return buildTaskMessages(parsed.value.task, { ...parsed.value, profile, overlay: null })[0].content
}

const PROPOSED = { uvod: 'Uvod o anglicizmima u francuskom tisku.', razrada: 'Razrada o prilagodbi posuđenica.', sazetak: 'Rad ispituje kako se anglicizmi prilagođavaju francuskom sustavu.' }

describe('1. sažetak na jeziku studija je zasebna uloga i zaseban korak', () => {
  it('prepoznaje naslov iz profila i naslov koji je napisao plan (Résumé)', () => {
    expect(foreignAbstractLanguage('Sažetak na jeziku studija (francuski)')?.code).toBe('fr')
    expect(foreignAbstractLanguage('Sažetak na francuskom (Résumé)')?.code).toBe('fr')
    expect(foreignAbstractLanguage('Zusammenfassung')?.code).toBe('de')
  })

  it('negativna kontrola: hrvatski i engleski sažetak i tema o stranom jeziku nisu sažetak na stranom jeziku', () => {
    expect(foreignAbstractLanguage('Sažetak')).toBeNull()
    expect(foreignAbstractLanguage('Summary')).toBeNull()
    expect(foreignAbstractLanguage('Sažetak na engleskom')).toBeNull()
    expect(foreignAbstractLanguage('Sažetak ruskog romana')).toBeNull()
    expect(foreignAbstractLanguage('2. Francuski tisak')).toBeNull()
  })

  it('specifikacija: sažetak na francuskom ima ulogu sazetak_strani, hrvatski sažetak ostaje jedini sazetak', () => {
    const spec = resolvePaperSpec({ profile: FRENCH_PROFILE, discipline: 'humanistika', workType: 'd', studyText: 'Francuski jezik i književnost' })
    expect(spec.sections.filter((s) => s.role === 'sazetak').map((s) => s.title)).toEqual(['Sažetak'])
    const foreign = spec.sections.find((s) => s.role === 'sazetak_strani')
    expect(foreign?.title).toBe('Sažetak na jeziku studija (francuski)')
    expect(foreign?.outsideTotal).toBe(true)
    expect(foreign?.wordTarget).toBeGreaterThan(0)
  })

  it('specifikacija: dio se nalazi i kad plan nazove sažetak drukčije ("na francuskom (Résumé)")', () => {
    const spec = resolvePaperSpec({ profile: FRENCH_PROFILE, discipline: 'humanistika', workType: 'd', studyText: 'Francuski jezik i književnost' })
    expect(specSectionFor(spec, { title: 'Sažetak na francuskom (Résumé)', kind: 'frontmatter' })?.role).toBe('sazetak_strani')
    expect(specSectionFor(spec, { title: 'Sažetak', kind: 'frontmatter' })?.role).toBe('sazetak')
  })

  it('plan: uloga u retku plana ostaje iz sheme plana (sazetak), uz napomenu da se piše na jeziku studija', () => {
    const spec = resolvePaperSpec({ profile: FRENCH_PROFILE, discipline: 'humanistika', workType: 'd', studyText: 'Francuski jezik i književnost' })
    const text = formatSpecForPlan(spec)
    expect(text).toContain('Sažetak na jeziku studija (francuski) | uloga sazetak (na jeziku studija')
    expect(text).not.toContain('uloga sazetak_strani')
    expect(text).not.toMatch(/^1\. Sažetak/m)
  })

  it('zahtjev za sažetak na francuskom traži tekst na francuskom, a hrvatski sažetak ostaje hrvatski', () => {
    const snapshot = frenchSnapshot()
    const foreign = build({ kind: 'summary', sectionId: 'sfr' }, snapshot, { proposed: PROPOSED })
    expect(foreign).toContain('Prevedi ovaj hrvatski sažetak na francuski jezik')
    expect(foreign).toContain('Jezik teksta je francuski')
    expect(foreign).toContain('Mots-clés:')
    expect(foreign).toContain('Rad ispituje kako se anglicizmi prilagođavaju francuskom sustavu.')
    expect(foreign).toContain('Write this part in the study language (francuski)')
    expect(foreign).not.toContain('Napiši sažetak rada (')
    expect(foreign).not.toContain(PROPOSED.uvod)
    const croatian = build({ kind: 'summary', sectionId: 'sazetak' }, snapshot, { proposed: PROPOSED })
    expect(croatian).toContain('Napiši sažetak rada (')
    expect(croatian).not.toContain('Jezik teksta je francuski')
    expect(croatian).toContain('Ključne riječi:')
    // Dva zahtjeva su različita (prije su dijelila isti korak i istu uputu).
    expect(foreign).not.toEqual(croatian)
  })

  it('brief: uloga, protokol i teza pripadaju sažetku na stranom jeziku, uz stilska pravila koja ne vrijede za francuski tekst', () => {
    const snapshot = frenchSnapshot()
    const text = build({ kind: 'summary', sectionId: 'sfr' }, snapshot, { proposed: PROPOSED })
    expect(text).toContain('(sažetak na jeziku studija (francuski))')
    expect(text).toContain('Prevodi se iz gotovog hrvatskog sažetka na francuski jezik')
    expect(text).toContain('prevedi ih na francuski jezik')
    expect(text).toContain('hrvatska stilska pravila ne vrijede za tekst na tom jeziku')
    expect(text).not.toContain('DOKTRINA PISANJA')
    const croatian = build({ kind: 'summary', sectionId: 'sazetak' }, snapshot, { proposed: PROPOSED })
    expect(croatian).toContain('DOKTRINA PISANJA')
    expect(croatian).not.toContain('Prevodi se iz gotovog hrvatskog sažetka na francuski')
  })

  it('bez hrvatskog sažetka (red pisanja) sažetak na stranom jeziku se piše iz poglavlja, na tom jeziku', () => {
    const text = build({ kind: 'summary', sectionId: 'sfr' }, frenchSnapshot(), { proposed: { uvod: PROPOSED.uvod, razrada: PROPOSED.razrada } })
    expect(text).toContain('hrvatski sažetak još ne postoji')
    expect(text).toContain('Jezik teksta je francuski')
    expect(text).toContain(PROPOSED.razrada)
  })

  it('negativna kontrola: hrvatski sažetak ne prevodi se iz stranog, a strani se ne računa kao hrvatski izvor', () => {
    // Strani sažetak s tekstom ne smije postati "hrvatski sažetak" iz kojeg se prevodi engleski Summary.
    const snapshot = { ...frenchSnapshot(), sections: [...frenchSnapshot().sections, { id: 'summary', title: 'Summary', kind: 'frontmatter', text: '' }] }
    expect(() => build({ kind: 'summary_en', sectionId: 'summary' }, snapshot, { proposed: { ...PROPOSED, sazetak: '', sfr: 'Cet article examine les anglicismes.' } })).toThrow('Nema hrvatskog sažetka')
    const ok = build({ kind: 'summary_en', sectionId: 'summary' }, snapshot, { proposed: { ...PROPOSED, sfr: 'Cet article examine les anglicismes.' } })
    expect(ok).toContain(PROPOSED.sazetak)
    expect(ok).not.toContain('Cet article examine')
  })

  it('brief za strani sažetak prepoznaje i naslov koji je napisao plan', () => {
    const m = createManuscript({ projectId: 'p', workType: 'd' }) as ManuscriptV1
    const section = { ...m.sections[0], id: 'x', title: 'Sažetak na francuskom (Résumé)', kind: 'frontmatter' as const }
    const brief = buildWritingBrief({ manuscript: { ...m, sections: [section] }, sectionId: 'x', thesisInTask: true })
    expect(brief).toContain('sažetak na jeziku studija (francuski)')
    const plain = buildWritingBrief({ manuscript: { ...m, sections: [{ ...section, title: 'Sažetak' }] }, sectionId: 'x', thesisInTask: true })
    expect(plain).toContain('(sažetak)')
    expect(plain).not.toContain('na jeziku studija')
  })
})

const source = (id: string, extra: Partial<ManuscriptSourceV1> = {}): ManuscriptSourceV1 => ({ id, title: `Naslov ${id}`, authors: `Autor${id}, Ime`, year: '2020', verified: true, ...extra } as ManuscriptSourceV1)

describe('2. plan ne planira metapodatkovne izvore kao nosače tvrdnji', () => {
  const empirical = (sources: Array<Record<string, unknown>>) => ({
    title: 'Društvene mreže i izborna participacija mladih', workType: 'd',
    sections: [{ id: 'uvod', title: '1. Uvod', kind: 'chapter', text: '' }],
    sources, meta: {},
  })
  const planText = (sources: Array<Record<string, unknown>>) => {
    const parsed = parseWritingTaskRequest({ projectId: 'p1', task: { kind: 'plan' }, context: { manuscript: empirical(sources) } })
    if (!parsed.ok) throw new Error('parse')
    return buildTaskMessages(parsed.value.task, { ...parsed.value, profile: null, overlay: FPZG_OVERLAY })[0].content
  }
  const WITH_ABSTRACT = { id: 'a1', title: 'Social media and youth', authors: 'Krolo, Karmen', year: '2016', verified: true, abstract: 'This study analyses how Facebook friends indicate social capital among youth in Croatia and their participation.' }
  const META = { id: 'a2', title: 'Social media use and participation', authors: 'Boulianne, Shelley', year: '2015', verified: true }

  it('izvor bez izvatka dobiva izričitu zabranu nosača, s ključem iz popisa', () => {
    const text = planText([WITH_ABSTRACT, META])
    const keys = metadataOnlyKeys(text)
    expect(keys.length).toBe(1)
    expect(text).toContain(`IZVORI SAMO S METAPODACIMA (${keys[0]}): ne planiraj ih kao nosače tvrdnji ni definicija`)
    expect(text).toContain('izvor označen kao "samo metapodaci" nije nosač ni za definiciju')
  })

  it('negativna kontrola: kad svaki izvor ima izvadak, upozorenja nema', () => {
    const text = planText([WITH_ABSTRACT])
    expect(text).not.toContain('IZVORI SAMO S METAPODACIMA')
    expect(metadataOnlyKeys(text)).toEqual([])
  })

  it('primjer ključa u shemi perspektive nije stvaran izvor (prije je bio I2)', () => {
    expect(planText([WITH_ABSTRACT, META])).toContain('"sources":["I<n>"]')
  })
})

describe('3. procjena građe protiv opsega plana', () => {
  const chapter = (title: string, role: PlanChapter['role'], pages: number, sources: string[], subs: Array<{ words: number; sources: string[] }> = []): PlanChapter => ({
    title, role, kind: role === 'zakljucak' ? 'conclusion' : 'chapter', pages, content: `${title}: sadržaj.`, visuals: [], sources,
    ...(subs.length ? { subchapters: subs.map((s, i) => ({ title: `${title} ${i + 1}`, words: s.words, content: 'Opis.', sources: s.sources, additionalSources: [] })) } : {}),
  })
  const plan = (chapters: PlanChapter[]): Pick<AutopilotPlan, 'chapters'> => ({ chapters })
  const full = (id: string) => source(id, { abstract: 'Dovoljno dug sažetak izvora o društvenim mrežama i političkoj participaciji mladih u Hrvatskoj, s više rečenica o uzorku i nalazima.' })

  it('izvor samo s metapodacima ne nosi ništa: razlika se kaže brojem, uz preporuku i bez smanjenja cilja', () => {
    const sources = [source('s1'), source('s2')]
    const result = planEvidenceEstimate(plan([chapter('Teorijski okvir', 'teorija', 10, ['I1', 'I2'])]), sources, { profileWords: { min: 2000, target: 3000 } })
    expect(result.targetWords).toBe(3000)
    expect(result.carriedWords).toBe(0)
    expect(result.level).toBe('velik_manjak')
    expect(result.lines.join(' ')).toContain('nose oko 0 od 3000 riječi cilja (profil traži najmanje 2000)')
    expect(result.lines.join(' ')).toContain('prije pisanja dodaj izvore')
    expect(result.lines.join(' ')).toContain('ne ispod minimuma profila od 2000 riječi')
    expect(result.lines.join(' ')).toContain('opseg se ne puni bez građe')
  })

  it('sažetak nosi onoliko koliko ima riječi; djelomična razlika nije velika', () => {
    const sources = [full('s1'), full('s2')]
    const result = planEvidenceEstimate(plan([chapter('Teorijski okvir', 'teorija', 2, ['I1', 'I2'])]), sources)
    expect(result.carriedWords).toBeLessThanOrEqual(result.targetWords)
    expect(result.carriedWords).toBeGreaterThan(0)
  })

  it('negativna kontrola: poglavlja bez izvora po ulozi i dovoljna građa ne daju preporuku', () => {
    const passages = [{ sourceId: 's1', passage: 'Odlomak punog teksta o društvenim mrežama.', page: '5' }] as never
    const ok = planEvidenceEstimate(plan([chapter('Teorijski okvir', 'teorija', 3, ['I1']), chapter('Zaključak', 'zakljucak', 1, [])]), [source('s1')], { passages })
    expect(ok.level).toBe('dovoljno')
    expect(ok.lines).toEqual([])
    expect(ok.chapters.find((c) => c.title === 'Zaključak')?.verdict).toBe('bez_izvora_po_ulozi')
  })

  it('sažetak, summary i literatura ne ulaze u račun', () => {
    const result = planEvidenceEstimate(plan([chapter('Sažetak', 'sazetak', 1, []), chapter('Summary', 'summary', 1, []), chapter('Literatura', 'literatura', 0, [])]), [])
    expect(result.chapters).toEqual([])
    expect(result.level).toBe('dovoljno')
  })

  it('potpoglavlja nose izvore poglavlja koje nema vlastitih (zbroj riječi iz potpoglavlja)', () => {
    const sources = [source('s1')]
    const result = planEvidenceEstimate(plan([chapter('Teorijski okvir', 'teorija', 9, [], [{ words: 600, sources: ['I1'] }, { words: 600, sources: [] }])]), sources)
    expect(result.chapters[0].plannedWords).toBe(1200)
  })

  it('plan_revision dobiva procjenu u uputi, prvi plan je ne dobiva (nema plana za mjerenje)', () => {
    const snapshot = { title: 'Rad', workType: 'd', sections: [{ id: 'uvod', title: '1. Uvod', kind: 'chapter', text: '' }], sources: [{ id: 'a2', title: 'Social media use', authors: 'Boulianne, Shelley', year: '2015', verified: true }], meta: {} }
    const prev: AutopilotPlan = { thesis: 'T', question: 'Q', perspectives: [], chapters: [chapter('Teorijski okvir', 'teorija', 10, ['I1'])], visuals: [], origin: 'ai' } as AutopilotPlan
    const revised = build({ kind: 'plan_revision', instruction: 'skrati' }, snapshot, { plan: prev }, null)
    expect(revised).toContain('GRAĐA NASUPROT OPSEGU')
    expect(revised).toContain('PREPORUKA: razlika je velika')
    expect(build({ kind: 'plan' }, snapshot, {}, null)).not.toContain('GRAĐA NASUPROT OPSEGU')
  })

  it('PLAN GATE se ne mijenja: procjena je savjetodavna', () => {
    const p = { thesis: 'Teza koja se može braniti.', question: 'Pitanje?', perspectives: [{ label: 'A', position: 'a', why: 'a' }, { label: 'B', position: 'b', why: 'b' }], chapters: [chapter('Teorijski okvir', 'teorija', 10, [], [{ words: 600, sources: ['I1'] }])], visuals: [], origin: 'ai' } as unknown as AutopilotPlan
    expect(evaluatePlanGate(p, 'd').checks.sources_planned).toBe(true)
  })
})

describe('sekundarni navod nosi oblik "prema" ili [TREBA IZVOR] (pravo, Frayer iz Nino 2018)', () => {
  it('pravila za izvore izričito traže jedan od dva oblika', () => {
    const rules = sourceRules()
    expect(rules).toContain('Sekundarni navod')
    expect(rules).toContain('prema nositelj, godina')
    expect(rules).toContain('[TREBA IZVOR]')
  })
  it('negativna kontrola: bez tog retka pravilo ne bi postojalo', () => {
    expect(sourceRules().replace(/- Sekundarni navod[^\n]*\n/u, '')).not.toContain('Sekundarni navod')
  })
})
