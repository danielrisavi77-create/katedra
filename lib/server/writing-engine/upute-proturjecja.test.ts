// Regresija proturječja u uputama engina (test engina 20. 12. 2026., out3-t1 i out3-t2): rad bez podataka, opseg iz
// jednog izvora, potpoglavlja bez minimuma, sažetak i Summary, iznimka za pitanje i tezu, kriterij teze, Literatura.
import { describe, expect, it } from 'vitest'

import type { WritingTask } from '../../manuscript/ai-task-contract'
import { DISCIPLINE_RULES } from './discipline-rules'
import { FPZG_OVERLAY } from './faculties/fpzg'
import { buildTaskMessages, type EngineContext } from './index'
import { MIN_SUBCHAPTER_WORDS, formatSpecForPlan, methodPlanLine, resolvePaperSpec } from './paper-spec'
import { parseWritingTaskRequest } from './request'
import { ENGLISH_TYPOGRAPHY_PROMPT_LINE } from './section-prompt'
import { TYPOGRAPHY_PROMPT_LINE } from '../../language/prompt-line'

const EMPIRICAL_TITLE = 'Populizam u objavama čelnika stranaka na društvenim mrežama tijekom kampanje 2024.'

function snapshot(options: { title?: string; sources?: Array<Record<string, unknown>>; sections?: Array<Record<string, unknown>> } = {}) {
  return {
    title: options.title ?? EMPIRICAL_TITLE,
    workType: 'd',
    sections: options.sections ?? [
      { id: 'uvod', title: '1. Uvod', kind: 'chapter', text: '', targetWords: 900 },
      { id: 'metodologija', title: '2. Metodologija', kind: 'chapter', text: '', targetWords: 750 },
      { id: 'analiza', title: '3. Analiza i rasprava', kind: 'chapter', text: '', targetWords: 1500 },
      { id: 'zakljucak', title: '4. Zaključak', kind: 'conclusion', text: '', targetWords: 750 },
      { id: 'literatura', title: 'Literatura', kind: 'references', text: '' },
      { id: 'sazetak', title: 'Sažetak', kind: 'frontmatter', text: '' },
      { id: 'summary', title: 'Summary', kind: 'frontmatter', text: '' },
    ],
    sources: [{ id: 's1', title: 'The Populist Zeitgeist', authors: 'Mudde, Cas', year: '2004', verified: true }, ...(options.sources ?? [])],
    meta: {},
  }
}

const PLAN = {
  thesis: 'Populizam je u kampanji 2024. bio stil, ne ideologija.',
  question: 'U kojoj su mjeri čelnici koristili populistički stil?',
  perspectives: [{ label: 'Ideacijska', position: 'Tanka ideologija.', why: 'Što se kodira.', sources: ['I1'] }],
  chapters: [
    { title: 'Uvod', role: 'uvod', kind: 'chapter', pages: 3, content: 'Kontekst.', visuals: [], sectionId: 'uvod' },
    { title: 'Metodologija', role: 'metodologija', kind: 'chapter', pages: 2.5, content: 'Dizajn.', visuals: [], sectionId: 'metodologija' },
    { title: 'Analiza i rasprava', role: 'analiza', kind: 'chapter', pages: 5, content: 'Analiza.', visuals: [], sectionId: 'analiza' },
    { title: 'Zaključak', role: 'zakljucak', kind: 'conclusion', pages: 2.5, content: 'Odgovor.', visuals: [], sectionId: 'zakljucak' },
  ],
  visuals: [],
  origin: 'ai',
}

function build(task: WritingTask, options: { plan?: unknown; sources?: Array<Record<string, unknown>>; extra?: Record<string, unknown>; profile?: EngineContext['profile'] } = {}): string {
  const parsed = parseWritingTaskRequest({ projectId: 'p1', task, context: { manuscript: snapshot({ sources: options.sources }), ...(options.plan ? { plan: options.plan } : {}), ...options.extra } })
  if (!parsed.ok) throw new Error('error' in parsed ? parsed.error : 'parse')
  return buildTaskMessages(parsed.value.task, { ...parsed.value, profile: options.profile ?? null, overlay: FPZG_OVERLAY })[0].content
}

const DATASET = [{ id: 'd1', title: 'Izvoz objava', type: 'dataset', verified: false }]

