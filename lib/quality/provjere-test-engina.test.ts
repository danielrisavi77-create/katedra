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
import { checkFootnotes } from './footnotes/check'
import { checkCalculationText } from './numbers/calculations'
import { lintCroatian } from '../language/croatian'
import { runChapterChecks } from '../agents/autopilot-checks'
import { citedSourceOrder, scanChapterCitations } from '../manuscript/citation-check'
import type { ManuscriptSourceV1 } from '../manuscript/types'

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

// ---------------------------------------------------------------------------------------------
// Drugi krug lažnih nalaza (test engina 2026-12-20, out5): sekundarni navodi s oznakom, pravni ključevi, narativni citati s
// lokatorom, signali stila koji broje fusnote, pravni izraz i anketni indeks.

const sourcesWithLegal = [
  { authors: 'Bilić, Andrijana', year: '2025', title: 'Privatnost zaposlenika' },
  { title: 'Uredba (EU) 2016/679 Europskog parlamenta i Vijeća (Opća uredba o zaštiti podataka)', year: '2016', type: 'legal', urlOrDoi: 'https://eur-lex.europa.eu/legal-content/HR/TXT/?uri=CELEX:32016R0679' },
  { title: 'Zakon o radu', year: '2014', type: 'legal' },
]
const sourceFindings = (text: string, sources = sourcesWithLegal) =>
  runRubric({ researchQuestion: 'Kako?', sections: [{ title: '1. Uvod', text: `${FILLER} ${text}` }, { title: '2. Razrada', text: FILLER }], sources }).findings.filter((f) => f.dimension === 'sourceConsistency')

describe('sourceConsistency: sekundarni navod s [TREBA IZVOR] nije citat bez izvora', () => {
  it('"(Montgomery 2018, [TREBA IZVOR])" i "(Ilišin, 2011) [TREBA IZVOR]" ne obaraju rubriku', () => {
    const marked = sourceFindings('Navod (Montgomery 2018, [TREBA IZVOR]). Interes mladih je slabiji (Ilišin, 2011) [TREBA IZVOR]. Tvrdnja (Bilić, 2025). Zakon (ZR, 2014: čl. 5). OUZP (OUZP, 2016: čl. 88).')
    expect(marked.filter((f) => f.severity === 'fail')).toEqual([])
  })
  it('oznaka ostaje u brojaču oznaka', () => {
    const r = runRubric({ sections: [{ title: '1. Uvod', text: `${FILLER} Navod (Montgomery 2018, [TREBA IZVOR]).` }], sources: sourcesWithLegal })
    expect(r.stats.markers).toBe(1)
  })
  it('negativna kontrola: isti citat bez oznake i dalje je citat bez izvora', () => {
    const plain = sourceFindings('Navod (Montgomery 2018). Interes (Ilišin, 2011). Tvrdnja (Bilić, 2025).')
    expect(plain.some((f) => f.severity === 'fail' && f.message.includes('2 citata bez izvora'))).toBe(true)
  })
})

