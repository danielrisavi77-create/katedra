// Upute za pravni rad (test engina 2026-12-20, t4-pravo-diplomski): jedan citatni stil u cijelom zahtjevu i presude kao
// građa za čitanje, a ne podaci koji nedostaju. Svaka tvrdnja ima negativnu kontrolu.
import { describe, expect, it } from 'vitest'

import type { AutopilotPlan, PlanChapter } from '../../manuscript/autopilot'
import { createManuscript, createSection } from '../../manuscript/model'
import type { ManuscriptSourceV1, ManuscriptV1 } from '../../manuscript/types'
import { buildWebSearchPrompt, CASE_LAW_SEARCH_LINE } from '../sources/web-search'
import { buildPlanMessages } from './autopilot-prompts'
import { buildTaskMessages } from './index'
import { isLegalReading, LEGAL_PLAN_LINE } from './legal-reading'
import { THEORETICAL_PLAN_LINE } from './no-data'
import { resolvePaperSpec } from './paper-spec'
import { sourceRules } from './source-context'

const SOURCES: ManuscriptSourceV1[] = [
  { id: 'legal:ZR', title: 'Zakon o radu', year: '2014', type: 'legal', venue: 'Narodne novine 93/14, 127/17', verified: true, abstract: 'Pravni akt.' },
  { id: 'legal:OUZP', title: 'Uredba (EU) 2016/679 Europskog parlamenta i Vijeća od 27. travnja 2016. o zaštiti pojedinaca (Opća uredba o zaštiti podataka)', year: '2016', type: 'legal', venue: 'Službeni list Europske unije L 119', urlOrDoi: 'https://eur-lex.europa.eu/legal-content/HR/TXT/?uri=CELEX:32016R0679', verified: true, abstract: 'Pravni akt.' },
  { id: 'p', title: 'Nadzor u sudskoj praksi', authors: 'Pivčević, Daniela', year: '2022', type: 'article', verified: true, abstract: 'Rad analizira praksu sudova.' },
]
const chapter = (title: string, role: PlanChapter['role']): PlanChapter => ({ kind: 'chapter', title, role, pages: 3, content: 'Praksa sudova o nadzoru radnika.', visuals: [], sources: ['I1', 'I2', 'I3'] } as unknown as PlanChapter)
const PLAN = { thesis: 'Teza.', question: 'Gdje su granice nadzora?', perspectives: [], chapters: [chapter('Analiza sudske prakse', 'analiza'), chapter('Zaključak', 'zakljucak')], visuals: [], origin: 'ai' } as unknown as AutopilotPlan

function work(citationStyle: string, title = 'Zaštita osobnih podataka zaposlenika', program = 'Pravo'): ManuscriptV1 {
  const base = createManuscript({ projectId: 'p', title, workType: 'd' })
  return { ...base, title, workType: 'd', meta: { ...base.meta, program, citationStyle }, sources: SOURCES,
    sections: [{ ...createSection({ title: '4. Analiza sudske prakse', order: 0 }), id: 'a' }, { ...createSection({ title: '5. Zaključak', order: 1 }), id: 'z' }] }
}
const draft = (manuscript: ManuscriptV1, sectionId = 'a', discipline: 'pravo' | 'drustvene' | 'humanistika' = 'pravo') => buildTaskMessages(
  { kind: 'chapter_draft', sectionId } as never,
  { manuscript, plan: PLAN, discipline, evidence: [], materials: [], previousChapter: null, chapterText: '', proposed: {}, overlay: null, profile: null } as never,
).map((message) => message.content).join('\n')
const plan = (manuscript: ManuscriptV1, discipline: 'pravo' | 'drustvene' = 'pravo') => buildPlanMessages({ manuscript, discipline } as never)[0].content

