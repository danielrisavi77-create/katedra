// Upute engina 6 (test engina 2026-12-20, nalazi 3 do 8): plan, opseg i upute poglavlja ne proturječe jedni drugima.
import { describe, expect, it } from 'vitest'
import { levelPromptLines } from '../../academic/level-registry'
import { MIN_PART_CEILING_WORDS, MIN_TABLE_PART_WORDS } from '../../agents/length-budget'
import type { EvidenceSnapshot } from '../../manuscript/ai-task-contract'
import type { AutopilotPlan, PlanChapter } from '../../manuscript/autopilot'
import { createManuscript } from '../../manuscript/model'
import type { ManuscriptSourceV1 } from '../../manuscript/types'
import { buildChapterInstruction, buildPlanMessages, warningExamples } from './autopilot-prompts'
import { CONDITIONAL_IMPLICATIONS, levelLinesForData, NO_DATA_PROTOCOL, protocolForData, THEORETICAL_RATIO_LINE } from './no-data'
import { formatSpecForPlan, MIN_SUBCHAPTER_WORDS, MIN_SUBCHAPTER_WORDS_TABLE, resolvePaperSpec } from './paper-spec'
import { ABSTRACT_NOT_SHOWN, FULL_TEXT_LABEL, METADATA_ONLY } from './source-context'

const legal = resolvePaperSpec({ discipline: 'pravo', workType: 'd', topic: 'Nadzor zaposlenika', hasData: false })
const survey = resolvePaperSpec({ discipline: 'drustvene', workType: 'd', topic: 'Anketa o izlasku mladih na izbore', research: 'empirijski', hasData: false })
const SOURCES: ManuscriptSourceV1[] = [
  { id: 'a', title: 'Digitalni marketing', authors: 'Wu, Ana', year: '2024', verified: true, origin: 'registry' },
  { id: 'b', title: 'Mreže', authors: 'Li, Bo', year: '2020', verified: true, origin: 'registry' },
]
const passage: EvidenceSnapshot = { sourceId: 'a', pageLabel: '3', pageKind: 'printed', passage: 1, text: `Mala poduzeća koriste mreže. ${'Dugi tekst odlomka. '.repeat(60)}` }
const planPrompt = (spec: typeof legal, discipline: 'pravo' | 'drustvene' | 'humanistika', passages: EvidenceSnapshot[] = []) => {
  const manuscript = { ...createManuscript({ projectId: 'p', title: 'Rad', workType: 'd', now: '2026-01-01T00:00:00.000Z' }), sources: SOURCES }
  return buildPlanMessages({ manuscript, discipline, spec, passages })[0].content
}
const chapter = (over: Partial<PlanChapter> & Pick<PlanChapter, 'title' | 'role'>): PlanChapter => ({ kind: 'chapter', pages: 3, content: 'Sadržaj.', visuals: [], sources: [], ...over })
const instruction = (item: PlanChapter, options: { spec?: typeof legal; part?: number; hasData?: boolean; before?: PlanChapter[] } = {}) => {
  const plan = { thesis: 'T.', question: 'P?', perspectives: [], chapters: [...(options.before ?? []), item], visuals: [], origin: 'ai' } as AutopilotPlan
  return buildChapterInstruction({ base: 'B', plan, section: { id: 's', title: item.title, kind: item.kind }, spec: options.spec, part: options.part, hasData: options.hasData })
}

