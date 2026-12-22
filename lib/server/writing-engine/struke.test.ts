// Struke (test engina 2026-12-22): razmjeri poglavlja, psihologija, stranica uz parafrazu, rad bez podataka, tehnički rad.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { detectDiscipline, type DisciplineId } from '../../academic/disciplines'
import { questionMethodMismatch } from '../../academic/plan-consistency'
import { fitToRule } from '../../academic/requested-length'
import { planDeviation } from '../../agents/autopilot-checks'
import { packProfileHintOf, type PackProfile } from '../../agents/pack-profile.server'
import type { WritingTask } from '../../manuscript/ai-task-contract'
import type { LegacyWorkType } from '../../manuscript/types'
import { resolveCitationChoice } from './citation-choice'
import { WORK_KIND_RULES } from './faculties/work-kinds'
import { buildTaskMessages, engineOverlay, specFromProfile } from './index'
import { PAGE_FOR_EVERY_CITATION } from '../../academic/page-locator'
import { formatSpecForPlan, methodPlanLine } from './paper-spec/format'
import type { PaperSpec } from './paper-spec'
import { parseWritingTaskRequest } from './request'

type Profile = PackProfile & { workTypes?: string[] }
const PACK = JSON.parse(readFileSync('public/katedra-pack.json', 'utf8')) as { units: Array<{ id: string; name: string }>; profiles: Profile[] }
const UNIT = new Map(PACK.units.map((unit) => [unit.id, unit.name]))
const WORK: Record<string, LegacyWorkType> = { seminar: 's', final: 'z', graduate: 'd', specialist: 'p', doctoral: 'r' }
const profileOf = (id: string) => { const found = PACK.profiles.find((item) => item.id === id); if (!found) throw new Error(`nema profila ${id}`); return found }
const disciplineOf = (p: Profile) => detectDiscipline({ profileLabel: p.label, unitId: p.unitId, institution: UNIT.get(p.unitId) })

function spec(id: string, topic: string, extra: { hasData?: boolean; research?: 'empirijski' | 'teorijski'; workType?: LegacyWorkType; requestedWords?: { min: number; max: number } } = {}): PaperSpec {
  const p = profileOf(id)
  return specFromProfile({ profile: packProfileHintOf(p), overlay: engineOverlay({ profileId: id, unitId: p.unitId }, p.unitId), discipline: disciplineOf(p), workType: extra.workType ?? WORK[p.workTypes?.[0] ?? 'graduate'], topic, studyText: UNIT.get(p.unitId), hasData: extra.hasData ?? false, research: extra.research, requestedWords: extra.requestedWords })
}
const words = (s: PaperSpec, role: string) => s.sections.filter((item) => item.role === role).reduce((sum, item) => sum + item.wordTarget, 0)
const share = (s: PaperSpec, role: string) => words(s, role) / s.totalWords.target

const PSY = 'ffzg-psihologija-diplomski'
const PSY_TOPIC = 'Akademska prokrastinacija i samoregulacija učenja kod studenata'

function prompt(id: string, title: string, task: WritingTask, extra: { plan?: unknown; sections?: string[]; researchKind?: string; workType?: string } = {}): string {
  const p = profileOf(id)
  const manuscript = {
    title, workType: extra.workType ?? WORK[p.workTypes?.[0] ?? 'graduate'], meta: { unitId: p.unitId, profileId: id, ...(extra.researchKind ? { researchKind: extra.researchKind } : {}) },
    sections: (extra.sections ?? ['Uvod', 'Metoda', 'Rezultati']).map((item, index) => ({ id: `s${index}`, title: item, kind: 'chapter', text: '' })),
    sources: [{ id: 'i1', title: 'Prokrastinacija', authors: 'Horvat, Ana', year: '2020', verified: true, abstract: 'Sažetak o prokrastinaciji studenata.' }],
  }
  const parsed = parseWritingTaskRequest({ projectId: 'p', task, context: { manuscript, ...(extra.plan ? { plan: extra.plan } : {}) } } as never)
  if (!parsed.ok) throw new Error(JSON.stringify(parsed))
  return buildTaskMessages(parsed.value.task, { ...parsed.value, profile: packProfileHintOf(p), overlay: engineOverlay({ profileId: id, unitId: p.unitId }, p.unitId) })[0].content
}

