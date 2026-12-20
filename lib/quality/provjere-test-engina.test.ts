// Lažni HARD nalazi iz testa engina 2026-12-20: oznaka stranice, dvostruko prezime u citatu, oznake kao rečenice u stilu,
// prag veznika po duljini, pokrivenost zaključka bez izvora, naslov "Sažetci na ... jezicima". Svaki popravak ima negativnu kontrolu.
import { describe, expect, it } from 'vitest'

import { distinctConnectivesMinFor, aiStyleFindings, measureAiStyle } from './style/ai-style'
import { checkStyle } from './style'
import { withoutFixedMarkers } from './style/text'
import { checkSummary } from './summary/summary'
import { needsNoSources } from './source-roles'
import { runHardChecks, type ObranjeniManuscript } from './obranjeni/checks'
import type { ObranjeniCase } from './obranjeni/case'
import { runRubric, type QualityManuscript } from './rubric'

const FILLER = 'Rad razmatra odnos posuđenica i norme u novinama te uspoređuje nalaze objavljenih studija o toj temi. '.repeat(30)
const base = (text: string): QualityManuscript => ({
  researchQuestion: 'Kako se anglicizmi prilagođuju?',
  sections: [{ title: '1. Uvod', text }, { title: '2. Razrada', text: FILLER }],
  sources: [{ authors: 'Plantić Tadić, Diana; Ivanković, Jadranka; Džajić, Dragana', year: '2024', title: 'Digitalni marketing' }],
})
const markerFindings = (m: QualityManuscript) => runRubric(m).findings.filter((f) => f.dimension === 'markers')

describe('rubrika: [PROVJERI STR.] je zadatak provjere stranica, ne tvrdi pad', () => {
  const pages = `${FILLER} ${'Tvrdnja (Plantić Tadić, Ivanković i Džajić 2024, str. [PROVJERI STR.]). '.repeat(40)}`
  it('oznake stranica se broje zasebno i ne obaraju rubriku', () => {
    const r = runRubric(base(pages))
    expect(r.stats.pageChecks).toBe(40)
    expect(r.findings.some((f) => f.dimension === 'markers' && f.severity === 'fail')).toBe(false)
    expect(r.scores.markers).toBe(1)
    expect(markerFindings(base(pages))[0]).toMatchObject({ severity: 'info', message: expect.stringContaining('40 stranica za provjeru') })
  })
  it('negativna kontrola: [TREBA IZVOR] i dalje obara rubriku, i [PROVJERI ČL.] se broji kao tvrda oznaka', () => {
    const hard = `${FILLER} ${'Tvrdnja bez potpore. [TREBA IZVOR] '.repeat(40)}`
    expect(markerFindings(base(hard)).some((f) => f.severity === 'fail')).toBe(true)
    expect(runRubric(base(hard)).scores.markers).toBeLessThan(0.5)
    const article = `${FILLER} ${'Prema zakonu [PROVJERI ČL.] vrijedi pravilo. '.repeat(40)}`
    expect(markerFindings(base(article)).some((f) => f.severity === 'fail')).toBe(true)
  })
})

describe('rubrika: citat s dvostrukim prezimenom i oznakom stranice', () => {
  const cited = (body: string) => runRubric(base(`${FILLER} ${body}`)).findings.filter((f) => f.dimension === 'sourceConsistency')
  it('(Plantić Tadić, Ivanković i Džajić 2024, str. [PROVJERI STR.]) nije citat bez izvora', () => {
    expect(cited('Tvrdnja (Plantić Tadić, Ivanković i Džajić 2024, str. [PROVJERI STR.]).')).toEqual([])
  })
  it('narativni niz od tri autora s lokatorom broji izvor kao citiran (uz drugi zagradni citat u radu)', () => {
    const manuscript = base(`${FILLER} Za hrvatski kontekst Plantić Tadić, Ivanković i Džajić (2024, str. [PROVJERI STR.]) pokazuju razliku (Bogić, 2019).`)
    manuscript.sources.push({ authors: 'Bogić, Ana', year: '2019', title: 'Drugi izvor' })
    expect(runRubric(manuscript).findings.filter((f) => f.dimension === 'sourceConsistency')).toEqual([])
  })
  it('negativna kontrola: citat drugog autora i dalje je bez izvora, a nepoznata godina također', () => {
    const other = cited('Tvrdnja (Nepoznat, Ivanković i Džajić 2024, str. [PROVJERI STR.]).')
    expect(other.some((f) => f.severity === 'fail' && f.message.includes('bez izvora'))).toBe(true)
    const wrongYear = cited('Tvrdnja (Plantić Tadić, Ivanković i Džajić 2019, str. [PROVJERI STR.]).')
    expect(wrongYear.some((f) => f.severity === 'fail')).toBe(true)
    expect(cited('Nitko ne citira izvor.').some((f) => f.message.includes('nije citirano'))).toBe(true)
  })
})

