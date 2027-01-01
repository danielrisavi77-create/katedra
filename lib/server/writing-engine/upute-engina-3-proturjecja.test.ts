// Upute engina 3, točka 4: proturječja u uputama (out5-*). Svaka tvrdnja ima negativnu kontrolu.
import { describe, expect, it } from 'vitest'
import { buildWritingBrief } from '../../academic/writing-brief'
import type { AutopilotPlan, PlanChapter } from '../../manuscript/autopilot'
import { createManuscript } from '../../manuscript/model'
import { buildChapterInstruction, numberedVisuals, planThesis, SUBCHAPTER_FLOOR_SHARE } from './autopilot-prompts'
import { FPZG_OVERLAY } from './faculties/fpzg'
import { stripInternalRefs } from './internal-refs'
import { CONDITIONAL_IMPLICATIONS, methodologyProtocol, NO_DATA_CHAPTER_LINE, noDataPlanLine, noDataSampleLine, NO_DATA_PROTOCOL } from './no-data'
import { formatSpecForPlan, resolvePaperSpec } from './paper-spec'
import { researchDesignOf } from './paper-spec/research-kind'
import { sourceRules, WHOLE_WORK_RULE_FPZG } from './source-context'
import { FOOTNOTE_SYNTAX } from '../../agents/doctrine'

const chapter = (over: Partial<PlanChapter> & Pick<PlanChapter, 'title' | 'role'>): PlanChapter => ({ kind: 'chapter', pages: 3, content: 'Sadržaj.', visuals: [], sources: [], ...over })
const planOf = (chapters: PlanChapter[], thesis = 'Teza rada.'): AutopilotPlan => ({ thesis, question: 'Pitanje?', perspectives: [], chapters, visuals: [], origin: 'ai' } as unknown as AutopilotPlan)
const section = { id: 's2', title: '2. Razrada', kind: 'chapter' as const }

describe('proturječja: plan i oznake', () => {
  it('[RADNA TEZA] se ne traži u planu i skida se iz stare teze (popis dopuštenih oznaka je zatvoren)', () => {
    expect(planThesis('Potpora je uvjetna. [RADNA TEZA]')).toBe('Potpora je uvjetna.')
    expect(planThesis('Potpora je uvjetna.')).toBe('Potpora je uvjetna.')
    const text = buildChapterInstruction({ base: 'B', plan: planOf([chapter({ title: '2. Razrada', role: 'razrada' })], 'Teza. [RADNA TEZA]'), section })
    expect(text).not.toContain('[RADNA TEZA]')
    expect(text).toContain('TEZA RADA (iz plana, provlači se kroz poglavlja): Teza.')
  })

  it('Literatura se ne piše, a spec to ne zove obveznim pisanjem', () => {
    const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'z', topic: 'Socijalna Europa' })
    const text = formatSpecForPlan(spec)
    expect(text).toContain('popis se generira iz citiranih izvora, ne piše se')
    const line = text.split('\n').find((item) => item.startsWith('Literatura')) ?? ''
    // Obvezna je kao dio rada (prisutnost), ali nije dio koji se piše: obje tvrdnje stoje u istom retku.
    expect(line).toContain('ne piše se')
    expect(text.replace('popis se generira iz citiranih izvora, ne piše se', '')).not.toContain('ne piše se')
  })

  it('unutarnja putanja uputa ne curi u upute (references/rasprava.md)', () => {
    expect(stripInternalRefs('Rasprava ide u literaturu (references/rasprava.md) i dalje.')).toBe('Rasprava ide u literaturu i dalje.')
    expect(stripInternalRefs('Bez putanje.')).toBe('Bez putanje.')
  })
})