describe('razmjeri poglavlja', () => {
  it('psihologija: uvod nosi teoriju, metoda je umjerena (prije 550 naspram 3350 riječi)', () => {
    const s = spec(PSY, PSY_TOPIC)
    expect(share(s, 'uvod')).toBeGreaterThan(0.28)
    expect(share(s, 'metodologija')).toBeLessThan(0.18)
    expect(share(s, 'cilj')).toBeLessThan(0.08)
    expect(words(s, 'uvod')).toBeGreaterThan(words(s, 'rasprava'))
  })

  it('svi profili, sve vrste rada, s podacima i bez njih: metoda nije najveći dio, a teorija ne nestaje', () => {
    const bad: string[] = []
    let empirical = 0
    for (const p of PACK.profiles) for (const type of new Set((p.workTypes ?? []).map((item) => WORK[item]).filter(Boolean))) for (const hasData of [true, false]) {
      const s = spec(p.id, 'Učinak postupka', { hasData, workType: type, research: 'empirijski' })
      if (!s.sections.some((item) => item.role === 'metodologija' && item.wordTarget)) continue
      empirical += 1
      // Seminarski s jednom općom "Razradom" teoriju nosi ondje, pa i ona ulazi u nositelje teorije.
      const theory = share(s, 'uvod') + share(s, 'teorija') + share(s, 'pregled_literature') + share(s, 'razrada')
      const key = `${p.id}:${type}:${hasData}`
      if (share(s, 'metodologija') > 0.26) bad.push(`${key} metoda ${share(s, 'metodologija').toFixed(2)}`)
      if (theory < share(s, 'metodologija')) bad.push(`${key} teorija ${theory.toFixed(2)}`)
      const total = s.sections.filter((item) => !item.outsideTotal).reduce((sum, item) => sum + item.wordTarget, 0)
      if (total !== s.totalWords.target) bad.push(`${key} zbroj`)
    }
    expect(empirical).toBeGreaterThan(200)
    expect(bad).toEqual([])
  })

  it('VUB sestrinstvo: uvod je između 10 i 20 posto rada, kako upute traže', () => {
    for (const research of ['empirijski', 'teorijski'] as const) {
      const s = spec('vub-zavrsni-sestrinstvo', 'Prevencija dekubitusa', { research })
      expect(share(s, 'uvod'), research).toBeGreaterThanOrEqual(0.1)
      expect(share(s, 'uvod'), research).toBeLessThanOrEqual(0.2)
    }
  })
})