describe('pravni ključ u citatu i fusnoti', () => {
  it('"(OUZP, 2016: čl. 88)" u tekstu i u fusnoti razrješava se u popisu', () => {
    const text = 'Granice nadzora određuje uredba.^[Bilić (2025), str. 273; Uredba (EU) 2016/679 (OUZP, 2016), SL L 119; ZR (2014): NN 93/14.] Dalje (ZR, 2014: čl. 5).'
    expect(sourceFindings(text).filter((f) => f.severity === 'fail')).toEqual([])
  })
  it('negativna kontrola: kratica nepoznatog akta ili krive godine je siroče', () => {
    expect(sourceFindings('Odredba (UFEU, 2016: čl. 5).').some((f) => f.severity === 'fail')).toBe(true)
    expect(sourceFindings('Odredba (OUZP, 2009: čl. 5).').some((f) => f.severity === 'fail')).toBe(true)
  })
  it('scanChapterCitations: pravni ključ je izvor, a sekundarni navod s oznakom nije "izvor nije na popisu"', () => {
    const sources = sourcesWithLegal.map((s, i) => ({ id: `s${i}`, verified: true, ...s })) as ManuscriptSourceV1[]
    const scan = scanChapterCitations('Uredba (OUZP, 2016: čl. 88). Navod (Montgomery 2018, [TREBA IZVOR]). Navod (Ilišin, 2011) [TREBA IZVOR].', sources)
    expect(scan.findings.filter((f) => f.problem === 'izvor_nije_na_popisu')).toEqual([])
    expect(scan.findings.filter((f) => f.problem === 'oznaka')).toHaveLength(2)
    const orphan = scanChapterCitations('Navod (Montgomery 2018). Uredba (UFEU, 2016).', sources)
    expect(orphan.findings.filter((f) => f.problem === 'izvor_nije_na_popisu')).toHaveLength(2)
  })
  it('fusnote: ključ akta se razrješava, nema "rad nema izvora s autorom"', () => {
    const notes = ['OUZP, čl. 88.', 'ZR (2014): čl. 5.', 'Bilić (2025), str. 273.']
    const report = checkFootnotes(notes, { prior: [], sourceSurnames: ['Bilić'], legalKeys: ['OUZP', 'ZR'] })
    expect(report.findings).toEqual([])
    const onlyLegal = checkFootnotes(['OUZP, čl. 88.'], { prior: [], sourceSurnames: [], legalKeys: ['OUZP'] })
    expect(onlyLegal.notRun.some((n) => n.includes('nema izvora s autorom'))).toBe(false)
    expect(onlyLegal.findings).toEqual([])
  })
  it('negativna kontrola: nepoznata kratica u fusnoti je siroče, a bez predanih izvora razlog je drukčiji', () => {
    const report = checkFootnotes(['OUZP, čl. 88.', 'ZPDV, čl. 5.'], { prior: [], sourceSurnames: ['Bilić'], legalKeys: ['ZR'] })
    expect(report.findings.map((f) => f.excerpt)).toEqual(['OUZP, čl. 88.', 'ZPDV, čl. 5.'])
    const none = checkFootnotes(['Bilić (2025), str. 3.'], { prior: [], sourcesGiven: false })
    expect(none.notRun.join(' ')).toContain('nisu predani provjeri')
    expect(none.notRun.join(' ')).not.toContain('nema izvora s autorom')
  })
  it('runChapterChecks: pravni izvor s popisa i fusnota s njegovim ključem', () => {
    const run = runChapterChecks({ text: `${FILLER}\nUredba.^[OUZP, čl. 88.] Zakon.^[ZR (2014): čl. 5.]`, section: { id: 's', title: '1. Uvod', kind: 'chapter' } as never, plan: null, parts: null, coverage: 'nije_izmjereno' as never,
      sources: sourcesWithLegal })
    expect(run.notRun.some((n) => n.includes('nema izvora s autorom'))).toBe(false)
    expect(run.findings.some((f) => f.id === 'fusnota-siroce')).toBe(false)
    // negativna kontrola: bez predanih izvora provjera se ne izvodi, a razlog nije "rad nema izvora s autorom"
    const without = runChapterChecks({ text: `${FILLER}\nUredba.^[OUZP, čl. 88.]`, section: { id: 's', title: '1. Uvod', kind: 'chapter' } as never, plan: null, parts: null, coverage: 'nije_izmjereno' as never })
    expect(without.notRun.some((n) => n.includes('nisu predani provjeri'))).toBe(true)
  })
})

describe('narativni citat "Prezime (godina, [PROVJERI STR.])"', () => {
  const sources = [
    { id: 'a', title: 'Mladi', authors: 'Krolo, Krunoslav', year: '2016', verified: true },
    { id: 'b', title: 'Mreže', authors: 'Zainurin, Ali', year: '2024', verified: true },
  ] as ManuscriptSourceV1[]
  it('izvor se prepoznaje kao citiran redom pojave', () => {
    const text = 'Krolo (2016: [PROVJERI STR.]) zaključuje da je angažman fleksibilan. Zainurin (2024, str. [PROVJERI STR.]) dodaje da su mreže važne.'
    expect(citedSourceOrder(text, sources)).toEqual([0, 1])
  })
  it('negativna kontrola: nepoznati autor s oznakom ne veže izvor', () => {
    expect(citedSourceOrder('Nepoznat (2016: [PROVJERI STR.]) tvrdi nešto.', sources)).toEqual([])
    expect(citedSourceOrder('Krolo tvrdi nešto bez godine.', sources)).toEqual([])
  })
})