describe('proturječja: potpoglavlje', () => {
  const sub = { title: '2.1 Pojmovi', words: 600, content: 'Pojmovi.', sources: [] as string[] }
  const withSub = (s: typeof sub, role: PlanChapter['role'] = 'razrada') => buildChapterInstruction({ base: 'B', plan: planOf([chapter({ title: '2. Razrada', role, subchapters: [s] })]), section, part: 1 })

  it('naslov umeće sustav: uputa ne tvrdi suprotno i traži prvu rečenicu sa sadržajem', () => {
    const text = withSub(sub)
    expect(text).toContain('umeće sustav')
    expect(text).not.toContain('Ne piši naslov potpoglavlja ni poglavlja')
  })

  it('opseg: najviše N riječi proze, ciljaj N, ne ispod 90 posto (zbroj dosiže cilj poglavlja)', () => {
    const text = withSub(sub)
    expect(SUBCHAPTER_FLOOR_SHARE).toBe(0.9)
    expect(text).toContain('najviše 600 riječi proze, a ciljaj na 600 (ne ispod 540)')
    expect(text).not.toMatch(/ciljaj oko \d+/)
  })

  it('tablica: najmanje i najviše govore o riječima proze, tablica se ne broji', () => {
    const withTable = withSub({ ...sub, title: '2.1 Tablica pojmova', content: 'Tablica pojmova s mjerama.' })
    expect(withTable).toContain('tablica je dodatak proze')
    expect(withSub(sub)).not.toContain('tablica je dodatak proze')
  })

  it('pregled strukture: u uvodu je jedina dopuštena najava; drugdje se druga potpoglavlja ne najavljuju', () => {
    const intro = buildChapterInstruction({ base: 'B', plan: planOf([chapter({ title: '1. Uvod', role: 'uvod', subchapters: [{ ...sub, title: '1.3 Pregled strukture', content: 'Pregled strukture rada.' }] })]), section: { id: 's1', title: '1. Uvod', kind: 'chapter' }, part: 1 })
    expect(intro).toContain('Jedina dopuštena najava drugih dijelova je element "pregled strukture"')
    expect(withSub(sub)).toContain('Ne najavljuj ni ne sažimaj druga potpoglavlja')
    expect(withSub(sub)).not.toContain('Jedina dopuštena najava')
  })
})

describe('proturječja: prikazi, sažetak, fusnote', () => {
  it('numeracija prikaza teče kroz cijeli rad (dvije "Tablica 1" ne nastaju)', () => {
    const plan = planOf([
      chapter({ title: '2. Teorija', role: 'teorija', visuals: ['Tablica: usporedba pojmova'] }),
      chapter({ title: '3. Analiza', role: 'analiza', visuals: ['Tablica: rezultati'] }),
    ])
    const first = numberedVisuals(plan, plan.chapters[0])
    const second = numberedVisuals(plan, plan.chapters[1])
    expect(first.lines.join(' ')).toContain('Tablica 1')
    expect(second.lines.join(' ')).toContain('Tablica 2')
    expect(second.lines.join(' ')).not.toContain('Tablica 1')
    expect(second.before).toBeTruthy()
    expect(first.before).toBeFalsy()
  })

  it('sažetak: nema popisa za ručnu provjeru ni oznaka izvora; poglavlje ga zadržava', () => {
    const manuscript = createManuscript({ projectId: 'p', title: 'Rad', workType: 'z', now: '2026-01-01T00:00:00.000Z' })
    const sazetak = { ...manuscript, sections: [...manuscript.sections, { ...manuscript.sections[0], id: 'saz', title: 'Sažetak', kind: 'frontmatter' as const, order: 99, text: '' }] }
    const brief = buildWritingBrief({ manuscript: sazetak, sectionId: 'saz', mode: 'write' })
    expect(brief).toContain('ništa osim ključnih riječi')
    expect(brief).not.toMatch(/NAKON TEKSTA \(RUČNO PROVJERI\)/)
    const chapterBrief = buildWritingBrief({ manuscript, sectionId: manuscript.sections[1].id, mode: 'write' })
    expect(chapterBrief).not.toContain('ništa osim ključnih riječi')
  })

  it('fusnota: oznaka izvora stoji iza zatvorene fusnote, ne u njoj', () => {
    expect(FOOTNOTE_SYNTAX).toContain('^[Zakon o radu, NN 93/14, čl. 5.] [PROVJERI NN BR.]')
  })

  it('[PROVJERI STR.] u FPZG-u: uz svaki citat bez potvrđene stranice, ne jednom po izvoru', () => {
    expect(WHOLE_WORK_RULE_FPZG).not.toContain('jednom po izvoru')
    expect(WHOLE_WORK_RULE_FPZG).toContain('uz svaki takav citat')
    expect(sourceRules({ unitId: 'fpzg' })).toContain('uz svaki takav citat')
    expect(sourceRules({ unitId: '' })).not.toContain('uz svaki takav citat')
  })
})