describe('psihologija kao podstruka', () => {
  it('bez kvote službenih izvora, s bazama struke; ostale društvene znanosti zadržavaju svoje', () => {
    const s = spec(PSY, PSY_TOPIC)
    expect(s).toMatchObject({ branch: 'psihologija', sourceMix: { primary: 0 }, minSources: { mixCounts: { primary: 0 } } })
    expect(s.researchPlan.databases.map((item) => item.name).join()).not.toMatch(/Eurobarometer|službene stranice|DZS/)
    const sociology = spec('ffzg-sociologija-diplomski', 'Stavovi studenata')
    expect(sociology.branch).toBeUndefined()
    expect(sociology.sourceMix.primary).toBeGreaterThan(0)
  })

  it('metoda ima sudionike, instrumente i postupak; tuđi instrument se ne prilaže', () => {
    const line = methodPlanLine(spec(PSY, PSY_TOPIC), { hasData: false }) as string
    expect(line).toMatch(/1\. Sudionici.*2\. Instrumenti.*3\. Postupak/)
    expect(line).toContain('ne prilaže bez pisanog dopuštenja')
    expect(line).not.toMatch(/Operacionalizacija|Etika i zaštita/)
  })

  it('upute ne traže tezu, a sociologija je i dalje traži', () => {
    const plan = { thesis: 'Slabija samoregulacija ide uz više odgađanja.', question: 'Kakav je odnos?', perspectives: [], visuals: [], origin: 'ai', chapters: [{ title: 'Uvod', role: 'uvod', kind: 'chapter', pages: 8, content: 'Teorija.', visuals: [], sectionId: 's0' }] }
    const text = prompt(PSY, PSY_TOPIC, { kind: 'chapter_draft', sectionId: 's0' }, { plan })
    expect(text).toContain('Uvod je teorijski dio rada')
    expect(text).toContain('GLAVNO OČEKIVANJE RADA')
    expect(text).not.toMatch(/TEZA RADA \(iz plana|Teza koja se dade osporiti/)
    expect(prompt(PSY, PSY_TOPIC, { kind: 'plan' })).toContain('PSIHOLOGIJA: rad nema tezu')
    expect(prompt('ffzg-sociologija-diplomski', 'Stavovi studenata o radu', { kind: 'chapter_draft', sectionId: 's0' }, { plan })).toContain('TEZA RADA (iz plana')
  })
})

describe('broj stranice ovisi o stilu i fakultetu', () => {
  const pages = (id: string) => { const p = profileOf(id); return resolveCitationChoice({ profile: packProfileHintOf(p), discipline: disciplineOf(p), unitId: p.unitId }).pages }

  it('APA 7 i Vancouver samo uz navod; BAK, Zadar (TKO) i FPZG uz svaki citat', () => {
    expect([PSY, 'vub-zavrsni-sestrinstvo'].map(pages)).toEqual(['navod', 'navod'])
    expect(['bak-zavrsni', 'unizd-tko-diplomski', 'fpzg-politologija-diplomski'].map(pages)).toEqual(['svaki', 'svaki', 'svaki'])
    expect(resolveCitationChoice({ student: 'apa7', discipline: 'drustvene', unitId: 'fpzg' }).pages).toBe('svaki')
    for (const id of Object.keys(PAGE_FOR_EVERY_CITATION)) expect(pages(id), id).toBe('svaki')
  })

  it('uputa poglavlja: parafraza bez oznake, a gdje fakultet traži stranicu pravilo ostaje', () => {
    const quote = prompt(PSY, PSY_TOPIC, { kind: 'chapter_draft', sectionId: 's0' })
    expect(quote).toContain('citiraju se bez stranice i bez oznake za stranicu')
    expect(quote).not.toContain('Izvor bez paginacije nosi oznaku')
    const every = prompt('bak-zavrsni', 'Upravljanje kvalitetom', { kind: 'chapter_draft', sectionId: 's0' })
    expect(every).toContain('Stranicu uzmi samo iz oznake "str." uz odlomak')
    expect(every).toContain('Izvor bez paginacije nosi oznaku samo uz svoj prvi citat')
    expect(every).toContain('traže stranicu uz svaki citat, i uz parafrazu')
  })
})

describe('rad bez podataka nije prazna empirija', () => {
  const NURSING = 'Uloga medicinske sestre u prevenciji dekubitusa'

  it('VUB sestrinstvo: pregledni rad bez metoda i rezultata, uz izvor dopuštenja i prikaz slučaja kao izbor', () => {
    const s = spec('vub-zavrsni-sestrinstvo', NURSING)
    expect(s.method).toMatchObject({ kind: 'teorijski', title: 'Pretraga i odabir literature' })
    expect(s.method?.basis).toContain('upute ga dopuštaju')
    expect(s.sections.some((item) => item.role === 'metodologija' || item.role === 'rezultati')).toBe(false)
    expect(share(s, 'pregled_literature')).toBeGreaterThan(0.45)
    expect(formatSpecForPlan(s, { hasData: false })).toMatch(/prikaz slučaja[^.]*pisani pristanak/)
  })

  it('negativna kontrola: podaci, izbor studenta ili najavljena anketa zadržavaju istraživanje', () => {
    expect(spec('vub-zavrsni-sestrinstvo', NURSING, { hasData: true }).method?.kind).toBe('empirijski')
    expect(spec('vub-zavrsni-sestrinstvo', NURSING, { research: 'empirijski' }).method?.kind).toBe('empirijski')
    expect(spec('vub-zavrsni-sestrinstvo', 'Znanje sestara o dekubitusu: anketa na odjelu').method?.kind).toBe('empirijski')
  })

  it('kad upute ne kažu ništa, dopuštenje je izričito nepotvrđeno; FFZG psihologija traži istraživanje', () => {
    expect(spec('mef-diplomski', 'Liječenje hipertenzije').method).toMatchObject({ kind: 'teorijski', basis: expect.stringContaining('nije potvrđeno') })
    expect(spec(PSY, 'Pojam samopoštovanja').method?.kind).toBe('empirijski')
  })

  it('nijedan profil bez podataka i bez najave istraživanja ne dobiva zadani dio Rezultati, osim kad ga traži profil, doktorat ili struka', () => {
    const bad = PACK.profiles.flatMap((p) => [...new Set((p.workTypes ?? []).map((item) => WORK[item]).filter(Boolean))].flatMap((type) => {
      if (type === 'r') return []
      const s = spec(p.id, 'Razvoj i značenje pojave', { workType: type })
      return s.sections.some((item) => item.role === 'rezultati' && item.source === 'struka') ? [`${p.id}:${type}`] : []
    }))
    expect(bad).toEqual([])
  })

  it('pravila o vrstama rada vežu se uz postojeće profile', () => {
    for (const id of Object.keys(WORK_KIND_RULES)) expect(() => profileOf(id), id).not.toThrow()
  })

  it('pitanje o učinku i anketa: nalaz uz plan; pregled dokaza i pitanje o stavovima prolaze', () => {
    const plan = (question: string, content: string) => ({ question, chapters: [{ title: 'Metode', role: 'metodologija', kind: 'chapter', pages: 3, content, visuals: [] }] }) as never
    const survey = 'Presječna anketa medicinskih sestara, uz rečenicu zašto ne pokusni dizajn.'
    expect(questionMethodMismatch(plan('Koje sestrinske intervencije sprječavaju nastanak dekubitusa?', survey))).toContain('anketa')
    expect(questionMethodMismatch(plan('Koje mjere sestre navode da primjenjuju?', survey))).toBeNull()
    expect(questionMethodMismatch(plan('Koje intervencije sprječavaju dekubitus?', 'Pregled istraživanja učinka i anketa.'))).toBeNull()
  })
})

describe('tehnički rad', () => {
  const VUKA = 'vuka-strojarski-zavrsni'
  const TOPIC = 'Prediktivno održavanje ležajeva vibracijskom dijagnostikom'

  it('teorija najviše polovica, metoda bez ispitanika, obvezne slike dobivaju mjesta', () => {
    const s = spec(VUKA, TOPIC)
    expect(s.method?.design).toBe('tehnicki')
    expect(share(s, 'teorija')).toBeLessThanOrEqual(0.5)
    const text = formatSpecForPlan(s, { hasData: false })
    expect(text).toContain('računski primjer ili analiza javnog skupa podataka')
    expect(text).toContain('SLIKE I TABLICE [fakultet traži: Popis slika, Popis tablica]')
    expect(text).not.toMatch(/broj vraćenih|suglasnost, anonimizacija/)
    // Negativna kontrola: anketa u tehničkom radu i dalje ima ispitanike, a rad bez obveznog popisa nema redak o slikama.
    expect(spec(VUKA, 'Zadovoljstvo radnika održavanjem: anketa').method?.design).toBe('ispitanici')
    expect(formatSpecForPlan(spec(PSY, PSY_TOPIC))).not.toContain('SLIKE I TABLICE')
  })

  it('poglavlje analize nosi proračun, ne prazan nacrt, i ne dopušta izmišljeno mjerenje', () => {
    const plan = { thesis: 'T', question: 'Q', perspectives: [], visuals: [], origin: 'ai', chapters: [{ title: 'Analiza rezultata', role: 'analiza', kind: 'chapter', pages: 8, content: 'Usporedba.', visuals: [], sectionId: 's0' }] }
    const text = prompt(VUKA, TOPIC, { kind: 'chapter_draft', sectionId: 's0' }, { plan, sections: ['Analiza rezultata'] })
    expect(text).toContain('TEHNIČKI RAD BEZ MJERENJA STUDENTA')
    expect(text).toContain('vrijednosti ne izmišljaju')
    expect(text).not.toContain('NACRT BEZ PODATAKA')
  })
})

describe('proturječne upute o opsegu', () => {
  it('raspon uz pravilo profila nije jedna brojka', () => {
    expect(spec('vuka-strojarski-zavrsni', 'Vibracije', { requestedWords: { min: 6000, max: 12000 } }).totalWords).toMatchObject({ min: 12000, max: 13200, conflict: expect.stringContaining('najmanje 12000') })
    expect(fitToRule({ min: 9000, max: 15000 }, { max: 9000 })).toMatchObject({ fits: true, min: 8100, max: 9000, conflict: true })
    expect(fitToRule({ min: 6000, max: 12000 }, { min: 5000 })).toMatchObject({ min: 6000, max: 12000, conflict: false })
  })

  it('kratak nacrt analize nije odstupanje, kratka teorija jest', () => {
    const run = (role: string, text: string) => planDeviation({ parts: null, text, section: { title: 'Dio', id: 's0', kind: 'chapter' }, plan: { chapters: [{ title: 'Dio', role, kind: 'chapter', pages: 5, content: '', visuals: [], sectionId: 's0' }] } } as never).map((item) => item.id)
    expect(run('rezultati', 'Prosjek je [PODATAK: prosjek].')).toEqual([])
    expect(run('teorija', 'Kratko [PODATAK: x].')).toEqual(['odstupanje-kratko'])
    expect(run('rezultati', 'Kratko bez oznake.')).toEqual(['odstupanje-kratko'])
  })

  it('skraćivanje nosi tezu iz plana umjesto tvrdnje da nije zapisana', () => {
    const plan = { thesis: 'Analiza ovojnice je pouzdanija.', question: 'Kako?', perspectives: [], visuals: [], origin: 'ai', chapters: [] }
    const task: WritingTask = { kind: 'improve', sectionId: 's0', selection: 'Tekst koji se skraćuje.' } as never
    expect(prompt('vuka-strojarski-zavrsni', 'Vibracije', task, { plan })).toContain('TEZA I PITANJE (iz odobrenog plana, ne mijenjaj ih): Analiza ovojnice je pouzdanija.')
    expect(prompt('vuka-strojarski-zavrsni', 'Vibracije', task)).toContain('u rukopisu nisu zapisani')
  })
})
