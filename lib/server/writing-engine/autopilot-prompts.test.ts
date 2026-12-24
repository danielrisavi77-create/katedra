import { describe, expect, it } from 'vitest'

import type { WritingTask, WritingTaskContext } from '../../manuscript/ai-task-contract'
import { FPZG_OVERLAY } from './faculties/fpzg'
import { buildTaskMessages, type EngineContext } from './index'
import { parseWritingTaskRequest } from './request'
import { buildChapterInstruction } from './autopilot-prompts'

function snapshot(workType: 's' | 'z' | 'd' | 'r', sources: Array<Record<string, unknown>> = [], title = 'Populizam na parlamentarnim izborima u Hrvatskoj 2024. godine') {
  return {
    title,
    workType,
    sections: [
      { id: 'uvod', title: '1. Uvod', kind: 'chapter', text: '' },
      { id: 'analiza', title: '2. Analiza', kind: 'chapter', text: '' },
      { id: 'zakljucak', title: '3. Zaključak', kind: 'conclusion', text: '' },
    ],
    sources: [{ id: 's1', title: 'The Populist Zeitgeist', authors: 'Mudde, Cas', year: '2004', verified: true }, ...sources],
    meta: {},
  }
}

function prompt(task: WritingTask, options: { workType?: 's' | 'z' | 'd' | 'r'; sources?: Array<Record<string, unknown>>; extra?: Partial<Omit<WritingTaskContext, 'manuscript'>>; overlay?: EngineContext['overlay']; title?: string } = {}): string {
  const parsed = parseWritingTaskRequest({ projectId: 'p1', task, context: { manuscript: snapshot(options.workType ?? 'z', options.sources, options.title), ...options.extra } })
  if (!parsed.ok) throw new Error('error' in parsed ? parsed.error : 'parse')
  const messages = buildTaskMessages(parsed.value.task, { ...parsed.value, profile: null, overlay: options.overlay ?? null })
  return messages[0].content
}

const EMPIRICAL_TITLE = 'Populizam u objavama čelnika stranaka na društvenim mrežama tijekom kampanje 2024.'

const RICH_PLAN = {
  thesis: 'Populizam je u kampanji 2024. bio stil, ne ideologija.',
  question: 'U kojoj su mjeri čelnici koristili populistički stil?',
  perspectives: [{ label: 'Ideacijska', position: 'Tanka ideologija.', why: 'Što se kodira.', sources: ['I1'] }],
  chapters: [
    { title: 'Uvod', role: 'uvod', kind: 'chapter', pages: 2, content: 'Kontekst.', visuals: [], sectionId: 'uvod' },
    {
      title: 'Analiza', role: 'analiza', kind: 'chapter', pages: 6, content: 'Analiza objava.', visuals: [], sectionId: 'analiza', sources: ['I1'],
      subchapters: [{ title: 'Uzorak objava', words: 600, content: 'Razdoblje i čelnici.', sources: ['I1'] }, { title: 'Kodna knjiga', words: 700, content: 'Kategorije.', sources: [] }],
    },
  ],
  visuals: [],
  origin: 'ai',
  methodWarnings: [{ claim: 'broj objava', procedure: 'navesti razdoblje' }],
  approval: { actor: 'student', at: '2026-12-12T10:00:00.000Z', fingerprint: 'plan1:0011223344556677' },
}

