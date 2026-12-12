import { describe, expect, it } from 'vitest'
import type { AutopilotPlan } from '../manuscript/autopilot'
import {
  acceptShortened, budgetedPlan, raiseToFloor, specFloor, wholeChapterCeiling, chapterCap, evidenceShare, exceedsCeiling, initialCeilings, lengthWarning, nextCeiling, parseShortenFinding, proseWords,
  SHORTEN_TOLERANCE, shortenFinding,
} from './length-budget'

const ORIGINAL = [
  'Građani podržavaju socijalnu Europu uvjetno (Horvat, 2020, str. 14). Potpora raste s povjerenjem u institucije, a to potvrđuje i uzorak od 1200 ispitanika.',
  '',
  'Dodatno se pokazuje da je potpora veća kod mlađih skupina. Ta tvrdnja ponavlja ranije rečeno drugim riječima. [TREBA IZVOR] Rasprava se zato vraća na početnu tezu.',
].join('\n')
const SHORTENED = 'Građani podržavaju socijalnu Europu uvjetno (Horvat, 2020, str. 14). Potpora raste s povjerenjem u institucije, a to potvrđuje i uzorak od 1200 ispitanika.\n\nPotpora je veća kod mlađih skupina. [TREBA IZVOR]'

describe('mjerenje opsega proze', () => {
  it('ne broji naslove ni redke tablice', () => {
    expect(proseWords('## Naslov dijela\n\nJedan dva tri.\n\n| a | b |\n| --- | --- |\n| c | d |\n')).toBe(3)
    expect(proseWords('')).toBe(0)
  })
})

