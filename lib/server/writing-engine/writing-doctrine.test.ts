import { describe, expect, it } from 'vitest'

import { AUTOPILOT_SYSTEM, buildAutopilotMessages } from '../../agents/autopilot-run'
import { createManuscript, plainTextDocument } from '../../manuscript/model'
import { TYPOGRAPHY_PROMPT_LINE } from '../../language/prompt-line'
import { FPZG_OVERLAY } from './faculties/fpzg'
import type { FacultyOverlay } from './faculties/types'
import { buildTaskMessages } from './index'
import { parseWritingTaskRequest } from './request'
import { TASK_INPUT_CAP } from './budget'
import { buildWritingDoctrine, COHESION_LINES, COHESION_REPERTOIRE, COHESION_RULE, cohesionLines, WRITING_DOCTRINE_HEADER, WRITING_DOCTRINE_LINES } from './writing-doctrine'

const RQ = 'Istraživačko pitanje rada glasi: u kojoj su mjeri i u kojim oblicima (usmjerenost na narod, antielitizam, isključivanje drugih) objave odabranih političkih aktera na društvenim mrežama u službenoj kampanji za parlamentarne izbore 2024. sadržavale populističke elemente te razlikuju li se po tome etablirane stranke i stranke izazivači?'
const INTRO = `Kampanja 2024. bila je kratka. ${RQ} Cilj rada je dvojak. Prvo, rad opisuje oblike populizma.`

function promptFor(kind: string, overlay: FacultyOverlay | null = null): string {
  const parsed = parseWritingTaskRequest({
    projectId: 'p1',
    task: { kind, sectionId: 'teorija', ...(kind === 'expand' || kind === 'improve' || kind === 'shorten' ? { selection: 'Populizam je tanka ideologija.' } : {}) },
    context: {
      manuscript: {
        title: 'Populizam na parlamentarnim izborima u Hrvatskoj 2024. godine',
        workType: 'z',
        sections: [
          { id: 'uvod', title: 'Uvod', kind: 'chapter', text: INTRO },
          { id: 'teorija', title: 'Teorijski okvir', kind: 'chapter', text: 'Populizam je tanka ideologija.' },
          { id: 'zakljucak', title: 'Zaključak', kind: 'chapter', text: '' },
        ],
        sources: [],
        meta: {},
      },
    },
  })
  if (!parsed.ok) throw new Error('error' in parsed ? parsed.error : 'parse')
  return buildTaskMessages(parsed.value.task, { ...parsed.value, profile: null, overlay })[0].content
}