describe('plan prompt (RP4, plan.md)', () => {
  it('traži metodologiju, izvore po poglavlju, potpoglavlja i perspektive s izvorima', () => {
    const text = prompt({ kind: 'plan' }, { overlay: FPZG_OVERLAY, title: EMPIRICAL_TITLE })
    expect(text).toContain('METODOLOGIJA [rad s vlastitim istraživanjem')
    expect(text).toContain('Operacionalizacija')
    expect(text).toContain('Program po potpoglavljima')
    expect(text).toContain('"subchapters"')
    expect(text).toContain('"sources":["I1","I4"]')
    expect(text).toContain('"why"')
    expect(text).toContain('"methodWarnings"')
    expect(text).toContain('"taskComponents"')
    // Sloj FPZG: Sažetak i Summary su u specifikaciji plana.
    // Sažetak i Summary nemaju broj poglavlja (Uvod je 1).
    expect(text).toMatch(/\nSažetak \| uloga sazetak/)
    expect(text).toMatch(/\nSummary \| uloga summary/)
    expect(text).toMatch(/\n1\. Uvod \| uloga uvod/)
  })

  it('teorijski završni bez podataka: pristup i građa u Uvodu, PODACI ne traže metodologiju ni plan analize', () => {
    const text = prompt({ kind: 'plan' }, { overlay: FPZG_OVERLAY, title: 'Intergovernmentalizam i uloga država članica u oblikovanju vanjske i sigurnosne politike Europske unije' })
    expect(text).toContain('PRISTUP I GRAĐA [teorijski rad')
    expect(text).not.toContain('METODOLOGIJA [rad s vlastitim istraživanjem')
    expect(text).not.toMatch(/\d+\. Metodologija \| uloga metodologija/)
    expect(text).toContain('a rad je teorijski. Ne planiraj vlastito prikupljanje')
    expect(text).not.toContain('Bez podataka planiraj metodologiju i plan analize')
    // Negativna kontrola: empirijski naslov zadržava stari redak PODACI.
    expect(prompt({ kind: 'plan' }, { overlay: FPZG_OVERLAY, title: EMPIRICAL_TITLE })).toContain('Bez podataka planiraj metodologiju i plan analize')
  })

  it('student izričito odobrava plan: stara formulacija je uklonjena', () => {
    const text = prompt({ kind: 'plan' })
    expect(text).not.toContain('Student ne odobrava plan unaprijed')
    expect(text).toContain('dok student plan izričito ne odobri')
  })

  it('vlastiti izračun samo uz priložene podatke; negativna kontrola s izvorom vrste dataset', () => {
    const without = prompt({ kind: 'plan' })
    expect(without).toContain('student nije priložio skup podataka')
    expect(without).not.toContain('vlastiti izračun gdje je moguće')
    const withData = prompt({ kind: 'plan' }, { sources: [{ id: 'd1', title: 'Izvoz objava', type: 'dataset', verified: false }] })
    expect(withData).toContain('student je priložio podatke')
    expect(withData).not.toContain('nije priložio skup podataka')
  })

  it('redak razine u planu ima ravne navodnike i doprinos bez podataka ne traži vlastiti prikaz (RP11)', () => {
    // Završni: registar doslovno nosi „autorov izračun prema…” i "barem jedan vlastiti prikaz".
    const without = prompt({ kind: 'plan' }, { workType: 'z' })
    expect(without).not.toMatch(/[\u201E\u201C\u201D\u201A\u2018\u2019]/u)
    // Bez podataka doprinos iz registra ne traži vlastiti izračun (središnji prekidač, no-data.ts).
    expect(without).not.toContain('autorov izračun prema')
    expect(without).toContain('vlastiti prikaz građe ili postupka bez vlastitih brojki')
    // Negativna kontrola: uz priložene podatke doprinos ostaje doslovan, bez uvjeta.
    const withData = prompt({ kind: 'plan' }, { workType: 'z', sources: [{ id: 'd1', title: 'Izvoz objava', type: 'dataset', verified: false }] })
    expect(withData).not.toContain('vidi PODACI)')
    expect(withData).toContain('"autorov izračun prema…"')
    expect(withData).not.toMatch(/[\u201E\u201C\u201D]/u)
  })

  it('opseg plana po vrsti rada (plan.md §3) i razina iz registra', () => {
    expect(prompt({ kind: 'plan' }, { workType: 's' })).toContain('seminarski: skraćeno')
    expect(prompt({ kind: 'plan' }, { workType: 'z' })).toContain('završni: sve sekcije')
    // Tema najavljuje vlastito istraživanje: bez toga je diplomski bez podataka pregledni i omjer razine se ne propisuje.
    const d = prompt({ kind: 'plan' }, { workType: 'd', title: EMPIRICAL_TITLE })
    expect(prompt({ kind: 'plan' }, { workType: 'd' })).not.toContain('OMJER TEORIJA NASPRAM ANALIZE: 35:65')
    expect(d).toContain('metodološka upozorenja prošireno')
    expect(d).toContain('OMJER TEORIJA NASPRAM ANALIZE: 35:65')
    expect(prompt({ kind: 'plan' }, { workType: 's' })).toContain('jedna je dovoljna')
    expect(prompt({ kind: 'plan' }, { workType: 'z' })).toContain('najmanje dvije međusobno različite')
  })

  it('promjena plana šalje prethodni plan s potpoglavljima i upozorenjima', () => {
    const text = prompt({ kind: 'plan_revision', instruction: 'Dodaj potpoglavlje o pouzdanosti kodiranja.' }, { extra: { plan: RICH_PLAN as never } })
    expect(text).toContain('"subchapters":[{"title":"Uzorak objava"')
    expect(text).toContain('"methodWarnings"')
  })
})