describe('rad bez priloženih podataka ne traži brojke (točka 1)', () => {
  it('metodologija: uzorak nosi tri mjesta za dopunu [PODATAK: ...], ne "poslano" ni tri broja', () => {
    const text = build({ kind: 'chapter_draft', sectionId: 'metodologija' }, { plan: PLAN })
    // Tema je analiza objava (korpus, ne ispitanici): mjesta za dopunu su jedinice korpusa, ne vraćeni upitnici.
    expect(text).toContain('[PODATAK: broj jedinica u korpusu], [PODATAK: broj kodiranih jedinica], [PODATAK: broj jedinica nakon isključenja]')
    expect(text).not.toContain('vraćenih')
    expect(text).not.toContain('tri broja (prikupljeno')
    expect(text).not.toContain('poslano')
  })

  it('rezultati i analiza bez podataka dobivaju inačicu za nacrt, uvod ostaje', () => {
    expect(build({ kind: 'chapter_draft', sectionId: 'analiza' }, { plan: PLAN })).toContain('Analiza bez vlastitih podataka')
    expect(build({ kind: 'chapter_draft', sectionId: 'uvod' }, { plan: PLAN })).toContain('Šest elemenata')
  })

  it('negativna kontrola: s priloženim skupom podataka vrijedi izvorni protokol', () => {
    const text = build({ kind: 'chapter_draft', sectionId: 'analiza' }, { plan: PLAN, sources: DATASET })
    expect(text).not.toContain('Analiza bez vlastitih podataka')
    expect(text).toContain('Nalazi s brojkom i mjestom')
  })

  it('plan: uzorak su mjesta za dopunu bez podataka, a vrijednosti uz podatke', () => {
    const without = build({ kind: 'plan' })
    expect(without).toContain('Student nije priložio podatke: korpus nosi tri mjesta za dopunu')
    const withData = build({ kind: 'plan' }, { sources: DATASET })
    expect(withData).not.toContain('Student nije priložio podatke')
    expect(withData).toContain('Korpus nosi tri broja (prikupljeno, kodirano, upotrebljivo) i granicu poopćavanja.')
  })

  it('pravilo struke za ekonomiju ne traži vlastitu tablicu bezuvjetno', () => {
    const rule = DISCIPLINE_RULES.ekonomija[0]
    expect(rule).toContain('kad su podaci priloženi')
    expect(rule).toContain('bez priloženih podataka')
  })
})

