import { describe, expect, it } from 'vitest'
import type { AutopilotPlan } from '../manuscript/autopilot'
import {
  acceptShortened, budgetedPlan, raiseToFloor, specFloor, wholeChapterCeiling, chapterCap, evidenceShare, exceedsCeiling, initialCeilings, lengthWarning, nextCeiling, partCeilings, parseShortenFinding, proseWords,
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
    // Prije: [200,100] x 0,6 = [120, 60] (ispod najmanjeg opsega potpoglavlja); sada pod od 150 (ili planiranog ako je manji).
    const initial = initialCeilings([400, 300], 0.6, null)
    expect(initial.reduce((a, b) => a + b, 0)).toBe(420)
    const raised = raiseToFloor(initial, 600)
    expect(raised.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(600)
    expect(raised[0]).toBeGreaterThan(raised[1])
    expect(raiseToFloor(initial, 100)).toEqual(initial)
    expect(raiseToFloor(initial, 0)).toEqual(initial)
  })

  it('v6 plan: svođenje na granicu poglavlja nikad ne spušta potpoglavlje ispod 150 riječi (EFOS: 144)', () => {
    const planned = [150, 150, 150, 150, 150, 250, 250, 250]
    // zbroj 1500, granica 1400
    const out = initialCeilings(planned, 1, 1400)
    expect(out.every((value) => value >= 150)).toBe(true)
    expect(out).not.toContain(144)
    // negativna kontrola: staro razmjerno svođenje je davalo 144 (Math.floor(150 * 1400 / sum))
    const sum = planned.reduce((a, b) => a + b, 0)
    expect(Math.floor(150 * 1400 / sum)).toBeLessThan(150)
  })

  it('v6 plan: planirano potpoglavlje kraće od 150 ostaje kakvo je; ako ni podovi ne stanu ostaju podovi', () => {
    expect(initialCeilings([100, 400], 1, 300)).toEqual([100, 200])
    expect(initialCeilings([150, 150, 150], 1, 300)).toEqual([150, 150, 150])
  })

  it('v6 plan: zbroj iznad granice za najviše 2 % ne mijenja planirane brojke (FPZG: 401/449 umjesto 400/450)', () => {
    const planned = [400, 450, 450, 450, 500, 400, 400, 500]
    expect(initialCeilings(planned, 1, 3547)).toEqual(planned)
    expect(raiseToFloor(planned, 3560)).toEqual(planned)
    // veće svođenje ide u koracima od 10 s točnim zbrojem
    const scaled = initialCeilings(planned, 1, 3000)
    expect(scaled.reduce((a, b) => a + b, 0)).toBe(3000)
    expect(scaled.every((value) => value % 10 === 0)).toBe(true)
    // negativna kontrola: razlika veća od 2 % se i dalje svodi
    expect(initialCeilings(planned, 1, 3300).reduce((a, b) => a + b, 0)).toBe(3300)
  })

  it('v6 plan: smanjenje na udio građe pa podizanje na specifikaciju ne mijenja plan (FPZG 401/449, EFOS 144/241)', () => {
    const fpzg = [400, 450, 450, 450, 500, 400, 400, 500]
    expect(partCeilings(fpzg, 0.614, 4250, 3550)).toEqual(fpzg)
    const efos = [150, 150, 150, 150, 250, 150, 150, 150]
    const minimums = [150, 150, 150, 150, 250, 150, 150, 150]
    expect(partCeilings(efos, 0.6, 1500, 1250, minimums)).toEqual(efos)
    // negativna kontrola: stari put (udio građe, pa razmjerno podizanje) daje upravo snimljene brojke
    const old = (planned: number[], share: number, floor: number) => {
      const base = planned.map((words) => Math.round(words * share))
      const sum = base.reduce((a, b) => a + b, 0)
      const raw = base.map((words) => (words * floor) / sum)
      const out = raw.map(Math.floor)
      const order = raw.map((value, index) => ({ index, frac: value - Math.floor(value) })).sort((x, y) => y.frac - x.frac || x.index - y.index)
      for (let i = 0, left = floor - out.reduce((a, b) => a + b, 0); left > 0; i += 1, left -= 1) out[order[i].index] += 1
      return out
    }
    expect(old(fpzg, 0.614, 3550)).toEqual(expect.arrayContaining([401, 449]))
    expect(old(efos, 0.6, 1250)).toContain(144)
  })

  it('v6 plan: bez specifikacije građa i dalje smanjuje opseg, ali ne ispod najmanjeg opsega dijela', () => {
    const out = partCeilings([600, 200, 250], 0.6, null, 0, [150, 150, 250])
    expect(out[0]).toBeLessThan(600)
    expect(out[1]).toBeGreaterThanOrEqual(150)
    expect(out[2]).toBe(250)
    expect(out.reduce((a, b) => a + b, 0)).toBe(630)
  })

  it('v6 plan: prekoračenje koje stane u raspon poglavlja ne reže sljedeći dio na 225 (pravo, Uvod)', () => {
    // Uvod 300 + 300, raspon do 650, prvi dio 375 riječi.
    expect(nextCeiling([300, 300], [375], 1, 650)).toBe(270)
    expect(nextCeiling([300, 300], [345], 1, 650)).toBe(300)
    expect(nextCeiling([850, 850, 850], [852], 1, 2550)).toBe(850)
    // negativna kontrola: bez raspona poglavlja vrijedi zbroj početnih granica
    expect(nextCeiling([300, 300], [375], 1, null)).toBe(220)
    // dio s tablicom ne pada ispod svojeg minimuma
    expect(nextCeiling([300, 300], [5000], 1, 650, 250)).toBe(250)
  })
})