describe('ocjenski radovi kao izvori (odluka vlasnika 2026-12-12)', () => {
  it('ISKLJUČI više ne spominje studentske radove, a ocjenski rad nosi oznaku vrste u retku izvora', () => {
    const thesis = { id: 't1', title: 'Populizam u kampanji', authors: 'Sardelić, Stipe', year: '2024', type: 'thesis', verified: false }
    const text = prompt({ kind: 'plan' }, { sources: [thesis] })
    const exclusion = text.split('\n').find((line) => line.startsWith('ISKLJUČI:')) ?? ''
    expect(exclusion).toContain('enciklopedijski sažeci')
    expect(exclusion).not.toMatch(/studentsk/)
    expect(text.split('\n').find((line) => line.includes('Sardelić'))).toContain('ocjenski rad')
    // Negativna kontrola: članak ne dobiva tu oznaku.
    expect(text.split('\n').find((line) => line.includes('Mudde'))).not.toContain('ocjenski rad')
  })
})

describe('uputa za poglavlje iz plana', () => {
  it('nosi potpoglavlja s opsegom i planirane izvore poglavlja', () => {
    const text = prompt({ kind: 'chapter_draft', sectionId: 'analiza' }, { extra: { plan: RICH_PLAN as never } })
    expect(text).toContain('Potpoglavlja prema planu (redom): 1. Uzorak objava (najviše 600 riječi): Razdoblje i čelnici. [izvori: I1]')
    expect(text).toContain('Planirani izvori poglavlja (ključevi iz popisa izvora): I1')
  })

  it('negativna kontrola: plan bez potpoglavlja ne dodaje te retke', () => {
    const plain = { ...RICH_PLAN, chapters: RICH_PLAN.chapters.map(({ title, role, kind, pages, content, visuals, sectionId }) => ({ title, role, kind, pages, content, visuals, sectionId })) }
    const text = prompt({ kind: 'chapter_draft', sectionId: 'analiza' }, { extra: { plan: plain as never } })
    expect(text).not.toContain('Potpoglavlja prema planu')
    expect(text).not.toContain('Planirani izvori poglavlja')
  })
})

describe('plan kroz parser zahtjeva', () => {
  it('nova polja i odobrenje prolaze, stari plan ostaje bez novih ključeva', () => {
    const parsed = parseWritingTaskRequest({ projectId: 'p1', task: { kind: 'plan' }, context: { manuscript: snapshot('z'), plan: RICH_PLAN } })
    if (!parsed.ok) throw new Error('parse')
    const plan = parsed.value.plan
    expect(plan?.chapters[1].subchapters?.map((sub) => sub.title)).toEqual(['Uzorak objava', 'Kodna knjiga'])
    expect(plan?.chapters[1].sources).toEqual(['I1'])
    expect(plan?.perspectives[0]).toEqual({ label: 'Ideacijska', position: 'Tanka ideologija.', why: 'Što se kodira.', sources: ['I1'] })
    expect(plan?.methodWarnings).toEqual([{ claim: 'broj objava', procedure: 'navesti razdoblje' }])
    expect(plan?.approval).toEqual(RICH_PLAN.approval)
    const old = parseWritingTaskRequest({ projectId: 'p1', task: { kind: 'plan' }, context: { manuscript: snapshot('z'), plan: { ...RICH_PLAN, chapters: [RICH_PLAN.chapters[0]], perspectives: [{ label: 'A', position: 'B' }], methodWarnings: undefined, approval: undefined } } })
    if (!old.ok) throw new Error('parse')
    expect(old.value.plan).toEqual({ thesis: RICH_PLAN.thesis, question: RICH_PLAN.question, perspectives: [{ label: 'A', position: 'B' }], chapters: [RICH_PLAN.chapters[0]], visuals: [], origin: 'ai' })
  })
})