describe('stil: oznake nisu rečenice ni riječi autorskog teksta', () => {
  it('withoutFixedMarkers skida samostalne oznake, a lokator unutar zagrade citata ostaje', () => {
    expect(withoutFixedMarkers('Prva rečenica. [TREBA IZVOR] Druga rečenica [PROVJERI ČL.].')).toBe('Prva rečenica. Druga rečenica.')
    expect(withoutFixedMarkers('Tvrdnja (Saugera, 2018, str. [PROVJERI STR.]). [PROVJERI STR.] Dalje.')).toBe('Tvrdnja (Saugera, 2018, str. [PROVJERI STR.]). Dalje.')
  })
  it('„[treba izvor]" ne postaje početak rečenice 76 puta; stvarni ponovljeni početak i dalje se javlja', () => {
    const marked = Array.from({ length: 12 }, (_, i) => `Tvrdnja broj ${i + 1} govori o tisku i posuđenicama u francuskom. [TREBA IZVOR] Zato se pitanje vraća na normu ${i + 1}.`).join(' ')
    const report = checkStyle(`# Poglavlje\n\n${marked}`)
    expect(report.findings.filter((f) => (f.id === 'pocetak-ponovljen' || f.id === 'pocetak-cest') && /\[treba/i.test(f.message))).toEqual([])
    expect(report.measures.aiStyle?.sentences).toBe(12 * 2)
    // negativna kontrola: isti tekst bez skidanja oznaka (izravna mjera) ih još broji kao početak rečenice
    expect(Object.keys(measureAiStyle([marked]).starts).some((k) => k.includes('[treba'))).toBe(true)
    const repeated = Array.from({ length: 12 }, (_, i) => `Prema autoru ${i + 1} norma je različita od uzusa.`).join(' ')
    expect(checkStyle(`# Poglavlje\n\n${repeated}`).findings.some((f) => f.id === 'pocetak-ponovljen')).toBe(true)
  })
})

describe('stil: prag različitih veznika raste s duljinom teksta', () => {
  it('kratak tekst ima niži prag, tekst od 3000 riječi i više puni prag 20', () => {
    expect(distinctConnectivesMinFor(3000)).toBe(20)
    expect(distinctConnectivesMinFor(9000)).toBe(20)
    expect(distinctConnectivesMinFor(400)).toBeLessThan(5)
    expect(distinctConnectivesMinFor(100)).toBe(4)
  })
  it('potpoglavlje od 400 riječi s 9 veznika ne javlja signal, dugo poglavlje s 9 veznika javlja (negativna kontrola)', () => {
    const connectives = ['jer', 'stoga', 'međutim', 'dakle', 'ipak', 'naime', 'pritom', 'ujedno', 'usto']
    const sentence = (c: string) => `Norma je pojam koji se ${c} razlikuje od uzusa u dnevnom tisku.`
    const short = Array.from({ length: 40 }, (_, i) => sentence(connectives[i % connectives.length])).join(' ')
    const shortMeasures = measureAiStyle([short])
    expect(shortMeasures.distinctConnectives).toBeGreaterThanOrEqual(5)
    expect(aiStyleFindings(shortMeasures).some((f) => f.id === 'veznici-malo-razlicitih')).toBe(false)
    const long = { ...shortMeasures, words: 4000 }
    expect(aiStyleFindings(long).some((f) => f.id === 'veznici-malo-razlicitih')).toBe(true)
  })
})

describe('sažetak: naslov "Sažetci na ... jezicima" je sažetak', () => {
  const doc = (heading: string) => `# Uvod\n\nTekst uvoda o anglicizmima u francuskom tisku.\n\n# ${heading}\n\nSažetak govori o anglicizmima u francuskom tisku i njihovoj prilagodbi normi.\n\n# Zaključak\n\nZaključak o anglicizmima.`
  it('prepoznaje "Sažetci na francuskome, hrvatskome i engleskome jeziku" i "Sažetak"', () => {
    expect(checkSummary(doc('Sažetci na francuskome, hrvatskome i engleskome jeziku')).findings.some((f) => f.id === 'sazetak-nije-nadjen')).toBe(false)
    expect(checkSummary(doc('Sažetak')).findings.some((f) => f.id === 'sazetak-nije-nadjen')).toBe(false)
  })
  it('negativna kontrola: rad bez sažetka i dalje javlja sazetak-nije-nadjen', () => {
    expect(checkSummary('# Uvod\n\nTekst uvoda.\n\n# Zaključak\n\nKraj.').findings.map((f) => f.id)).toContain('sazetak-nije-nadjen')
  })
})

describe('pokrivenost: zaključak, metodologija i rezultati bez planiranih izvora ne traže izvor', () => {
  it('needsNoSources: samo uloge vlastitog rada i samo bez planiranih izvora', () => {
    expect(needsNoSources('4. Zaključak', undefined, 0)).toBe(true)
    expect(needsNoSources('3. Metodologija', 'metodologija', 0)).toBe(true)
    expect(needsNoSources('5. Rezultati', undefined, 0)).toBe(true)
    expect(needsNoSources('4. Zaključak', undefined, 2)).toBe(false)
    expect(needsNoSources('2. Teorijski okvir', 'teorija', 0)).toBe(false)
  })
  const sec = (title: string, n: number) => ({ title, text: Array.from({ length: n }, (_, i) => `riječ${i}`).join(' ') })
  const CASE = { wordCount: { min: 0, max: 100000 } } as unknown as ObranjeniCase
  const run = (manuscript: ObranjeniManuscript, chapters: Array<{ title: string; role?: string; sources?: string[] }>) =>
    runHardChecks(manuscript, CASE, { sections: [], minSources: { total: 0 } }, { titles: [], authors: [], identifiers: [] } as never, { plan: { chapters }, passages: [] })
  const manuscript: ObranjeniManuscript = { sections: [sec('3. Razrada', 150), sec('4. Zaključak', 150)], sources: [] }
  it('zaključak bez izvora nije HARD, razrada bez izvora ostaje HARD (negativna kontrola)', () => {
    const r = run(manuscript, [{ title: '3. Razrada', role: 'razrada', sources: [] }, { title: '4. Zaključak', role: 'zakljucak', sources: [] }])
    const detail = r.checks.find((c) => c.name === 'pokrivenost: bez HARD nalaza')?.detail ?? ''
    expect(detail).toContain('[3. Razrada]')
    expect(detail).not.toContain('[4. Zaključak]')
    const onlyConclusion = run({ sections: [sec('4. Zaključak', 150)], sources: [] }, [{ title: '4. Zaključak', role: 'zakljucak', sources: [] }])
    expect(onlyConclusion.checks.find((c) => c.name === 'pokrivenost: bez HARD nalaza')?.ok).toBe(true)
  })
})

describe('oznaka [PODATAK: opis] izuzeta iz stilskih mjera (PR #186)', () => {
  it('oznaka podatka se uklanja kao ostale fiksne oznake', () => {
    expect(withoutFixedMarkers('Odaziv je bio [PODATAK: stopa odaziva] posto.')).toBe('Odaziv je bio posto.')
  })
  it('negativna kontrola: obična uglata zagrada ostaje', () => {
    expect(withoutFixedMarkers('Vidi [1] i [napomena].')).toBe('Vidi [1] i [napomena].')
  })
})
