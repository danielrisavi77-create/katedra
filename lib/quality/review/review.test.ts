import { describe, expect, it } from 'vitest'

import { checkConclusionStrength, claimStrength } from './conclusion-strength'
import { reviewPaper, type ReviewInput } from './index'
import { checkNumberConflicts } from './number-conflicts'
import { reviewSentences } from './text'

const strength = (rezultati: string, zakljucak: string, metoda = 'Provedena je anketa.') =>
  checkConclusionStrength(reviewSentences([{ title: 'Metodologija', text: metoda }, { title: 'Rezultati', text: rezultati }, { title: 'Zaključak', text: zakljucak }])).findings.map((finding) => finding.id)
const conflicts = (a: string, b: string) => checkNumberConflicts(reviewSentences([{ title: '4. Rezultati', text: a }, { title: '5. Zaključak', text: b }])).map((finding) => finding.places.map((place) => place.value))

describe('jačina zaključka prema rezultatima', () => {
  it('ljestvica iz paketa: ograda, povezanost, uzročnost; navod i negacija se ne broje', () => {
    expect(claimStrength('Korištenje mreža može utjecati na izlaznost.')).toBe(1)
    expect(claimStrength('Korištenje mreža povezano je s izlaznošću.')).toBe(2)
    expect(claimStrength('Korištenje mreža uzrokuje veću izlaznost.')).toBe(3)
    expect(claimStrength('Korištenje mreža ne uzrokuje veću izlaznost.')).toBe(0)
    expect(claimStrength('Autor piše „mreže uzrokuju izlaznost”.')).toBe(0)
  })

  it('uzročna tvrdnja iznad nalaza o povezanosti', () => {
    const result = 'Vrijeme na društvenim mrežama povezano je s nižim prosjekom ocjena studenata.'
    expect(strength(result, 'Vrijeme na društvenim mrežama uzrokuje niži prosjek ocjena studenata.')).toEqual(['zakljucak-jaci-od-nalaza'])
    // Negativna kontrola: ista ograda i druga tema.
    expect(strength(result, 'Vrijeme na društvenim mrežama povezano je s nižim prosjekom ocjena studenata.')).toEqual([])
    expect(strength(result, 'Neredovito spavanje uzrokuje umor i slabiju koncentraciju tijekom nastave.')).toEqual([])
  })

  it('neznačajan nalaz postaje potvrda u zaključku', () => {
    const result = 'Razlika u zadovoljstvu nastavom između studentica i studenata nije statistički značajna.'
    expect(strength(result, 'Studentice i studenti značajno se razlikuju u zadovoljstvu nastavom.')).toEqual(['zakljucak-neznacajan-nalaz'])
    expect(strength(result, 'Studentice i studenti ne razlikuju se u zadovoljstvu nastavom.')).toEqual([])
  })

  it('presuda o hipotezi: ista u svim poglavljima; uvjet i dvije hipoteze u rečenici nisu presuda', () => {
    expect(strength('Hipoteza H1 nije potvrđena.', 'Hipoteza H1 je potvrđena.')).toEqual(['zakljucak-presuda-hipoteze'])
    expect(strength('Hipoteza H1 nije potvrđena.', 'Hipoteza H1 je odbačena.')).toEqual([])
    expect(strength('Hipoteza H1 nije potvrđena.', 'Hipoteza H1 bi bila potvrđena da je uzorak veći.')).toEqual([])
    expect(strength('H1 je potvrđena, a H2 je odbačena.', 'Hipoteza H2 je odbačena.')).toEqual([])
  })

  it('poopćenje s uzorka', () => {
    const wide = 'Hrvatski studenti nisko vrednuju mrežnu nastavu.'
    expect(strength('Ocjena nastave je niska.', wide, 'Anketirano je 120 studenata jednog fakulteta.')).toEqual(['zakljucak-siri-od-uzorka'])
    expect(strength('Ocjena nastave je niska.', 'Ispitani hrvatski studenti nisko vrednuju mrežnu nastavu.', 'Anketirano je 120 studenata jednog fakulteta.')).toEqual([])
    expect(strength('Ocjena nastave je niska.', wide, 'Analizirani su zakoni.')).toEqual([])
  })
})