describe('memorija rada u uputi poglavlja (Val 7)', () => {
  it('odluke iz ranijih poglavlja idu u uputu kao zaseban blok, a bez njih bloka nema', () => {
    const section = { id: 's', title: 'Analiza', kind: 'chapter' as const }
    const withDecisions = buildChapterInstruction({ base: 'Napiši poglavlje.', section, decisions: ['Kratice već uvedene: HNB (Hrvatska narodna banka).'] })
    expect(withDecisions).toContain('MEMORIJA RADA (odluke iz ranijih poglavlja):\n- Kratice već uvedene: HNB (Hrvatska narodna banka).')
    expect(buildChapterInstruction({ base: 'Napiši poglavlje.', section })).not.toContain('MEMORIJA RADA')
  })
})

describe('dosljednost upute za poglavlje (test s modelom, 19. 12. 2026.)', () => {
  it('teza iz plana: brief ne kaže da teza ne postoji kad je zadatak navodi', () => {
    const text = prompt({ kind: 'chapter_draft', sectionId: 'uvod' }, { extra: { plan: RICH_PLAN as never } })
    expect(text).toContain('TEZA I PITANJE: tekst rada ih još ne nosi; vrijede teza i istraživačko pitanje iz odobrenog plana navedeni u zadatku ispod')
    expect(text).toContain('TEZA RADA (iz plana, provlači se kroz poglavlja): Populizam je u kampanji 2024. bio stil, ne ideologija.')
    expect(text).not.toContain('u rukopisu nisu zapisani')
  })

  it('negativna kontrola: bez plana brief i dalje traži da se teza ne izmišlja', () => {
    expect(prompt({ kind: 'chapter_draft', sectionId: 'uvod' })).toContain('TEZA I PITANJE: u rukopisu nisu zapisani')
  })

  it('outline ne udvostručuje broj naslova koji ga već nosi', () => {
    const text = prompt({ kind: 'chapter_draft', sectionId: 'uvod' })
    expect(text).toContain('\n1. Uvod\n2. Analiza\n')
    expect(text).not.toContain('1. 1. Uvod')
  })

  it('tvrda granica poglavlja u cjelini nije ispod cilja specifikacije', () => {
    const plan = { ...RICH_PLAN, chapters: [{ ...RICH_PLAN.chapters[0], pages: 1 }] }
    const text = prompt({ kind: 'chapter_draft', sectionId: 'uvod' }, { workType: 'd', extra: { plan: plan as never } })
    const target = Number(text.match(/SPECIFIKACIJA ZA OVAJ DIO[^\n]*cilj oko (\d+) riječi/)?.[1])
    const cap = Number(text.match(/ČVRSTA GRANICA OPSEGA: najviše (\d+) riječi/)?.[1])
    expect(target).toBeGreaterThan(300)
    expect(cap).toBeGreaterThanOrEqual(target)
  })

  it('opis potpoglavlja ne dobiva dvostruku točku', () => {
    const plan = { ...RICH_PLAN, chapters: [RICH_PLAN.chapters[0], { ...RICH_PLAN.chapters[1], subchapters: [{ title: 'Uzorak objava', words: 600, content: 'Razdoblje i čelnici.', sources: ['I1'] }] }] }
    const text = prompt({ kind: 'chapter_draft', sectionId: 'analiza', part: 1 }, { extra: { plan: plan as never } })
    expect(text).toContain('Što ide unutra: Razdoblje i čelnici.\n')
    expect(text).not.toContain('čelnici..')
  })
})

describe('dugi dijelovi rada', () => {
  const longParts = (workType: 's' | 'z' | 'd' | 'r') => prompt({ kind: 'plan' }, { workType }).split('\n').find((line) => line.startsWith('Dugi dijelovi: ')) ?? null

  it('plan doktorata dijeli dijelove dulje od jednog poziva modela, manji radovi nemaju tu uputu', () => {
    expect(longParts('r')).toMatch(/nijedno potpoglavlje nije dulje od toga\. Najmanji broj potpoglavlja: "[^"]+" [2-9]/)
    expect(longParts('s')).toBeNull()
    expect(longParts('z')).toBeNull()
  })
})
