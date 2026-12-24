// Test engina 2026-12-22 (out12): formule i tablice nisu stizale, isti odlomak dolazio je dvaput, presuda Suda EU bez točaka,
// definicije u krivom potpoglavlju, brojke koje u izvoru postoje prijavljene kao nepotkrijepljene.
import { describe, expect, it } from 'vitest'

import { citationEvidence, numberEvidence } from './citation-evidence'
import { documentParts } from './document-parts'
import { claimNumbers, numberCover, orderForFocus, rankForFocus } from './focus'
import { pageOffset, withPrintedPages } from './page-labels'
import { carriesFormula, carriesTable, looksLikeFragment, materialPassages, splitLong, withoutDuplicates } from './passages'
import { pointLabel } from './points'
import { sectionEvidence } from './snapshot'
import type { EvidencePassage, EvidenceSourceRecord } from './types'

function recordOf(sourceId: string, pages: string[][], pageKind: 'printed' | 'physical' | 'none' = 'printed'): EvidenceSourceRecord {
  const passages: EvidencePassage[] = []
  let at = 0
  pages.forEach((texts, page) => texts.forEach((text, index) => {
    passages.push({ id: `${sourceId}-${page}-${index}`, sourceId, pageLabel: pageKind === 'none' ? null : String(page + 1), pageKind, passage: index + 1, text, charStart: at, charEnd: at + text.length })
    at += text.length + 2
  }))
  return { sourceId, fileName: 'x.pdf', pageCount: pages.length, pageKind, hints: {}, passages, textChars: at, ingestedAt: '' }
}
const texts = (record: EvidenceSourceRecord) => materialPassages(record).map((item) => item.text)

describe('formule i tablice su građa', () => {
  const FORMULA = ['The characteristic frequencies of the bearing are defined as follows [15].', 'BPFO =', 'n fs', '2', '{', '1 +', 'd', 'D', 'cosα', '}', '(1)', 'where d and D are the ball and the pitch diameter, n is the number of', 'rolling elements and fs is the rotating speed of the bearing.', 'The measured signal was recorded on the housing of the machine during normal operation of the whole line.']

  it('jednadžba iz krhotina spaja se s uvodom i objašnjenjem oznaka', () => {
    const formula = texts(recordOf('a', [FORMULA])).find(carriesFormula)
    expect(formula).toContain('defined as follows [15]. BPFO = n fs 2 { 1 + d D cosα } (1) where d and D')
    expect(formula).toContain('rotating speed of the bearing.')
    // Negativna kontrola: ni obična rečenica ni programski kod nisu jednadžba.
    expect(carriesFormula('The value p = 0.05 was used as the threshold in all tests.')).toBe(false)
    expect(carriesFormula('aX = hilbert(e); envel = abs(aX); envel = envel-mean(envel); (4)')).toBe(false)
  })

  it('natpis tablice spaja se s podacima; natpis bez podataka ispada', () => {
    const out = texts(recordOf('a', [['Table 1. Bearing dimensions.', 'Inner diameter 30 mm Outer diameter 72 mm Number of rollers 11', 'The dimensions are taken from the catalogue of the manufacturer and they were not measured again in this work.'], ['Table 2. Overview of the approach.']]))
    expect(out.find(carriesTable)).toBe('Table 1. Bearing dimensions. Inner diameter 30 mm Outer diameter 72 mm Number of rollers 11')
    expect(out.some((text) => text.startsWith('Table 2'))).toBe(false)
  })

  it('potpoglavlje koje traži formulu dobiva je prvu, a ono koje je ne traži ne', () => {
    const passages = materialPassages(recordOf('a', [[...FORMULA], ['The bearing frequency and the characteristic frequencies are important for the maintenance of the bearing in general.']]))
    const first = (text: string) => rankForFocus({ title: 'Karakteristične frekvencije', text }, passages)[0].passage.text
    expect(carriesFormula(first('Formule i uvrštavanje za frekvencije ležaja.'))).toBe(true)
    expect(carriesFormula(first('Zašto su frekvencije ležaja važne za održavanje.'))).toBe(false)
  })
})

describe('kratak odlomak je građa kad je cijela misao', () => {
  it('definicija, nalaz, jednadžba i redak tablice s natpisom ostaju', () => {
    const kept = ['Dekubitus je oštećenje kože i tkiva.', 'All studies were at low risk of bias.', 'Turizam u analizi donosi prihod.', 'F = m · a (1)', 'Tablica 3. Dob 42 Spol 18']
    for (const text of kept) expect(texts(recordOf('a', [[text]])), text).toEqual([text])
  })
  it('kratka točka presude ostaje', () => {
    const points = Array.from({ length: 18 }, (_, i) => (i === 16 ? '17 That request is therefore admissible.' : `${i + 1} The Court recalls that the national rules must respect the conditions laid down in the regulation.`))
    expect(texts(recordOf('eu', [['JUDGMENT OF THE COURT', 'Preliminary observations', ...points]], 'none'))).toContain('17 That request is therefore admissible.')
  })
  it('negativna kontrola: ostaci prijeloma i navoda ispadaju', () => {
    for (const text of ['…’', 'by the questions referred.', 'op. cit. note 32.', 'European Commission, 2019.', 'Personal-Profi 8/05, str. 472.', 'Primljeno: 04. 10. 2012.', 'TABLE 1 Path analysis for MSR.']) expect(texts(recordOf('a', [[text]])), text).toEqual([])
  })
})

