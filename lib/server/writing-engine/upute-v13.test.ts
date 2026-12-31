// Uputa pisca: raniji rezultati, opseg prema građi i prikazi koje crta Katedra (probni rad strojarstva out13).
import { describe, expect, it } from 'vitest'
import { carriedFrom } from '../../manuscript/carry-over'
import { diagramData } from '../../manuscript/diagrams'
import { chartData } from '../../manuscript/charts'
import { plainTextDocument } from '../../manuscript/model'
import type { AutopilotPlan } from '../../manuscript/autopilot'
import { lintCroatian } from '../../language/croatian'
import { scanChapterCitations } from '../../manuscript/citation-check'
import { checkHypotheses } from '../../quality/numbers/hypotheses'
import { citationsIn } from '../../quality/style/citation-refs'
import { FULL_LIMITS } from './budget'
import { buildTaskMessages } from './index'
import { parseWritingTaskRequest } from './request'
import { buildChapterInstruction, drawnKind, numberedVisuals } from './autopilot-prompts'

const plan = {
  thesis: '', question: 'Kolika je frekvencija?', chapters: [
    { title: 'Razrada', role: 'razrada', content: 'Proračun', pages: 2, visuals: ['Shema: presjek ležaja, student crta', 'Shema: tijek proračuna, student crta', 'Slika: stupčasti prikaz frekvencija, student crta prema autorovu izračunu'], sources: ['I1'], subchapters: [{ title: 'Proračun', content: 'Račun', words: 600, sources: ['I1'] }] },
    { title: 'Zaključak', role: 'zakljucak', content: 'Odgovor', pages: 1, visuals: [], sources: [] },
  ],
} as unknown as AutopilotPlan
const section = (title: string) => ({ id: title, title, kind: 'chapter' as const })
const carried = carriedFrom('3. Razrada', 'razrada', 'BPFO = 9 · 9,7918 = 88,1260 Hz')

describe('raniji rezultati u uputi', () => {
  it('zaključak dobiva izračun doslovno i nalog da ga navede; bez proračuna mjesta ga nema', () => {
    const text = buildChapterInstruction({ base: 'x', plan, section: section('Zaključak'), carried })
    expect(text).toContain('BPFO = 9 · 9,7918 = 88,1260 Hz')
    expect(text).toContain('RANIJI REZULTATI RADA')
    expect(buildChapterInstruction({ base: 'x', plan, section: section('Zaključak'), carried, limits: { ...FULL_LIMITS, carriedChars: 0 } })).not.toContain('RANIJI REZULTATI')
  })
})

describe('opseg prema građi', () => {
  const upute = (supportedWords: number | null, minShare: number) => buildChapterInstruction({ base: 'x', plan, section: section('Razrada'), part: 1, supportedWords, minShare })
  it('cilj je građa, ali ne ispod najmanjeg opsega rada', () => {
    expect(upute(400, 0.95)).toContain('ciljaj na 570')
    expect(upute(400, 0.5)).toContain('toliko je i dosta')
    expect(upute(null, 0.95)).toContain('ciljaj na 600')
  })
})

describe('zbroj potpoglavlja i građa poglavlja', () => {
  const uputa = (abstracts: boolean) => {
    const sub = (title: string) => ({ title, content: 'Opis', words: 400, sources: ['I1', 'I2'] })
    const parsed = parseWritingTaskRequest({
      projectId: 'p1',
      task: { kind: 'chapter_draft', sectionId: 'a', part: 1 },
      context: {
        manuscript: {
          title: 'Rad', workType: 'z', meta: {},
          sections: [{ id: 'a', title: 'Teorijski okvir', kind: 'chapter', text: '' }],
          sources: ['s1', 's2'].map((id, index) => ({ id, title: `Djelo ${id}`, authors: `Autor${index}, A.`, year: '2020', type: 'article', verified: true, ...(index === 0 || abstracts ? { abstract: Array(120).fill('riječ').join(' ') } : {}) })),
        },
        plan: { thesis: 'T', question: 'P', perspectives: [], chapters: [{ kind: 'chapter', sectionId: 'a', title: 'Teorijski okvir', role: 'teorija', content: 'Opis', pages: 3, visuals: [], sources: ['I1', 'I2'], subchapters: [sub('Prvi'), sub('Drugi')] }] },
        evidence: ['s1', ...(abstracts ? ['s2'] : [])].flatMap((sourceId) => Array.from({ length: 6 }, (_, passage) => ({ sourceId, pageLabel: '1', pageKind: 'printed', passage, text: `${passage} ${Array(300).fill('dokaz').join(' ')}` }))),
      },
    })
    if (!parsed.ok) throw new Error(JSON.stringify(parsed))
    return buildTaskMessages(parsed.value.task, { ...parsed.value, profile: null, overlay: null })[0].content
  }
  it('polovica izvora bez građe smanjuje cilj, a puna građa ne', () => {
    expect(uputa(false)).toMatch(/Građa ovog potpoglavlja nosi oko \d+ riječi/)
    expect(uputa(true)).not.toContain('Građa ovog potpoglavlja nosi')
  })
})

