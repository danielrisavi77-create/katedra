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
    // Prepričana hipoteza i ograda nisu potvrda.
    expect(strength(result, 'Prva hipoteza bila je da će se studentice i studenti značajno razlikovati u zadovoljstvu nastavom.')).toEqual([])
    expect(strength(result, 'Pri blažem kriteriju studentice i studenti značajno se razlikuju u zadovoljstvu nastavom.')).toEqual([])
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

describe('lažna upozorenja nad uvezenim radom', () => {
  const frame: ReviewInput['sections'] = [
    { title: 'Početak dokumenta', text: `Sveučilište u Primjergradu\n\nFakultet primjera\n\nMentorica: prof. dr. sc. Izmišljena Osoba\n\n${'Naslov diplomskog rada o izlaznosti mladih birača\n\n'.repeat(12)}` },
    { title: 'Zahvala', text: 'Zahvaljujem obitelji i prijateljima na podršci tijekom cijelog studija. '.repeat(12) },
    { title: 'Popis kratica', text: 'DIP - Državno izborno povjerenstvo\n\n'.repeat(20) },
  ]
  const codes = (input: ReviewInput) => lens(input, 'argument').issues.map((item) => item.code)
  const withChapters = (...extra: ReviewInput['sections'][number][]) => paper({ sections: [...frame, ...paper().sections, ...extra] })

  it('naslovnica, zahvala i popis kratica nisu poglavlja bez citata ni opisni odlomci', () => {
    const issues = lens(withChapters(), 'argument').issues
    expect(issues.map((item) => item.code)).not.toContain('argument:citatna gustoća')
    expect(issues.flatMap((item) => item.places.map((place) => place.section))).not.toContain('Početak dokumenta')
    // Negativna kontrola: poglavlje razrade bez citata i dalje je pitanje.
    const bare = lens(withChapters({ title: 'Razvoj odgoja', text: 'Odgoj se u svim državama razvijao sporo i neujednačeno. '.repeat(20) }), 'argument').issues.find((item) => item.code === 'argument:citatna gustoća')
    expect(bare?.advice).toContain('Bez ijednog citata: Razvoj odgoja.')
  })

  it('rad bez ijednog naslova ostaje u pregledu iako je sav u početku dokumenta', () => {
    expect(lens(paper({ sections: [{ title: 'Početak dokumenta', text: filler('Izlaznost').repeat(4) }] }), 'argument').status).not.toBe('nije_provjereno')
  })

  it('poglavlje s ciljem i hipotezama ne mora imati citat, a "Ciljna skupina" mora', () => {
    const text = 'Ispitati povezanost građanskog odgoja i izlaznosti mladih birača na izbore. '.repeat(10)
    expect(codes(withChapters({ title: 'Problemi i hipoteze', text }))).not.toContain('argument:citatna gustoća')
    expect(codes(withChapters({ title: '4. Istraživačka pitanja', text }))).not.toContain('argument:citatna gustoća')
    expect(codes(withChapters({ title: 'Ciljna skupina', text }))).toContain('argument:citatna gustoća')
  })

  it('cilj rada rečen drugim riječima je istraživačko pitanje, najava teme nije', () => {
    const intro = (text: string) => codes(swap('Uvod', `${text} ${filler('Izlaznost mladih birača (Horvat, 2019)')}`))
    for (const goal of ['Cilj je ovog diplomskog rada opisati izlaznost mladih.', 'Namjera je ovoga rada dati uvid u izlaznost mladih.', 'Cilj je bio dokučiti zašto mladi ne izlaze na izbore.', 'Glavna svrha rada je prikazati izlaznost mladih.', 'Odredila sam i pitanja na koja ću pokušati odgovoriti u nastavku.', 'Cilj nam je opisati izlaznost mladih.', 'Rad ima za cilj usporediti izlaznost mladih i starijih.']) expect(intro(goal), goal).not.toContain('argument:istraživačko pitanje')
    // Cilj formule ili zakona nije cilj rada.
    for (const other of ['U radu se piše o izlaznosti mladih birača.', 'Cilj ove formule je smanjiti pogrešku zbroja glasova.', 'Svrha zakona je zaštititi birače.', 'Ispitanici su dobili pitanja na papiru.']) expect(intro(other), other).toContain('argument:istraživačko pitanje')
  })

  it('bez prepoznatog uvoda ne tvrdi da se zaključak slabo vraća na uvod', () => {
    const renamed = paper({ sections: paper().sections.map((section) => (section.title === 'Uvod' ? { ...section, title: 'Predgovor' } : section)) })
    expect(codes(renamed)).not.toContain('argument:zaključak zatvara krug')
    expect(lens(renamed, 'argument').note).toContain('nije prepoznat po naslovu')
    expect(codes(swap('Zaključak', 'Vrijeme je bilo lijepo, a more mirno i toplo cijeloga ljeta na otoku.'))).toContain('argument:zaključak zatvara krug')
  })

  it('najava u sažetku ne traži parnjaka u zaključku, a nalaz ga traži', () => {
    const summary = (text: string) => lens(swap('Sažetak', `Rad ispituje izlaznost mladih birača na lokalne izbore. ${text}`), 'sazetak').issues.map((item) => item.code)
    expect(summary('U radu su opisani pojmovi demokratskog odgoja, škole i nastavnih programa.')).not.toContain('sazetak:zaključak')
    expect(summary('Nastavnici srednjih škola nemaju dovoljno materijala za provedbu programa.')).toContain('sazetak:zaključak')
  })

  it('engleski sažetak: isti brojevi u drugom zapisu, "and" uz zadnju ključnu riječ i ime', () => {
    const both = (croatian: string, english: string) => lens(paper({ sections: [{ title: 'Sažetak', text: croatian }, { title: 'Summary', text: english }, ...paper().sections.slice(1)] }), 'sazetak').issues.map((item) => item.code)
    const hr = 'Na izbore je izašlo 60.000 mladih birača, odnosno 47,5 posto upisanih.\n\nKljučne riječi: izbori, mladi, odgoj, Šimun Čižmek'
    const same = both(hr, 'As many as 60,000 young voters turned out, or 47.5 percent of those registered.\n\nKey words: elections, youth, education and Šimun Čižmek')
    expect(same.filter((code) => /brojke|kljucne/.test(code))).toEqual([])
    const other = both(hr, 'As many as 65,000 young voters turned out, or 47.5 percent of those registered.\n\nKey words: elections, mladež')
    expect(other).toEqual(expect.arrayContaining(['summary:brojke', 'summary:kljucne', 'summary:kljucne_ostaci']))
  })

  it('opisni odlomci i pojmovi iz sažetka ne prikazuju se studentu', () => {
    const plain = 'Grad ima dva trga (Horvat, 2019).\n\nUlice su široke i duge.\n\nKuće su niske i bijele.\n\n'.repeat(20)
    expect(codes(withChapters({ title: 'Opis grada', text: plain }, { title: 'Opis luke', text: plain }))).not.toContain('argument:deskriptivnost')
    const summary = lens(swap('Sažetak', 'Rad ispituje brodogradnju, ribarstvo, vinogradarstvo, pčelarstvo, stočarstvo i maslinarstvo otoka.'), 'sazetak')
    expect(summary.issues.map((item) => item.code)).not.toContain('sazetak:pojam')
    // Negativna kontrola: ista leća i dalje nalazi brojku koje u radu nema.
    expect(lens(swap('Sažetak', 'Utvrđeno je da redovito izlazi 74 % ispitanika.'), 'sazetak').issues.map((item) => item.code)).toContain('sazetak:brojka')
  })

  describe('duljina poglavlja', () => {
    const text = (count: number) => `${'riječ '.repeat(count - 4)}prema izvoru (Horvat, 2019).`
    const issue = (...chapters: Array<[string, number]>) => lens(paper({ sections: [paper().sections[1], ...chapters.map(([title, count]) => ({ title, text: count ? text(count) : '' })), paper().sections.at(-1)!] }), 'argument').issues.find((item) => item.code === 'argument:proporcije poglavlja')

    it('ispod petine i iznad četverostrukog prosjeka imenuje poglavlje', () => {
      const short = issue(['1. Odgoj', 1000], ['2. Izbori', 1000], ['3. Mediji', 100])
      expect(short).toMatchObject({ question: 'Zašto je poglavlje „3. Mediji” toliko kraće od ostalih?', places: [{ section: '3. Mediji' }] })
      expect(short?.advice).toContain('„3. Mediji” (100)')
      expect(issue(['1. Odgoj', 300], ['2. Izbori', 300], ['3. Mediji', 300], ['4. Zakoni', 300], ['5. Stranke', 300], ['6. Povijest', 3600])?.question).toBe('Zašto je poglavlje „6. Povijest” toliko dulje od ostalih?')
    })

    it('negativna kontrola: obična razlika, metoda, potpoglavlja i upitnik iza zaključka nisu nalaz', () => {
      expect(issue(['1. Odgoj', 1000], ['2. Izbori', 900], ['3. Mediji', 250])).toBeUndefined()
      expect(issue(['1. Odgoj', 1000], ['2. Izbori', 1000], ['3. Mediji', 1000], ['4. Metodologija', 60])).toBeUndefined()
      // "3. Mediji" ima samo uvodni odlomak, a tekst je u potpoglavljima; "2. Izbori" nema ni njega.
      expect(issue(['1. Odgoj', 1000], ['2. Izbori', 0], ['2.1. Lokalni', 500], ['2.2. Državni', 400], ['3. Mediji', 60], ['3. 1. Novine', 90], ['3. 2. Mreže', 700])).toBeUndefined()
      const after = lens(withChapters({ title: '1. Odgoj', text: text(1000) }, { title: '2. Izbori', text: text(1000) }, { title: 'Zaključak', text: text(100) }, { title: '3. Koliko imate godina?', text: text(25) }), 'argument')
      expect(after.issues.map((item) => item.code)).not.toContain('argument:proporcije poglavlja')
    })
  })

  it('uvod bez citata je manje važan od razrade bez citata; citat u potpoglavlju vrijedi za poglavlje', () => {
    const plain = 'Odgoj se u svim državama razvijao sporo i neujednačeno. '.repeat(20)
    const bare = (input: ReviewInput) => lens(input, 'argument').issues.find((item) => item.code === 'argument:citatna gustoća')
    const intro = `Istraživačko pitanje glasi: utječe li građanski odgoj na izlaznost mladih birača? ${plain}`
    expect(bare(swap('Uvod', intro))).toMatchObject({ priority: 'srednji', question: 'Treba li uvod izvor?' })
    const both = swap('Uvod', intro)
    expect(bare({ ...both, sections: [...both.sections, { title: 'Razvoj odgoja', text: plain }] })).toMatchObject({ priority: 'visok' })
    expect(bare(withChapters({ title: '4. Razvoj odgoja', text: plain }, { title: '4. 1. Počeci', text: filler('Odgoj (Šalaj, 2005)') }))).toBeUndefined()
    // Negativna kontrola: citat u sljedećem poglavlju ne pokriva ovo.
    expect(bare(withChapters({ title: '4. Razvoj odgoja', text: plain }, { title: '5. Počeci', text: filler('Odgoj (Šalaj, 2005)') }))?.advice).toContain('4. Razvoj odgoja')
  })
})