describe('odlomak bez ponavljanja i bez gubitka kraja', () => {
  const PROSE = 'The envelope analysis is the most common technique and it detects the fault by matching the spectrum of the envelope to the fault frequencies.'
  it('druga verzija iste stranice ispada, a odlomak s drugom brojkom ostaje', () => {
    const out = withoutDuplicates(recordOf('a', [[PROSE, `${PROSE.replace('matching the spectrum', 'matching the  spectrum')}`, `${PROSE.replace('the most common', 'the 2nd most common')}`]]).passages)
    expect(out).toHaveLength(2)
    expect(out[1].text).toContain('2nd')
  })

  it('dug odlomak dijeli se na kraju rečenice i ništa se ne gubi; kratica nije kraj rečenice', () => {
    const long = recordOf('a', [[Array.from({ length: 12 }, (_, i) => `Application no. ${4000 + i} concerned an employee who was dismissed after the employer had read his messages.`).join(' ')]]).passages[0]
    const parts = splitLong(long)
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.map((item) => item.text).join(' ')).toBe(long.text)
    for (const part of parts) expect(part.text).toMatch(/^Application no\. \d+/)
    expect(splitLong({ ...long, text: 'Kratko.' })).toHaveLength(1)
  })

  it('stupnjevi u zasebnim odlomcima čine jednu cjelinu', () => {
    const out = texts(recordOf('a', [['I. stupanj: koža je cijela, a crvenilo na pritisak ne blijedi.', 'II. stupanj: djelomičan gubitak kože u obliku mjehura ili plitkog kratera.', 'III. stupanj: zahvaćeni su svi slojevi kože uz nekrozu potkožnog tkiva.']]))
    expect(out).toHaveLength(1)
    expect(out[0]).toMatch(/I\. stupanj.*II\. stupanj.*III\. stupanj/)
  })

  it('zapis pretrage baze nije građa', () => {
    expect(looksLikeFragment('4 (bedsore* or (bed adj sore*)).tw. 5 or/1-4 6 exp Posture/ 7 exp Patient Positioning/')).toBe(true)
    expect(looksLikeFragment('Repositioning is one of the strategies that are used to prevent pressure injuries in adults.')).toBe(false)
  })
})

describe('točke presude Suda EU', () => {
  const numbered = Array.from({ length: 20 }, (_, i) => `${i + 1} The Court recalls that the national rules on the processing of personal data of employees must respect the conditions of the regulation.`)
  const judgment = recordOf('eu', [['JUDGMENT OF THE COURT (First Chamber)', 'Beer, Administrator, having regard to the written procedure and further to the hearing.', ...numbered.slice(0, 8), 'Consideration of the questions referred for a preliminary ruling', ...numbered.slice(8), 'Costs', '21 Since these proceedings are a step in the action pending before the national court, the decision on costs is a matter for that court.']], 'none')

  it('broj bez točke na početku odlomka je točka presude', () => {
    const out = materialPassages(judgment)
    const ninth = out.find((item) => item.text.startsWith('9 The Court')) as EvidencePassage
    expect(pointLabel(judgment, ninth, ninth.text)).toBe('9')
    expect(ninth.part).toBe('obrazlozenje')
    // Naslovnica i troškovi nisu građa; činjenice nisu obrazloženje.
    expect(out.some((item) => /Administrator|decision on costs/.test(item.text))).toBe(false)
    expect(out.find((item) => item.text.startsWith('2 The Court'))?.part).toBe('cinjenice')
  })

  it('negativna kontrola: broj ispred riječi usred članka nije niz točaka, a obične riječi nisu dijelovi odluke', () => {
    const article = recordOf('a', [['12 Months later the study was repeated with the same participants.', '40 Students took part in the second round of the study.']])
    expect(pointLabel(article, article.passages[0], article.passages[0].text)).toBeNull()
    expect(documentParts(['Costs', 'The costs of treatment are high and they rise every year.'], () => false)).toEqual([null, null])
  })
})