describe('prikazi', () => {
  it('pojmovnu shemu i grafikon crta Katedra, tehnički crtež student', () => {
    expect(drawnKind('shema', 'koraci analize ovojnice')).toBe('tijek')
    expect(drawnKind('shema', 'dijelovi kotrljajućeg ležaja i mjesta oštećenja')).toBeNull()
    expect(drawnKind('shema', 'tijek ispitivanja s presjekom uređaja, crtež')).toBeNull()
    expect(drawnKind('slika', 'fotografija ležaja')).toBeNull()
    // Proba 2026-12-31: "građa" su ovdje izvori rada, pa je shema u seminaru ostala prazan natpis.
    expect(drawnKind('shema', 'vremenska crta građe (2001. do 2021. iz I2, 2022. iz I6)')).toBe('crta')
    expect(drawnKind('shema', 'građa ventila')).toBeNull()
    // Opisi iz probnog seminara koji su ostali bez crteža.
    expect(drawnKind('shema', 'put od rasta cijena do potrošnje kućanstva')).toBe('tijek')
    expect(drawnKind('shema', 'usporedba dvaju pristupa mjerenju')).toBe('hijerarhija')
    expect(drawnKind('shema', 'akteri monetarne politike')).toBe('uzrok')
    expect(numberedVisuals(plan, plan.chapters[0]).lines).toEqual(['Shema 1: presjek ležaja, student crta', 'Dijagram 1: tijek proračuna (tijek)', 'Grafikon 1: stupčasti prikaz frekvencija (stupci)'])
    expect(buildChapterInstruction({ base: 'x', plan, section: section('Razrada'), part: 1 })).toContain('Dijagram (tijek): natpis')
  })
  it('odgovor s praznim redcima i zaglavljem postaje crtež, a nepotpun ostaje tekst', () => {
    const nodes = plainTextDocument('Tekst.\n\nDijagram (tijek): Tijek proračuna\n\n| Korak | Opis |\n|---|---|\n| Ulazi | tablica 2 |\n| Frekvencije | izrazi 3 do 6 |\n\nIzvor: izradio autor\n\nGrafikon (stupci): Frekvencije\n| Dio | Hz |\n| Kavez | 9,79 |\n| Vanjski | 88,13 |\nIzvor: autorov izračun').content ?? []
    expect(nodes.map((node) => node.type)).toEqual(['paragraph', 'dataDiagram', 'dataChart'])
    expect(diagramData(nodes[1])?.rows.map((row) => row[0])).toEqual(['Ulazi', 'Frekvencije'])
    expect(chartData(nodes[2])).not.toBeNull()
    expect((plainTextDocument('Dijagram (tijek): Tijek\n\nTekst bez redaka.').content ?? []).some((node) => node.type === 'dataDiagram')).toBe(false)
  })
})

describe('lažni nalazi', () => {
  const problems = (text: string) => scanChapterCitations(text, []).findings.filter((item) => item.problem === 'brojka_bez_izvora').length
  const calc = 'f = 1475 / 60 = 24,58 Hz\n\nTablica 1. Rezultati\n\n| Veličina | Hz |\n|---|---|\n| Kavez | 9,79 |\n\nIzvor: autorov izračun\n\n'
  it('vlastiti proračun, pretpostavka i prag ne traže izvor; tvrdnja o svijetu i dalje traži', () => {
    expect(problems(`${calc}Razmak iznosi 7,04 Hz, što je dovoljno.`)).toBe(0)
    expect(problems('Razmak iznosi 7,04 Hz, što je dovoljno.')).toBe(1)
    expect(problems(`${calc}Prva rečenica bez brojke. Druga rečenica bez brojke.\n\nLežajevi uzrokuju 41 % kvarova elektromotora u industriji.`)).toBe(1)
    expect(problems('Razina statističke značajnosti postavljena je na 5 %.')).toBe(0)
  })
  it('sekunda nije prijedlog, H2a je H2, a "i suradnice (2025)" je citat', () => {
    const rule = (text: string) => lintCroatian(text).some((item) => item.ruleId === 's-umjesto-sa')
    expect(rule('Zapis od 2 s sadržava uzorke.')).toBe(false)
    expect(rule('Radio je s sestrom.')).toBe(true)
    expect(checkHypotheses({ body: 'H1 je potvrđena.\nH2a je potvrđena.\nH2b je odbačena.\nH3 je potvrđena.' }).rupe).toEqual([])
    expect(checkHypotheses({ body: 'H1 je potvrđena.\nH3 je potvrđena.' }).rupe).toEqual([2])
    expect(citationsIn('Duranović i suradnice (2025) navode 88 %.')).toHaveLength(1)
  })
})