describe('stil: lažni signali iz testa engina', () => {
  const ids = (text: string) => checkStyle(text).findings.map((f) => f.id)
  const prose = (n: number) => 'Rad razmatra odnos posuđenica i norme u novinama te uspoređuje nalaze objavljenih studija o toj temi. '.repeat(n)
  it('dvotočke u fusnotama i "(dalje: ...)" ne ulaze u gustoću dvotočke', () => {
    const notes = Array.from({ length: 6 }, (_, i) => `Tvrdnja ${i}.^[Bilić (2025: ${i + 10}); ZR (2014): NN 93/14; ZPOUZP (2018): NN 42/18.]`).join(' ')
    const abbreviations = 'Opća uredba (dalje: Opća uredba) i Zakon (NN 42/18; dalje: Zakon) te (u nastavku: ZR) i (dalje: UEU) i (dalje: ZKP).'
    expect(ids(`# Razrada\n\n${prose(30)} ${notes} ${abbreviations}`)).not.toContain('dvotocka-gustoca')
  })
  it('negativna kontrola: dvotočke u prozi i dalje pale', () => {
    const colons = Array.from({ length: 6 }, (_, i) => `Zaključak ${i} je jasan: razlika postoji.`).join(' ')
    expect(ids(`# Razrada\n\n${prose(30)} ${colons}`)).toContain('dvotocka-gustoca')
  })
  it('brojka-jednokratna ne broji stranice i NN brojeve iz fusnota ni iz teksta', () => {
    const text = '# Razrada\n\nNadzor je uređen zakonom.^[Gumzej i Dragičević (2019), str. 346; ZPOUZP (2018): NN 42/18, 119/22.] Kazna je propisana (Bilić, 2025, str. 273; NN 118/22).'
    expect(ids(text)).not.toContain('brojka-jednokratna')
  })
  it('negativna kontrola: stvarna jednokratna brojka uz citat i dalje se javlja', () => {
    expect(ids('# Razrada\n\nUdio mladih koji koriste mreže iznosi 64 posto (Bilić, 2025).')).toContain('brojka-jednokratna')
  })
  it('doseg-uz-citat ne okida na pravni izraz o najvišoj kazni ni na "najviše N dana"', () => {
    expect(ids('# Razrada\n\nZakon propisuje najviše upravne novčane kazne za prekršitelje (Bilić, 2025). Rok iznosi najviše 30 dana (Bilić, 2025).')).not.toContain('doseg-uz-citat')
  })
  it('negativna kontrola: "najviše" kao tvrdnja o dosegu i dalje okida', () => {
    expect(ids('# Razrada\n\nMladi najviše koriste mreže, a svi ispitanici to potvrđuju (Bilić, 2025).')).toContain('doseg-uz-citat')
  })
  it('jedinice: dob i sati nisu ista veličina u dvjema jedinicama', () => {
    const age = '# Razrada\n\nKorisnici u dobi od 16 do 64 godine provode u prosjeku 23,5 sati na platformi.'
    expect(checkStyle(age).findings.some((f) => f.id === 'jedinice' && f.message.includes('dvjema jedinicama'))).toBe(false)
  })
  it('negativna kontrola: trajanje u godinama i mjesecima i dalje javlja dvije jedinice', () => {
    const dur = '# Razrada\n\nIstraživanje je trajalo 2 godine, odnosno 24 mjeseca.'
    expect(checkStyle(dur).findings.some((f) => f.id === 'jedinice' && f.message.includes('dvjema jedinicama'))).toBe(true)
  })
})