describe('tiskani broj stranice iz zaglavlja', () => {
  const pages = Array.from({ length: 6 }, (_, i) => [`${186 + i} Masaryk University Journal of Law and Technology [Vol. 11:2`, 'Social media are of increasing importance in our everyday lives and in the relationship between the parties.'])
  it('stalna razlika od rednog broja daje tiskanu oznaku', () => {
    expect(pageOffset(pages)).toBe(185)
    const out = withPrintedPages(recordOf('a', pages, 'physical'))
    expect(out.pageKind).toBe('printed')
    expect(out.passages[2]).toMatchObject({ pageLabel: '187', pageKind: 'printed' })
  })
  it('broj svezka slijepljen s brojem stranice ne sakriva niz', () => {
    expect(pageOffset(Array.from({ length: 8 }, (_, i) => [i % 2 ? `SERIES (ECLIC) ISSUE 7${444 + i - 1}` : `Author: WORKPLACE PRIVACY ... ${444 + i - 1}`, 'Tekst.']))).toBe(442)
  })
  it('negativna kontrola: godina i svezak u zaglavlju, ili brojevi bez reda, ne daju stranicu', () => {
    expect(pageOffset(pages.map((page) => ['Journal of Law 2020, Vol. 11', page[1]]))).toBeNull()
    expect(pageOffset([3, 9, 4, 40, 7, 2].map((n) => [`${n}`, 'Tekst stranice bez broja.']))).toBeNull()
    const plain = recordOf('b', pages.map((page) => [page[1]]), 'physical')
    expect(withPrintedPages(plain)).toBe(plain)
  })
})

describe('raspodjela između potpoglavlja', () => {
  const snap = (text: string, passage: number) => ({ sourceId: 'x', pageLabel: null, pageKind: 'none' as const, passage, text })
  const STAGES = snap('Dekubitus se klasificira u četiri stupnja: I. stupanj je crvenilo, II. stupanj mjehur, III. i IV. stupanj duboka rana.', 1)
  const SCALE = snap('Bradenova ljestvica procjenjuje rizik pomoću šest čimbenika, a manji zbroj bodova znači veći rizik.', 2)
  const pool = [STAGES, SCALE, ...[3, 4, 5, 6, 7].map((n) => snap(`Dekubitus je čest i skup problem ustanove, pa se prati u dokumentaciji, bilješka ${n}.`, n))]
  const stages = { title: 'Nastanak i stupnjevi dekubitusa', text: 'Podjela na stupnjeve.', topic: 'Prevencija dekubitusa' }
  const risk = { title: 'Procjena rizika', text: 'Ljestvice procjene i čimbenici rizika.', topic: 'Prevencija dekubitusa' }
  it('definicija stupnjeva ide prva u svoje potpoglavlje, a u drugom ustupa mjesto', () => {
    expect(orderForFocus(stages, pool, new Set(['x']), 5, [risk])[0]).toBe(STAGES)
    expect(orderForFocus(risk, pool, new Set(['x']), 5, [stages])[0]).toBe(SCALE)
  })
  it('vlastiti rezultati bez planiranih izvora ne dobivaju tuđe odlomke; s planiranim izvorom dobivaju', () => {
    const record = recordOf('x', [['Studenti s višom samoregulacijom učenja rjeđe odgađaju obveze, a razlika je umjerena.']])
    const run = (sources: string[]) => sectionEvidence({ records: [record], sourceIds: ['x'], section: { id: 'r', title: 'Rezultati', kind: 'chapter' }, plan: { thesis: '', question: '', perspectives: [], visuals: [], origin: 'ai', chapters: [{ title: 'Rezultati', role: 'rezultati', kind: 'chapter', pages: 2, content: 'Samoregulacija učenja.', visuals: [], sectionId: 'r', sources }] } as never })
    expect(run([])).toEqual([])
    expect(run(['I1'])).toHaveLength(1)
  })
})

describe('provjera citata dobiva odlomak u kojem brojka stoji', () => {
  const source = { id: 'gil', title: 'Repositioning', authors: 'Gillespie, B.', year: '2020', verified: true }
  const record = recordOf('gil', [['Repositioning is widely used in hospitals and in nursing homes, although the evidence for it is limited.'], ['The nurse time cost per patient was EUR 206.60 versus EUR 253.10 in the control group of the trial.'], ['Total', '46%', '62%']])
  const TEXT = 'Trošak je bio niži, 206,60 eura prema 253,10 eura (Gillespie, 2020). Dekubitus je nastao kod 62 % sudionika (Gillespie, 2020: 14).'

  it('brojke tvrdnje bez godine i stranice; zapis s točkom i zarezom je isti broj', () => {
    expect(claimNumbers('Trošak je 206,60 eura (Gillespie, 2020: 14).')).toEqual([206.6])
    expect(claimNumbers('Okretanje svaka 2 sata (Gillespie, 2020).')).toEqual([])
  })
  it('odlomak iz punog teksta, i redak tablice, ulaze ispred poslanih', () => {
    const own = [{ sourceId: 'gil', pageLabel: '1', pageKind: 'printed' as const, passage: 1, text: record.passages[0].text }]
    const found = numberEvidence(TEXT, [record], [source])
    expect(found.map((item) => item.text)).toEqual([expect.stringContaining('206.60'), 'Total 46% 62%'])
    const all = citationEvidence(TEXT, own, [], [source], [record])
    expect(all).toHaveLength(3)
    expect([...numberCover(TEXT, all, new Map([['gil', 'Gillespie']]))]).toHaveLength(2)
    // Negativna kontrola: bez punog teksta provjera vidi samo odlomak bez brojke.
    expect(citationEvidence(TEXT, own, [], [source])).toEqual(own)
  })
})