describe('doktrina pisanja u stvarnom promptu', () => {
  // Uz granicu ulaza od 60.000 znakova (odluka vlasnika 2026-12-12) blok nosi cijelu metodu paketa; fiksni dio ostaje
  // ispod oko 4 % granice, pa soba za tekst sekcije i građu ostaje (budget.test.ts mjeri sobu).
  it('blok nosi cijelu metodu, a fiksni dio ostaje mali dio granice ulaza', () => {
    const block = buildWritingDoctrine(null)
    expect(block.startsWith(WRITING_DOCTRINE_HEADER)).toBe(true)
    // Prije uklanjanja kvota veznika 3.487 znakova: nova pravila ritma i odlomka ne smiju produljiti uputu.
    expect(block.length).toBeLessThan(3_487)
    expect(block.length).toBeLessThan(TASK_INPUT_CAP * 0.06)
  })

  it('retci skraćeni zbog proračuna od 20.000 znakova vraćeni su u punom obliku (RP2, PR #107)', () => {
    const block = buildWritingDoctrine(null)
    for (const needle of ['povezani odlomci', 'jednom gdje nosi', 'nikad na kraju svakog odlomka', 'ograde koje traži mentor ostaju', 'nabrajanje zatvori i nastavi zavisnom ili novom rečenicom']) {
      expect(block).toContain(needle)
    }
    // Cijeli katalog tikova iz check_ai_style.py FRAZE (stil_pipeline.md korak 1).
    for (const needle of ['"što upućuje na to da"', '"čime se objašnjava"', '"se očituje u"', '"igra ključnu ulogu"', '"od iznimne je važnosti"', '"u suvremenom svijetu"', '"Taj je nalaz"', '"ne samo da ... nego i"', '"Prvo ... Drugo ... Treće"']) {
      expect(block).toContain(needle)
    }
  })

  it('nosi pravila paketa: fraze, šavove, ograde (kvar 169), apoziciju među crticama i četiri oznake', () => {
    const block = buildWritingDoctrine(null)
    for (const needle of ['"kroz povijest"', '"Nadalje"', '"Riječ je o"', '"doduše"', '", a ne"', 'najviše oko 4 na 1.000 riječi', 'apozicije između dviju crtica', '[PROVJERI NN BR.]', 'Napomena za studenta', 'suprotno razini']) {
      expect(block).toContain(needle)
    }
  })

  // Prvi živi test (fpzg-populizam-2024): kohezija 6,6 do 10,5 na 1.000 riječi (prag 15), dominantno "pa". Doktrina je
  // samo zabranjivala šavove; stil_pipeline.md korak 2 traži i zamjenu pravim veznicima (check_ai_style.py VEZNICI).
  it('kohezija: pozitivna uputa s pravim veznicima paketa, bez praznih šavova i ograda, i bez dominantnog "pa"', () => {
    const VEZNICI = ['jer', 'budući da', 's obzirom na to da', 'zbog toga', 'zbog čega', 'stoga', 'tako da', 'pa', 'naime', 'utoliko', 'upravo zato', 'prema tome', 'međutim', 'no', 'ipak', 'doduše', 'nasuprot tome', 's druge strane', 'za razliku od toga', 'premda', 'iako', 'dok', 'umjesto toga', 'pritom', 'ujedno', 'istodobno', 'usto', 'povrh toga', 'zauzvrat', 'dakle', 'čime', 'time', 'doista', 'štoviše', 'čim', 'otkako']
    const BANNED = ['nadalje', 'osim toga', 'također', 'doduše', 'svakako', 'zapravo', 'dakako']
    const notGenuine = (words: string[]) => words.filter((word) => !VEZNICI.includes(word) || BANNED.includes(word))
    const examples = (/\(([^)]*)\)/.exec(COHESION_RULE)?.[1] ?? '').split(', ')
    expect(buildWritingDoctrine(null)).toContain(COHESION_RULE)
    expect(COHESION_RULE).toContain('stvaran odnos')
    expect(COHESION_RULE).toContain('nijedan veznik, ni "pa", ne prevladava')
    expect(examples.length).toBeGreaterThanOrEqual(4)
    expect(notGenuine(examples)).toEqual([])
    // Negativna kontrola: prazni šav i ograda u primjerima bili bi uhvaćeni.
    expect(notGenuine([...examples, 'također', 'doduše'])).toEqual(['također', 'doduše'])
    // Repertoar je stil_pipeline.md korak 2 po odnosu, bez "doduše"; "jer" i "pa" nisu ponuđeni kao zadani izbor.
    const repertoire = Object.values(COHESION_REPERTOIRE).flat()
    expect(notGenuine(repertoire)).toEqual([])
    expect(new Set(repertoire).size).toBe(repertoire.length)
    expect(repertoire).not.toContain('jer')
    expect(repertoire).not.toContain('pa')
    for (const items of Object.values(COHESION_REPERTOIRE)) expect(buildWritingDoctrine(null)).toContain(items.join(', '))
  })

  // Kvote gustoće (15 do 22 na 1.000, 20 različitih) bile su uzrok "jer" i "pa" u probnim radovima; ostaju samo mjera.
  it('kohezija traži odnos, a ne broj veznika; "jer" i "pa" dijele jednu granicu; ritam i odlomak su zadani', () => {
    const block = buildWritingDoctrine(null)
    for (const line of COHESION_LINES) expect(block).toContain(line)
    for (const needle of ['Broj veznika nije cilj', 'zajedno najviše oko 2 na 1.000 riječi', 'najviše oko 2,5', 'preuzima nit prethodnoga', 'medijan rečenice oko 20 do 24 riječi', 'od 28 do 40 riječi', 'iznad 45', 'Odlomak ima 4 do 8 rečenica', 'Pravilo ustanove ima prednost']) {
      expect(block).toContain(needle)
    }
    const quota = /kohezija od \d+|različitih veznih sredstava|cilj je \d+ do \d+ veznih/
    for (const words of [undefined, 300, 3000]) expect(buildWritingDoctrine(null, { words })).not.toMatch(quota)
    // Negativna kontrola: stari redak uzorak hvata.
    expect('U ovom dijelu od oko 350 riječi cilj je 6 do 8 veznih sredstava').toMatch(quota)
  })

  it('ritam ovisi o vrsti rada, struci i ulozi dijela', () => {
    const rhythm = (context: Parameters<typeof cohesionLines>[1]) => cohesionLines(350, context).find((line) => line.startsWith('Ritam')) as string
    expect(rhythm({ workType: 's' })).toContain('oko 20 do 22 riječi')
    expect(rhythm({ workType: 'd' })).toContain('oko 20 do 24 riječi')
    expect(rhythm({ workType: 'r' })).toContain('oko 22 do 24 riječi')
    expect(rhythm({ workType: 'd', discipline: 'medicina' })).toContain('oko 18 do 22 riječi')
    expect(rhythm({ workType: 'd', role: 'metodologija' })).toContain('postupak ili nalaz kraćom rečenicom')
    expect(rhythm({ workType: 'd', role: 'rasprava' })).not.toContain('postupak ili nalaz kraćom rečenicom')
  })

  it('studentov stil: medijan i navike iz mjera, a pravila ustanove ostaju jača; bez mjera nema retka', () => {
    const style = { words: 900, median: 17, longPercent: 30, shortPercent: 10, paragraphSentences: 6, connectives: ['budući da'], firstPerson: false }
    const text = buildWritingDoctrine(FPZG_OVERLAY, { words: 350, rhythm: { workType: 'd', authorStyle: style } })
    expect(text).toContain('oko 17 riječi (kao u studentovu tekstu)')
    expect(text).toContain('veznici koje sam rabi: budući da')
    expect(text).toContain('oko 18 %')
    expect(text).toContain('pravila ustanove i ograničenja iznad su jača')
    expect(text).toContain('PISANJE NA USTANOVI:')
    expect(buildWritingDoctrine(FPZG_OVERLAY, { words: 350, rhythm: { workType: 'd' } })).not.toContain('STUDENTOV STIL')
    // Medijan izvan razumnog raspona (telegrafske rečenice) ne prenosi se.
    expect(cohesionLines(350, { authorStyle: { ...style, median: 9 } }).join(' ')).not.toContain('oko 9 riječi')
  })

  it('ne proturječi odlukama vlasnika: ravni navodnici, crtice po glas_fpzg §7, student odobrava plan', () => {
    const texts = [buildWritingDoctrine(FPZG_OVERLAY), TYPOGRAPHY_PROMPT_LINE, ...(FPZG_OVERLAY.houseStyle ?? [])]
    for (const text of texts) {
      expect(text).not.toMatch(/[„“”‚‘’]/)
      expect(text).not.toMatch(/ne odobrava|bez odobrenja plana/i)
      expect(text).not.toMatch(/bez dug\w* crtic|kao umetnuta crtica/i)
    }
    expect(TYPOGRAPHY_PROMPT_LINE).toContain('en crtica u rasponima')
    expect(TYPOGRAPHY_PROMPT_LINE).toContain('crtica za umetak najviše dvaput u cijelom radu')
    expect((FPZG_OVERLAY.houseStyle ?? []).join(' ')).toContain('Crtica za umetak najviše dvaput u cijelom radu')
  })

  it('stiže u zadatak /api/chat (i klijentski autopilot) za nacrt, proširenje i poboljšanje, s punim istraživačkim pitanjem', () => {
    for (const kind of ['chapter_draft', 'expand', 'improve']) {
      const prompt = promptFor(kind)
      expect(prompt).toContain(WRITING_DOCTRINE_HEADER)
      // Rad je teorijski i ništa ne prikuplja: pravilo vrijedi, ali bez oznake [PODATAK: opis].
      for (const line of WRITING_DOCTRINE_LINES) expect(prompt).toContain(line.includes('[PODATAK') ? line.slice(0, 40) : line)
      expect(prompt).not.toContain('[PODATAK')
    }
    expect(promptFor('chapter_draft')).toContain(`TEZA I PITANJE (iz uvoda rukopisa, ne mijenjaj ih): ${RQ}`)
  })

  it('nema ga u recenziji, skraćivanju ni pitanju', () => {
    for (const kind of ['review_section', 'shorten', 'question']) expect(promptFor(kind)).not.toContain(WRITING_DOCTRINE_HEADER)
  })

  it('sloj FPZG dodaje registar, šablone, propise i neprihvatljive izvore samo pri pisanju', () => {
    const write = promptFor('chapter_draft', FPZG_OVERLAY)
    expect(write).toContain('PISANJE NA USTANOVI:')
    for (const rule of FPZG_OVERLAY.writingRules ?? []) expect(write).toContain(rule)
    expect(write).toContain('"Predmet ovoga rada"')
    expect(promptFor('review_section', FPZG_OVERLAY)).not.toContain('PISANJE NA USTANOVI')
    // Negativna kontrola: bez sloja nema pravila ustanove.
    expect(promptFor('chapter_draft')).not.toContain('PISANJE NA USTANOVI')
  })

  it('serverski autopilot dobiva doktrinu u korisničkoj poruci, a system ostaje granica proizvoda', () => {
    const manuscript = createManuscript({ projectId: 'p1', workType: 'z' })
    manuscript.sections[0].content = plainTextDocument(INTRO)
    const sectionId = manuscript.sections[1].id
    const messages = buildAutopilotMessages(manuscript, {
      mode: 'model', task: { kind: 'chapter_draft', sectionId }, context: {}, maxOutputTokens: 8_192, role: 'writing', generation: true,
    }, { profile: null, overlay: FPZG_OVERLAY })
    expect(messages[0].content).toContain(WRITING_DOCTRINE_HEADER)
    expect(messages[0].content).toContain(RQ)
    expect(AUTOPILOT_SYSTEM).not.toContain(WRITING_DOCTRINE_HEADER)
  })
})