describe('sukob brojki među poglavljima', () => {
  it('ista tvrdnja s drugom vrijednošću, i kad je rečenica malo drukčija', () => {
    expect(conflicts('Većina ispitanika, njih 61 %, redovito izlazi na lokalne izbore.', 'Na lokalne izbore redovito izlazi 68 % ispitanika.')).toEqual([['61 %', '68 %']])
  })

  it('negativne kontrole: ista vrijednost, druga godina, drugi izvor, druga jedinica, druga tvrdnja', () => {
    const a = 'Na lokalne izbore redovito izlazi 61 % ispitanika.'
    expect(conflicts(a, 'Na lokalne izbore redovito izlazi 61 posto ispitanika.')).toEqual([])
    expect(conflicts('Izlaznost na lokalne izbore 2017. iznosila je 47 % birača u gradu.', 'Izlaznost na lokalne izbore 2021. iznosila je 45 % birača u gradu.')).toEqual([])
    expect(conflicts(a, 'Na lokalne izbore redovito izlazi 68 % ispitanika (Horvat, 2019).')).toEqual([])
    expect(conflicts(a, 'Na lokalne izbore redovito izlazi 68 ispitanika.')).toEqual([])
    expect(conflicts(a, 'Obrazovne sadržaje na mrežama prati 68 % ispitanika.')).toEqual([])
  })
})

const filler = (topic: string) => `${topic} se u radu tumači kroz više izvora, jer pojedinačni nalaz ne daje cijelu sliku. `.repeat(12)
const paper = (over: Partial<ReviewInput> = {}): ReviewInput => ({
  workType: 'd',
  sections: [
    { title: 'Sažetak', text: 'Rad ispituje izlaznost mladih birača na lokalne izbore. Utvrđeno je da redovito izlazi 61 % ispitanika.' },
    { title: 'Uvod', text: `Istraživačko pitanje glasi: utječe li građanski odgoj na izlaznost mladih birača? Teza je da građanski odgoj povećava izlaznost mladih birača. ${filler('Izlaznost mladih birača (Horvat, 2019)')}` },
    { title: 'Teorijski okvir', text: filler('Građanski odgoj (Šalaj, 2005)') },
    { title: 'Rezultati', text: `Na lokalne izbore redovito izlazi 61 % ispitanika. ${filler('Izlaznost (Horvat, 2019)')}` },
    { title: 'Rasprava', text: filler('Nalaz o izlaznosti (Ilišin, 2008)') },
    { title: 'Zaključak', text: 'Građanski odgoj povezan je s izlaznošću mladih birača na lokalne izbore, čime je odgovoreno na istraživačko pitanje. Redovito izlazi 61 % ispitanika.' },
  ],
  ...over,
})
const lens = (input: ReviewInput, id: string) => reviewPaper(input).lenses.find((item) => item.id === id)!
const swap = (title: string, text: string) => paper({ sections: paper().sections.map((section) => (section.title === title ? { title, text } : section)) })