describe('granice dijelova i preraspodjela', () => {
  it('građa smanjuje granicu samo uz presudu smanjen_opseg, ne ispod 60 %', () => {
    expect(evidenceShare({ verdict: 'dovoljno', plannedWords: 600, recommendedWords: null })).toBe(1)
    expect(evidenceShare({ verdict: 'smanjen_opseg', plannedWords: 700, recommendedWords: 350 })).toBe(0.6)
    expect(evidenceShare({ verdict: 'smanjen_opseg', plannedWords: 700, recommendedWords: 560 })).toBeCloseTo(0.8)
    expect(evidenceShare('nije_izmjereno')).toBe(1)
    expect(evidenceShare(null)).toBe(1)
  })

  it('preraspodjela: prekoračenje ranijih dijelova smanjuje kasnije, a poglavlje ostaje unutar raspona', () => {
    const planned = [600, 600, 600, 600]
    const cap = 2400
    const initial = initialCeilings(planned, 1, cap)
    expect(initial).toEqual([600, 600, 600, 600])
    // model uvijek napiše 130 % granice (i nakon toga nema skraćivanja): zbroj ipak ne smije prijeći raspon više od tolerancije
    const used: number[] = []
    for (let index = 0; index < planned.length; index += 1) {
      const ceiling = nextCeiling(initial, used, index, cap)
      used.push(Math.round(ceiling * (1 + SHORTEN_TOLERANCE)))
    }
    expect(used.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(cap * (1 + SHORTEN_TOLERANCE))
    // prvi dio prekorači (750), ostali dobivaju manje od planiranog
    expect(nextCeiling(initial, [750], 1, cap)).toBeLessThan(600)
    expect(nextCeiling(initial, [], 0, cap)).toBe(600)
  })

  it('negativna kontrola: bez prekoračenja granica ostaje planirana; nikad ne raste ni ne pada ispod najmanjeg opsega', () => {
    const initial = [600, 600]
    expect(nextCeiling(initial, [500], 1, 1200)).toBe(600)
    expect(nextCeiling(initial, [5000], 1, 1200)).toBe(150)
  })

  it('zbroj početnih granica se svodi na gornju granicu poglavlja', () => {
    const initial = initialCeilings([800, 800, 800], 1, 2250)
    expect(initial.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(2250)
    expect(initial.every((value) => value > 0)).toBe(true)
  })

  it('granica poglavlja prati i ostatak ukupnog raspona rada', () => {
    expect(chapterCap({ sectionMax: 2550, paperMax: 6000, writtenBefore: 1000, laterMin: 1500 })).toBe(2550)
    expect(chapterCap({ sectionMax: 2550, paperMax: 6000, writtenBefore: 3200, laterMin: 1500 })).toBe(1300)
    expect(chapterCap({ sectionMax: null, paperMax: null, writtenBefore: 0, laterMin: 0 })).toBeNull()
  })

  it('budgetedPlan stavlja granicu u potpoglavlje i ne dira izvorni plan', () => {
    const plan = { thesis: 't', question: 'q', perspectives: [], chapters: [{ title: 'Analiza', role: 'razrada', kind: 'chapter', pages: 4, content: 'c', visuals: [], subchapters: [{ title: 'A', words: 600, content: '', sources: [] }, { title: 'B', words: 600, content: '', sources: [] }] }], methodWarnings: [], taskComponents: [], visuals: [] } as unknown as AutopilotPlan
    const section = { id: 's', title: 'Analiza', kind: 'chapter' as const }
    const out = budgetedPlan(plan, section, new Map([[2, 420]]))
    expect(out.chapters[0].subchapters?.map((sub) => sub.words)).toEqual([600, 420])
    expect(plan.chapters[0].subchapters?.[1].words).toBe(600)
  })
})

describe('skraćivanje: odluka i prihvat', () => {
  it('tolerancija: točno na granici plus 5 % ne traži skraćivanje, iznad traži', () => {
    expect(exceedsCeiling(630, 600)).toBe(false)
    expect(exceedsCeiling(631, 600)).toBe(true)
    expect(exceedsCeiling(500, 0)).toBe(false)
  })

  it('nalaz skraćivanja se vraća iz teksta; tuđi popis nalaza nije skraćivanje', () => {
    expect(parseShortenFinding([shortenFinding(711, 600)])).toEqual({ ceiling: 600, words: 711 })
    expect(parseShortenFinding(['brojka izvan raspona'])).toBeNull()
    expect(parseShortenFinding([shortenFinding(711, 600), 'još jedan'])).toBeNull()
    expect(parseShortenFinding(undefined)).toBeNull()
  })

  it('skraćeni tekst s istim citatima, brojkama i oznakama se prihvaća', () => {
    expect(acceptShortened(ORIGINAL, SHORTENED, {})).toMatchObject({ safe: true, reasons: [] })
  })

  it('negativne kontrole i mutacije: svaki gubitak ili izmjena citata, brojke i oznake odbija skraćeni tekst', () => {
    const mutations: Array<[string, string]> = [
      ['izgubljen citat', SHORTENED.replace(' (Horvat, 2020, str. 14)', '')],
      ['izmijenjena godina citata', SHORTENED.replace('2020', '2021')],
      ['izmijenjena stranica citata', SHORTENED.replace('str. 14', 'str. 15')],
      ['dodan citat', `${SHORTENED} Dodatno (Kovač, 2019).`],
      ['izgubljena oznaka', SHORTENED.replace(' [TREBA IZVOR]', '')],
      ['izgubljena brojka', SHORTENED.replace('1200 ', '')],
      ['prazan tekst', '  '],
      ['nije kraći', `${ORIGINAL} Još.`],
    ]
    for (const [name, text] of mutations) expect(acceptShortened(ORIGINAL, text, {}).safe, name).toBe(false)
  })

  it('upozorenje samo kad je dio i nakon skraćivanja iznad granice', () => {
    expect(lengthWarning({ part: 1, ceiling: 600, before: 700, after: 590, shortened: true }, 'x')).toBeNull()
    expect(lengthWarning({ part: 1, ceiling: 600, before: 700, after: 660, shortened: true }, 'x')).toContain('nakon skraćivanja')
    expect(lengthWarning({ part: 1, ceiling: 600, before: 700, after: null, shortened: false, warning: 'citati odstupaju' }, 'x')).toContain('citati odstupaju')
    expect(lengthWarning({ part: 1, ceiling: 600, before: 620, after: null, shortened: false }, 'x')).toBeNull()
  })
})

describe('donja granica iz specifikacije (benchmark runda 3: "najviše 300" uz "cilj oko 350, raspon 300 do 400")', () => {
  const SPEC_CONCLUSION = { wordTarget: 350, wordMin: 300, wordMax: 400 }
  it('granica iz građe ne ide ispod cilja specifikacije, a ne iznad raspona ni gornje granice rada', () => {
    expect(specFloor(SPEC_CONCLUSION, null)).toBe(350)
    expect(specFloor({ wordTarget: 500, wordMin: 300, wordMax: 400 }, null)).toBe(400)
    expect(specFloor(SPEC_CONCLUSION, 320)).toBe(320)
    // negativna kontrola: bez specifikacije nema donje granice
    expect(specFloor(null, 500)).toBe(0)
    expect(specFloor(undefined, null)).toBe(0)
  })
  it('poglavlje u cjelini: smanjen opseg zbog građe (0,86 od 350) ne spušta granicu ispod cilja', () => {
    const share = evidenceShare({ verdict: 'smanjen_opseg', plannedWords: 350, recommendedWords: 300 })
    expect(wholeChapterCeiling(350, share, null, 0)).toBe(300)
    expect(wholeChapterCeiling(350, share, null, specFloor(SPEC_CONCLUSION, null))).toBe(350)
    // gornja granica rada i dalje vrijedi ispred
    expect(wholeChapterCeiling(350, share, 330, specFloor(SPEC_CONCLUSION, 330))).toBe(330)
    expect(wholeChapterCeiling(0, 1, null, 350)).toBe(0)
  })
  it('potpoglavlja: zbroj granica se podiže razmjerno do donje granice, nikad ne spušta', () => {
    const initial = initialCeilings([200, 100], 0.6, null)
    expect(initial.reduce((a, b) => a + b, 0)).toBe(180)
    const raised = raiseToFloor(initial, 300)
    expect(raised.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(300)
    expect(raised[0]).toBeGreaterThan(raised[1])
    expect(raiseToFloor(initial, 100)).toEqual(initial)
    expect(raiseToFloor(initial, 0)).toEqual(initial)
  })
})