describe('izračuni: bazni ili lančani samo za cjenovni i ekonomski indeks', () => {
  it('anketni indeks i indeks ljestvice ne traže oznaku', () => {
    expect(checkCalculationText('Intenzitet sadržaja gradi se kao indeks od nekoliko tvrdnji na ljestvici od 1 do 5.')).toEqual([])
    expect(checkCalculationText('Pouzdanost indeksa provjerava se Cronbachovom alfom nad odgovorima ispitanika.')).toEqual([])
  })
  it('negativna kontrola: indeks potrošačkih cijena bez oznake i dalje upozorava, s oznakom ne', () => {
    expect(checkCalculationText('Indeks potrošačkih cijena porastao je prošle godine.').map((n) => n.pravilo)).toContain('indeks')
    expect(checkCalculationText('Bazni indeks potrošačkih cijena porastao je prošle godine.').map((n) => n.pravilo)).not.toContain('indeks')
  })
})

describe('sourceConsistency: sekundarni navod "(X, godina, prema Y, godina)": na popisu mora biti Y', () => {
  const sources = [
    { authors: 'Plantić Tadić, Diana; Ivanković, Jadranka; Džajić, Dragana', year: '2024', title: 'Digitalni marketing' },
    { authors: 'Julia, Anne', year: '2023', title: 'Les anglicismes' },
  ]
  const found = (body: string) => runRubric({ sections: [{ title: '1. Uvod', text: `${FILLER} ${body}` }, { title: '2. Razrada', text: FILLER }], sources }).findings.filter((f) => f.dimension === 'sourceConsistency' && f.severity === 'fail')
  it('izvorni autor X nije na popisu, a Y jest: nema nalaza (i s razmakom, zarezom i lokatorom)', () => {
    expect(found('Navod (Montgomery 2018, prema Plantić Tadić, Ivanković i Džajić 2024). Drugi (Boyer, 2000, prema Julia, 2023). Treći (Pulcini i sur., 2012, str. 19–20, prema Julia, 2023).')).toEqual([])
  })
  it('negativna kontrola: Y nije na popisu pa je to i dalje citat bez izvora', () => {
    const missing = found('Navod (Boyer, 2000, prema Solano, 2018). Drugi (Boyer, 2000, prema Julia, 2019).')
    expect(missing).toHaveLength(1)
    expect(missing[0].message).toContain('2 citata bez izvora')
    expect(missing[0].evidence).toContain('prema Solano, 2018')
  })
  it('negativna kontrola: citat bez "prema" za autora koji nije na popisu i dalje pada', () => {
    expect(found('Navod (Boyer, 2000).')).toHaveLength(1)
  })
})

describe('sourceConsistency: dvostruko prezime drugog autora ("Sviličić i Mihanović Ijevljev, 2024: 27")', () => {
  const run = (body: string, authors: string) => runRubric({ sections: [{ title: '1. Uvod', text: `${FILLER} ${body}` }, { title: '2. Razrada', text: FILLER }], sources: [{ authors, year: '2024', title: 'Social network politics' }] }).findings.filter((f) => f.dimension === 'sourceConsistency')
  it.each(['Sviličić, Nikša; Mihanović Ijevljev, Šimun', 'Sviličić, Nikša; Mihanović-Ijevljev, Šimun'])('prvi autor popisa prepoznaje izvor (%s)', (authors) => {
    expect(run('Tvrdnja (Sviličić i Mihanović Ijevljev, 2024: 27).', authors)).toEqual([])
  })
  it('prvi autor s dvostrukim prezimenom, zapisan s crticom ili bez nje', () => {
    expect(run('Tvrdnja (Mihanović Ijevljev i Sviličić, 2024: 27).', 'Mihanović Ijevljev, Šimun; Sviličić, Nikša')).toEqual([])
    expect(run('Tvrdnja (Mihanović-Ijevljev, 2024).', 'Mihanović Ijevljev, Šimun')).toEqual([])
  })
  it('negativna kontrola: drugi autor ne otvara tuđi izvor, a pogrešna godina i dalje pada', () => {
    expect(run('Tvrdnja (Horvat i Mihanović Ijevljev, 2024: 27).', 'Sviličić, Nikša; Mihanović Ijevljev, Šimun').some((f) => f.severity === 'fail')).toBe(true)
    expect(run('Tvrdnja (Sviličić Kovač, 2024).', 'Sviličić, Nikša').some((f) => f.severity === 'fail')).toBe(true)
    expect(run('Tvrdnja (Sviličić i Mihanović Ijevljev, 2019: 27).', 'Sviličić, Nikša; Mihanović Ijevljev, Šimun').some((f) => f.severity === 'fail')).toBe(true)
  })
})