describe('pregled cijelog rada', () => {
  it('leća koja nije izvedena nije "bez nalaza"', () => {
    const empty = reviewPaper({ workType: 'd', sections: [] })
    expect(empty.lenses.every((item) => item.status === 'nije_provjereno' && item.note)).toBe(true)
    expect(lens(paper(), 'mentor').status).toBe('nije_provjereno')
    expect(lens(paper(), 'dokazi')).toMatchObject({ status: 'nije_provjereno', note: expect.stringContaining('provjerom citata') })
  })

  it('uredan rad nema pitanja visoke važnosti', () => {
    const review = reviewPaper(paper())
    expect(review.questions.filter((item) => item.priority === 'visok')).toEqual([])
    expect(lens(paper(), 'zakljucak').status).toBe('bez_nalaza')
  })

  it('brojka iz sažetka koje u radu nema', () => {
    expect(lens(swap('Sažetak', 'Rad ispituje izlaznost mladih birača na lokalne izbore. Utvrđeno je da redovito izlazi 74 % ispitanika.'), 'sazetak').issues.map((item) => item.code)).toContain('sazetak:brojka')
  })

  it('rasprava bez izvora je pitanje, a s izvorom u obliku bez zareza nije', () => {
    const bare = 'Nalaz o izlaznosti pokazuje da mladi izlaze rjeđe nego što se očekivalo. '.repeat(16)
    expect(lens(swap('Rasprava', bare), 'razina').issues.map((item) => item.code)).toContain('razina:rasprava')
    expect(lens(swap('Rasprava', `${bare} (Has i Knežević 2024, str. 12).`), 'razina').issues).toEqual([])
    expect(lens({ ...swap('Rasprava', bare), workType: 's' }, 'razina').issues.map((item) => item.code)).not.toContain('razina:rasprava')
  })

  it('doprinos po vrsti rada: doktorski izvoran doprinos, specijalistički primjena; diplomski nijedno', () => {
    const codes = (workType: ReviewInput['workType'], extra = '') => lens({ ...swap('Rasprava', `${filler('Nalaz o izlaznosti (Ilišin, 2008)')} ${extra}`), workType }, 'razina').issues.map((item) => `${item.code} ${item.question}`)
    expect(codes('r')).toEqual(['razina:doprinos Koji je izvorni znanstveni doprinos rada?'])
    expect(codes('r', 'Izvorni znanstveni doprinos rada je novi model izlaznosti.')).toEqual([])
    expect(codes('p')).toEqual(['razina:doprinos Što iz rada slijedi za praksu struke?'])
    expect(codes('p', 'Školama se preporučuje više sati građanskog odgoja.')).toEqual([])
    expect(codes('d')).toEqual([])
  })

  it('omjer teorije: isti rad je u redu za seminarski, a pitanje za diplomski', () => {
    const heavy = swap('Teorijski okvir', filler('Građanski odgoj (Šalaj, 2005)').repeat(3))
    expect(lens(heavy, 'razina').issues.map((item) => item.code)).toEqual(['razina:omjer'])
    expect(lens({ ...heavy, workType: 's' }, 'razina').issues.map((item) => item.code)).not.toContain('razina:omjer')
  })

  it('mentor: otvorena primjedba i riješena bez promjene teksta', () => {
    const issues = lens(paper({ mentorTasks: [{ text: 'Suzi tezu.', done: false, section: 'Uvod' }, { text: 'Dodaj izvor.', done: true, unchanged: true }, { text: 'Skrati uvod.', done: true, unchanged: false }] }), 'mentor').issues
    expect(issues.map((item) => [item.priority, item.code, item.places[0].text])).toEqual([['visok', 'mentor:otvoreno', 'Suzi tezu.'], ['srednji', 'mentor:bez-promjene', 'Dodaj izvor.']])
  })

  it('oznake: tvrdnja bez izvora je važnija od stranice koju treba provjeriti; važnija pitanja idu prva', () => {
    const review = reviewPaper(swap('Rezultati', `Na lokalne izbore redovito izlazi 61 % ispitanika [PROVJERI STR.]. Mladi rijetko glasaju [TREBA IZVOR]. ${filler('Izlaznost (Horvat, 2019)')}`))
    expect(review.lenses.find((item) => item.id === 'dokazi')!.issues.map((item) => item.priority)).toEqual(['visok', 'srednji'])
    const order = review.questions.map((item) => item.priority)
    expect(order.indexOf('srednji')).toBeGreaterThan(order.lastIndexOf('visok'))
  })
})