describe('opseg riječi iz jednog izvora (točka 2)', () => {
  it('nacrt poglavlja: ULOGA ne ponavlja zaokruženi opseg iz stranica plana', () => {
    const text = build({ kind: 'chapter_draft', sectionId: 'zakljucak' }, { plan: PLAN })
    expect(text).not.toMatch(/ULOGA:[^\n]*Opseg oko/)
    expect(text).toMatch(/SPECIFIKACIJA ZA OVAJ DIO[^\n]*cilj oko \d+ riječi/)
  })

  it('negativna kontrola: ručni rad nad sekcijom bez zadatka s opsegom zadržava opseg u ULOZI', () => {
    const text = build({ kind: 'improve', sectionId: 'zakljucak' })
    expect(text).toMatch(/ULOGA:[^\n]*Opseg oko 750 riječi/)
  })

  it('sažetak: opseg je iz specifikacije, a ne zaokruženih 300 riječi iz ULOGE', () => {
    const text = build({ kind: 'summary', sectionId: 'sazetak' }, { plan: PLAN, extra: { proposed: { uvod: 'Tekst uvoda.', analiza: 'Tekst analize.' } } })
    expect(text).not.toMatch(/ULOGA:[^\n]*Opseg oko/)
    expect(text).toMatch(/Napiši sažetak rada \(oko \d+ riječi, raspon \d+ do \d+/)
  })
})

describe('potpoglavlja metodologije poštuju minimum (točka 3)', () => {
  const profile = { label: 'Mali rad', status: 'verified', citation: 'fpzg', wordMin: 2500, wordMax: 3500, minReferences: 5, sections: ['uvod', 'metodologija', 'analiza', 'zaključak', 'literatura'] }
  const small = resolvePaperSpec({ profile, discipline: 'drustvene', workType: 'z', topic: EMPIRICAL_TITLE, metaCitation: undefined })
  const large = resolvePaperSpec({ profile: { ...profile, wordMin: 20000, wordMax: 24000 }, discipline: 'drustvene', workType: 'z', topic: EMPIRICAL_TITLE, metaCitation: undefined })

  it('opseg koji ne dopušta osam potpoglavlja od minimuma traži spajanje', () => {
    const target = small.sections.find((item) => item.role === 'metodologija')?.wordTarget ?? 0
    expect(target).toBeGreaterThan(0)
    expect(target).toBeLessThan(8 * MIN_SUBCHAPTER_WORDS)
    const line = methodPlanLine(small) ?? ''
    expect(line).toContain(`ne dopušta 8 potpoglavlja od najmanje ${MIN_SUBCHAPTER_WORDS} riječi`)
    expect(line).toContain(`planiraj najviše ${Math.floor(target / MIN_SUBCHAPTER_WORDS)} potpoglavlja`)
  })

  it('negativna kontrola: dovoljan opseg ne traži spajanje', () => {
    expect(methodPlanLine(large) ?? '').not.toContain('ne dopušta')
  })

  it('opće pravilo plana nosi minimum po potpoglavlju i za tablicu', () => {
    expect(build({ kind: 'plan' })).toContain(`Potpoglavlje nikad nema manje od ${MIN_SUBCHAPTER_WORDS} riječi`)
    expect(formatSpecForPlan(small)).toContain('METODOLOGIJA')
  })
})

describe('sažetak i Summary (točka 4)', () => {
  const proposed = { uvod: 'Tekst uvoda.', analiza: 'Tekst analize.' }
  const keywordsProfile = { label: 'FPZG diplomski', status: 'verified', citation: 'fpzg', wordMin: 10000, wordMax: 12000, minReferences: 15, sections: ['uvod', 'zaključak', 'literatura', 'sažetak', 'ključne riječi'], writing: { keywords: { min: 3, max: 5 } } }

  it('brief sažetka čita tezu i pitanje iz plana, ne tvrdi da nisu zapisani', () => {
    const text = build({ kind: 'summary', sectionId: 'sazetak' }, { plan: PLAN, extra: { proposed } })
    expect(text).toContain('TEZA I PITANJE: tekst rada ih još ne nosi; vrijede teza i istraživačko pitanje iz odobrenog plana')
    expect(text).toContain(`TEZA IZ PLANA: ${PLAN.thesis}`)
    expect(text).not.toContain('u rukopisu nisu zapisani')
  })

  it('negativna kontrola: bez plana brief i dalje traži da se teza ne izmišlja', () => {
    // Sažetak čita tezu iz poglavlja ispod (nikad "nisu zapisani"); ostali dijelovi bez plana i uvoda je i dalje ne izmišljaju.
    expect(build({ kind: 'summary', sectionId: 'sazetak' }, { extra: { proposed } })).toContain('TEZA I PITANJE: stoje u poglavljima ispod')
    expect(build({ kind: 'chapter_draft', sectionId: 'analiza' })).toContain('u rukopisu nisu zapisani')
  })

  it('ključne riječi se traže izričito kad ih profil traži, inače se zabranjuju', () => {
    const withKeywords = build({ kind: 'summary', sectionId: 'sazetak' }, { plan: PLAN, extra: { proposed }, profile: keywordsProfile as never })
    expect(withKeywords).toContain('navedi ključne riječi (3 do 5')
    expect(withKeywords).not.toContain('bez naslova i bez ključnih riječi')
    const without = build({ kind: 'summary', sectionId: 'sazetak' }, { plan: PLAN, extra: { proposed } })
    expect(without).toContain('Piši samo tekst sažetka, bez naslova i bez ključnih riječi.')
  })

  it('Summary dobiva englesku tipografsku varijantu, ne hrvatsku', () => {
    const text = build({ kind: 'summary_en', sectionId: 'summary' }, { plan: PLAN, extra: { proposed: { ...proposed, sazetak: 'Hrvatski sažetak rada.' } } })
    expect(text).toContain(ENGLISH_TYPOGRAPHY_PROMPT_LINE)
    expect(text).not.toContain(TYPOGRAPHY_PROMPT_LINE)
    expect(text).not.toMatch(/ULOGA:[^\n]*Opseg oko/)
    expect(text).toContain('decimalna točka i zarez za tisućice')
    // Negativna kontrola: hrvatski sažetak i dalje nosi hrvatska pravila.
    expect(build({ kind: 'summary', sectionId: 'sazetak' }, { plan: PLAN, extra: { proposed } })).toContain(TYPOGRAPHY_PROMPT_LINE)
  })
})

describe('pitanje i teza stoje istim riječima (točka 7)', () => {
  it('pravilo kućnog stila FPZG-a ima iznimku za pitanje i tezu', () => {
    const rule = FPZG_OVERLAY.houseStyle?.find((item) => item.startsWith('Ista formulacija')) ?? ''
    expect(rule).toContain('iznimka: pitanje i teza')
    expect(rule).toContain('uvodu, zaključku i sažetku')
  })

  it('plan: pitanje i teza su jedini doslovni ponovljeni tekst', () => {
    expect(build({ kind: 'plan' })).toContain('Pitanje i teza su jedini tekst koji se doslovno ponavlja u uvodu, zaključku i sažetku')
  })
})

describe('kriterij teze nije tekst rada (točka 8)', () => {
  it('plan kaže da je provjera ne ide u tezu ni u tekst', () => {
    const text = build({ kind: 'plan' })
    expect(text).not.toContain('Test: može li se netko s njom ne složiti?')
    expect(text).toContain('Kriterij provjere (za tebe, ne za tekst rada')
  })
})

describe('Literatura se generira, ne piše (točka 9)', () => {
  it('plan i sažetak kažu da Literatura nije poglavlje koje model piše', () => {
    expect(build({ kind: 'plan' })).toContain('Literatura nije poglavlje koje se piše')
    const text = build({ kind: 'summary', sectionId: 'sazetak' }, { plan: PLAN, extra: { proposed: { uvod: 'Tekst uvoda.', analiza: 'Tekst analize.' } } })
    expect(text).toContain('Literatura nije poglavlje koje se piše: popis se generira iz citiranih izvora')
    expect(text).toMatch(/Rad ima 2 poglavlja/)
  })
})