describe('proturječja: pravo, FPZG, bez podataka', () => {
  it('pravo: prazan zadani outline s Metodologijom ne daje poglavlje Metodologija u planu', () => {
    const spec = resolvePaperSpec({ discipline: 'pravo', workType: 'z', topic: 'Otkaz ugovora o radu' })
    const text = formatSpecForPlan(spec)
    expect(text).toContain('Nema zasebnog poglavlja Metodologija')
  })

  it('ustanova se navodi punim nazivom, a ne kao "GZ (Grad Zagreb)"', () => {
    const style = FPZG_OVERLAY.houseStyle.join(' ')
    expect(style).toContain('ustanova kao autor punim nazivom')
    expect(style).not.toContain('AKRONIM')
  })

  it('zaključak bez podataka: pitanje i plan odgovora, ne odgovor u prvoj rečenici (FPZG)', () => {
    const rules = FPZG_OVERLAY.writingRules?.join(' ') ?? JSON.stringify(FPZG_OVERLAY)
    expect(rules).toContain('rad bez podataka: pitanjem i planom odgovora')
  })

  it('FPZG: bez podataka ne traži se prilog s izvozom anketnog upitnika', () => {
    const notes = JSON.stringify(FPZG_OVERLAY)
    expect(notes).not.toMatch(/izvoz[a-z]* (iz|upitnika)/i)
  })

  it('preporuke bez podataka su uvjetne po ishodu, ne neovisne o nalazu', () => {
    expect(NO_DATA_PROTOCOL.zakljucak).toContain(CONDITIONAL_IMPLICATIONS)
    expect(NO_DATA_PROTOCOL.rasprava).toContain(CONDITIONAL_IMPLICATIONS)
    expect(noDataPlanLine()).toContain(CONDITIONAL_IMPLICATIONS)
    expect(NO_DATA_PROTOCOL.rezultati).not.toContain(CONDITIONAL_IMPLICATIONS)
  })

  it('NACRT BEZ PODATAKA vrijedi i u uputi poglavlja (analiza, rezultati, rasprava, zaključak), ne u teoriji ni uz podatke', () => {
    const body = (role: PlanChapter['role'], hasData?: boolean) => buildChapterInstruction({ base: 'B', plan: planOf([chapter({ title: '2. Dio', role })]), section: { id: 's2', title: '2. Dio', kind: 'chapter' }, hasData })
    expect(body('analiza', false)).toContain(NO_DATA_CHAPTER_LINE)
    expect(body('zakljucak', false)).toContain('NACRT BEZ PODATAKA')
    expect(body('teorija', false)).not.toContain('NACRT BEZ PODATAKA')
    expect(body('analiza', true)).not.toContain('NACRT BEZ PODATAKA')
  })
})

describe('proturječja: protokol metodologije po vrsti građe', () => {
  it('korpusna analiza nema "vraćene upitnike" ni suglasnost ispitanika; anketa ih ima', () => {
    expect(researchDesignOf({ title: 'Anglicizmi u francuskom tisku: analiza sadržaja objava' })).toBe('korpus')
    expect(researchDesignOf({ title: 'Stavovi studenata: anketa' })).toBe('ispitanici')
    const corpus = methodologyProtocol(false, 'korpus')
    expect(corpus).toContain('kodna knjiga')
    expect(corpus).toContain('broj kodiranih jedinica')
    expect(corpus).not.toContain('vraćenih')
    expect(corpus).not.toContain('suglasnost')
    const survey = methodologyProtocol(false, 'ispitanici')
    expect(survey).toContain('broj vraćenih')
    expect(noDataSampleLine('korpus')).toContain('korpus nosi tri mjesta')
    expect(noDataSampleLine('ispitanici')).toContain('uzorak nosi tri mjesta')
  })

  it('spec: korpusna tema dobiva odjeljke korpusa, anketna odjeljke uzorka', () => {
    const corpus = resolvePaperSpec({ discipline: 'humanistika', workType: 'd', topic: 'Anglicizmi u francuskom tisku: analiza sadržaja objava', research: 'empirijski' })
    expect(corpus.method?.design).toBe('korpus')
    expect(corpus.method?.sections.map((s) => s.title)).toContain('Korpus i jedinica analize')
    const survey = resolvePaperSpec({ discipline: 'drustvene', workType: 'd', topic: 'Anketa o stavovima studenata', research: 'empirijski' })
    expect(survey.method?.design).toBe('ispitanici')
    expect(survey.method?.sections.map((s) => s.title)).toContain('Uzorak ili građa')
  })

  it('dizajn se ne obrazlaže nizom odricanja: jedna ograda, usklađeno s granicom odricanja u doktrini', () => {
    expect(methodologyProtocol(true)).toContain('jednom rečenicom zašto ne drugi dizajn')
    expect(methodologyProtocol(true)).not.toContain('odbacivanjem alternative')
    const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'd', topic: 'Anketa o stavovima studenata', research: 'empirijski' })
    expect(formatSpecForPlan(spec)).toContain('jednom rečenicom zašto ne drugi dizajn')
  })
})