describe('lektor: sažetak na stranom jeziku, Summary i Literatura ne idu kroz hrvatski lintCroatian', () => {
  const FR = 'Cet article étudie les anglicismes dans la presse française : il montre que les emprunts sont intégrés par les journalistes. Mots-clés : anglicisme ; presse ; norme.'
  const HR = 'Rad razmatra anglicizme u hrvatskom tisku i njihov odnos prema normi jezika.'
  const manuscript = (extra: Array<{ title: string; text: string }>): ObranjeniManuscript => ({
    sections: [{ title: '1. Uvod', text: HR }, ...extra], sources: [],
  })
  const lintDetail = (m: ObranjeniManuscript) => runHardChecks(m, { wordCount: { min: 0, max: 99999 } } as unknown as ObranjeniCase, { sections: [], minSources: { total: 0 } }, { titles: [], authors: [], identifiers: [] } as never).checks.find((c) => c.name === 'linter: bez grešaka')
  it('francuski sažetak (razmak ispred ":" i "Mots-clés :") ne daje grešku lintera', () => {
    expect(lintDetail(manuscript([{ title: 'Sažetak na jeziku studija (francuski)', text: FR }]))?.ok).toBe(true)
  })
  it('Literatura s doslovnim naslovom izvora ("sa odrednicom") ne daje grešku lintera', () => {
    expect(lintDetail(manuscript([{ title: 'Literatura', text: 'Autor, A. (2020) Rječnik sa odrednicom i primjerima. Zagreb: Nakladnik.' }]))?.ok).toBe(true)
  })
  it('negativna kontrola: ista pogreška u hrvatskom poglavlju i dalje je greška lintera', () => {
    const bad = lintDetail(manuscript([{ title: '2. Razrada', text: 'Rječnik sa odrednicom je koristan : to je jasno.' }]))
    expect(bad?.ok).toBe(false)
  })
  it('autopilot: francuski sažetak i Literatura se ne lektoriraju, hrvatsko poglavlje da', () => {
    const run = (title: string, text: string) => runChapterChecks({ text, section: { id: 's', title, kind: 'frontmatter' }, plan: null as never, parts: null, coverage: null })
    expect(run('Sažetak na jeziku studija (francuski)', FR).findings.some((f) => f.source === 'jezik')).toBe(false)
    expect(run('Literatura', 'Autor (2020) Rječnik sa odrednicom.').findings.some((f) => f.source === 'jezik')).toBe(false)
    expect(run('2. Razrada', 'Rječnik sa odrednicom je koristan : to je jasno.').findings.some((f) => f.source === 'jezik')).toBe(true)
  })
})

describe('lintCroatian: odlomak na stranom jeziku nije hrvatski tekst', () => {
  const FR = 'Cet article étudie les anglicismes dans la presse française : il montre que les emprunts sont intégrés par les journalistes et par les lecteurs.'
  it('francuski odlomak s razmakom ispred ":" nije nalaz', () => {
    expect(lintCroatian(FR).filter((f) => f.ruleId === 'razmak-ispred-interpunkcije')).toEqual([])
  })
  it('negativna kontrola: isti razmak u hrvatskom odlomku je nalaz', () => {
    expect(lintCroatian('Ovaj rad proučava anglicizme u tisku : pokazuje da su posuđenice prilagođene.').some((f) => f.ruleId === 'razmak-ispred-interpunkcije')).toBe(true)
  })
})