describe('oznaka građe je ista u planu i pisanju (EFOS I3)', () => {
  it('izvor s pročitanim punim tekstom u planu nije "samo metapodaci"', () => {
    const line = (text: string, key: string) => text.split('\n').find((item) => item.startsWith(`[${key}]`)) ?? ''
    const text = planPrompt(survey, 'drustvene', [passage, { ...passage, passage: 2 }])
    expect(line(text, 'I1')).toContain(FULL_TEXT_LABEL)
    expect(text).toContain('IZVORI SAMO S METAPODACIMA (I2)')
    // jedan kratki odlomak po izvoru
    expect(text).toContain('[I1.1, str. 3]')
    expect(text).not.toContain('[I1.2')
    expect(text.split('\n').find((item) => item.includes('[I1.1, '))?.length).toBeLessThan(340)
    // negativna kontrola: bez odlomaka plan ne zna za puni tekst
    expect(line(planPrompt(survey, 'drustvene'), 'I1')).toContain(METADATA_ONLY)
    expect(ABSTRACT_NOT_SHOWN).not.toContain('metapodaci')
  })
})

describe('plan ne nosi obrasce druge discipline', () => {
  it('pravo: bez upitnika, uvjetnih ishoda, omjera 35:65 i pokazatelja; društvene ih zadržavaju', () => {
    const law = planPrompt(legal, 'pravo')
    for (const foreign of ['upitnika]', 'bude li ishod', '35:65', 'pokazatelja']) expect(law, foreign).not.toContain(foreign)
    // Pravni rad ima vlastiti redak građe ispred općeg teorijskog (legal-reading.ts).
    expect(law).toContain('GRAĐA PRAVNOG RADA')
    expect(law).toContain('Rečenica: argumentacijski bogata')
    const social = planPrompt(survey, 'drustvene')
    for (const own of ['upitnika]', 'bude li ishod', '35:65', 'pokazatelja']) expect(social, own).toContain(own)
  })
  it('metodološka upozorenja prate struku', () => {
    expect(warningExamples('humanistika')).not.toContain('pokazatelj')
    expect(warningExamples('ekonomija')).toContain('pokazatelj')
  })
  it('omjer razine ostaje empirijskom radu, a redak teorijskog zadržava pravilo rečenice', () => {
    const lines = levelLinesForData(levelPromptLines('diplomski', { hasData: false }), false, 'teorijski').join('\n')
    expect(lines).toContain(THEORETICAL_RATIO_LINE)
    expect(lines).toContain('Rečenica:')
    expect(levelLinesForData(levelPromptLines('diplomski', { hasData: false }), false, 'empirijski').join('\n')).toContain('35:65')
    expect(formatSpecForPlan(legal, { hasData: false })).toContain('RASPODJELA RIJEČI')
  })
  it('protokol analize: teorijski rad čita građu, empirijski bez podataka je nacrt', () => {
    expect(protocolForData('analiza', 'X', false, true)).toContain('Analiza građe koju rad stvarno ima')
    expect(protocolForData('teorija', 'X', false, true)).toBe('X')
    expect(protocolForData('analiza', 'X', false)).toBe(NO_DATA_PROTOCOL.analiza)
    expect(protocolForData('analiza', 'X', true, true)).toBe('X')
  })
  it('tema šira od naslova ulazi u specifikaciju, ista ne', () => {
    const base = { discipline: 'humanistika' as const, workType: 'd' as const, title: 'Anglicizmi u francuskom tisku' }
    expect(formatSpecForPlan(resolvePaperSpec({ ...base, topic: 'Anglicizmi u dnevnim novinama nakon 2010.' }))).toContain('nakon 2010.')
    expect(resolvePaperSpec({ ...base, topic: 'Anglicizmi u francuskom tisku.' }).topicScope).toBeUndefined()
    expect(resolvePaperSpec({ ...base, title: undefined, topic: 'Anglicizmi' }).topicScope).toBeUndefined()
  })
})