describe('citatni stil: uputa ne traži istodobno fusnotu i zagradu', () => {
  it('fusnotni dijalekt: ključ, sekundarni navod i lokator propisa su u fusnoti, u poglavlju i planu', () => {
    for (const text of [draft(work('legal-footnote')), plan(work('legal-footnote'))]) {
      expect(text).toContain('Izvor se navodi u fusnoti ^[...]')
      expect(text).toContain('^[Zakon o radu, NN 93/14, čl. N]')
      expect(text).toContain('^[Uredba (EU) 2016/679, SL L 119, čl. N]')
      expect(text).not.toContain('Ključ za citat je autor i godina')
      expect(text).not.toMatch(/\((?:OUZP|ZR|UEU), \d{4}: čl\./)
      expect(text).not.toContain('(autor, godina, prema nositelj, godina)')
    }
    const chapterText = draft(work('legal-footnote'))
    expect(chapterText).not.toContain('citat u zagradi')
    expect(chapterText).not.toContain('(Autor, godina: stranica)')
  })

  it('negativna kontrola: autor-godina zadržava zagradu i kraticu', () => {
    const text = draft(work('apa'))
    expect(text).toContain('Ključ za citat je autor i godina iz retka izvora.')
    expect(text).toContain('(OUZP, 2016: čl. N)')
    expect(text).toContain('citat u zagradi')
    expect(text).not.toContain('^[Zakon o radu, NN 93/14, čl. N]')
    expect(sourceRules({ block: 'lokator: članak' })).toContain('(UEU, 2016: čl. 24)')
  })
})

describe('presude i propisi su građa za čitanje', () => {
  it('pravni rad: analiza, zaključak i plan nisu nacrt bez podataka i nemaju oznaku [PODATAK: ...]', () => {
    for (const text of [draft(work('legal-footnote')), draft(work('legal-footnote'), 'z'), plan(work('legal-footnote'))]) {
      expect(text).toContain('GRAĐA PRAVNOG RADA')
      expect(text).not.toContain('NACRT BEZ PODATAKA')
      expect(text).not.toContain('[PODATAK:')
    }
    expect(draft(work('legal-footnote'))).toContain('PROTOKOL DIJELA: Pravna analiza po mjerilima')
  })

  it('negativna kontrola: anketa u pravnoj temi i druga struka ostaju nacrt bez podataka', () => {
    for (const text of [draft(work('legal-footnote', 'Stavovi sudaca o nadzoru radnika: anketa')), draft(work('apa', 'Stavovi birača o zaštiti podataka: anketa', 'Politologija'), 'a', 'drustvene')]) {
      expect(text).toContain('NACRT BEZ PODATAKA')
      expect(text).toContain('[PODATAK:')
      expect(text).not.toContain('GRAĐA PRAVNOG RADA')
    }
  })

  it('prednost: pravni rad ispred teorijskog, a nepravni teorijski rad ostaje na teorijskim retcima', () => {
    const spec = (discipline: 'pravo' | 'humanistika') => resolvePaperSpec({ discipline, workType: 'd', topic: 'Zaštita osobnih podataka zaposlenika' })
    const planWith = (discipline: 'pravo' | 'humanistika') => buildPlanMessages({ manuscript: work('apa', undefined, discipline === 'pravo' ? 'Pravo' : 'Povijest'), discipline, spec: spec(discipline) } as never)[0].content
    expect([spec('pravo').method?.kind, spec('humanistika').method?.kind]).toEqual(['teorijski', 'teorijski'])
    expect(planWith('pravo')).toContain(LEGAL_PLAN_LINE)
    expect(planWith('pravo')).not.toContain(THEORETICAL_PLAN_LINE)
    expect(planWith('humanistika')).toContain(THEORETICAL_PLAN_LINE)
    expect(planWith('humanistika')).not.toContain('GRAĐA PRAVNOG RADA')
    const history = draft(work('apa', 'Zaštita podataka', 'Povijest'), 'a', 'humanistika')
    expect(history).toContain('PROTOKOL DIJELA: Analiza građe koju rad stvarno ima')
    expect(history).not.toContain('GRAĐA PRAVNOG RADA')
    expect(history).not.toContain('NACRT BEZ PODATAKA')
  })

  it('priloženi podaci imaju prednost pred pravnim radom', () => {
    const base = work('apa')
    const text = draft({ ...base, sources: [...SOURCES, { id: 'd', title: 'Skup odluka', type: 'dataset', verified: true }] })
    expect(text).not.toContain('GRAĐA PRAVNOG RADA')
    expect(text).not.toContain('NACRT BEZ PODATAKA')
  })

  it('"podaci" i "ispitanik" u zaštiti podataka nisu signal ankete; studentov izbor i priloženi podaci imaju prednost', () => {
    const base = { discipline: 'pravo' as const, hasData: false, texts: ['Prava ispitanika i obrada osobnih podataka'] }
    expect(isLegalReading(base)).toBe(true)
    expect(isLegalReading({ ...base, research: 'empirijski' })).toBe(false)
    expect(isLegalReading({ ...base, hasData: true })).toBe(false)
    expect(isLegalReading({ ...base, discipline: 'ekonomija' })).toBe(false)
    expect(isLegalReading({ ...base, texts: ['Medijacija: intervjui s odvjetnicima'] })).toBe(false)
  })

  it('web pretraga traži sudsku praksu samo za pravo', () => {
    expect(buildWebSearchPrompt({ topic: 'Nadzor', discipline: 'pravo' }).system).toContain(CASE_LAW_SEARCH_LINE)
    expect(buildWebSearchPrompt({ topic: 'Nadzor', discipline: 'drustvene' }).system).not.toContain('hudoc')
  })
})