describe('nacrt analize bez podataka', () => {
  const sub = { title: 'Plan modela', words: 750, content: 'Logistička regresija.', sources: ['I1'] }
  const analysis = chapter({ title: 'Analiza', role: 'analiza', subchapters: [sub] })
  it('donja granica od 90 posto ne tjera na punjenje; uz podatke i u teorijskom radu vrijedi', () => {
    const text = instruction(analysis, { part: 1, spec: survey })
    expect(text).toContain('Donje granice nema: dio nosi opis postupka')
    expect(text).not.toContain('a ciljaj na')
    expect(text).not.toContain('ne ispod 675')
    expect(instruction(analysis, { part: 1, spec: survey, hasData: true })).toContain('ne ispod 675')
    expect(instruction(analysis, { part: 1, spec: legal })).toContain('ne ispod 675')
  })
  it('uvjetne implikacije nosi samo dio s raspravom ili zaključak', () => {
    expect(instruction(analysis, { spec: survey })).not.toContain(CONDITIONAL_IMPLICATIONS)
    expect(instruction(chapter({ title: 'Analiza i rasprava', role: 'analiza' }), { spec: survey })).toContain(CONDITIONAL_IMPLICATIONS)
    expect(instruction(chapter({ title: 'Zaključak', role: 'zakljucak' }), { spec: survey })).toContain(CONDITIONAL_IMPLICATIONS)
    expect(instruction(analysis, { spec: legal })).not.toContain('NACRT BEZ PODATAKA')
  })
})

describe('upute potpoglavlja', () => {
  it('Zaključak ne dobiva izvor kojeg nema u ranijim poglavljima', () => {
    const before = [chapter({ title: 'Teorija', role: 'teorija', sources: ['I1'] })]
    const end = chapter({ title: 'Zaključak', role: 'zakljucak', sources: ['I1', 'I2'], subchapters: [{ title: 'Odgovor', words: 250, content: 'Odgovor.', sources: ['I2', 'I1'] }] })
    const text = instruction(end, { before, part: 1 })
    expect(text).toContain('I1')
    expect(text).not.toContain('I2')
    // negativna kontrola: isti popis u drugoj ulozi ostaje cijeli
    expect(instruction({ ...end, title: 'Analiza', role: 'analiza' }, { before, part: 1 })).toContain('I2')
  })
  it('pregled strukture opisuje svako poglavlje, a definicije su samo pojmovi iz plana', () => {
    const intro = instruction(chapter({ title: 'Uvod', role: 'uvod', subchapters: [{ title: 'Struktura rada', words: 400, content: 'Pregled strukture.', sources: [] }] }), { part: 1 })
    expect(intro).toContain('za svako poglavlje rada')
    expect(intro).not.toContain('u jednoj do dvije rečenice navedi')
    const terms = (title: string) => instruction(chapter({ title: 'Teorija', role: 'teorija', subchapters: [{ title, words: 400, content: 'Opis.', sources: [] }] }), { part: 1 })
    expect(terms('Definicije posuđivanja i anglicizma')).toContain('DEFINICIJE: ovdje definiraj samo')
    expect(terms('Tipologija anglicizama')).not.toContain('DEFINICIJE:')
  })
  it('najmanji opseg dijela isti je u uputi plana i u raspodjeli', () => {
    expect(MIN_PART_CEILING_WORDS).toBe(MIN_SUBCHAPTER_WORDS)
    expect(MIN_TABLE_PART_WORDS).toBe(MIN_SUBCHAPTER_WORDS_TABLE)
  })
})

it('čuva populaciju i vrstu građe samo u planu politologije FPZG-a', () => {
  const plan = (title: string, profileId = 'fpzg-politologija-diplomski') => {
    const manuscript = { ...createManuscript({ projectId: 'p', title, workType: 'd' }), meta: { profileId } }
    return buildPlanMessages({ manuscript, discipline: 'drustvene' })[0].content
  }
  expect(plan('Volontiranje studenata')).toContain('iskustvo ispitanika')
  expect(plan('Hladni rat na filmu')).toContain('film, scenarij ili tuđi opis')
  expect(plan('Nova desnica')).toContain('inačice pojma')
  expect(plan('Nova desnica')).toContain('nalaz iz prethodnog slučaja')
  expect(plan('Nova desnica', 'fpzg-novinarstvo-diplomski')).not.toContain('inačice pojma')
})
